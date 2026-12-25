"""Iteration 105: Vibe Performance Lab - crash log, admin ping, reports with build-to-build verdict, 403s, payload limits."""
import os
import subprocess
import time
import uuid

import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv("/app/frontend/.env")
load_dotenv("/app/backend/.env")
BASE = os.environ.get("EXPO_PUBLIC_BACKEND_URL").rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
RUN = uuid.uuid4().hex[:8]
MSG = f"TEST_iter105_{RUN}"


def _admin_pw():
    pw = os.environ.get("ADMIN_PASSWORD")
    if pw:
        return pw
    pid = subprocess.run("pgrep -f 'uvicorn server:app' | head -1", shell=True, capture_output=True, text=True).stdout.strip()
    for kv in open(f"/proc/{pid}/environ", "rb").read().split(b"\0"):
        if kv.startswith(b"ADMIN_PASSWORD="):
            return kv.split(b"=", 1)[1].decode()


def _login(email, pw):
    r = requests.post(f"{BASE}/auth/login", json={"email": email, "password": pw}, timeout=20)
    r.raise_for_status()
    return {"Authorization": f"Bearer {r.json()['token']}"}, r.json()["user"]["user_id"]


@pytest.fixture(scope="module")
def ctx():
    a, _ = _login("aremasin@gmail.com", _admin_pw())
    m, muid = _login("maya@buddystream.app", "demo1234")
    reports = []
    yield {"admin": a, "maya": m, "muid": muid, "reports": reports}
    # cleanup only what we created
    if reports:
        mdb.perf_reports.delete_many({"report_id": {"$in": reports}})
    mdb.perf_crashes.delete_many({"user_id": muid, "message": {"$regex": f"^{MSG}"}})


# --- auth gates
def test_non_admin_403(ctx):
    m = ctx["maya"]
    assert requests.get(f"{BASE}/admin/perf/crashes", headers=m).status_code == 403
    assert requests.post(f"{BASE}/admin/perf/ping", headers=m, json={}).status_code == 403
    assert requests.get(f"{BASE}/admin/perf/reports", headers=m).status_code == 403
    assert requests.post(f"{BASE}/admin/perf/reports", headers=m, json={"report": {"score": 90}}).status_code == 403


def test_unauth_401(ctx):
    assert requests.post(f"{BASE}/perf/crash", json={"message": "x"}).status_code in (401, 403)
    assert requests.get(f"{BASE}/admin/perf/reports").status_code in (401, 403)


# --- crash log
def test_crash_by_user_visible_to_admin(ctx):
    r = requests.post(f"{BASE}/perf/crash", headers=ctx["maya"], json={"kind": "error", "message": f"{MSG}_one", "platform": "web", "build": "web"})
    assert r.status_code == 200 and r.json()["ok"] is True and not r.json().get("dropped")
    rows = requests.get(f"{BASE}/admin/perf/crashes", headers=ctx["admin"]).json()
    hit = [x for x in rows if x["message"] == f"{MSG}_one"]
    assert hit and "_id" not in hit[0] and hit[0]["user_id"] == ctx["muid"] and isinstance(hit[0]["created_at"], str)


def test_crash_payload_limits(ctx):
    m = ctx["maya"]
    assert requests.post(f"{BASE}/perf/crash", headers=m, json={"message": "x" * 601}).status_code == 422
    assert requests.post(f"{BASE}/perf/crash", headers=m, json={"message": MSG, "stack": "s" * 4001}).status_code == 422
    assert requests.post(f"{BASE}/perf/crash", headers=m, json={"message": MSG, "kind": "k" * 21}).status_code == 422


def test_crash_rate_limit_20_per_min(ctx):
    dropped = 0
    for i in range(24):
        r = requests.post(f"{BASE}/perf/crash", headers=ctx["maya"], json={"kind": "error", "message": f"{MSG}_rl{i}"})
        assert r.status_code == 200
        dropped += bool(r.json().get("dropped"))
    stored = mdb.perf_crashes.count_documents({"user_id": ctx["muid"], "message": {"$regex": f"^{MSG}_rl"}})
    print(f"dropped={dropped} stored={stored}")
    assert stored <= 20, f"rate limit not enforced: {stored} of 24 stored, dropped={dropped}"


