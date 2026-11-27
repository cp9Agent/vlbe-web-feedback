# Iteration 56: Tribe Trophies Shelf, Reaction Replies (clip-reply), Silver Thank-You gift.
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
U = uuid.uuid4().hex[:6]
TAG = f"test_i56_{U}"
NOW = lambda: datetime.now(timezone.utc)  # noqa: E731


def reg(name):
    email = f"test_i56_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"]}


def mk_mp4(path, dur):
    import imageio_ffmpeg
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=10", "-t", str(dur),
                    "-pix_fmt", "yuv420p", path], check=True, timeout=60)


def pin_clip(tok, caption):
    mk_mp4("/tmp/i56.mp4", 2)
    with open("/tmp/i56.mp4", "rb") as f:
        up = requests.post(f"{BASE}/upload", headers=H(tok), files={"file": ("i56.mp4", f, "video/mp4")})
    assert up.status_code == 200, up.text
    p = requests.post(f"{BASE}/posts", headers=H(tok), json={"image": up.json()["path"], "caption": caption, "media_type": "video"})
    assert p.status_code == 200, p.text
    r = requests.put(f"{BASE}/gamer/me/clip", headers=H(tok), json={"post_id": p.json()["post_id"]})
    assert r.status_code == 200, r.text
    return p.json()["post_id"]


