# Iteration 55: Tribe Badges on gamer cards, Clip Reactions (DM), Anniversary (gold) Gifts.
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
TAG, TAG2 = f"test_i55a_{U}", f"test_i55b_{U}"
NOW = lambda: datetime.now(timezone.utc)  # noqa: E731


def reg(name):
    email = f"test_i55_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"]}


def mk_mp4(path, dur):
    import imageio_ffmpeg
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=10", "-t", str(dur),
                    "-pix_fmt", "yuv420p", path], check=True, timeout=60)


def restart_backend():
    subprocess.run(["sudo", "supervisorctl", "restart", "backend"], check=True, timeout=60)
    for _ in range(60):
        try:
            if requests.get(f"{BASE}/gifts/catalog", timeout=3).status_code in (200, 401, 403):
                return
        except Exception:
            pass
        time.sleep(1)


@pytest.fixture(scope="module")
def ctx():
    c = {k: reg(f"TEST_I55{k}") for k in ("a", "b", "c", "h", "s1", "s2", "s3")}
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
    for t in (TAG, TAG2):
        db.tribe_messages.delete_many({"tag": t})
        db.tribe_events.delete_many({"tag": t})
        db.tribes.delete_many({"tag": t})
    db.gamer_profiles.delete_many({"user_id": {"$in": ids}})
    db.gamer_swipes.delete_many({"$or": [{"from_id": {"$in": ids}}, {"to_id": {"$in": ids}}]})
    db.messages.delete_many({"$or": [{"sender_id": {"$in": ids}}, {"recipient_id": {"$in": ids}}]})
    db.contact_perms.delete_many({"$or": [{"owner_id": {"$in": ids}}, {"other_id": {"$in": ids}}]})
    db.subscriptions.delete_many({"$or": [{"subscriber_id": {"$in": ids}}, {"streamer_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "ledger", "live_alerts", "wallets"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})


# ---- Tribe badges
class TestTribeBadges:
    def test_setup_tribes_and_profiles(self, ctx):
        a, b, c = (H(ctx[k]["token"]) for k in ("a", "b", "c"))
        assert requests.post(f"{BASE}/tribes", headers=a, json={"tag": TAG, "description": "TEST_ tribe", "game": "Valorant"}).status_code == 200
        assert requests.post(f"{BASE}/tribes/{TAG}/join", headers=b).status_code == 200
        assert requests.post(f"{BASE}/tribes/{TAG}/messages", headers=b, json={"text": "TEST gg"}).status_code == 200
        e = requests.post(f"{BASE}/tribes/{TAG}/events", headers=a, json={"title": "TEST_ night", "starts_at": (NOW() + timedelta(days=2)).isoformat()})
        assert e.status_code == 200, e.text
        # inactive tribe (members only) -> no badge even if ranked
        assert requests.post(f"{BASE}/tribes", headers=a, json={"tag": TAG2, "description": "TEST_ idle", "game": "Valorant"}).status_code == 200
        for k in ("a", "b", "c"):
            r = requests.put(f"{BASE}/gamer/me", headers=H(ctx[k]["token"]), json={"games": [f"TESTGame{U}"], "platforms": ["PC"]})
            assert r.status_code == 200, r.text
        lb = requests.get(f"{BASE}/tribes-leaderboard", headers=c).json()
        rank = {r["tag"]: r for r in lb}
        assert TAG in rank and rank[TAG]["rank"] <= 3, lb[:4]
        ctx["rank"] = rank[TAG]["rank"]
        ctx["rank2"] = rank.get(TAG2, {}).get("rank")
        restart_backend()  # bust the 1h in-process champions cache

    def test_deck_card_has_badges(self, ctx):
        deck = requests.get(f"{BASE}/gamer/deck", headers=H(ctx["c"]["token"]), params={"game": f"TESTGame{U}"})
        assert deck.status_code == 200, deck.text
        cards = {x["user"]["user_id"]: x for x in deck.json()}
        assert ctx["a"]["id"] in cards, list(cards)
        ca = cards[ctx["a"]["id"]]
        assert ca["tribe_badges"] == [{"tag": TAG, "rank": ctx["rank"]}], (ca["tribes"], ca["tribe_badges"], ctx["rank2"])
        assert all(bd["tag"] != TAG2 for bd in ca["tribe_badges"])
        cc = requests.get(f"{BASE}/gamer/deck", headers=H(ctx["a"]["token"]), params={"game": f"TESTGame{U}"}).json()
        cb = next(x for x in cc if x["user"]["user_id"] == ctx["b"]["id"])
        assert cb["tribe_badges"] == [{"tag": TAG, "rank": ctx["rank"]}]

    def test_matches_have_badges(self, ctx):
        assert requests.post(f"{BASE}/gamer/swipe", headers=H(ctx["a"]["token"]), json={"user_id": ctx["b"]["id"], "like": True}).status_code == 200
        assert requests.post(f"{BASE}/gamer/swipe", headers=H(ctx["b"]["token"]), json={"user_id": ctx["a"]["id"], "like": True}).status_code == 200
        m = requests.get(f"{BASE}/gamer/matches", headers=H(ctx["b"]["token"])).json()
        row = next(x for x in m if x["user"]["user_id"] == ctx["a"]["id"])
        assert row["tribe_badges"] == [{"tag": TAG, "rank": ctx["rank"]}]
        # c has no tribe -> empty list
        assert isinstance(row["tribe_badges"], list)


# ---- Clip reactions
class TestClipReact:
    def test_setup_clip(self, ctx):
        tok = ctx["b"]["token"]
        mk_mp4("/tmp/i55.mp4", 2)
        with open("/tmp/i55.mp4", "rb") as f:
            up = requests.post(f"{BASE}/upload", headers=H(tok), files={"file": ("i55.mp4", f, "video/mp4")})
        assert up.status_code == 200, up.text
        p = requests.post(f"{BASE}/posts", headers=H(tok), json={"image": up.json()["path"], "caption": "TEST_ ace clutch", "media_type": "video"})
        assert p.status_code == 200, p.text
        ctx["vid"] = p.json()["post_id"]
        r = requests.put(f"{BASE}/gamer/me/clip", headers=H(tok), json={"post_id": ctx["vid"]})
        assert r.status_code == 200, r.text

    def test_bad_emoji_400(self, ctx):
        r = requests.post(f"{BASE}/gamer/clip-react", headers=H(ctx["a"]["token"]), json={"user_id": ctx["b"]["id"], "emoji": "💩"})
        assert r.status_code == 400, r.text

    def test_not_match_404(self, ctx):
        r = requests.post(f"{BASE}/gamer/clip-react", headers=H(ctx["c"]["token"]), json={"user_id": ctx["b"]["id"], "emoji": "🔥"})
        assert r.status_code == 404, r.text

    def test_no_clip_404(self, ctx):
        r = requests.post(f"{BASE}/gamer/clip-react", headers=H(ctx["b"]["token"]), json={"user_id": ctx["a"]["id"], "emoji": "🔥"})
        assert r.status_code == 404, r.text

    def test_react_creates_dm(self, ctx):
        r = requests.post(f"{BASE}/gamer/clip-react", headers=H(ctx["a"]["token"]), json={"user_id": ctx["b"]["id"], "emoji": "❤️"})
        assert r.status_code == 200, r.text
        m = r.json()
        assert m["text"].startswith("❤️") and "ace clutch" in m["text"], m
        msgs = requests.get(f"{BASE}/messages/{ctx['b']['id']}", headers=H(ctx["a"]["token"])).json()
        lst = msgs if isinstance(msgs, list) else msgs.get("messages", [])
        assert any(x.get("text") == m["text"] for x in lst), str(msgs)[:400]
        raw = db.messages.find_one({"sender_id": ctx["a"]["id"], "recipient_id": ctx["b"]["id"]}, {"_id": 0})
        assert raw["post_id"] == ctx["vid"]
        for o, t in (("a", "b"), ("b", "a")):
            p = db.contact_perms.find_one({"owner_id": ctx[o]["id"], "other_id": ctx[t]["id"], "kind": "chat"})
            assert p and p["status"] == "accepted", (o, p)
        conv = requests.get(f"{BASE}/conversations", headers=H(ctx["b"]["token"])).json()
        row = next(x for x in conv if (x.get("user") or {}).get("user_id") == ctx["a"]["id"])
        assert row["request"] is False, row


# ---- Anniversary gifts
class TestGoldGift:
    def _since(self, ctx, who, days):
        db.subscriptions.update_one({"subscriber_id": ctx[who]["id"], "streamer_id": ctx["h"]["id"]}, {"$set": {"since": NOW() - timedelta(days=days)}})

    def _coins(self, ctx, who):
        return db.users.find_one({"user_id": ctx[who]["id"]}, {"coins": 1}).get("coins", 0)

    def _sub(self, ctx, who):
        return db.subscriptions.find_one({"subscriber_id": ctx[who]["id"], "streamer_id": ctx["h"]["id"]}, {"_id": 0})

    def test_set_family_gift_validation(self, ctx):
        h = H(ctx["h"]["token"])
        for bad in ("yacht", "nope"):
            assert requests.put(f"{BASE}/me/family", headers=h, json={"gold_gift": bad}).status_code == 400
        r = requests.put(f"{BASE}/me/family", headers=h, json={"family_name": "TEST Lions", "family_emoji": "🦁", "gold_gift": "trophy"})
        assert r.status_code == 200, r.text
        assert r.json().get("family_gold_gift") == "trophy", r.json()
        r = requests.put(f"{BASE}/me/family", headers=h, json={"gold_gift": "star"})
        assert r.json().get("family_gold_gift") == "star"
        cat = requests.get(f"{BASE}/gifts/catalog", headers=h).json()
        cat = cat if isinstance(cat, list) else cat.get("gifts", [])
        ctx["gcoins"] = next(g["coins"] for g in cat if g["id"] == "star")

    def test_setup_subs_and_live(self, ctx):
        h = H(ctx["h"]["token"])
        assert requests.put(f"{BASE}/me/subscription", headers=h, json={"enabled": True, "price_coins": 20, "perks": ""}).status_code == 200
        for k in ("s1", "s2", "s3"):
            db.users.update_one({"user_id": ctx[k]["id"]}, {"$set": {"coins": 5000}})
            r = requests.post(f"{BASE}/users/{ctx['h']['id']}/subscribe", headers=H(ctx[k]["token"]))
            assert r.status_code == 200, r.text
        r = requests.post(f"{BASE}/streams", headers=h, json={"title": "TEST_ i55 live", "category": "Gaming"})
        assert r.status_code == 200, r.text
        ctx["sid"] = r.json()["stream_id"]
        ctx["sids"].append(ctx["sid"])
        db.users.update_one({"user_id": ctx["h"]["id"]}, {"$set": {"coins": 10000}})

    def test_gold_join_sends_gift_once(self, ctx):
        sid, g = ctx["sid"], ctx["gcoins"]
        self._since(ctx, "s1", 185)
        h0, s0 = self._coins(ctx, "h"), self._coins(ctx, "s1")
        assert requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(ctx["s1"]["token"])).status_code == 200
        assert self._coins(ctx, "h") == h0 - g and self._coins(ctx, "s1") == s0 + g
        assert self._sub(ctx, "s1").get("gold_gift_sent") is True
        assert db.transactions.find_one({"user_id": ctx["h"]["id"], "type": "anniversary_gift_sent", "amount": -g})
        assert db.transactions.find_one({"user_id": ctx["s1"]["id"], "type": "anniversary_gift_received", "amount": g})
        tg = list(db.stream_chat.find({"stream_id": sid, "kind": "thank_gift"}, {"_id": 0}))
        assert len(tg) == 1 and tg[0]["gift"] == "star" and tg[0]["user_id"] == ctx["h"]["id"], tg
        dm = db.messages.find_one({"sender_id": ctx["h"]["id"], "recipient_id": ctx["s1"]["id"]}, {"_id": 0})
        assert dm and "🎁" in dm["text"], dm
        # repeat join + chat: no second gift
        requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(ctx["s1"]["token"]))
        requests.post(f"{BASE}/streams/{sid}/chat", headers=H(ctx["s1"]["token"]), json={"text": "TEST gold hi"})
        assert self._coins(ctx, "h") == h0 - g
        assert db.stream_chat.count_documents({"stream_id": sid, "kind": "thank_gift"}) == 1

    def test_thank_gift_in_live_feed(self, ctx):
        live = requests.get(f"{BASE}/streams/{ctx['sid']}/live", headers=H(ctx["s3"]["token"]))
        assert live.status_code == 200, live.text
        items = [c for c in live.json()["chat"] if c.get("kind") == "thank_gift"]
        assert items and items[0].get("gift") == "star", live.json()["chat"][-3:]

    def test_host_broke_no_move(self, ctx):
        sid = ctx["sid"]
        db.users.update_one({"user_id": ctx["h"]["id"]}, {"$set": {"coins": 0}})
        self._since(ctx, "s2", 200)
        s0 = self._coins(ctx, "s2")
        assert requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(ctx["s2"]["token"])).status_code == 200
        assert self._coins(ctx, "h") == 0 and self._coins(ctx, "s2") == s0
        assert self._sub(ctx, "s2").get("gold_gift_sent") is False
        ctx["s2c"] = s0

    def test_host_broke_retry_later(self, ctx):
        """Spec: 'if host lacks coins nothing moves and it can retry later'."""
        sid = ctx["sid"]
        db.users.update_one({"user_id": ctx["h"]["id"]}, {"$set": {"coins": 10000}})
        requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(ctx["s2"]["token"]))
        requests.post(f"{BASE}/streams/{sid}/chat", headers=H(ctx["s2"]["token"]), json={"text": "TEST retry hi"})
        assert self._coins(ctx, "s2") == ctx["s2c"] + ctx["gcoins"], ("no retry", self._sub(ctx, "s2"))

    def test_gift_off_no_gift(self, ctx):
        sid = ctx["sid"]
        r = requests.put(f"{BASE}/me/family", headers=H(ctx["h"]["token"]), json={"gold_gift": ""})
        assert r.status_code == 200 and r.json().get("family_gold_gift") == ""
        h0 = self._coins(ctx, "h")
        self._since(ctx, "s3", 190)
        assert requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(ctx["s3"]["token"])).status_code == 200
        assert self._coins(ctx, "h") == h0
        assert db.stream_chat.count_documents({"stream_id": sid, "kind": "tier_up", "user_id": ctx["s3"]["id"], "tier": "gold"}) == 1
        assert not self._sub(ctx, "s3").get("gold_gift_sent")
