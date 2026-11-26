# Iteration 38: visible diamond counts, top-3 gifter trophies, Explore (VYBΞ/YouTube), owner earnings chart, fake-viewer/bot detection, 100% gift value
import os
import time
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
ADMIN = {"email": "aremasin@gmail.com", "password": "8643543188"}
OWNER_ID = "user_e1fb436ac3f2"
TP = "test1234"
CREATED_USERS, CREATED_STREAMS, OWNER_TX = [], [], []


def H(t, ip=None):
    h = {"Authorization": f"Bearer {t}"}
    if ip:
        h["X-Forwarded-For"] = ip
    return h


def register(name):
    email = f"test_i38_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": TP, "name": name, "birthdate": "1990-01-01"})
    assert r.status_code == 200, r.text
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    CREATED_USERS.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"]}


def go_live(u, title="TEST_i38 live"):
    r = requests.post(f"{BASE}/streams", headers=H(u["token"]), json={"title": title, "category": "Just Chatting"})
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    CREATED_STREAMS.append(sid)
    HOSTS[sid] = u["token"]
    return sid


HOSTS = {}


def wait_throttle(sid):
    """Wait out the 30s bot-check throttle while the host keeps the live alive (real hosts heartbeat)."""
    for _ in range(7):
        requests.post(f"{BASE}/streams/{sid}/heartbeat", headers=H(HOSTS[sid]), json={})
        time.sleep(5)


def watch(u, sid, ip):
    return requests.get(f"{BASE}/streams/{sid}/live", headers=H(u["token"], ip))


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for sid in CREATED_STREAMS:
        for col in ("stream_viewers", "stream_gifts", "stream_chat", "stream_sounds"):
            db[col].delete_many({"stream_id": sid})
        db.streams.delete_one({"stream_id": sid})
    for uid in CREATED_USERS:
        db.moderation_events.delete_many({"user_id": uid})
        db.user_sessions.delete_many({"user_id": uid})
        db.posts.delete_many({"user_id": uid})
        db.transactions.delete_many({"user_id": uid})
        db.users.delete_one({"user_id": uid})
    for tid in OWNER_TX:
        db.transactions.delete_one({"tx_id": tid})


@pytest.fixture(scope="module")
def owner_tok():
    tok = "TEST_owner_" + uuid.uuid4().hex
    db.user_sessions.insert_one({"session_token": tok, "user_id": OWNER_ID, "expires_at": datetime.now(timezone.utc) + timedelta(hours=1),
                                 "created_at": datetime.now(timezone.utc), "test": True})
    yield tok
    db.user_sessions.delete_one({"session_token": tok})


@pytest.fixture(scope="module")
def admin_tok():
    r = requests.post(f"{BASE}/auth/login", json=ADMIN)
    if r.status_code != 200:
        pytest.skip("admin login failed")
    return r.json()["token"]


@pytest.fixture(scope="module")
def gift_env():
    s = register("TEST_I38Streamer")
    vs = [register(f"TEST_I38Gifter{i}") for i in range(3)]
    for u in [s] + vs:
        requests.get(f"{BASE}/wallet", headers=H(u["token"]))
        # give them an avatar so they never look like bots
        db.users.update_one({"user_id": u["id"]}, {"$set": {"avatar": "https://example.com/a.png"}})
    for v in vs:
        db.users.update_one({"user_id": v["id"]}, {"$set": {"coins": 5000}})
    sid = go_live(s)
    return {"s": s, "vs": vs, "sid": sid}


# --- Diamonds visible on profiles + viewers ---
class TestDiamonds:
    def test_user_profile_diamonds(self, gift_env):
        s, v = gift_env["s"], gift_env["vs"][0]
        db.users.update_one({"user_id": s["id"]}, {"$set": {"diamonds_balance": 777}})
        r = requests.get(f"{BASE}/users/{s['id']}", headers=H(v["token"]))
        assert r.status_code == 200 and r.json()["diamonds"] == 777, r.text
        db.users.update_one({"user_id": s["id"]}, {"$set": {"diamonds_balance": 0}})

    def test_owner_diamonds_hidden(self, admin_tok, owner_tok):
        for t in (admin_tok, owner_tok):
            r = requests.get(f"{BASE}/users/{OWNER_ID}", headers=H(t))
            assert r.status_code == 200, r.text
            assert r.json().get("diamonds") is None, r.json().get("diamonds")

    def test_viewers_rows_have_diamonds(self, gift_env):
        s, v = gift_env["s"], gift_env["vs"][0]
        assert watch(v, gift_env["sid"], "10.38.1.1").status_code == 200
        r = requests.get(f"{BASE}/streams/{gift_env['sid']}/viewers", headers=H(s["token"]))
        assert r.status_code == 200, r.text
        rows = r.json()["viewers"]
        row = next(x for x in rows if x["user_id"] == v["id"])
        assert isinstance(row["diamonds"], int)


