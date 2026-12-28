#!/usr/bin/env python3
"""Staging smoke test for the VlBΞ performance branch.

Checks a running staging backend and its staging MongoDB:
  1. startup health and middleware exclusions
  2. required MongoDB indexes and the perf_samples TTL
  3. uploads (auth, type/size rejection, small image and large video)
  4. ranged media downloads (200/206/416, media token, privacy, caching)
  5. admin-only performance overview access, payload, gzip, concurrency and cache stats

Requires only `requests` and `pymongo` (both in backend/requirements.txt). Use the backend
Python environment. Never prints passwords or tokens. Data it creates in MongoDB is removed
at the end unless --keep-data is passed; uploaded objects stay in object storage because the
API has no delete endpoint. TLS verification follows the normal requests rules (set
REQUESTS_CA_BUNDLE for a custom CA).

Examples:
  STAGING_BASE_URL=https://staging.example.com \
  MONGO_URL=mongodb://user:pass@staging-host:27017/?authSource=admin DB_NAME=vlbe_staging \
  ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=secret \
  python3 backend/scripts/staging_smoke.py

  python3 backend/scripts/staging_smoke.py --base-url https://staging.example.com \
      --mongo-url mongodb://... --db-name vlbe_staging --admin-token "$STAGING_ADMIN_TOKEN"

Exit codes: 0 = all checks passed, 1 = a check failed, 2 = setup/configuration error.
Only run this against staging, never production.
"""
from __future__ import annotations

import argparse
import base64
import concurrent.futures
import gzip
import json
import os
import sys
import time
import uuid
from datetime import datetime, timezone
from typing import Optional

try:
    import pymongo
    import requests
except ImportError as exc:  # pragma: no cover - depends on the selected Python environment
    raise SystemExit(f"Missing Python package '{exc.name}'. Run with the backend Python environment (requests, pymongo).")

PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII="
)

# Required index names (plus key/TTL/unique assertions) for this release.
INDEXES = {
    "users": ["email", "user_id", "last_seen"],
    "posts": ["post_id", "created", "user_created", "post_idempotency"],
    "streams": ["stream_id", "live_viewers", "user_created"],
    "live_alerts": ["user_unseen", "host_stream_time"],
    "perf_crashes": ["created", "user_created"],
    "perf_samples": ["ttl"],
    "perf_reports": ["platform_build_time"],
    "gift_gen_tasks": ["status_time"],
    "music_blocks": ["source_ext"],
    "user_sounds": ["sound_id", "user_created"],
}
UNIQUE_INDEXES = {
    "users": ["email", "user_id"],
    "posts": ["post_id", "post_idempotency"],
    "streams": ["stream_id"],
}
OVERVIEW_KEYS = (
    "mode", "mode_thresholds", "mode_reason", "cpu", "memory", "requests", "cache", "background",
    "history", "leak_indicator", "database", "active_users", "active_livestreams", "db_ping_ms",
    "websockets", "crashes", "media_workloads", "resources_by_service", "diagnostics", "targets",
    "compression", "uptime_sec",
)
REQUEST_KEYS = ("count", "errors", "error_rate_pct", "avg_ms", "p50_ms", "p95_ms", "p99_ms", "top_routes", "active_requests")
MODES = ("normal", "optimize", "constrained", "protect")


class SmokeError(Exception):
    """Request or setup failure that stops the run with a readable message."""


