# Iteration 30: gift sounds, clip stop, media tokens, privacy switches, signout-all, export, delete, PII hiding, login lockout, iter29 regressions
import io
import os
import time
import uuid
import wave

import pytest
import requests
from PIL import Image
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
SOUNDS = "/app/frontend/assets/sounds"
GIFTS = ["rose", "heart", "fire", "balloons", "star", "diamond", "music", "rocket", "trophy", "supercar", "yacht", "galaxy", "universe", "world"]
PII = ("email", "phone", "birthdate", "password_hash")


def H(t):
    return {"Authorization": f"Bearer {t}"}


def jpeg(color):
    b = io.BytesIO()
    Image.new("RGB", (64, 64), color).save(b, "JPEG")
    return b.getvalue()


def register(name, bd="1990-01-01"):
    email = f"test_i30_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": bd})
    assert r.status_code == 200, r.text
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email, "username": d["user"]["username"]}


def push(u, sid, color):
    return requests.post(f"{BASE}/streams/{sid}/frame", headers=H(u["token"]), files={"file": ("f.jpg", io.BytesIO(jpeg(color)), "image/jpeg")})


@pytest.fixture(scope="module")
def ctx():
    c = {"host": register("TEST_I30Host"), "viewer": register("TEST_I30Viewer")}
    r = requests.post(f"{BASE}/streams", headers=H(c["host"]["token"]), json={"title": "TEST i30 live"})
    assert r.status_code == 200, r.text
    c["sid"] = r.json()["stream_id"]
    yield c
    requests.post(f"{BASE}/streams/{c['sid']}/end", headers=H(c["host"]["token"]))
    for k in ("host", "viewer"):
        tok = c[k]["token"]
        if requests.get(f"{BASE}/auth/me", headers=H(tok)).status_code != 200:
            tok = requests.post(f"{BASE}/auth/login", json={"email": c[k]["email"], "password": "test1234"}).json().get("token")
        requests.delete(f"{BASE}/me", headers=H(tok))


# --- gift sounds ---
class TestGiftSounds:
    def test_all_14_wavs_valid(self):
        src = open("/app/frontend/src/giftSound.ts").read()
        for g in GIFTS:
            p = f"{SOUNDS}/g_{g}.wav"
            with wave.open(p) as w:
                dur = w.getnframes() / w.getframerate()
                assert 0.5 < dur <= 4.0, (g, dur)
            assert f'{g}: require("../assets/sounds/g_{g}.wav")' in src, g

    def test_gift_catalog_matches(self, ctx):
        r = requests.get(f"{BASE}/gifts/catalog", headers=H(ctx["viewer"]["token"]))
        assert r.status_code == 200
        ids = {g["id"] for g in r.json()} if isinstance(r.json(), list) else {g["id"] for g in r.json().get("gifts", [])}
        assert set(GIFTS) <= ids, ids


