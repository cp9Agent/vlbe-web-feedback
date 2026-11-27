# Iteration 53: Game Night Reminders (reminder_loop), Family Badge Tiers (bronze/silver/gold), Gamer Card Clips.
import os
import time
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
TAG = f"test_i53_{uuid.uuid4().hex[:6]}"
NOW = lambda: datetime.now(timezone.utc)  # noqa: E731
future = lambda **kw: (NOW() + timedelta(**kw)).isoformat()  # noqa: E731


def reg(name):
    email = f"test_i53_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"]}


@pytest.fixture(scope="module")
def ctx():
    c = {k: reg(f"TEST_I53{k}") for k in ("a", "b", "c", "h", "s", "g1", "g2", "g3")}
    c["sids"], c["posts"] = [], []
    db.users.update_one({"user_id": c["s"]["id"]}, {"$set": {"coins": 5000}})
    yield c
    ids = [v["id"] for v in c.values() if isinstance(v, dict) and "id" in v]
    for sid in c["sids"]:
        requests.post(f"{BASE}/streams/{sid}/end", headers=H(c["h"]["token"]))
        for col in ("stream_gifts", "stream_viewers", "stream_chat"):
            db[col].delete_many({"stream_id": sid})
    db.posts.delete_many({"post_id": {"$in": c["posts"]}})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.gamer_profiles.delete_many({"user_id": {"$in": ids}})
    db.gamer_swipes.delete_many({"$or": [{"from_id": {"$in": ids}}, {"to_id": {"$in": ids}}]})
    db.tribe_members.delete_many({"user_id": {"$in": ids}})
    db.tribe_messages.delete_many({"tag": TAG})
    db.tribe_events.delete_many({"tag": TAG})
    db.tribes.delete_many({"tag": TAG})
    db.subscriptions.delete_many({"$or": [{"subscriber_id": {"$in": ids}}, {"streamer_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "ledger", "live_alerts", "wallets"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})


# ---- Game night reminders
class TestGameNightReminders:
    def test_reminder_once_for_going_members(self, ctx):
        ha, hb, hc = (H(ctx[k]["token"]) for k in ("a", "b", "c"))
        assert requests.post(f"{BASE}/tribes", headers=ha, json={"tag": TAG, "description": "TEST_ tribe", "game": "Valorant"}).status_code == 200
        for h in (hb, hc):
            assert requests.post(f"{BASE}/tribes/{TAG}/join", headers=h).status_code == 200
        e = requests.post(f"{BASE}/tribes/{TAG}/events", headers=ha, json={"title": "TEST_ soon night", "starts_at": future(minutes=7)})
        assert e.status_code == 200, e.text
        eid = e.json().get("event_id") or e.json()["event"]["event_id"]
        assert requests.post(f"{BASE}/tribes/events/{eid}/rsvp", headers=hb).status_code == 200
        far = requests.post(f"{BASE}/tribes/{TAG}/events", headers=ha, json={"title": "TEST_ far night", "starts_at": future(hours=3)}).json()
        far_id = far.get("event_id") or far["event"]["event_id"]
        cx = requests.post(f"{BASE}/tribes/{TAG}/events", headers=ha, json={"title": "TEST_ cancelled", "starts_at": future(minutes=8)}).json()
        cx_id = cx.get("event_id") or cx["event"]["event_id"]
        assert requests.delete(f"{BASE}/tribes/events/{cx_id}", headers=ha).status_code == 200
        ctx["eid"] = eid
        deadline = time.time() + 80
        while time.time() < deadline and not db.tribe_events.find_one({"event_id": eid, "reminded": True}):
            time.sleep(5)
        assert db.tribe_events.find_one({"event_id": eid})["reminded"] is True
        time.sleep(35)  # another loop tick: must not duplicate
        rows = list(db.live_alerts.find({"event_id": eid}, {"_id": 0}))
        got = sorted(r["user_id"] for r in rows)
        assert got == sorted([ctx["a"]["id"], ctx["b"]["id"]]), rows
        assert all(r["kind"] == "game_night" and r["tag"] == TAG for r in rows)
        assert db.live_alerts.count_documents({"event_id": cx_id}) == 0
        assert not db.tribe_events.find_one({"event_id": cx_id}).get("reminded")
        assert db.live_alerts.count_documents({"event_id": far_id}) == 0

    def test_join_alerts_returns_game_night(self, ctx):
        r = requests.get(f"{BASE}/me/join-alerts", headers=H(ctx["b"]["token"]))
        assert r.status_code == 200
        gn = [x for x in r.json() if x["kind"] == "game_night"]
        assert gn and gn[0]["tag"] == TAG and gn[0]["title"] == "TEST_ soon night"
        assert requests.post(f"{BASE}/me/join-alerts/{gn[0]['alert_id']}/seen", headers=H(ctx["b"]["token"])).status_code == 200
        assert not [x for x in requests.get(f"{BASE}/me/join-alerts", headers=H(ctx["b"]["token"])).json() if x["kind"] == "game_night"]
        assert not [x for x in requests.get(f"{BASE}/me/join-alerts", headers=H(ctx["c"]["token"])).json() if x["kind"] == "game_night"]


# ---- Family badge tiers
class TestFamilyTiers:
    def _tier(self, ctx):
        r = requests.get(f"{BASE}/users/{ctx['h']['id']}", headers=H(ctx["s"]["token"]))
        assert r.status_code == 200, r.text
        return r.json().get("sub_tier")

    def _set_since(self, ctx, days):
        db.subscriptions.update_one({"subscriber_id": ctx["s"]["id"], "streamer_id": ctx["h"]["id"]}, {"$set": {"since": NOW() - timedelta(days=days)}})

    def test_bronze_on_new_sub(self, ctx):
        h = H(ctx["h"]["token"])
        assert requests.put(f"{BASE}/me/family", headers=h, json={"family_name": "TEST Owls", "family_emoji": "🦉"}).status_code == 200
        assert requests.put(f"{BASE}/me/subscription", headers=h, json={"enabled": True, "price_coins": 20, "perks": ""}).status_code == 200
        assert self._tier(ctx) is None
        r = requests.post(f"{BASE}/users/{ctx['h']['id']}/subscribe", headers=H(ctx["s"]["token"]))
        assert r.status_code == 200, r.text
        assert r.json()["sub_tier"] == {"tier": "bronze", "sub_days": 0, "next_tier_days": 90}
        assert self._tier(ctx)["tier"] == "bronze"
        assert db.subscriptions.find_one({"subscriber_id": ctx["s"]["id"], "streamer_id": ctx["h"]["id"]}).get("since")

    def test_silver_and_gold(self, ctx):
        self._set_since(ctx, 100)
        assert self._tier(ctx) == {"tier": "silver", "sub_days": 100, "next_tier_days": 80}
        self._set_since(ctx, 200)
        assert self._tier(ctx) == {"tier": "gold", "sub_days": 200, "next_tier_days": None}
        self._set_since(ctx, 89)
        assert self._tier(ctx)["tier"] == "bronze" and self._tier(ctx)["next_tier_days"] == 1

    def test_renewal_keeps_since(self, ctx):
        self._set_since(ctx, 100)
        r = requests.post(f"{BASE}/users/{ctx['h']['id']}/subscribe", headers=H(ctx["s"]["token"]))
        assert r.status_code == 200 and r.json()["sub_tier"]["tier"] == "silver"

    def test_fb_in_chat_and_top_supporters(self, ctx):
        h = H(ctx["h"]["token"])
        r = requests.post(f"{BASE}/streams", headers=h, json={"title": "TEST_ i53 live", "category": "Gaming"})
        assert r.status_code == 200, r.text
        sid = r.json()["stream_id"]
        ctx["sids"].append(sid)
        assert requests.post(f"{BASE}/streams/{sid}/chat", headers=H(ctx["s"]["token"]), json={"text": "TEST tier chat"}).status_code == 200
        assert requests.post(f"{BASE}/streams/{sid}/gift", headers=H(ctx["s"]["token"]), json={"gift_id": "rose"}).status_code == 200
        live = requests.get(f"{BASE}/streams/{sid}/live", headers=H(ctx["c"]["token"])).json()
        fb = {c["text"]: c for c in live["chat"]}["TEST tier chat"]["fb"]
        assert fb["tier"] == "silver" and fb["sub_days"] == 100 and fb["next_tier_days"] == 80
        top = requests.get(f"{BASE}/users/{ctx['h']['id']}/top-supporters", headers=H(ctx["c"]["token"])).json()
        me = [t for t in top if t["user"]["user_id"] == ctx["s"]["id"]]
        assert me and me[0]["fb"]["tier"] == "silver" and me[0]["fb"]["sub_days"] == 100
        requests.post(f"{BASE}/streams/{sid}/end", headers=h)

    def test_lapse_resets(self, ctx):
        self._set_since(ctx, 200)
        db.subscriptions.update_one({"subscriber_id": ctx["s"]["id"], "streamer_id": ctx["h"]["id"]}, {"$set": {"expires_at": NOW() - timedelta(days=1)}})
        assert self._tier(ctx) is None
        r = requests.post(f"{BASE}/users/{ctx['h']['id']}/subscribe", headers=H(ctx["s"]["token"]))
        assert r.status_code == 200 and r.json()["sub_tier"] == {"tier": "bronze", "sub_days": 0, "next_tier_days": 90}


# ---- Gamer card clips
class TestGamerClips:
    def _post(self, ctx, uid, **kw):
        pid = f"TEST_p_{uuid.uuid4().hex[:10]}"
        db.posts.insert_one({"post_id": pid, "user_id": uid, "caption": "TEST_ clip", "image": "https://example.com/TEST.mp4", "created_at": NOW(), "likes": [], **kw})
        ctx["posts"].append(pid)
        return pid

    def test_my_clips_and_pin(self, ctx):
        g1, g2 = ctx["g1"]["id"], ctx["g2"]["id"]
        ctx["vid"] = self._post(ctx, g1, media_type="video")
        ctx["live"] = self._post(ctx, g1, media_type="image", live={"clip": True, "title": "TEST live clip", "frames": ["https://example.com/f.jpg"]})
        ctx["img"] = self._post(ctx, g1, media_type="image")
        ctx["other"] = self._post(ctx, g2, media_type="video")
        hg1 = H(ctx["g1"]["token"])
        # no gamer card yet -> 400
        r = requests.put(f"{BASE}/gamer/me/clip", headers=hg1, json={"post_id": ctx["vid"]})
        assert r.status_code == 400 and "gamer card" in r.json()["detail"].lower()
        for k in ("g1", "g2", "g3"):
            assert requests.put(f"{BASE}/gamer/me", headers=H(ctx[k]["token"]), json={"games": ["TESTClipGame"], "platforms": ["PC"]}).status_code == 200
        mine = requests.get(f"{BASE}/gamer/my-clips", headers=hg1).json()
        assert {c["post_id"] for c in mine} == {ctx["vid"], ctx["live"]}
        lc = [c for c in mine if c["post_id"] == ctx["live"]][0]
        assert lc["thumb"] == "https://example.com/f.jpg" and lc["title"] == "TEST live clip"
        for bad in (ctx["img"], ctx["other"], "nope"):
            assert requests.put(f"{BASE}/gamer/me/clip", headers=hg1, json={"post_id": bad}).status_code == 400
        r = requests.put(f"{BASE}/gamer/me/clip", headers=hg1, json={"post_id": ctx["vid"]})
        assert r.status_code == 200 and r.json()["clip"]["post_id"] == ctx["vid"]
        prof = requests.get(f"{BASE}/gamer/me", headers=hg1).json()["profile"]
        assert prof["clip"]["post_id"] == ctx["vid"] and prof["clip_post_id"] == ctx["vid"]

    def test_deck_and_matches_include_clip(self, ctx):
        g1 = ctx["g1"]["id"]
        deck = requests.get(f"{BASE}/gamer/deck", headers=H(ctx["g3"]["token"]), params={"game": "TESTClipGame"}).json()
        card = [c for c in deck if c["user"]["user_id"] == g1]
        assert card and card[0]["clip"]["post_id"] == ctx["vid"]
        assert requests.post(f"{BASE}/gamer/swipe", headers=H(ctx["g2"]["token"]), json={"user_id": g1, "like": True}).status_code == 200
        assert requests.post(f"{BASE}/gamer/swipe", headers=H(ctx["g1"]["token"]), json={"user_id": ctx["g2"]["id"], "like": True}).status_code == 200
        m = requests.get(f"{BASE}/gamer/matches", headers=H(ctx["g2"]["token"])).json()
        mm = [c for c in m if c["user"]["user_id"] == g1]
        assert mm and mm[0]["clip"]["post_id"] == ctx["vid"]

    def test_removed_clip_hidden_and_unpin(self, ctx):
        hg1 = H(ctx["g1"]["token"])
        db.posts.update_one({"post_id": ctx["vid"]}, {"$set": {"removed": True}})
        assert requests.get(f"{BASE}/gamer/me", headers=hg1).json()["profile"]["clip"] is None
        db.posts.update_one({"post_id": ctx["vid"]}, {"$unset": {"removed": ""}})
        r = requests.put(f"{BASE}/gamer/me/clip", headers=hg1, json={"post_id": None})
        assert r.status_code == 200 and r.json()["clip"] is None
        prof = requests.get(f"{BASE}/gamer/me", headers=hg1).json()["profile"]
        assert prof["clip"] is None and prof["clip_post_id"] is None