@pytest.fixture(scope="module")
def ctx():
    c = {k: reg(f"TEST_I56{k}") for k in ("a", "b", "c", "h", "s1", "s2")}
    c["sids"] = []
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
    db.tribe_trophies.delete_many({"tag": TAG})
    db.tribes.delete_many({"tag": TAG})
    db.gamer_profiles.delete_many({"user_id": {"$in": ids}})
    db.gamer_swipes.delete_many({"$or": [{"from_id": {"$in": ids}}, {"to_id": {"$in": ids}}]})
    db.messages.delete_many({"$or": [{"sender_id": {"$in": ids}}, {"recipient_id": {"$in": ids}}]})
    db.contact_perms.delete_many({"$or": [{"owner_id": {"$in": ids}}, {"other_id": {"$in": ids}}]})
    db.subscriptions.delete_many({"$or": [{"subscriber_id": {"$in": ids}}, {"streamer_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "ledger", "live_alerts", "wallets"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})


def last_monday_prev_week():
    t = NOW()
    return (t - timedelta(days=t.weekday() + 7)).date().isoformat()


# ---- Tribe trophies (GET /tribes/{tag})
class TestTrophies:
    def test_empty_shelf(self, ctx):
        a = H(ctx["a"]["token"])
        assert requests.post(f"{BASE}/tribes", headers=a, json={"tag": TAG, "description": "TEST_ trophy", "game": "Valorant"}).status_code == 200
        r = requests.get(f"{BASE}/tribes/{TAG}", headers=a)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["trophies"] == [] and d["trophy_counts"] == {"1": 0, "2": 0, "3": 0}, d

    def test_inserted_trophies_newest_first(self, ctx):
        docs = [("2026-10-05", 1), ("2026-10-12", 3), ("2026-10-19", 1), ("2026-10-26", 2)]
        for w, rk in docs:
            db.tribe_trophies.insert_one({"week": w, "tag": TAG, "rank": rk, "score": 9, "active_members": 2, "game_nights": 1, "created_at": NOW()})
        db.tribe_trophies.insert_one({"week": "2026-09-28", "tag": TAG, "rank": 0, "created_at": NOW()})  # marker-like rank 0 must be hidden
        d = requests.get(f"{BASE}/tribes/{TAG}", headers=H(ctx["c"]["token"])).json()
        weeks = [t["week"] for t in d["trophies"]]
        assert weeks == ["2026-10-26", "2026-10-19", "2026-10-12", "2026-10-05"], d["trophies"]
        assert d["trophy_counts"] == {"1": 2, "2": 1, "3": 1}, d["trophy_counts"]
        t0 = d["trophies"][0]
        assert t0 == {"week": "2026-10-26", "rank": 2, "active_members": 2, "game_nights": 1}, t0

    def test_unique_week_tag(self, ctx):
        from pymongo.errors import DuplicateKeyError
        with pytest.raises(DuplicateKeyError):
            db.tribe_trophies.insert_one({"week": "2026-10-05", "tag": TAG, "rank": 2, "created_at": NOW()})


class TestAwardLoop:
    """Backs up the real current-week docs, deletes them, lets reminder_loop re-award, then restores originals."""

    def test_loop_awards_once(self):
        week = last_monday_prev_week()
        backup = list(db.tribe_trophies.find({"week": week}))
        db.tribe_trophies.delete_many({"week": week})
        try:
            got = []
            for _ in range(24):
                time.sleep(3)
                got = list(db.tribe_trophies.find({"week": week}, {"_id": 0}))
                if got:
                    break
            assert got, "award_weekly_trophies did not run within ~72s"
            ranks = sorted(x["rank"] for x in got)
            assert ranks in ([0], [1], [1, 2], [1, 2, 3]), got
            for x in got:
                if x["rank"]:
                    assert x["tag"] and "active_members" in x and "game_nights" in x, x
            n = len(got)
            time.sleep(35)
            assert db.tribe_trophies.count_documents({"week": week}) == n, "duplicate award"
            print("AWARDED", got)
        finally:
            db.tribe_trophies.delete_many({"week": week})
            if backup:
                db.tribe_trophies.insert_many(backup)


# ---- Clip reply
class TestClipReply:
    def test_setup_match_and_react(self, ctx):
        for k in ("a", "b", "c"):
            r = requests.put(f"{BASE}/gamer/me", headers=H(ctx[k]["token"]), json={"games": [f"TESTGame{U}"], "platforms": ["PC"]})
            assert r.status_code == 200, r.text
        for x, y in (("a", "b"), ("b", "a")):
            assert requests.post(f"{BASE}/gamer/swipe", headers=H(ctx[x]["token"]), json={"user_id": ctx[y]["id"], "like": True}).status_code == 200
        ctx["bclip"] = pin_clip(ctx["b"]["token"], "TEST_ b clutch")
        r = requests.post(f"{BASE}/gamer/clip-react", headers=H(ctx["a"]["token"]), json={"user_id": ctx["b"]["id"], "emoji": "🔥"})
        assert r.status_code == 200, r.text
        m = r.json()
        assert m["kind"] == "clip_react" and m["clip"]["post_id"] == ctx["bclip"], m

    def test_messages_include_clip(self, ctx):
        lst = requests.get(f"{BASE}/messages/{ctx['a']['id']}", headers=H(ctx["b"]["token"])).json()
        lst = lst if isinstance(lst, list) else lst.get("messages", [])
        cr = [x for x in lst if x.get("kind") == "clip_react"]
        assert cr and cr[0]["clip"]["post_id"] == ctx["bclip"], lst

    def test_not_match_404(self, ctx):
        r = requests.post(f"{BASE}/gamer/clip-reply", headers=H(ctx["b"]["token"]), json={"user_id": ctx["c"]["id"]})
        assert r.status_code == 404, r.text

    def test_no_clip_400(self, ctx):
        r = requests.post(f"{BASE}/gamer/clip-reply", headers=H(ctx["a"]["token"]), json={"user_id": ctx["b"]["id"]})
        assert r.status_code == 400, r.text

    def test_reply_creates_dm_and_rate_limit(self, ctx):
        r = requests.post(f"{BASE}/gamer/clip-reply", headers=H(ctx["b"]["token"]), json={"user_id": ctx["a"]["id"]})
        assert r.status_code == 200, r.text
        m = r.json()
        assert m["kind"] == "clip_reply" and m["clip"]["post_id"] == ctx["bclip"] and m["sender_id"] == ctx["b"]["id"], m
        lst = requests.get(f"{BASE}/messages/{ctx['b']['id']}", headers=H(ctx["a"]["token"])).json()
        lst = lst if isinstance(lst, list) else lst.get("messages", [])
        assert any(x["message_id"] == m["message_id"] and x.get("kind") == "clip_reply" and x.get("clip") for x in lst)
        codes = [requests.post(f"{BASE}/gamer/clip-reply", headers=H(ctx["b"]["token"]), json={"user_id": ctx["a"]["id"]}).status_code for _ in range(3)]
        assert codes == [200, 200, 429], codes


# ---- Silver gift
class TestSilverGift:
    def _since(self, ctx, who, days):
        db.subscriptions.update_one({"subscriber_id": ctx[who]["id"], "streamer_id": ctx["h"]["id"]}, {"$set": {"since": NOW() - timedelta(days=days)}})

    def _coins(self, ctx, who):
        return db.users.find_one({"user_id": ctx[who]["id"]}, {"coins": 1}).get("coins", 0)

    def _sub(self, ctx, who):
        return db.subscriptions.find_one({"subscriber_id": ctx[who]["id"], "streamer_id": ctx["h"]["id"]}, {"_id": 0})

    def test_family_validation(self, ctx):
        h = H(ctx["h"]["token"])
        for bad in ("nope", "yacht"):
            assert requests.put(f"{BASE}/me/family", headers=h, json={"silver_gift": bad}).status_code == 400, bad
        r = requests.put(f"{BASE}/me/family", headers=h, json={"family_name": "TEST Wolves", "family_emoji": "🐺", "gold_gift": "diamond", "silver_gift": "star"})
        assert r.status_code == 200, r.text
        assert r.json()["family_silver_gift"] == "star" and r.json()["family_gold_gift"] == "diamond", r.json()
        assert requests.put(f"{BASE}/me/family", headers=h, json={"silver_gift": "diamond"}).status_code == 400  # equal
        assert requests.put(f"{BASE}/me/family", headers=h, json={"silver_gift": "rocket"}).status_code == 400  # silver only > gold
        assert requests.put(f"{BASE}/me/family", headers=h, json={"gold_gift": "fire"}).status_code == 400  # gold only < silver
        assert requests.put(f"{BASE}/me/family", headers=h, json={"gold_gift": "star", "silver_gift": "diamond"}).status_code == 400
        u = db.users.find_one({"user_id": ctx["h"]["id"]})
        assert u["family_silver_gift"] == "star" and u["family_gold_gift"] == "diamond"
        # off works
        r = requests.put(f"{BASE}/me/family", headers=h, json={"silver_gift": ""})
        assert r.status_code == 200 and r.json()["family_silver_gift"] == ""
        r = requests.put(f"{BASE}/me/family", headers=h, json={"silver_gift": "star"})
        assert r.json()["family_silver_gift"] == "star"

    def test_setup_subs_live(self, ctx):
        h = H(ctx["h"]["token"])
        assert requests.put(f"{BASE}/me/subscription", headers=h, json={"enabled": True, "price_coins": 20, "perks": ""}).status_code == 200
        for k in ("s1", "s2"):
            db.users.update_one({"user_id": ctx[k]["id"]}, {"$set": {"coins": 5000}})
            r = requests.post(f"{BASE}/users/{ctx['h']['id']}/subscribe", headers=H(ctx[k]["token"]))
            assert r.status_code == 200, r.text
        r = requests.post(f"{BASE}/streams", headers=h, json={"title": "TEST_ i56 live", "category": "Gaming"})
        assert r.status_code == 200, r.text
        ctx["sid"] = r.json()["stream_id"]
        ctx["sids"].append(ctx["sid"])
        db.users.update_one({"user_id": ctx["h"]["id"]}, {"$set": {"coins": 10000}})

    def test_silver_join_gift_once(self, ctx):
        sid = ctx["sid"]
        self._since(ctx, "s1", 95)
        h0, s0 = self._coins(ctx, "h"), self._coins(ctx, "s1")
        assert requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(ctx["s1"]["token"])).status_code == 200
        assert self._coins(ctx, "h") == h0 - 50 and self._coins(ctx, "s1") == s0 + 50
        sub = self._sub(ctx, "s1")
        assert sub.get("silver_gift_sent") is True and not sub.get("gold_gift_sent"), sub
        tx = db.transactions.find_one({"user_id": ctx["h"]["id"], "type": "anniversary_gift_sent"}, {"_id": 0})
        assert tx and tx["tier"] == "silver" and tx["gift"] == "star" and tx["amount"] == -50, tx
        tg = list(db.stream_chat.find({"stream_id": sid, "kind": "thank_gift"}, {"_id": 0}))
        assert len(tg) == 1 and "for going Silver" in tg[0]["text"] and tg[0]["gift"] == "star", tg
        dm = db.messages.find_one({"sender_id": ctx["h"]["id"], "recipient_id": ctx["s1"]["id"]}, {"_id": 0})
        assert dm and "3 months" in dm["text"], dm
        requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(ctx["s1"]["token"]))
        assert self._coins(ctx, "h") == h0 - 50
        assert db.stream_chat.count_documents({"stream_id": sid, "kind": "thank_gift"}) == 1

    def test_gold_later_separate(self, ctx):
        sid = ctx["sid"]
        self._since(ctx, "s1", 185)
        h0, s0 = self._coins(ctx, "h"), self._coins(ctx, "s1")
        assert requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(ctx["s1"]["token"])).status_code == 200
        assert self._coins(ctx, "h") == h0 - 100 and self._coins(ctx, "s1") == s0 + 100
        sub = self._sub(ctx, "s1")
        assert sub.get("gold_gift_sent") is True and sub.get("silver_gift_sent") is True
        assert db.stream_chat.count_documents({"stream_id": sid, "kind": "thank_gift"}) == 2
        assert db.stream_chat.count_documents({"stream_id": sid, "kind": "tier_up", "user_id": ctx["s1"]["id"], "tier": "gold"}) == 1
        assert db.messages.count_documents({"sender_id": ctx["h"]["id"], "recipient_id": ctx["s1"]["id"], "text": {"$regex": "6 months"}}) == 1

    def test_broke_host_retry(self, ctx):
        sid = ctx["sid"]
        db.users.update_one({"user_id": ctx["h"]["id"]}, {"$set": {"coins": 10}})
        self._since(ctx, "s2", 92)
        s0 = self._coins(ctx, "s2")
        assert requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(ctx["s2"]["token"])).status_code == 200
        assert self._coins(ctx, "s2") == s0 and self._coins(ctx, "h") == 10
        assert self._sub(ctx, "s2").get("silver_gift_sent") is False
        db.users.update_one({"user_id": ctx["h"]["id"]}, {"$set": {"coins": 1000}})
        assert requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(ctx["s2"]["token"])).status_code == 200
        assert self._coins(ctx, "s2") == s0 + 50, self._sub(ctx, "s2")
        assert self._sub(ctx, "s2").get("silver_gift_sent") is True
