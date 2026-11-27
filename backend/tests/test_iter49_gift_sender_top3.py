# Iteration 49: gift events carry sender name/avatar; /live top_gifters ranks top 3; handle_color saved via PUT /api/me/name-colors.
import os
import uuid

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731


def reg(name):
    email = f"test_i49pt_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"], "username": d["user"]["username"]}


@pytest.fixture(scope="module")
def ctx():
    c = {k: reg(f"TEST_I49{k}") for k in ("h", "a", "b", "c", "d")}
    for k in "abcd":
        db.users.update_one({"user_id": c[k]["id"]}, {"$set": {"coins": 3000}})
    db.users.update_one({"user_id": c["a"]["id"]}, {"$set": {"avatar": "https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=200&q=80"}})
    r = requests.post(f"{BASE}/streams", headers=H(c["h"]["token"]), json={"title": "TEST_ i49 pytest live"})
    assert r.status_code == 200, r.text
    c["sid"] = r.json()["stream_id"]
    yield c
    ids = [c[k]["id"] for k in ("h", "a", "b", "c", "d")]
    requests.post(f"{BASE}/streams/{c['sid']}/end", headers=H(c["h"]["token"]))
    db.stream_gifts.delete_many({"stream_id": c["sid"]})
    db.stream_viewers.delete_many({"stream_id": c["sid"]})
    db.streams.delete_many({"user_id": {"$in": ids}})
    for col in ("user_sessions", "notifications", "transactions", "ledger", "live_alerts", "wallets"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})


def gift(c, k, gid):
    return requests.post(f"{BASE}/streams/{c['sid']}/gift", headers=H(c[k]["token"]), json={"gift_id": gid})


class TestGiftSenderTop3:
    def test_gift_event_has_sender_name_avatar(self, ctx):
        assert gift(ctx, "a", "diamond").status_code == 200
        lv = requests.get(f"{BASE}/streams/{ctx['sid']}/live", headers=H(ctx["h"]["token"])).json()
        ev = [g for g in lv["gifts"] if g["sender_id"] == ctx["a"]["id"]][-1]
        assert ev["sender_name"] == ctx["a"]["username"]
        assert ev["sender_avatar"].startswith("https://images.unsplash.com")

    def test_top3_order_and_fourth_excluded(self, ctx):
        for k, g in (("b", "star"), ("c", "balloons"), ("d", "rose")):
            assert gift(ctx, k, g).status_code == 200
        top = requests.get(f"{BASE}/streams/{ctx['sid']}/live", headers=H(ctx["b"]["token"])).json()["top_gifters"]
        assert [t["user_id"] for t in top] == [ctx["a"]["id"], ctx["b"]["id"], ctx["c"]["id"]]
        assert [t["coins"] for t in top] == [100, 50, 25]
        assert top[0]["name"] == ctx["a"]["username"]

    def test_overtake_reorders_top3(self, ctx):
        assert gift(ctx, "d", "rocket").status_code == 200
        top = requests.get(f"{BASE}/streams/{ctx['sid']}/live", headers=H(ctx["h"]["token"])).json()["top_gifters"]
        assert top[0]["user_id"] == ctx["d"]["id"] and top[0]["coins"] == 501
        assert ctx["c"]["id"] not in [t["user_id"] for t in top]


class TestHandleColor:
    def test_handle_color_set_and_clear(self, ctx):
        t = ctx["d"]["token"]
        r = requests.put(f"{BASE}/me/name-colors", headers=H(t), json={"name_color": "", "handle_color": "#00FF00"})
        assert r.status_code == 200, r.text
        me = requests.get(f"{BASE}/auth/me", headers=H(t)).json()
        u = me.get("user", me)
        assert (u.get("style") or {}).get("handle_color", "").upper() == "#00FF00"
        r = requests.put(f"{BASE}/me/name-colors", headers=H(t), json={"name_color": "", "handle_color": ""})
        assert r.status_code == 200
        me = requests.get(f"{BASE}/auth/me", headers=H(t)).json()
        u = me.get("user", me)
        assert not (u.get("style") or {}).get("handle_color")
