# Iteration 52: Family emoji (any emoji incl. ZWJ) + chat colour perk, Tribe Events (game nights + RSVP + .ics), Gamer deck filters.
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
TAG = f"test_i52_{uuid.uuid4().hex[:6]}"
iso = lambda d: d.astimezone(timezone.utc).isoformat()  # noqa: E731
future = lambda **kw: iso(datetime.now(timezone.utc) + timedelta(**kw))  # noqa: E731


def reg(name, birthdate="1990-01-01"):
    email = f"test_i52_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": birthdate, "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"]}


@pytest.fixture(scope="module")
def ctx():
    c = {k: reg(f"TEST_I52{k}") for k in ("a", "b", "c", "h", "s", "x", "y")}
    c["sids"] = []
    db.users.update_one({"user_id": c["s"]["id"]}, {"$set": {"coins": 5000}})
    yield c
    ids = [v["id"] for v in c.values() if isinstance(v, dict) and "id" in v]
    for sid in c["sids"]:
        requests.post(f"{BASE}/streams/{sid}/end", headers=H(c["h"]["token"]))
        for col in ("stream_gifts", "stream_viewers", "stream_chat"):
            db[col].delete_many({"stream_id": sid})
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


# ---- Family emoji / chat colour
class TestFamilySettings:
    @pytest.mark.parametrize("em", ["👨‍👩‍👧‍👦", "🏳️‍🌈", "🦉", "🔥✨", "🇯🇵"])
    def test_any_emoji_ok(self, ctx, em):
        r = requests.put(f"{BASE}/me/family", headers=H(ctx["h"]["token"]), json={"family_emoji": em})
        assert r.status_code == 200, r.text
        assert r.json()["family_emoji"] == em

    @pytest.mark.parametrize("bad", ["abc", "🔥a", "12", "🔥 🔥"])
    def test_letters_digits_rejected(self, ctx, bad):
        r = requests.put(f"{BASE}/me/family", headers=H(ctx["h"]["token"]), json={"family_emoji": bad})
        assert r.status_code == 400, r.text

    def test_chat_color(self, ctx):
        h = H(ctx["h"]["token"])
        r = requests.put(f"{BASE}/me/family", headers=h, json={"chat_color": "#ffd166"})
        assert r.status_code == 200 and r.json()["family_chat_color"] == "#FFD166", r.text
        assert requests.put(f"{BASE}/me/family", headers=h, json={"chat_color": "red"}).status_code == 400
        r = requests.put(f"{BASE}/me/family", headers=h, json={"chat_color": ""})
        assert r.status_code == 200 and r.json()["family_chat_color"] == "", r.text


# ---- Family perks in live chat
class TestFamilyChatPerk:
    def test_sub_chat_has_color_and_fav(self, ctx):
        h = H(ctx["h"]["token"])
        assert requests.put(f"{BASE}/me/family", headers=h, json={"family_name": "TEST Owls", "family_emoji": "🦉", "chat_color": "#FFD166"}).status_code == 200
        assert requests.put(f"{BASE}/me/subscription", headers=h, json={"enabled": True, "price_coins": 20, "perks": ""}).status_code == 200
        db.users.update_one({"user_id": ctx["s"]["id"]}, {"$set": {"avatar": "https://example.com/TEST_av.png"}})
        assert requests.post(f"{BASE}/users/{ctx['h']['id']}/subscribe", headers=H(ctx["s"]["token"])).status_code == 200
        r = requests.post(f"{BASE}/streams", headers=h, json={"title": "TEST_ i52 live", "category": "Gaming"})
        assert r.status_code == 200, r.text
        sid = r.json()["stream_id"]
        ctx["sids"].append(sid)
        for k, txt in (("s", "hello from sub"), ("h", "hi host here"), ("c", "random viewer")):
            pr = requests.post(f"{BASE}/streams/{sid}/chat", headers=H(ctx[k]["token"]), json={"text": txt})
            assert pr.status_code == 200, pr.text
        live = requests.get(f"{BASE}/streams/{sid}/live", headers=H(ctx["c"]["token"]))
        assert live.status_code == 200, live.text
        by = {c["text"]: c for c in live.json()["chat"]}
        sub = by["hello from sub"]
        assert sub["fb"]["chat_color"] == "#FFD166" and sub["fb"]["sub"] is True and sub["fb"]["emoji"] == "🦉"
        assert sub["fav"] == "https://example.com/TEST_av.png"
        host = by["hi host here"]
        assert host["fb"]["sub"] is False and not host.get("fav")
        assert by["random viewer"]["fb"] is None and not by["random viewer"].get("fav")
        requests.post(f"{BASE}/streams/{sid}/end", headers=h)


