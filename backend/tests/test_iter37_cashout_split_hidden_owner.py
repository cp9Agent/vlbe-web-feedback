# Iteration 37: hidden 90/10 cash-out split to the owner's diamonds, owner hidden from non-admins, iter36 fix checks
import io
import os
import time
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from PIL import Image
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
ADMIN = {"email": "aremasin@gmail.com", "password": "8643543188"}
OWNER_ID = "user_e1fb436ac3f2"
OWNER_HANDLE = "user_34ee88"
TP = "test1234"
SECRET_KEYS = ("diamonds_balance", "platform_diamonds")


def H(t):
    return {"Authorization": f"Bearer {t}"}


def jpeg(color):
    b = io.BytesIO()
    Image.new("RGB", (64, 64), color).save(b, "JPEG")
    return b.getvalue()


def register(name, bd="1990-01-01"):
    email = f"test_i37_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": TP, "name": name, "birthdate": bd})
    assert r.status_code == 200, r.text
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email, "username": d["user"]["username"]}


def walk(o, path=""):
    """Yield (path, key) for every secret key anywhere in a JSON payload."""
    if isinstance(o, dict):
        for k, v in o.items():
            if k in SECRET_KEYS:
                yield (path, k)
            yield from walk(v, f"{path}.{k}")
    elif isinstance(o, list):
        for i, v in enumerate(o):
            yield from walk(v, f"{path}[{i}]")


def mentions_owner(o):
    return OWNER_ID in str(o) or OWNER_HANDLE in str(o)


@pytest.fixture(scope="module")
def c():
    owner = db.users.find_one({"user_id": OWNER_ID}, {"_id": 0})
    assert owner and owner.get("role") == "admin", "owner account missing"
    snap = {k: owner.get(k) for k in ("diamonds_balance", "platform_diamonds", "last_seen")}
    had_pd = "platform_diamonds" in owner
    wsnap = db.admin_wallet.find_one({"_id": "platform"}) or {}
    tok = "TEST_owner_" + uuid.uuid4().hex
    db.user_sessions.insert_one({"session_token": tok, "user_id": OWNER_ID, "expires_at": datetime.now(timezone.utc) + timedelta(hours=1),
                                 "created_at": datetime.now(timezone.utc), "test": True})
    x = {"streamer": register("TEST_I37Streamer"), "viewer": register("TEST_I37Viewer"), "owner_tok": tok, "payouts": [], "owner_snap": snap}
    a = requests.post(f"{BASE}/auth/login", json=ADMIN)
    x["admin_tok"] = a.json().get("token") if a.status_code == 200 else None
    yield x
    # cleanup: only ids we created; restore owner + admin wallet exactly
    for pid in x["payouts"]:
        db.payouts.delete_one({"payout_id": pid})
        db.admin_ledger.delete_many({"payout_id": pid})
    db.transactions.delete_many({"type": "platform_fee", "user_id": OWNER_ID, "ref": {"$in": [x["streamer"]["id"], x.get("streamer2", {}).get("id", "-")]}})
    db.transactions.delete_many({"user_id": OWNER_ID, "ref": {"$in": x["payouts"]}})
    rest = {"diamonds_balance": snap["diamonds_balance"], "last_seen": snap["last_seen"]}
    if had_pd:
        rest["platform_diamonds"] = snap["platform_diamonds"]
    db.users.update_one({"user_id": OWNER_ID}, {"$set": rest, **({} if had_pd else {"$unset": {"platform_diamonds": ""}})})
    db.admin_wallet.update_one({"_id": "platform"}, {"$set": {"balance_usd": wsnap.get("balance_usd", 0), "lifetime_usd": wsnap.get("lifetime_usd", 0)}})
    db.user_sessions.delete_one({"session_token": tok})
    db.payout_locks.delete_many({"user_id": OWNER_ID})
    for k in ("streamer", "viewer", "streamer2"):
        if k in x:
            requests.delete(f"{BASE}/me", headers=H(x[k]["token"]))


def owner():
    return db.users.find_one({"user_id": OWNER_ID}, {"_id": 0, "diamonds_balance": 1, "platform_diamonds": 1})


