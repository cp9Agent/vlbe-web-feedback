# Iteration 54: Clip Previews (video_thumb via imageio-ffmpeg), Tier Celebrations (tier_up chat), Tribe Leaderboard.
import os
import subprocess
import time
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
TAG = f"test_i54_{uuid.uuid4().hex[:6]}"
NOW = lambda: datetime.now(timezone.utc)  # noqa: E731


def reg(name):
    email = f"test_i54_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"]}


def mk_mp4(path, dur):
    import imageio_ffmpeg
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=10", "-t", str(dur),
                    "-pix_fmt", "yuv420p", path], check=True, timeout=60)


def upload(tok, path, ctype="video/mp4"):
    with open(path, "rb") as f:
        r = requests.post(f"{BASE}/upload", headers=H(tok), files={"file": (os.path.basename(path), f, ctype)})
    assert r.status_code == 200, r.text
    return r.json()["path"]


@pytest.fixture(scope="module")
def ctx():
    c = {k: reg(f"TEST_I54{k}") for k in ("v", "h", "s", "s2", "t1", "t2", "t3")}
    c["sids"], c["posts"] = [], []
    mk_mp4("/tmp/i54_t.mp4", 3)
    mk_mp4("/tmp/i54_short.mp4", 0.3)
    with open("/tmp/i54_bad.mp4", "wb") as f:
        f.write(os.urandom(4000))
    yield c
    ids = [v["id"] for v in c.values() if isinstance(v, dict) and "id" in v]
    for sid in c["sids"]:
        requests.post(f"{BASE}/streams/{sid}/end", headers=H(c["h"]["token"]))
        for col in ("stream_gifts", "stream_viewers", "stream_chat"):
            db[col].delete_many({"stream_id": sid})
    db.posts.delete_many({"user_id": {"$in": ids}})
    db.files.delete_many({"owner_id": {"$in": ids}})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.tribe_members.delete_many({"user_id": {"$in": ids}})
    db.tribe_messages.delete_many({"tag": TAG})
    db.tribe_events.delete_many({"tag": TAG})
    db.tribes.delete_many({"tag": TAG})
    db.subscriptions.delete_many({"$or": [{"subscriber_id": {"$in": ids}}, {"streamer_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "ledger", "live_alerts", "wallets"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})


def wait_thumb(pid, secs=25):
    for _ in range(secs * 2):
        p = db.posts.find_one({"post_id": pid}, {"_id": 0, "thumb": 1, "thumb_failed": 1})
        if p and (p.get("thumb") or p.get("thumb_failed")):
            return p
        time.sleep(0.5)
    return db.posts.find_one({"post_id": pid}, {"_id": 0})


# ---- Clip previews
class TestClipThumbs:
    def test_post_creation_generates_thumb(self, ctx):
        tok = ctx["v"]["token"]
        path = upload(tok, "/tmp/i54_t.mp4")
        r = requests.post(f"{BASE}/posts", headers=H(tok), json={"image": path, "caption": "TEST_ clip vid", "media_type": "video"})
        assert r.status_code == 200, r.text
        pid = r.json()["post_id"]
        ctx["vid"] = pid
        p = wait_thumb(pid)
        assert p.get("thumb") and not p.get("thumb_failed"), p
        assert p["thumb"].endswith(".jpg")
        f = requests.get(f"{BASE}/files/{p['thumb']}", headers=H(tok))
        assert f.status_code == 200 and f.content[:2] == b"\xff\xd8", f.status_code
        assert "image/jpeg" in f.headers.get("content-type", "")
        ctx["thumb"] = p["thumb"]

    def test_my_clips_returns_thumb(self, ctx):
        r = requests.get(f"{BASE}/gamer/my-clips", headers=H(ctx["v"]["token"]))
        assert r.status_code == 200, r.text
        c = [x for x in r.json() if x["post_id"] == ctx["vid"]][0]
        assert c["thumb"] == ctx["thumb"] and c["media_type"] == "video" and c["image"] != c["thumb"]

    def test_lazy_thumb_and_short_video(self, ctx):
        # insert directly (no background job) -> GET my-clips makes it lazily; 0.3s video falls back to first frame
        tok, uid = ctx["v"]["token"], ctx["v"]["id"]
        path = upload(tok, "/tmp/i54_short.mp4")
        pid = f"TEST_p_{uuid.uuid4().hex[:10]}"
        db.posts.insert_one({"post_id": pid, "user_id": uid, "image": path, "caption": "TEST_ lazy", "media_type": "video", "likes": [], "created_at": NOW()})
        import time
        for _ in range(20):  # first load starts the still in the background; poll until ready
            r = requests.get(f"{BASE}/gamer/my-clips", headers=H(tok))
            assert r.status_code == 200, r.text
            c = [x for x in r.json() if x["post_id"] == pid][0]
            if c["thumb"]:
                break
            time.sleep(1)
        assert c["thumb"] and c["thumb"].endswith(".jpg"), c
        assert db.posts.find_one({"post_id": pid})["thumb"] == c["thumb"]
        assert requests.get(f"{BASE}/files/{c['thumb']}", headers=H(tok)).status_code == 200

    def test_broken_video_sets_thumb_failed_no_500(self, ctx):
        tok = ctx["v"]["token"]
        path = upload(tok, "/tmp/i54_bad.mp4")
        r = requests.post(f"{BASE}/posts", headers=H(tok), json={"image": path, "caption": "TEST_ bad vid", "media_type": "video"})
        assert r.status_code == 200, r.text
        pid = r.json()["post_id"]
        p = wait_thumb(pid)
        assert p.get("thumb_failed") is True and not p.get("thumb"), p
        r = requests.get(f"{BASE}/gamer/my-clips", headers=H(tok))
        assert r.status_code == 200
        c = [x for x in r.json() if x["post_id"] == pid][0]
        assert c["thumb"] is None

    def test_external_url_video_no_thumb(self, ctx):
        tok, uid = ctx["v"]["token"], ctx["v"]["id"]
        pid = f"TEST_p_{uuid.uuid4().hex[:10]}"
        db.posts.insert_one({"post_id": pid, "user_id": uid, "image": "https://example.com/TEST.mp4", "caption": "TEST_ ext", "media_type": "video", "likes": [], "created_at": NOW()})
        r = requests.get(f"{BASE}/gamer/my-clips", headers=H(tok))
        assert r.status_code == 200
        assert [x for x in r.json() if x["post_id"] == pid][0]["thumb"] is None


# ---- Tier celebrations
class TestTierCelebrate:
    def _since(self, ctx, who, days):
        db.subscriptions.update_one({"subscriber_id": ctx[who]["id"], "streamer_id": ctx["h"]["id"]}, {"$set": {"since": NOW() - timedelta(days=days)}})

    def _tierups(self, sid, uid=None):
        q = {"stream_id": sid, "kind": "tier_up", **({"user_id": uid} if uid else {})}
        return list(db.stream_chat.find(q, {"_id": 0}))

    def test_setup_sub_and_live(self, ctx):
        h = H(ctx["h"]["token"])
        assert requests.put(f"{BASE}/me/family", headers=h, json={"family_name": "TEST Wolves", "family_emoji": "🐺"}).status_code == 200
        assert requests.put(f"{BASE}/me/subscription", headers=h, json={"enabled": True, "price_coins": 20, "perks": ""}).status_code == 200
        for k in ("s", "s2"):
            db.users.update_one({"user_id": ctx[k]["id"]}, {"$set": {"coins": 5000}})
            r = requests.post(f"{BASE}/users/{ctx['h']['id']}/subscribe", headers=H(ctx[k]["token"]))
            assert r.status_code == 200, r.text
        r = requests.post(f"{BASE}/streams", headers=h, json={"title": "TEST_ i54 live", "category": "Gaming"})
        assert r.status_code == 200, r.text
        ctx["sid"] = r.json()["stream_id"]
        ctx["sids"].append(ctx["sid"])

    def test_bronze_no_celebration(self, ctx):
        sid = ctx["sid"]
        assert requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(ctx["s2"]["token"])).status_code == 200
        assert requests.post(f"{BASE}/streams/{sid}/chat", headers=H(ctx["s2"]["token"]), json={"text": "TEST bronze hi"}).status_code == 200
        assert self._tierups(sid, ctx["s2"]["id"]) == []

    def test_silver_on_join_once(self, ctx):
        sid = ctx["sid"]
        self._since(ctx, "s", 95)
        assert requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(ctx["s"]["token"])).status_code == 200
        t = self._tierups(sid, ctx["s"]["id"])
        assert len(t) == 1 and t[0]["tier"] == "silver" and t[0]["sub"] is True, t
        assert t[0]["fb"] and t[0]["fb"]["tier"] == "silver" and "fav" in t[0]
        # repeat join + chat -> no new celebration
        requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(ctx["s"]["token"]))
        assert requests.post(f"{BASE}/streams/{sid}/chat", headers=H(ctx["s"]["token"]), json={"text": "TEST silver hi"}).status_code == 200
        assert len(self._tierups(sid, ctx["s"]["id"])) == 1

    def test_tier_up_visible_in_live_feed(self, ctx):
        live = requests.get(f"{BASE}/streams/{ctx['sid']}/live", headers=H(ctx["t1"]["token"]))
        assert live.status_code == 200, live.text
        items = [c for c in live.json()["chat"] if c.get("kind") == "tier_up"]
        assert items and items[0].get("tier") == "silver", live.json()["chat"][-3:]

    def test_gold_upgrade_via_chat(self, ctx):
        sid = ctx["sid"]
        self._since(ctx, "s", 185)
        assert requests.post(f"{BASE}/streams/{sid}/chat", headers=H(ctx["s"]["token"]), json={"text": "TEST gold hi"}).status_code == 200
        t = self._tierups(sid, ctx["s"]["id"])
        assert [x["tier"] for x in t] == ["silver", "gold"], t
        requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(ctx["s"]["token"]))
        assert len(self._tierups(sid, ctx["s"]["id"])) == 2
        # dropping back to silver window shouldn't re-celebrate silver after gold
        self._since(ctx, "s", 120)
        requests.post(f"{BASE}/streams/{sid}/chat", headers=H(ctx["s"]["token"]), json={"text": "TEST back silver"})
        assert len(self._tierups(sid, ctx["s"]["id"])) == 2

    def test_lapse_resubscribe_resets(self, ctx):
        sub_q = {"subscriber_id": ctx["s"]["id"], "streamer_id": ctx["h"]["id"]}
        assert db.subscriptions.find_one(sub_q)["celebrated_tier"] == "gold"
        db.subscriptions.update_one(sub_q, {"$set": {"expires_at": NOW() - timedelta(days=1)}})
        r = requests.post(f"{BASE}/users/{ctx['h']['id']}/subscribe", headers=H(ctx["s"]["token"]))
        assert r.status_code == 200, r.text
        assert db.subscriptions.find_one(sub_q).get("celebrated_tier") is None
        self._since(ctx, "s", 91)
        requests.get(f"{BASE}/streams/{ctx['sid']}?join=true", headers=H(ctx["s"]["token"]))
        assert [x["tier"] for x in self._tierups(ctx["sid"], ctx["s"]["id"])] == ["silver", "gold", "silver"]

    def test_end_stream(self, ctx):
        assert requests.post(f"{BASE}/streams/{ctx['sid']}/end", headers=H(ctx["h"]["token"])).status_code == 200