class Smoke:
    def __init__(self) -> None:
        self.passed = 0
        self.failed = 0
        self.failures: list[str] = []

    def section(self, title: str) -> None:
        print(f"\n== {title} ==")

    def check(self, name: str, ok: bool, detail: str = "") -> bool:
        if ok:
            self.passed += 1
            print(f"PASS  {name}")
        else:
            self.failed += 1
            self.failures.append(name)
            print(f"FAIL  {name}" + (f" :: {detail}" if detail else ""))
        return ok

    def info(self, text: str) -> None:
        print(f"INFO  {text}")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Run staging smoke checks for the VlBΞ performance branch.")
    p.add_argument("--base-url", default=os.environ.get("STAGING_BASE_URL", ""), help="Staging backend URL (e.g. https://staging.example.com). Without /api.")
    p.add_argument("--mongo-url", default=os.environ.get("MONGO_URL", ""), help="Staging MongoDB connection URL.")
    p.add_argument("--db-name", default=os.environ.get("DB_NAME", ""), help="Staging MongoDB database name.")
    p.add_argument("--admin-email", default=os.environ.get("ADMIN_EMAIL", ""), help="Admin account email (or pass --admin-token).")
    p.add_argument("--admin-password", default=os.environ.get("ADMIN_PASSWORD", ""), help="Admin account password (prefer env var over CLI).")
    p.add_argument("--admin-token", default=os.environ.get("STAGING_ADMIN_TOKEN", ""), help="Existing admin bearer token (alternative to admin login).")
    p.add_argument("--timeout", type=float, default=60.0, help="HTTP timeout in seconds (default 60).")
    p.add_argument("--video-mb", type=int, default=10, help="Size of the test video in MB (1-150, default 10).")
    p.add_argument("--skip-oversize", action="store_true", help="Skip the 413 oversize image upload check.")
    p.add_argument("--wait-samples", type=float, default=0.0, help="Seconds to wait for a new perf_samples document (e.g. 70). 0 skips it.")
    p.add_argument("--keep-data", action="store_true", help="Do not delete the test users, file rows and post created in MongoDB.")
    return p