# --- Cash-out split 90/10 ---
class TestCashoutSplit:
    def test_streamer_payout_split(self, c):
        s = c["streamer"]
        requests.get(f"{BASE}/wallet", headers=H(s["token"]))  # init wallet first (ensure_wallet would reset seeded diamonds)
        db.users.update_one({"user_id": s["id"]}, {"$set": {"diamonds_balance": 20000, "diamonds_earned": 20000}})
        before = owner()
        r = requests.post(f"{BASE}/wallet/payout", headers=H(s["token"]), json={"diamonds": 10000, "destination": "$TESTcash", "method": "manual"})
        assert r.status_code == 200, r.text
        d = r.json()
        c["payouts"].append(d["payout_id"])
        assert d["gross_usd"] == 50.0 and d["platform_fee_usd"] == 5.0 and d["usd"] == 45.0, d
        after = owner()
        assert after["diamonds_balance"] - (before.get("diamonds_balance") or 0) == 1000
        assert after["platform_diamonds"] - (before.get("platform_diamonds") or 0) == 1000
        tx = db.transactions.find_one({"type": "platform_fee", "user_id": OWNER_ID, "ref": s["id"]})
        assert tx and tx["amount"] == 1000
        w = requests.get(f"{BASE}/wallet", headers=H(s["token"])).json()
        assert w["diamonds_balance"] == 10000
        assert not mentions_owner(w), "streamer wallet leaks the owner"

    def test_odd_amount_rounding(self, c):
        s2 = register("TEST_I37Streamer2")
        c["streamer2"] = s2
        requests.get(f"{BASE}/wallet", headers=H(s2["token"]))
        db.users.update_one({"user_id": s2["id"]}, {"$set": {"diamonds_balance": 12345}})
        before = owner()
        r = requests.post(f"{BASE}/wallet/payout", headers=H(s2["token"]), json={"diamonds": 12345, "destination": "$TESTcash2", "method": "manual"})
        assert r.status_code == 200, r.text
        d = r.json()
        c["payouts"].append(d["payout_id"])
        assert d["gross_usd"] == 61.73 and d["platform_fee_usd"] == 6.17 and d["usd"] == 55.56, d
        assert owner()["diamonds_balance"] - (before.get("diamonds_balance") or 0) == round(12345 * 0.10)

    def test_owner_cashout_no_fee(self, c):
        db.users.update_one({"user_id": OWNER_ID}, {"$inc": {"diamonds_balance": 10000}})
        before = owner()
        r = requests.post(f"{BASE}/wallet/payout", headers=H(c["owner_tok"]), json={"diamonds": 10000, "destination": "$TESTowner", "method": "manual"})
        assert r.status_code == 200, r.text
        d = r.json()
        c["payouts"].append(d["payout_id"])
        assert d["platform_fee_usd"] == 0.0 and d["usd"] == 50.0, d
        after = owner()
        assert after["diamonds_balance"] == before["diamonds_balance"] - 10000
        assert after.get("platform_diamonds") == before.get("platform_diamonds")

    def test_rejected_payout_takes_back_owner_fee(self, c):
        if not c["admin_tok"]:
            pytest.skip("admin login failed")
        pid = c["payouts"][0]
        before = owner()
        r = requests.post(f"{BASE}/admin/payouts/{pid}/rejected", headers=H(c["admin_tok"]))
        assert r.status_code == 200, r.text
        w = requests.get(f"{BASE}/wallet", headers=H(c["streamer"]["token"])).json()
        assert w["diamonds_balance"] == 20000  # full refund to streamer
        after = owner()
        # streamer got all 10,000 back, so the owner's 1,000 fee diamonds should be taken back too
        assert after["diamonds_balance"] == before["diamonds_balance"] - 1000, f"owner kept fee after reject: {before} -> {after}"


# --- Owner hidden from non-admins ---
class TestOwnerHidden:
    def test_owner_profile_404(self, c):
        r = requests.get(f"{BASE}/users/{OWNER_ID}", headers=H(c["viewer"]["token"]))
        assert r.status_code == 404

    def test_secret_keys_never_exposed(self, c):
        v, s = c["viewer"], c["streamer"]
        tok = v["token"]
        urls = [f"/users/{s['id']}", f"/users/{s['id']}/top-supporters", f"/users/{s['id']}/posts", "/users", f"/users?q={OWNER_HANDLE}",
                "/users?q=user_", "/streams", "/feed", "/streamer/me", "/alerts", "/feedback/ideas", "/auth/me"]
        bad = []
        for u in urls:
            r = requests.get(BASE + u, headers=H(tok))
            if r.status_code != 200:
                continue
            j = r.json()
            leaks = [p for p in walk(j)]
            if leaks:
                bad.append((u, leaks[:3]))
            if mentions_owner(j):
                bad.append((u, "owner present"))
        assert not bad, bad

    def test_owner_not_in_search(self, c):
        r = requests.get(f"{BASE}/users", headers=H(c["viewer"]["token"]), params={"q": "34ee88"})
        assert r.status_code == 200
        assert not mentions_owner(r.json())

    def test_admin_wallet_forbidden_for_streamer(self, c):
        r = requests.get(f"{BASE}/admin/wallet", headers=H(c["streamer"]["token"]))
        assert r.status_code == 403