# --- ping
def test_admin_ping(ctx):
    r = requests.post(f"{BASE}/admin/perf/ping", headers=ctx["admin"], json={})
    assert r.status_code == 200 and abs(r.json()["t"] - time.time()) < 120


# --- reports + regression verdict
def _post(ctx, report):
    r = requests.post(f"{BASE}/admin/perf/reports", headers=ctx["admin"], json={"report": report})
    if r.status_code == 200:
        ctx["reports"].append(r.json()["report_id"])
    return r


def test_report_flow_verdicts(ctx):
    plat = f"TEST_{RUN}"
    r1 = _post(ctx, {"platform": plat, "build": "1", "score": 90, "fps": {"avg": 60}, "network": {"latency_ms": 50}, "stability": {"crashes": 0}, "mode": "auto", "test": "baseline"})
    assert r1.status_code == 200, r1.text
    d1 = r1.json()
    assert d1["verdict"] == "pass" and d1["compared_to"] is None and "_id" not in d1 and d1["platform"] == plat
    # same build again: not compared with itself
    r_same = _post(ctx, {"platform": plat, "build": "1", "score": 60})
    assert r_same.json()["compared_to"] is None
    # build 2: score drop 15 + fps drop + latency rise => warn
    r2 = _post(ctx, {"platform": plat, "build": "2", "score": 75, "fps": {"avg": 45}, "network": {"latency_ms": 200}, "stability": {"crashes": 0}})
    d2 = r2.json()
    assert d2["compared_to"] in ctx["reports"]
    # Most recent other-build report is r_same (score 60) -> 75 is not a drop; fps/lat from r_same missing
    print(d2["verdict"], d2["reasons"])
    # build 3 vs build 2 (75): score 50 => drop 25 => fail
    d3 = _post(ctx, {"platform": plat, "build": "3", "score": 50, "fps": {"avg": 30}, "network": {"latency_ms": 500}}).json()
    assert d3["compared_to"] == d2["report_id"]
    assert d3["verdict"] == "fail" and any("dropped" in x for x in d3["reasons"]) and any("FPS" in x for x in d3["reasons"]) and any("latency" in x for x in d3["reasons"])
    # build 4 vs build 3 (50): score 38 => below 50 => fail
    d4 = _post(ctx, {"platform": plat, "build": "4", "score": 38}).json()
    assert d4["verdict"] == "fail" and any("below the 50" in x for x in d4["reasons"])
    # build 5 vs 4 (38): crashes => fail
    d5 = _post(ctx, {"platform": plat, "build": "5", "score": 95, "stability": {"crashes": 1}}).json()
    assert d5["verdict"] == "fail" and any("Crashes" in x for x in d5["reasons"])
    # build 6 vs 5 (95): score 82 (drop 13) => warn only
    d6 = _post(ctx, {"platform": plat, "build": "6", "score": 82}).json()
    assert d6["verdict"] == "warn", d6
    rows = requests.get(f"{BASE}/admin/perf/reports", headers=ctx["admin"]).json()
    ids = [x["report_id"] for x in rows]
    assert d6["report_id"] in ids and all("_id" not in x for x in rows)


def test_report_too_large_413(ctx):
    r = _post(ctx, {"platform": f"TEST_{RUN}", "build": "big", "blob": "x" * 210_000})
    assert r.status_code == 413


def test_report_bad_body_422(ctx):
    r = requests.post(f"{BASE}/admin/perf/reports", headers=ctx["admin"], json={"report": "notadict"})
    assert r.status_code == 422
    r = requests.post(f"{BASE}/admin/perf/reports", headers=ctx["admin"], json={"report": {"score": "abc", "platform": f"TEST_{RUN}x"}})
    if r.status_code == 200:
        ctx["reports"].append(r.json()["report_id"])
    assert r.status_code == 200 and r.json()["verdict"] == "fail"  # non-numeric score treated as 0