# ---- Tribe leaderboard
class TestTribeLeaderboard:
    def test_leaderboard_counts(self, ctx):
        a, b, c = (H(ctx[k]["token"]) for k in ("t1", "t2", "t3"))
        assert requests.post(f"{BASE}/tribes", headers=a, json={"tag": TAG, "description": "TEST_ tribe", "game": "Valorant"}).status_code == 200
        for h in (b, c):
            assert requests.post(f"{BASE}/tribes/{TAG}/join", headers=h).status_code == 200
        assert requests.post(f"{BASE}/tribes/{TAG}/messages", headers=b, json={"text": "TEST gg"}).status_code == 200
        e1 = requests.post(f"{BASE}/tribes/{TAG}/events", headers=a, json={"title": "TEST_ night 1", "starts_at": (NOW() + timedelta(days=2)).isoformat()})
        assert e1.status_code == 200, e1.text
        e2 = requests.post(f"{BASE}/tribes/{TAG}/events", headers=a, json={"title": "TEST_ far night", "starts_at": (NOW() + timedelta(days=30)).isoformat()})
        e3 = requests.post(f"{BASE}/tribes/{TAG}/events", headers=a, json={"title": "TEST_ cancelled", "starts_at": (NOW() + timedelta(days=3)).isoformat()})
        assert e2.status_code == 200 and e3.status_code == 200
        assert requests.delete(f"{BASE}/tribes/events/{e3.json()['event_id']}", headers=a).status_code == 200
        # c only RSVPs (no chat) -> still active
        assert requests.post(f"{BASE}/tribes/events/{e1.json()['event_id']}/rsvp", headers=c, json={"going": True}).status_code == 200
        db.tribe_events.update_one({"event_id": e1.json()["event_id"]}, {"$addToSet": {"going": ctx["t3"]["id"]}})  # ensure RSVP regardless of body shape
        # boost so it lands in top 20
        db.tribes.update_one({"tag": TAG}, {"$set": {"members": 900}})
        r = requests.get(f"{BASE}/tribes-leaderboard", headers=c)
        assert r.status_code == 200, r.text
        rows = r.json()
        assert [x["rank"] for x in rows] == list(range(1, len(rows) + 1))
        assert all(rows[i]["score"] >= rows[i + 1]["score"] for i in range(len(rows) - 1))
        me = [x for x in rows if x["tag"] == TAG]
        assert me, [x["tag"] for x in rows]
        m = me[0]
        assert m["active_members"] == 3 and m["game_nights"] == 1, m
        assert m["joined"] is True and m["members"] == 900
        assert m["score"] == 3 * 3 + 1 * 5 + 900
        r2 = requests.get(f"{BASE}/tribes-leaderboard", headers=H(ctx["v"]["token"]))
        assert [x for x in r2.json() if x["tag"] == TAG][0]["joined"] is False

    def test_leaderboard_requires_auth(self):
        assert requests.get(f"{BASE}/tribes-leaderboard").status_code in (401, 403)