# ---- Tribe events
class TestTribeEvents:
    def test_setup(self, ctx):
        r = requests.post(f"{BASE}/tribes", headers=H(ctx["a"]["token"]), json={"tag": TAG, "description": "TEST_ tribe", "game": "Valorant"})
        assert r.status_code == 200, r.text
        assert requests.post(f"{BASE}/tribes/{TAG}/join", headers=H(ctx["b"]["token"])).status_code == 200

    def test_non_member_forbidden(self, ctx):
        r = requests.post(f"{BASE}/tribes/{TAG}/events", headers=H(ctx["c"]["token"]), json={"title": "TEST_ x", "starts_at": future(hours=2)})
        assert r.status_code == 403, r.text
        assert requests.get(f"{BASE}/tribes/{TAG}/events", headers=H(ctx["c"]["token"])).status_code == 403

    def test_window_and_title(self, ctx):
        h = H(ctx["a"]["token"])
        for t in (future(minutes=2), future(days=61), iso(datetime.now(timezone.utc) - timedelta(hours=1))):
            assert requests.post(f"{BASE}/tribes/{TAG}/events", headers=h, json={"title": "TEST_ w", "starts_at": t}).status_code == 400
        assert requests.post(f"{BASE}/tribes/{TAG}/events", headers=h, json={"title": "   ", "starts_at": future(hours=2)}).status_code == 400

    def test_create_list_rsvp_ics_cancel(self, ctx):
        ha, hb = H(ctx["a"]["token"]), H(ctx["b"]["token"])
        r = requests.post(f"{BASE}/tribes/{TAG}/events", headers=ha, json={"title": "TEST_ Ranked night", "game": "Valorant", "starts_at": future(days=1)})
        assert r.status_code == 200, r.text
        e = r.json()
        eid = e["event_id"]
        assert e["going"] is True and e["going_count"] == 1 and e["is_creator"] is True and e["game"] == "Valorant"
        msgs = requests.get(f"{BASE}/tribes/{TAG}/messages", headers=hb).json()
        txts = [m.get("text", "") for m in (msgs if isinstance(msgs, list) else msgs.get("messages", []))]
        assert any("New game night: TEST_ Ranked night" in t for t in txts), txts[-3:]
        lst = requests.get(f"{BASE}/tribes/{TAG}/events", headers=hb).json()
        mine = [x for x in lst if x["event_id"] == eid][0]
        assert mine["going"] is False and mine["is_creator"] is False and mine["going_count"] == 1
        r1 = requests.post(f"{BASE}/tribes/events/{eid}/rsvp", headers=hb).json()
        assert r1["going"] is True and r1["going_count"] == 2
        r2 = requests.post(f"{BASE}/tribes/events/{eid}/rsvp", headers=hb).json()
        assert r2["going"] is False and r2["going_count"] == 1
        assert requests.post(f"{BASE}/tribes/events/{eid}/rsvp", headers=H(ctx["c"]["token"])).status_code == 403
        ics = requests.get(f"{BASE}/tribes/events/{eid}.ics")
        assert ics.status_code == 200 and "text/calendar" in ics.headers["content-type"]
        assert "BEGIN:VEVENT" in ics.text and "DTSTART:" in ics.text and "TEST_ Ranked night" in ics.text
        assert requests.delete(f"{BASE}/tribes/events/{eid}", headers=hb).status_code == 404
        assert requests.delete(f"{BASE}/tribes/events/{eid}", headers=ha).status_code == 200
        assert eid not in [x["event_id"] for x in requests.get(f"{BASE}/tribes/{TAG}/events", headers=ha).json()]
        assert requests.get(f"{BASE}/tribes/events/{eid}.ics").status_code == 404
        assert requests.post(f"{BASE}/tribes/events/{eid}/rsvp", headers=hb).status_code == 404

    def test_max_five_upcoming(self, ctx):
        hb = H(ctx["b"]["token"])
        for i in range(5):
            r = requests.post(f"{BASE}/tribes/{TAG}/events", headers=hb, json={"title": f"TEST_ n{i}", "starts_at": future(days=i + 1)})
            assert r.status_code == 200, r.text
        r = requests.post(f"{BASE}/tribes/{TAG}/events", headers=hb, json={"title": "TEST_ n6", "starts_at": future(days=7)})
        assert r.status_code == 400 and "5" in r.text
        lst = requests.get(f"{BASE}/tribes/{TAG}/events", headers=hb).json()
        assert [x["starts_at"] for x in lst] == sorted(x["starts_at"] for x in lst)


# ---- Gamer deck filters
class TestDeckFilters:
    def test_filters(self, ctx):
        for k, body in (("x", {"games": ["TESTGameZ", "Valorant"], "platforms": ["PC"], "styles": ["Competitive"]}),
                        ("y", {"games": ["TESTGameZ"], "platforms": ["Switch"], "styles": ["Chill"]}),
                        ("a", {"games": ["Valorant"], "platforms": ["PC"], "styles": ["Casual"]})):
            r = requests.put(f"{BASE}/gamer/me", headers=H(ctx[k]["token"]), json=body)
            assert r.status_code == 200, r.text
        h = H(ctx["a"]["token"])
        ids = lambda **p: {c["user"]["user_id"] for c in requests.get(f"{BASE}/gamer/deck", headers=h, params=p).json()}  # noqa: E731
        x, y = ctx["x"]["id"], ctx["y"]["id"]
        g = ids(game="testgamez")
        assert x in g and y in g
        assert ids(game="TESTGameZ", platform="Switch") & {x, y} == {y}
        assert ids(game="TESTGameZ", style="Competitive") & {x, y} == {x}
        assert ids(game="TESTGameZ", platform="Xbox") & {x, y} == set()
        allc = requests.get(f"{BASE}/gamer/deck", headers=h, params={"platform": "PC"}).json()
        assert all("PC" in c.get("platforms", []) for c in allc)