# --- clip stop ---
class TestClipStop:
    def test_stop_without_clip_404(self, ctx):
        r = requests.post(f"{BASE}/streams/{ctx['sid']}/clip/stop", headers=H(ctx["viewer"]["token"]))
        assert r.status_code == 404, r.text

    def test_start_stop_posts_short_clip(self, ctx):
        h, v, sid = ctx["host"], ctx["viewer"], ctx["sid"]
        assert push(h, sid, "red").status_code == 200
        r = requests.post(f"{BASE}/streams/{sid}/clip", headers=H(v["token"]))
        assert r.status_code == 200 and r.json().get("job_id", "").startswith("clip_"), r.text
        for col in ("green", "blue", "yellow"):
            time.sleep(1.1)
            assert push(h, sid, col).status_code == 200
        r = requests.post(f"{BASE}/streams/{sid}/clip/stop", headers=H(v["token"]))
        assert r.status_code == 200 and r.json() == {"stopped": True}, r.text
        assert requests.post(f"{BASE}/streams/{sid}/clip/stop", headers=H(v["token"])).status_code == 404
        jobs = list(db.clip_jobs.find({"stream_id": sid, "user_id": v["id"]}, {"_id": 0, "job_id": 1}))
        job = jobs[-1]["job_id"]
        for _ in range(10):  # iter36: viewer clips become a draft; viewer posts the chosen part
            time.sleep(1)
            d = requests.get(f"{BASE}/streams/{sid}/clip/{job}", headers=H(v["token"])).json()
            if d["status"] == "ready":
                break
        assert d["status"] == "ready" and d["frames"], d
        r = requests.post(f"{BASE}/streams/{sid}/clip/{job}/post", headers=H(v["token"]), json={"start": 0, "end": len(d["frames"]) - 1})
        assert r.status_code == 200, r.text
        posts = requests.get(f"{BASE}/users/{h['id']}/posts", headers=H(v["token"])).json()
        clips = [p for p in posts if (p.get("live") or {}).get("clip")]
        assert len(clips) == 1, posts
        n = len(clips[0]["live"]["frames"])
        print("stopped clip frames:", n)
        assert 1 <= n < 15
        ctx["clip_frames"] = clips[0]["live"]["frames"]

    def test_new_clip_after_done(self, ctx):
        v, sid = ctx["viewer"], ctx["sid"]
        time.sleep(1.5)
        r = requests.post(f"{BASE}/streams/{sid}/clip", headers=H(v["token"]))
        assert r.status_code == 200, r.text
        assert requests.post(f"{BASE}/streams/{sid}/clip/stop", headers=H(v["token"])).status_code == 200


# --- media tokens ---
class TestMediaTokens:
    def test_media_token_flow(self, ctx):
        v, h, sid = ctx["viewer"], ctx["host"], ctx["sid"]
        mt = requests.get(f"{BASE}/auth/media-token", headers=H(v["token"]))
        assert mt.status_code == 200 and mt.json()["expires_in"] == 7200
        mt = mt.json()["token"]
        ctx["mt"] = mt
        up = requests.post(f"{BASE}/upload", headers=H(v["token"]), files={"file": ("a.jpg", io.BytesIO(jpeg("red")), "image/jpeg")})
        assert up.status_code == 200, up.text
        path = up.json()["path"]
        assert requests.get(f"{BASE}/files/{path}", params={"token": mt}).status_code == 200
        assert requests.get(f"{BASE}/files/{path}", params={"token": v["token"]}).status_code == 401  # session JWT in URL rejected
        assert requests.get(f"{BASE}/files/{path}").status_code == 401
        assert requests.get(f"{BASE}/files/{path}", headers=H(v["token"])).status_code == 200  # header session OK
        assert requests.get(f"{BASE}/files/{path}", headers=H(mt)).status_code == 401  # media token as bearer -> resolve_token rejects
        # media token can't call normal API
        for ep in ("/auth/me", "/feed", "/me/export", "/auth/media-token"):
            assert requests.get(f"{BASE}{ep}", headers=H(mt)).status_code == 401, ep
        assert requests.post(f"{BASE}/me/signout-all", headers=H(mt)).status_code == 401
        # frames
        push(h, sid, "red")
        assert requests.get(f"{BASE}/streams/{sid}/frame", params={"token": mt}).status_code in (200, 204)
        assert requests.get(f"{BASE}/streams/{sid}/frame", params={"token": v["token"]}).status_code == 401
        r = requests.get(f"{BASE}/tts", params={"text": "hi", "token": v["token"]})
        assert r.status_code == 401, r.status_code
        r = requests.get(f"{BASE}/tts", params={"text": "hi", "token": mt})
        print("tts with media token:", r.status_code)
        assert r.status_code != 401

    def test_garbage_and_other_users_files(self, ctx):
        assert requests.get(f"{BASE}/files/x/y.jpg", params={"token": "garbage"}).status_code == 401