# --- Gifts: 100% value to streamer + top-3 gifters ordering ---
class TestGifts:
    def test_full_value_and_top_gifters(self, gift_env):
        s, vs, sid = gift_env["s"], gift_env["vs"], gift_env["sid"]
        before = db.users.find_one({"user_id": s["id"]})["diamonds_balance"]
        plan = [(vs[0], "star"), (vs[1], "diamond"), (vs[1], "diamond"), (vs[2], "trophy")]  # 50, 200, 1000
        for u, g in plan:
            r = requests.post(f"{BASE}/streams/{sid}/gift", headers=H(u["token"]), json={"gift_id": g})
            assert r.status_code == 200, r.text
        after = db.users.find_one({"user_id": s["id"]})["diamonds_balance"]
        assert after - before == 50 + 100 + 100 + 1000
        live = watch(vs[0], sid, "10.38.1.1").json()
        top = live["top_gifters"]
        assert [t["user_id"] for t in top] == [vs[2]["id"], vs[1]["id"], vs[0]["id"]], top
        assert [t["coins"] for t in top] == [1000, 200, 50]


# --- Explore ---
class TestExplore:
    def test_explore_vybe(self, gift_env):
        r = requests.get(f"{BASE}/explore/vybe", headers=H(gift_env["vs"][0]["token"]))
        assert r.status_code == 200, r.text
        posts = r.json()
        assert isinstance(posts, list)
        if posts:
            assert "post_id" in posts[0] and "_id" not in posts[0]
            assert "author" in posts[0] or "user" in posts[0] or "user_id" in posts[0]

    def test_explore_youtube_unconfigured(self, gift_env):
        r = requests.get(f"{BASE}/explore/youtube", headers=H(gift_env["vs"][0]["token"]))
        assert r.status_code == 200 and r.json() == {"configured": False, "items": []}, r.text

    def test_explore_requires_auth(self):
        assert requests.get(f"{BASE}/explore/vybe").status_code == 401


# --- Owner earnings chart ---
class TestOwnerEarnings:
    def test_non_owner_404(self, gift_env, admin_tok):
        assert requests.get(f"{BASE}/admin/owner-earnings", headers=H(gift_env["s"]["token"])).status_code == 404
        assert requests.get(f"{BASE}/admin/owner-earnings", headers=H(admin_tok)).status_code == 404

    def test_owner_weeks(self, owner_tok):
        r0 = requests.get(f"{BASE}/admin/owner-earnings", headers=H(owner_tok))
        assert r0.status_code == 200, r0.text
        d0 = r0.json()
        assert len(d0["weeks"]) == 12 and d0["this_week"] == d0["weeks"][-1]
        for amt, typ in ((500, "platform_fee"), (-200, "platform_fee_reversed")):
            tid = "tx_TEST_i38_" + uuid.uuid4().hex[:8]
            OWNER_TX.append(tid)
            db.transactions.insert_one({"tx_id": tid, "user_id": OWNER_ID, "type": typ, "amount": amt, "ref": "TEST_i38", "created_at": datetime.utcnow()})
        d1 = requests.get(f"{BASE}/admin/owner-earnings", headers=H(owner_tok)).json()
        assert d1["this_week"]["diamonds"] - d0["this_week"]["diamonds"] == 300
        assert round(d1["this_week"]["usd"] - d0["this_week"]["usd"], 2) == 1.5