# --- Iteration 36 fixes ---
class TestIter36Fixes:
    def test_alerts_nine(self, c):
        r = requests.get(f"{BASE}/alerts", headers=H(c["viewer"]["token"]))
        assert r.status_code == 200
        j = r.json()
        items = j if isinstance(j, list) else (j.get("alerts") or j.get("items") or [])
        ids = {a.get("alert_id") or a.get("id") for a in items}
        for k in ("2026-06-clip-editor", "2026-06-name-colors", "2026-06-idea-voting"):
            assert k in ids, (k, ids)

    def test_name_colors_null_style_upper(self, c):
        v = c["viewer"]
        db.users.update_one({"user_id": v["id"]}, {"$set": {"style": None}})
        r = requests.put(f"{BASE}/me/name-colors", headers=H(v["token"]), json={"name_color": "#00ff00", "handle_color": "#a1b2c3"})
        assert r.status_code == 200, r.text
        st = db.users.find_one({"user_id": v["id"]})["style"]
        assert st["name_color"] == "#00FF00" and st["handle_color"] == "#A1B2C3"

    def test_clip_frames_rate_and_kicked_post_and_end(self, c):
        host, v = c["streamer"], c["viewer"]
        r = requests.post(f"{BASE}/streams", headers=H(host["token"]), json={"title": "TEST i37 live"})
        assert r.status_code == 200, r.text
        sid = r.json()["stream_id"]
        c["sid"] = sid
        try:
            requests.post(f"{BASE}/streams/{sid}/frame", headers=H(host["token"]), files={"file": ("f.jpg", io.BytesIO(jpeg("red")), "image/jpeg")})
            requests.get(f"{BASE}/streams/{sid}", headers=H(v["token"]))
            r = requests.post(f"{BASE}/streams/{sid}/clip", headers=H(v["token"]))
            assert r.status_code == 200, r.text
            job = r.json()["job_id"]
            t0 = time.time()
            i = 0
            while time.time() - t0 < 10:
                requests.post(f"{BASE}/streams/{sid}/frame", headers=H(host["token"]),
                              files={"file": ("f.jpg", io.BytesIO(jpeg((i * 20 % 255, 50, 90))), "image/jpeg")})
                i += 1
                time.sleep(0.5)
            r = requests.post(f"{BASE}/streams/{sid}/clip/stop", headers=H(v["token"]))
            assert r.status_code == 200, r.text
            ts = time.time()
            d = None
            for _ in range(20):
                d = requests.get(f"{BASE}/streams/{sid}/clip/{job}", headers=H(v["token"])).json()
                if d.get("status") == "ready":
                    break
                time.sleep(0.5)
            ready_in = time.time() - ts
            n = len(d.get("frames", []))
            print(f"frames={n} for ~10s, ready_in={ready_in:.1f}s")
            assert d["status"] == "ready"
            assert 7 <= n <= 12, n
            assert ready_in <= 3.5, ready_in
            # kick the viewer, then try to post -> 403
            k = requests.post(f"{BASE}/streams/{sid}/kick", headers=H(host["token"]), json={"user_id": v["id"]})
            print("kick:", k.status_code, k.text[:120])
            r = requests.post(f"{BASE}/streams/{sid}/clip/{job}/post", headers=H(v["token"]), json={"start": 0, "end": n - 1})
            assert r.status_code == 403, r.text
        finally:
            pass

    def test_stop_after_live_ended_returns_job(self, c):
        host = c["streamer"]
        v2 = register("TEST_I37Viewer2")
        try:
            r = requests.post(f"{BASE}/streams", headers=H(host["token"]), json={"title": "TEST i37 live2"})
            sid = r.json()["stream_id"] if r.status_code == 200 else c["sid"]
            requests.post(f"{BASE}/streams/{sid}/frame", headers=H(host["token"]), files={"file": ("f.jpg", io.BytesIO(jpeg("blue")), "image/jpeg")})
            requests.get(f"{BASE}/streams/{sid}", headers=H(v2["token"]))
            r = requests.post(f"{BASE}/streams/{sid}/clip", headers=H(v2["token"]))
            assert r.status_code == 200, r.text
            job = r.json()["job_id"]
            for i in range(3):
                requests.post(f"{BASE}/streams/{sid}/frame", headers=H(host["token"]), files={"file": ("f.jpg", io.BytesIO(jpeg((i * 60, 9, 9))), "image/jpeg")})
                time.sleep(1)
            e = requests.post(f"{BASE}/streams/{sid}/end", headers=H(host["token"]), json={})
            print("end:", e.status_code, e.text[:100])
            for _ in range(20):  # wait until the job finished on its own (live ended)
                if requests.get(f"{BASE}/streams/{sid}/clip/{job}", headers=H(v2["token"])).json().get("status") == "ready":
                    break
                time.sleep(0.5)
            r = requests.post(f"{BASE}/streams/{sid}/clip/stop", headers=H(v2["token"]))
            assert r.status_code == 200, r.text
            assert r.json().get("stopped") is True and r.json().get("job_id") == job, r.json()
        finally:
            requests.delete(f"{BASE}/me", headers=H(v2["token"]))