# --- privacy switches ---
class TestPrivacy:
    def test_me_privacy_defaults(self, ctx):
        p = requests.get(f"{BASE}/auth/me", headers=H(ctx["viewer"]["token"])).json()["privacy"]
        assert p == {"share_off": False, "ai": True, "voice": True, "alerts": True}

    def test_ai_off_blocks_ai(self, ctx):
        t = H(ctx["viewer"]["token"])
        r = requests.put(f"{BASE}/me/privacy", headers=t, json={"ai": False})
        assert r.status_code == 200 and r.json()["ai"] is False and r.json()["voice"] is True
        for ep, body in (("/ai/write", {"kind": "caption", "hint": "beach"}), ("/ai/image", {"prompt": "a cat"}), ("/ai/buddy", {"text": "hi"})):
            rr = requests.post(f"{BASE}{ep}", headers=t, json=body)
            assert rr.status_code == 403 and "off in your Privacy settings" in rr.json()["detail"], (ep, rr.text)
        assert requests.get(f"{BASE}/auth/me", headers=t).json()["privacy"]["ai"] is False

    def test_voice_off_blocks_stt_tts(self, ctx):
        t = H(ctx["viewer"]["token"])
        requests.put(f"{BASE}/me/privacy", headers=t, json={"ai": True, "voice": False})
        rr = requests.post(f"{BASE}/stt", headers=t, files={"file": ("r.webm", io.BytesIO(b"x" * 2000), "audio/webm")})
        assert rr.status_code == 403, rr.text
        rr = requests.get(f"{BASE}/tts", params={"text": "hi", "token": ctx["mt"]})
        assert rr.status_code == 403, rr.text

    def test_share_off_blocks_all(self, ctx):
        t = H(ctx["viewer"]["token"])
        r = requests.put(f"{BASE}/me/privacy", headers=t, json={"voice": True, "share_off": True})
        assert r.json()["share_off"] is True
        for ep, body in (("/ai/write", {"kind": "caption"}), ("/ai/buddy", {"text": "hi"})):
            assert requests.post(f"{BASE}{ep}", headers=t, json=body).status_code == 403
        assert requests.post(f"{BASE}/stt", headers=t, files={"file": ("r.webm", io.BytesIO(b"x" * 2000), "audio/webm")}).status_code == 403
        r = requests.put(f"{BASE}/me/privacy", headers=t, json={"share_off": False})
        assert r.json() == {"share_off": False, "ai": True, "voice": True, "alerts": True}

    def test_ai_on_works_after_reset(self, ctx):
        r = requests.post(f"{BASE}/ai/write", headers=H(ctx["viewer"]["token"]), json={"kind": "caption", "hint": "sunny beach"}, timeout=60)
        assert r.status_code == 200, r.text


# --- PII hidden from other users ---
class TestPII:
    def test_public_objects_no_pii(self, ctx):
        h, v = ctx["host"], ctx["viewer"]
        t = H(v["token"])
        requests.post(f"{BASE}/users/{h['id']}/follow", headers=t)
        blobs = [requests.get(f"{BASE}/users/{h['id']}", headers=t).text,
                 requests.get(f"{BASE}/users", params={"q": "TEST_I30Host"}, headers=t).text,
                 requests.get(f"{BASE}/users/{h['id']}/follows", params={"kind": "followers"}, headers=t).text,
                 requests.get(f"{BASE}/users/{v['id']}/follows", params={"kind": "following"}, headers=t).text,
                 requests.get(f"{BASE}/feed", headers=t).text,
                 requests.get(f"{BASE}/streams", headers=t).text,
                 requests.get(f"{BASE}/streams/{ctx['sid']}", headers=t).text,
                 requests.get(f"{BASE}/users/{h['id']}/posts", headers=t).text]
        for b in blobs:
            assert h["email"] not in b and "1990-01-01" not in b and "password_hash" not in b, b[:400]
            assert '"email"' not in b and '"birthdate"' not in b and '"phone"' not in b, b[:400]