def video_bytes(size: int) -> bytes:
    pattern = bytes(range(256))
    return (pattern * (size // len(pattern) + 1))[:size]


def body_json(resp) -> Optional[dict]:
    try:
        data = resp.json()
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def main() -> int:
    args = build_parser().parse_args()
    smoke = Smoke()
    base = (args.base_url or "").strip().rstrip("/")
    if base.endswith("/api"):
        base = base[:-4]
    mongo_url = (args.mongo_url or "").strip()
    db_name = (args.db_name or "").strip()
    problems = []
    if not base.startswith(("http://", "https://")):
        problems.append("--base-url / STAGING_BASE_URL must start with http:// or https://")
    if not mongo_url.startswith(("mongodb://", "mongodb+srv://")):
        problems.append("--mongo-url / MONGO_URL must start with mongodb:// or mongodb+srv://")
    if not db_name:
        problems.append("--db-name / DB_NAME is required")
    if not args.admin_token and not (args.admin_email and args.admin_password):
        problems.append("provide --admin-email and --admin-password (or ADMIN_EMAIL/ADMIN_PASSWORD), or --admin-token")
    if not 1 <= args.video_mb <= 150:
        problems.append("--video-mb must be between 1 and 150")
    if problems:
        for msg in problems:
            print(f"FAIL  configuration: {msg}")
        return 2

    timeout = max(1.0, float(args.timeout))

    def api_request(method: str, path: str, *, token: Optional[str] = None, **kwargs):
        headers = dict(kwargs.pop("headers", {}))
        if token:
            headers["Authorization"] = f"Bearer {token}"
        kwargs.setdefault("timeout", timeout)
        try:
            return requests.request(method, f"{base}/api{path}", headers=headers, **kwargs)
        except requests.RequestException as exc:
            raise SmokeError(f"{method} /api{path} failed ({type(exc).__name__})") from None

    def auth(token: str, extra: Optional[dict] = None) -> dict:
        return {"Authorization": f"Bearer {token}", **(extra or {})}

    def upload_file(name: str, data: bytes, ctype: str, token: Optional[str] = None):
        return api_request("POST", "/upload", token=token, files={"file": (name, data, ctype)})

    def uploaded_path(resp) -> str:
        return ((body_json(resp) or {}).get("path") or "") if resp.status_code == 200 else ""

    created_users: list[str] = []
    created_files: list[str] = []
    created_posts: list[str] = []
    sensitive: list[str] = []
    db = None
    exit_code = 1

    try:
        smoke.info(f"target: {base}")
        smoke.info(f"database: {db_name}")
        try:
            client = pymongo.MongoClient(mongo_url, serverSelectionTimeoutMS=8000)
            db = client[db_name]
            client.admin.command("ping")
        except pymongo.errors.PyMongoError as exc:
            raise SmokeError(f"MongoDB connection failed ({type(exc).__name__})") from None

        # ---------------- 1. Startup / health ----------------
        smoke.section("Startup and health")
        started = time.time()
        try:
            r = requests.get(f"{base}/health", headers={"Accept-Encoding": "gzip"}, timeout=timeout)
        except requests.RequestException as exc:
            raise SmokeError(f"GET /health failed ({type(exc).__name__})") from None
        health_body = body_json(r)
        smoke.check("GET /health returns 200 and status ok", r.status_code == 200 and health_body == {"status": "ok"}, f"status={r.status_code}")
        smoke.check("health is excluded from gzip and Server-Timing", "Server-Timing" not in r.headers and "Content-Encoding" not in r.headers,
                    f"server-timing={r.headers.get('Server-Timing')} encoding={r.headers.get('Content-Encoding')}")

        # ---------------- 2. Indexes ----------------
        smoke.section("MongoDB indexes")
        for col, required in INDEXES.items():
            try:
                infos = list(db[col].list_indexes())
            except pymongo.errors.PyMongoError as exc:
                smoke.check(f"indexes on {col}", False, type(exc).__name__)
                continue
            by_name = {ix.get("name"): ix for ix in infos}
            missing = [n for n in required if n not in by_name]
            bad = [f"missing={missing}"] if missing else []
            bad += [f"{n} is not unique" for n in UNIQUE_INDEXES.get(col, []) if n in by_name and not by_name[n].get("unique")]
            if col == "perf_samples" and "ttl" in by_name and by_name["ttl"].get("expireAfterSeconds") != 604800:
                bad.append(f"ttl expireAfterSeconds={by_name['ttl'].get('expireAfterSeconds')} (want 604800)")
            smoke.check(f"indexes on {col}: {', '.join(required)}", not bad, "; ".join(bad))
        try:
            order_ix = [ix for ix in db.orders.list_indexes() if list(ix.get("key", {}).items()) == [("order_id", 1)]]
            smoke.check("orders.order_id index preserved and unique", bool(order_ix) and any(ix.get("unique") for ix in order_ix),
                        f"names={[ix.get('name') for ix in order_ix]}")
        except pymongo.errors.PyMongoError as exc:
            smoke.check("orders.order_id index preserved and unique", False, type(exc).__name__)

        # ---------------- 3. Admin session and test users ----------------
        smoke.section("Admin login and test users")
        admin_token = args.admin_token.strip()
        if admin_token:
            sensitive.append(admin_token)
            smoke.info("using provided admin token")
        else:
            sensitive.extend([args.admin_email.strip().lower(), args.admin_password])
            r = api_request("POST", "/auth/login", json={"email": args.admin_email.strip(), "password": args.admin_password})
            d = body_json(r) if r.status_code == 200 else None
            admin_token = (d or {}).get("token") or ""
            if not admin_token or ((d or {}).get("user") or {}).get("role") != "admin":
                smoke.check("admin login", False, f"status={r.status_code}" + (" (not an admin account)" if r.status_code == 200 else ""))
                return 2
            sensitive.append(admin_token)
            smoke.check("admin login", True)

        def register(label: str) -> dict:
            email = f"staging_smoke_{label}_{uuid.uuid4().hex[:10]}@example.com"
            password = f"Smoke!{uuid.uuid4().hex[:16]}"
            r = api_request("POST", "/auth/register", json={
                "email": email, "password": password, "name": f"Staging Smoke {label}", "birthdate": "1996-05-20",
            })
            d = body_json(r) if r.status_code == 200 else None
            try:
                uid, token = d["user"]["user_id"], d["token"]
            except (TypeError, KeyError):
                raise SmokeError(f"registering smoke user {label} failed (status={r.status_code})") from None
            created_users.append(uid)
            sensitive.extend([email, password, token])
            return {"user_id": uid, "token": token}

        user_a = register("a")
        user_b = register("b")
        now = datetime.now(timezone.utc)

        # ---------------- 4. Admin overview access before traffic ----------------
        smoke.section("Admin overview access")
        r = api_request("GET", "/admin/perf/overview")
        smoke.check("overview without auth -> 401", r.status_code == 401, f"status={r.status_code}")
        r = api_request("GET", "/admin/perf/overview", token=user_a["token"])
        smoke.check("overview as normal user -> 403", r.status_code == 403, f"status={r.status_code}")
        r = api_request("GET", "/admin/perf/overview", token=admin_token)
        if not smoke.check("overview as admin -> 200", r.status_code == 200, f"status={r.status_code}"):
            raise SmokeError("cannot read admin overview payload; stopping dependent checks")
        overview_before = body_json(r)
        if overview_before is None:
            raise SmokeError("admin overview did not return JSON")
        missing = [k for k in OVERVIEW_KEYS if k not in overview_before]
        smoke.check("overview has all required fields", not missing, f"missing={missing}")
        mode = overview_before.get("mode")
        smoke.check("overview mode is valid", mode in MODES, f"mode={mode}")
        thresholds = overview_before.get("mode_thresholds") or {}
        smoke.check("overview mode thresholds",
                    thresholds.get("normal_below_pct") == 60 and thresholds.get("optimize_from_pct") == 60
                    and thresholds.get("constrained_from_pct") == 75 and thresholds.get("protect_from_pct") == 85
                    and thresholds.get("hysteresis_pct") == 5 and thresholds.get("up_hold_sec") == 20
                    and thresholds.get("down_hold_sec") == 60 and thresholds.get("cooldown_sec") == 60,
                    str({k: thresholds.get(k) for k in ("normal_below_pct", "optimize_from_pct", "constrained_from_pct", "protect_from_pct", "hysteresis_pct")}))
        req_before = overview_before.get("requests") or {}
        smoke.check("overview request metrics present", all(k in req_before for k in REQUEST_KEYS), f"keys={sorted(req_before)}")
        mem = overview_before.get("memory") or {}
        cpu = overview_before.get("cpu") or {}
        smoke.check("overview CPU and memory sampled",
                    isinstance(mem.get("percent"), (int, float)) and isinstance(mem.get("rss_mb"), (int, float)) and mem.get("rss_mb", 0) > 0
                    and isinstance(mem.get("peak_percent"), (int, float)) and isinstance(cpu.get("process_pct"), (int, float))
                    and cpu.get("cpus") is not None,
                    f"memory={ {k: mem.get(k) for k in ('percent', 'rss_mb', 'source')} } cpu={ {k: cpu.get(k) for k in ('process_pct', 'cpus')} }")
        diags = overview_before.get("diagnostics")
        smoke.check("overview diagnostics present", isinstance(diags, list) and len(diags) > 0
                    and all(isinstance(d, dict) and {"severity", "code", "message", "action"} <= set(d) for d in diags),
                    f"count={len(diags) if isinstance(diags, list) else 'invalid'}")
        dbm = overview_before.get("database") or {}
        smoke.check("overview database metrics", isinstance(dbm, dict) and "pool" in dbm and "available" in dbm
                    and (overview_before.get("db_ping_ms") is not None if dbm.get("available") else True),
                    f"available={dbm.get('available')} ping_ms={overview_before.get('db_ping_ms')}")
        svc = overview_before.get("resources_by_service") or {}
        smoke.check("overview service resource rows", all(k in svc for k in ("backend_api", "media_cache", "wallpaper_cache", "database", "livekit")),
                    f"keys={sorted(svc)}")
        bg = overview_before.get("background") or {}
        smoke.check("overview background counters", all(k in bg for k in ("active", "started", "finished", "failed", "dead_letters")), f"keys={sorted(bg)}")
        leak = overview_before.get("leak_indicator") or {}
        smoke.check("overview leak indicator", isinstance(leak, dict) and "status" in leak, str(leak.get("status")))
        ws = overview_before.get("websockets") or {}
        smoke.check("overview websocket section", "connections" in ws, f"connections={ws.get('connections')}")
        count_before = int(req_before.get("count") or 0)

        # ---------------- 5. Uploads ----------------
        smoke.section("Uploads")
        r = upload_file("smoke.png", PNG_1X1, "image/png")
        smoke.check("upload without auth -> 401", r.status_code == 401, f"status={r.status_code}")
        r = upload_file("smoke.html", b"<html></html>", "text/html", user_a["token"])
        smoke.check("upload unsupported type -> 415", r.status_code == 415, f"status={r.status_code}")
        if not args.skip_oversize:
            oversize = b"\x89PNG\r\n\x1a\n" + b"\0" * (15 * 1024 * 1024)
            r = upload_file("too-big.png", oversize, "image/png", user_a["token"])
            smoke.check("upload oversize image -> 413", r.status_code == 413, f"status={r.status_code}")
        else:
            smoke.info("oversize upload check skipped (--skip-oversize)")

        r = upload_file("smoke.png", PNG_1X1, "image/png", user_a["token"])
        image_path = uploaded_path(r)
        if image_path:
            created_files.append(image_path)
        smoke.check("small image upload -> 200", r.status_code == 200 and bool(image_path), f"status={r.status_code}")
        row = db.files.find_one({"storage_path": image_path, "owner_id": user_a["user_id"], "is_deleted": False}, {"_id": 1}) if image_path else None
        smoke.check("small image has files row", row is not None, "" if image_path else "upload failed")

        video = video_bytes(args.video_mb * 1024 * 1024)
        r = upload_file("smoke.mp4", video, "video/mp4", user_a["token"])
        video_path = uploaded_path(r)
        if video_path:
            created_files.append(video_path)
        smoke.check(f"{args.video_mb} MB video upload -> 200", r.status_code == 200 and bool(video_path), f"status={r.status_code}")
        if not video_path:
            raise SmokeError("video upload failed; cannot run ranged download checks")
        row = db.files.find_one({"storage_path": video_path, "owner_id": user_a["user_id"], "is_deleted": False}, {"_id": 1})
        smoke.check("video has files row", row is not None)

        # ---------------- 6. Media downloads and ranges ----------------
        smoke.section("Media downloads and ranges")
        r = api_request("GET", f"/files/{video_path}")
        smoke.check("media download without auth -> 401", r.status_code == 401, f"status={r.status_code}")
        r = api_request("GET", f"/files/{video_path}", token=user_a["token"])
        smoke.check("full video download byte-exact", r.status_code == 200 and r.content == video,
                    f"status={r.status_code} len={len(r.content)} want={len(video)}")
        h = {k.lower(): v for k, v in r.headers.items()}
        smoke.check("media headers and security headers",
                    h.get("accept-ranges") == "bytes" and h.get("x-content-type-options") == "nosniff"
                    and "sandbox" in h.get("content-security-policy", "") and h.get("content-type", "").startswith("video/mp4"),
                    str({k: h.get(k) for k in ("accept-ranges", "x-content-type-options", "content-security-policy", "content-type")}))
        smoke.check("media download excluded from Server-Timing", "server-timing" not in h, h.get("server-timing", "present"))

        r = api_request("GET", "/auth/media-token", token=user_a["token"])
        media_token = ((body_json(r) or {}).get("token") or "") if r.status_code == 200 else ""
        if media_token:
            sensitive.append(media_token)
        smoke.check("media token issued", r.status_code == 200 and bool(media_token), f"status={r.status_code}")
        if media_token:
            r = api_request("GET", f"/files/{video_path}", params={"token": media_token})
            smoke.check("media-token download byte-exact", r.status_code == 200 and r.content == video,
                        f"status={r.status_code} len={len(r.content)}")

        size = len(video)
        ranges = [
            ("bytes=0-99", 0, 99),
            ("bytes=100-199", 100, 199),
            (f"bytes={max(0, size - 512)}-", max(0, size - 512), size - 1),
            ("bytes=-64", size - 64, size - 1),
        ]
        for header, start, end in ranges:
            r = api_request("GET", f"/files/{video_path}", token=user_a["token"], headers={"Range": header})
            ok = (r.status_code == 206 and r.content == video[start:end + 1]
                  and r.headers.get("Content-Range") == f"bytes {start}-{end}/{size}"
                  and r.headers.get("Content-Length") == str(end - start + 1))
            smoke.check(f"range {header} -> exact 206", ok,
                        f"status={r.status_code} cr={r.headers.get('Content-Range')} cl={r.headers.get('Content-Length')} len={len(r.content)}")
        r = api_request("GET", f"/files/{video_path}", token=user_a["token"], headers={"Range": "bytes=999999999-"})
        smoke.check("invalid range -> 416 with total", r.status_code == 416 and r.headers.get("Content-Range") == f"bytes */{size}",
                    f"status={r.status_code} cr={r.headers.get('Content-Range')}")

        if image_path:
            r = api_request("GET", f"/files/{image_path}", token=user_a["token"])
            smoke.check("small image download byte-exact", r.status_code == 200 and r.content == PNG_1X1, f"status={r.status_code}")
            r = api_request("GET", f"/files/{image_path}", token=user_a["token"])
            smoke.check("small image second download from cache path", r.status_code == 200 and r.content == PNG_1X1, f"status={r.status_code}")

            post_id = f"post_smoke_{uuid.uuid4().hex[:12]}"
            db.posts.insert_one({"post_id": post_id, "user_id": user_a["user_id"], "image": image_path,
                                 "caption": "staging smoke temporary post", "likes": [], "created_at": now})
            created_posts.append(post_id)
            db.users.update_one({"user_id": user_a["user_id"]}, {"$set": {"is_private": True}})
            try:
                r = api_request("GET", f"/files/{image_path}", token=user_b["token"])
                smoke.check("private post media hidden from other user -> 404", r.status_code == 404, f"status={r.status_code}")
                r = api_request("GET", f"/files/{image_path}", token=user_a["token"])
                smoke.check("private post media visible to owner -> 200", r.status_code == 200 and r.content == PNG_1X1, f"status={r.status_code}")
                r = api_request("GET", f"/files/{image_path}", token=admin_token)
                smoke.check("private post media visible to admin -> 200", r.status_code == 200 and r.content == PNG_1X1, f"status={r.status_code}")
            finally:
                db.users.update_one({"user_id": user_a["user_id"]}, {"$set": {"is_private": False}})

            db.files.update_one({"storage_path": image_path}, {"$set": {"is_deleted": True}})
            r = api_request("GET", f"/files/{image_path}", token=user_a["token"])
            smoke.check("soft-deleted file -> 404", r.status_code == 404, f"status={r.status_code}")

        # ---------------- 7. Admin overview after traffic ----------------
        smoke.section("Admin overview content, gzip and concurrency")
        r = api_request("GET", "/admin/perf/overview", token=admin_token)
        if not smoke.check("overview available after traffic", r.status_code == 200, f"status={r.status_code}"):
            raise SmokeError("overview failed after traffic")
        overview_after = body_json(r)
        if overview_after is None:
            raise SmokeError("overview after traffic did not return JSON")
        req_after = overview_after.get("requests") or {}
        count_after = int(req_after.get("count") or 0)
        smoke.check("API request counter increased (media excluded)", count_after >= count_before + 3,
                    f"before={count_before} after={count_after}")
        routes = req_after.get("top_routes") or []
        smoke.check("top routes include /api/upload with normalized labels",
                    isinstance(routes, list) and any(isinstance(x, dict) and x.get("path") == "/api/upload" for x in routes),
                    f"routes={[x.get('path') for x in routes[:6] if isinstance(x, dict)]}")
        media_cache = (overview_after.get("cache") or {}).get("media") or {}
        smoke.check("media cache stats recorded", int(media_cache.get("entries") or 0) >= 1 and int(media_cache.get("hits") or 0) >= 1
                    and int(media_cache.get("max_bytes") or 0) > 0,
                    f"entries={media_cache.get('entries')} hits={media_cache.get('hits')} max_bytes={media_cache.get('max_bytes')}")
        wall_cache = (overview_after.get("cache") or {}).get("wallpapers") or {}
        smoke.check("wallpaper cache bounded", int(wall_cache.get("max_bytes") or 0) > 0 and "entries" in wall_cache,
                    f"max_bytes={wall_cache.get('max_bytes')}")

        h = {k.lower(): v for k, v in r.headers.items()}
        smoke.check("overview Server-Timing header", "dur=" in h.get("server-timing", ""), h.get("server-timing", "missing"))
        response_text = json.dumps(overview_after)
        leaked = [s for s in sensitive if s and s in response_text]
        smoke.check("overview contains no tokens, passwords or test emails",
                    not leaked and "password_hash" not in response_text, f"leaked_fields={len(leaked)}")

        r = api_request("GET", "/admin/perf/overview", token=admin_token, headers={"Accept-Encoding": "gzip"}, stream=True)
        try:
            raw = r.raw.read(decode_content=False)
        finally:
            r.close()
        gz_ok = r.status_code == 200 and r.headers.get("Content-Encoding") == "gzip"
        gz_valid = False
        if gz_ok:
            try:
                gz_valid = json.loads(gzip.decompress(raw)).get("mode") in MODES
            except (OSError, ValueError, EOFError, AttributeError):
                gz_valid = False
        smoke.check("overview gzip JSON", gz_ok and gz_valid,
                    f"status={r.status_code} encoding={r.headers.get('Content-Encoding')} compressed={len(raw)}")

        def poll_once(_):
            try:
                return requests.get(f"{base}/api/admin/perf/overview", headers=auth(admin_token), timeout=timeout).status_code
            except requests.RequestException:
                return 0

        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            codes = list(pool.map(poll_once, range(8)))
        smoke.check("8 concurrent overview polls -> all 200", codes == [200] * 8, f"codes={codes}")

        if args.wait_samples > 0:
            deadline = time.time() + args.wait_samples
            found = None
            while time.time() < deadline:
                found = db.perf_samples.find_one({"created_at": {"$gte": started}}, {"_id": 1})
                if found:
                    break
                time.sleep(2)
            smoke.check("perf monitor persisted a perf_samples document", found is not None, f"waited {args.wait_samples}s")
        else:
            smoke.info("perf_samples wait skipped (use --wait-samples 70 to check the 60s monitor)")

        exit_code = 0 if smoke.failed == 0 else 1
    except SmokeError as exc:
        smoke.check("smoke run completed", False, str(exc))
    except Exception as exc:  # unexpected bug or DB/HTTP edge; never print request headers/tokens
        smoke.check("smoke run completed", False, f"unexpected {type(exc).__name__}")
    finally:
        if db is not None:
            if args.keep_data:
                if created_users or created_files:
                    smoke.info(f"kept test data: users={len(created_users)} files={len(created_files)} posts={len(created_posts)}")
            else:
                try:
                    removed = 0
                    if created_posts:
                        removed += db.posts.delete_many({"post_id": {"$in": created_posts}}).deleted_count
                    if created_files:
                        removed += db.files.delete_many({"storage_path": {"$in": created_files}}).deleted_count
                    if created_users:
                        removed += db.users.delete_many({"user_id": {"$in": created_users}}).deleted_count
                    if created_posts or created_files or created_users:
                        smoke.info(f"cleanup removed {removed} temporary MongoDB document(s)")
                    if created_files:
                        smoke.info(f"note: {len(created_files)} uploaded object(s) remain in object storage (no delete API)")
                except pymongo.errors.PyMongoError as exc:
                    smoke.check("cleanup temporary MongoDB data", False, type(exc).__name__)
                    exit_code = 1
        print(f"\nRESULT: {smoke.passed} passed, {smoke.failed} failed")
        if smoke.failures:
            print("FAILED: " + "; ".join(smoke.failures))
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