# --- Fake viewer / bot detection ---
class TestBotDetection:
    def test_same_ip_warn_then_ban(self):
        host = register("TEST_I38BotHost")
        db.users.update_one({"user_id": host["id"]}, {"$set": {"avatar": "https://example.com/h.png"}})
        sid = go_live(host)
        ip = f"10.38.{uuid.uuid4().int % 200}.7"
        # normal accounts on the same IP: avatar / old / has a post
        n_av, n_old, n_post = register("TEST_I38NormAv"), register("TEST_I38NormOld"), register("TEST_I38NormPost")
        db.users.update_one({"user_id": n_av["id"]}, {"$set": {"avatar": "https://example.com/n.png"}})
        db.users.update_one({"user_id": n_old["id"]}, {"$set": {"created_at": datetime.utcnow() - timedelta(days=30)}})
        db.posts.insert_one({"post_id": "post_TEST_i38_" + uuid.uuid4().hex[:6], "user_id": n_post["id"], "text": "TEST_i38", "likes": [], "created_at": datetime.utcnow()})
        normals = [n_av, n_old, n_post]
        bots = [register(f"TEST_I38Bot{i}") for i in range(5)]
        for u in normals + bots:
            assert watch(u, sid, ip).status_code == 200
        vrow = db.stream_viewers.find_one({"stream_id": sid, "user_id": bots[0]["id"]})
        assert vrow and vrow.get("ip") == ip, f"X-Forwarded-For not recorded: {vrow}"
        wait_throttle(sid)  # bot_check throttle is 30s per stream
        for u in normals + bots:
            watch(u, sid, ip)
        time.sleep(3)
        for b in bots:
            u = db.users.find_one({"user_id": b["id"]})
            assert u.get("suspended") and u.get("suspended_reason") == "fake_viewers", b
            assert not db.stream_viewers.find_one({"stream_id": sid, "user_id": b["id"]})
        st = db.streams.find_one({"stream_id": sid})
        assert set(x["id"] for x in bots) <= set(st.get("kicked") or [])
        for n in normals:
            assert not db.users.find_one({"user_id": n["id"]}).get("suspended"), "normal account flagged"
        h = db.users.find_one({"user_id": host["id"]})
        assert h.get("fake_viewer_strikes") == 1 and not h.get("suspended")
        assert st["is_live"]
        warn = db.stream_chat.find_one({"stream_id": sid, "name": "VYBΞ Team", "kind": "warning"})
        assert warn and "fake viewers" in warn["text"]
        # the warning shows in the live chat with no user id
        live = watch(n_av, sid, ip).json()
        assert any(c["name"] == "VYBΞ Team" and c["kind"] == "warning" and c["user_id"] is None for c in live["chat"])
        # second offence -> streamer banned
        bots2 = [register(f"TEST_I38BotB{i}") for i in range(5)]
        for u in bots2:
            watch(u, sid, ip)
        wait_throttle(sid)
        for u in bots2:
            watch(u, sid, ip)
        time.sleep(3)
        h = db.users.find_one({"user_id": host["id"]})
        assert h.get("fake_viewer_strikes") == 2
        assert h.get("suspended") and h.get("suspended_reason") == "fake_viewers"
        assert not db.streams.find_one({"stream_id": sid})["is_live"]
        for n in normals:
            assert not db.users.find_one({"user_id": n["id"]}).get("suspended")

    def test_join_burst_different_ips(self):
        host = register("TEST_I38BurstHost")
        sid = go_live(host)
        bots = [register(f"TEST_I38Burst{i}") for i in range(8)]
        for i, u in enumerate(bots):
            assert watch(u, sid, f"10.39.{i}.{uuid.uuid4().int % 250}").status_code == 200
        wait_throttle(sid)
        for i, u in enumerate(bots):
            watch(u, sid, f"10.39.{i}.1")
        time.sleep(3)
        flagged = [b for b in bots if db.users.find_one({"user_id": b["id"]}).get("suspended_reason") == "fake_viewers"]
        assert len(flagged) == 8, f"{len(flagged)}/8 flagged"
        h = db.users.find_one({"user_id": host["id"]})
        assert h.get("fake_viewer_strikes") == 1 and not h.get("suspended")

    def test_four_suspects_not_flagged(self):
        host = register("TEST_I38SmallHost")
        sid = go_live(host)
        ip = "10.40.0.9"
        us = [register(f"TEST_I38Few{i}") for i in range(4)]
        for u in us:
            watch(u, sid, ip)
        wait_throttle(sid)
        for u in us:
            watch(u, sid, ip)
        time.sleep(3)
        assert not any(db.users.find_one({"user_id": u["id"]}).get("suspended") for u in us)