# --- export ---
class TestExport:
    def test_export(self, ctx):
        r = requests.get(f"{BASE}/me/export", headers=H(ctx["viewer"]["token"]))
        assert r.status_code == 200, r.text
        d = r.json()
        for k in ("profile", "posts", "comments", "messages_sent", "messages_received", "following", "followers", "lives", "payouts", "wallet_history", "sounds", "uploaded_files"):
            assert k in d, k
        assert d["profile"]["user_id"] == ctx["viewer"]["id"] and d["profile"]["email"] == ctx["viewer"]["email"]
        assert "password_hash" not in r.text and "storage_path" not in r.text and "token_version" not in d["profile"]
        assert len(d["uploaded_files"]) >= 1 and len(d["following"]) >= 1


# --- signout-all + lockout + delete (throwaway users) ---
class TestAccountSecurity:
    def test_signout_all(self):
        u = register("TEST_I30Signout")
        mt = requests.get(f"{BASE}/auth/media-token", headers=H(u["token"])).json()["token"]
        assert requests.post(f"{BASE}/me/signout-all", headers=H(u["token"])).json() == {"ok": True}
        assert requests.get(f"{BASE}/auth/me", headers=H(u["token"])).status_code == 401
        r = requests.post(f"{BASE}/auth/login", json={"email": u["email"], "password": "test1234"})
        assert r.status_code == 200
        t2 = r.json()["token"]
        assert requests.get(f"{BASE}/auth/me", headers=H(t2)).status_code == 200
        # informational: is the old media token still valid after sign-out-all?
        up = requests.post(f"{BASE}/upload", headers=H(t2), files={"file": ("a.jpg", io.BytesIO(jpeg("blue")), "image/jpeg")}).json()["path"]
        print("OLD MEDIA TOKEN after signout-all:", requests.get(f"{BASE}/files/{up}", params={"token": mt}).status_code)
        assert requests.delete(f"{BASE}/me", headers=H(t2)).status_code == 200
        assert requests.get(f"{BASE}/auth/me", headers=H(t2)).status_code == 401
        assert requests.post(f"{BASE}/auth/login", json={"email": u["email"], "password": "test1234"}).status_code == 401

    def test_lockout(self):
        u = register("TEST_I30Lock")
        codes = [requests.post(f"{BASE}/auth/login", json={"email": u["email"], "password": "wrong!!"}).status_code for _ in range(5)]
        assert codes == [401] * 5, codes
        r = requests.post(f"{BASE}/auth/login", json={"email": u["email"], "password": "test1234"})
        assert r.status_code == 429 and "15 minutes" in r.json()["detail"], r.text
        r = requests.post(f"{BASE}/auth/login", json={"email": u["email"].upper(), "password": "test1234"})
        assert r.status_code == 429
        assert requests.delete(f"{BASE}/me", headers=H(u["token"])).status_code == 200
        db.login_attempts.delete_one({"email": u["email"]})


# --- iteration 29 regressions ---
class TestIter29Regressions:
    def test_guest_cancel_unknown_404(self, ctx):
        assert requests.post(f"{BASE}/streams/stream_nope123/guests/cancel", headers=H(ctx["viewer"]["token"])).status_code == 404

    def test_sound_upload_over_6mb_413(self, ctx):
        big = b"RIFF" + b"\0" * (6 * 1024 * 1024 + 10)
        r = requests.post(f"{BASE}/sounds/upload", headers=H(ctx["host"]["token"]), files={"file": ("big.wav", io.BytesIO(big), "audio/wav")}, data={"title": "TEST big"})
        assert r.status_code == 413, r.text

    def test_live_poll_has_gift_sounds(self, ctx):
        r = requests.get(f"{BASE}/streams/{ctx['sid']}/live", headers=H(ctx["viewer"]["token"]))
        assert r.status_code == 200, r.text
        assert "gift_sounds" in r.json()
