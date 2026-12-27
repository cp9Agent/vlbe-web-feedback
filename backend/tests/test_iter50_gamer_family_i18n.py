# Iteration 50: Gamer Match (cards, deck, swipe/match, reset passes; unmatch was removed), hashtag tribes, family emblem/emoji + live chat 'fb',
# handle_glow, recap card PNG with top gifters podium, AI translation (UI + content), language on register/me.
import io
import os
import uuid

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
TAG = f"test_i50_{uuid.uuid4().hex[:6]}"


def reg(name, language=None):
    email = f"test_i50pt_{uuid.uuid4().hex[:8]}@example.com"
    body = {"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}
    if language:
        body["language"] = language
    r = requests.post(f"{BASE}/auth/register", json=body)
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"], "username": d["user"]["username"], "user": d["user"]}


@pytest.fixture(scope="module")
def ctx():
    c = {"a": reg("TEST_I50a", "Spanish"), "b": reg("TEST_I50b"), "h": reg("TEST_I50h"), "g": reg("TEST_I50g")}
    for k in ("b", "g"):
        db.users.update_one({"user_id": c[k]["id"]}, {"$set": {"coins": 5000}})
    yield c
    ids = [v["id"] for v in c.values() if isinstance(v, dict) and "id" in v]
    if c.get("sid"):
        requests.post(f"{BASE}/streams/{c['sid']}/end", headers=H(c["h"]["token"]))
        for col in ("stream_gifts", "stream_viewers", "stream_chat"):
            db[col].delete_many({"stream_id": c["sid"]})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.gamer_profiles.delete_many({"user_id": {"$in": ids}})
    db.gamer_swipes.delete_many({"$or": [{"from_id": {"$in": ids}}, {"to_id": {"$in": ids}}]})
    db.tribe_members.delete_many({"user_id": {"$in": ids}})
    db.tribes.delete_many({"tag": TAG})
    db.subscriptions.delete_many({"$or": [{"subscriber_id": {"$in": ids}}, {"streamer_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "ledger", "live_alerts", "wallets"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})


# ---- language on register / auth/me / PATCH /me
class TestLanguage:
    def test_register_language_and_me(self, ctx):
        me = requests.get(f"{BASE}/auth/me", headers=H(ctx["a"]["token"])).json()
        assert me["language"] == "Spanish" and me["language_set"] is True
        me_b = requests.get(f"{BASE}/auth/me", headers=H(ctx["b"]["token"])).json()
        assert me_b["language"] == "English (US)" and me_b["language_set"] is False

    def test_patch_language(self, ctx):
        r = requests.patch(f"{BASE}/me", headers=H(ctx["b"]["token"]), json={"language": "English (US)"})
        assert r.status_code == 200, r.text
        me = requests.get(f"{BASE}/auth/me", headers=H(ctx["b"]["token"])).json()
        assert me["language_set"] is True and me["language"] == "English (US)"

    def test_ui_translate_no_auth_and_cache(self):
        s = ["Settings", "Go live"]
        r = requests.post(f"{BASE}/i18n/translate", json={"lang": "Spanish", "strings": s}, timeout=90)
        assert r.status_code == 200, r.text
        m = r.json()["map"]
        assert set(s) <= set(m) and m["Settings"] != "Settings", m
        assert db.ui_translations.find_one({"lang": "spanish", "src": "Go live"})
        en = requests.post(f"{BASE}/i18n/translate", json={"lang": "English (US)", "strings": s}).json()
        assert en["map"] == {}

    def test_content_translate_uses_user_language(self, ctx):
        r = requests.post(f"{BASE}/translate", headers=H(ctx["a"]["token"]), json={"text": "Good morning my friends, see you on the live tonight"}, timeout=90)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["lang"] == "Spanish" and d["text"] != "Good morning my friends, see you on the live tonight", d
        assert requests.post(f"{BASE}/translate", json={"text": "hi"}).status_code in (401, 403)
        assert requests.post(f"{BASE}/translate", headers=H(ctx["a"]["token"]), json={"text": "  "}).status_code == 400


# ---- Gamer Match
class TestGamer:
    def test_deck_requires_card(self, ctx):
        assert requests.get(f"{BASE}/gamer/deck", headers=H(ctx["a"]["token"])).status_code == 400

    def test_card_save_validation_and_get(self, ctx):
        assert requests.put(f"{BASE}/gamer/me", headers=H(ctx["a"]["token"]), json={"games": []}).status_code == 400
        for k, games in (("a", ["Valorant", "Minecraft"]), ("b", ["valorant"])):
            r = requests.put(f"{BASE}/gamer/me", headers=H(ctx[k]["token"]),
                             json={"games": games, "platforms": ["PC", "Bogus"], "styles": ["Chill"], "bio": "TEST_ bio", "looking_for": "duo"})
            assert r.status_code == 200, r.text
            assert r.json()["profile"]["platforms"] == ["PC"]
        g = requests.get(f"{BASE}/gamer/me", headers=H(ctx["a"]["token"])).json()
        assert g["profile"]["games"] == ["Valorant", "Minecraft"] and g["profile"]["bio"] == "TEST_ bio"

    def test_deck_and_mutual_match(self, ctx):
        deck = requests.get(f"{BASE}/gamer/deck", headers=H(ctx["a"]["token"])).json()
        ids = [c["user"]["user_id"] for c in deck]
        assert ctx["b"]["id"] in ids and ctx["a"]["id"] not in ids
        card = next(c for c in deck if c["user"]["user_id"] == ctx["b"]["id"])
        assert card["shared_games"] == ["valorant"]
        r1 = requests.post(f"{BASE}/gamer/swipe", headers=H(ctx["a"]["token"]), json={"user_id": ctx["b"]["id"], "like": True}).json()
        assert r1["match"] is False
        r2 = requests.post(f"{BASE}/gamer/swipe", headers=H(ctx["b"]["token"]), json={"user_id": ctx["a"]["id"], "like": True}).json()
        assert r2["match"] is True and r2["user"]["user_id"] == ctx["a"]["id"]
        m = requests.get(f"{BASE}/gamer/matches", headers=H(ctx["a"]["token"])).json()
        assert ctx["b"]["id"] in [x["user"]["user_id"] for x in m]
        deck2 = requests.get(f"{BASE}/gamer/deck", headers=H(ctx["a"]["token"])).json()
        assert ctx["b"]["id"] not in [c["user"]["user_id"] for c in deck2]

    def test_swipe_invalid(self, ctx):
        assert requests.post(f"{BASE}/gamer/swipe", headers=H(ctx["a"]["token"]), json={"user_id": ctx["a"]["id"], "like": True}).status_code == 404
        assert requests.post(f"{BASE}/gamer/swipe", headers=H(ctx["a"]["token"]), json={"user_id": ctx["h"]["id"], "like": True}).status_code == 404

    def test_unmatch_removed_and_reset_passes(self, ctx):
        # /gamer/unmatch was removed for App Store 2.5.19 compliance; matches stay connected.
        r = requests.post(f"{BASE}/gamer/unmatch/{ctx['b']['id']}", headers=H(ctx["a"]["token"]))
        assert r.status_code in (404, 405), r.text
        m = requests.get(f"{BASE}/gamer/matches", headers=H(ctx["a"]["token"])).json()
        assert ctx["b"]["id"] in [x["user"]["user_id"] for x in m]
        # Passing on someone removes them from the deck; reset-passes brings them back.
        p = requests.post(f"{BASE}/gamer/swipe", headers=H(ctx["a"]["token"]), json={"user_id": ctx["b"]["id"], "like": False})
        assert p.status_code == 200 and p.json()["match"] is False, p.text
        deck = requests.get(f"{BASE}/gamer/deck", headers=H(ctx["a"]["token"])).json()
        assert ctx["b"]["id"] not in [c["user"]["user_id"] for c in deck]
        r = requests.post(f"{BASE}/gamer/reset-passes", headers=H(ctx["a"]["token"])).json()
        assert r["restored"] >= 1
        deck = requests.get(f"{BASE}/gamer/deck", headers=H(ctx["a"]["token"])).json()
        assert ctx["b"]["id"] in [c["user"]["user_id"] for c in deck]


# ---- Tribes
class TestTribes:
    def test_create_normalizes_and_dup(self, ctx):
        r = requests.post(f"{BASE}/tribes", headers=H(ctx["a"]["token"]), json={"tag": "#" + TAG.upper(), "description": "TEST_ tribe"})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["tag"] == TAG and d["joined"] is True and d["is_owner"] is True and d["members"] == 1
        assert ctx["a"]["id"] in [u["user_id"] for u in d["member_list"]]
        assert requests.post(f"{BASE}/tribes", headers=H(ctx["b"]["token"]), json={"tag": TAG}).status_code == 409
        assert requests.post(f"{BASE}/tribes", headers=H(ctx["b"]["token"]), json={"tag": "#a"}).status_code == 400

    def test_search_join_leave_and_deck_filter(self, ctx):
        lst = requests.get(f"{BASE}/tribes", headers=H(ctx["b"]["token"]), params={"q": "#" + TAG[:8]}).json()
        assert TAG in [t["tag"] for t in lst]
        j = requests.post(f"{BASE}/tribes/{TAG}/join", headers=H(ctx["b"]["token"])).json()
        assert j["joined"] is True and j["members"] == 2 and j["is_owner"] is False
        j2 = requests.post(f"{BASE}/tribes/{TAG}/join", headers=H(ctx["b"]["token"])).json()
        assert j2["members"] == 2  # idempotent
        deck = requests.get(f"{BASE}/gamer/deck", headers=H(ctx["a"]["token"]), params={"tribe": "#" + TAG}).json()
        assert [c["user"]["user_id"] for c in deck] == [ctx["b"]["id"]]
        assert TAG in deck[0]["shared_tribes"]
        assert requests.post(f"{BASE}/tribes/{TAG}/leave", headers=H(ctx["b"]["token"])).json()["ok"]
        t = requests.get(f"{BASE}/tribes/{TAG}", headers=H(ctx["b"]["token"])).json()
        assert t["members"] == 1 and t["joined"] is False
        assert requests.get(f"{BASE}/tribes/nope_nonexistent_x", headers=H(ctx["b"]["token"])).status_code == 404


# ---- Family emblem / emoji, handle_glow
class TestFamily:
    def test_custom_emblem_and_emoji(self, ctx):
        r = requests.put(f"{BASE}/me/family", headers=H(ctx["h"]["token"]), json={
            "family_name": "TEST Fam", "family_emoji": "🔥", "emblem": {"type": "custom", "text": "TF", "bg": "#112233", "fg": "#ffffff", "shape": "hex"}})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["family_emoji"] == "🔥" and d["family_emblem"] == {"type": "custom", "text": "TF", "bg": "#112233", "fg": "#FFFFFF", "shape": "hex"}
        u = requests.get(f"{BASE}/users/{ctx['h']['id']}", headers=H(ctx["b"]["token"])).json()
        assert u["family_emoji"] == "🔥" and u["family_emblem"]["shape"] == "hex"

    def test_family_validation(self, ctx):
        t = H(ctx["h"]["token"])
        assert requests.put(f"{BASE}/me/family", headers=t, json={"family_emoji": "abc"}).status_code == 400
        assert requests.put(f"{BASE}/me/family", headers=t, json={"emblem": {"type": "custom", "text": "", "bg": "#112233"}}).status_code == 400
        assert requests.put(f"{BASE}/me/family", headers=t, json={"emblem": {"type": "custom", "text": "X", "shape": "star"}}).status_code == 400
        assert requests.put(f"{BASE}/me/family", headers=t, json={"emblem": {"type": "image", "path": "vybe/uploads/other/x.png"}}).status_code == 400
        assert requests.put(f"{BASE}/me/family", headers=t, json={"emblem": {"type": "weird"}}).status_code == 400

    def test_image_emblem_own_upload(self, ctx):
        from PIL import Image
        buf = io.BytesIO()
        Image.new("RGB", (64, 64), (255, 106, 0)).save(buf, "PNG")
        up = requests.post(f"{BASE}/upload", headers=H(ctx["g"]["token"]), files={"file": ("e.png", buf.getvalue(), "image/png")})
        if up.status_code != 200:
            pytest.skip(f"upload unavailable: {up.status_code}")
        path = up.json()["path"]
        # someone else's upload rejected
        assert requests.put(f"{BASE}/me/family", headers=H(ctx["h"]["token"]), json={"emblem": {"type": "image", "path": path}}).status_code == 400
        r = requests.put(f"{BASE}/me/family", headers=H(ctx["g"]["token"]), json={"emblem": {"type": "image", "path": path}})
        assert r.status_code == 200 and r.json()["family_emblem"] == {"type": "image", "path": path}
        c = requests.put(f"{BASE}/me/family", headers=H(ctx["g"]["token"]), json={"clear_emblem": True}).json()
        assert c["family_emblem"] is None

    def test_handle_glow(self, ctx):
        r = requests.put(f"{BASE}/me/name-colors", headers=H(ctx["b"]["token"]), json={"handle_glow": True})
        assert r.status_code == 200, r.text
        u = db.users.find_one({"user_id": ctx["b"]["id"]}, {"_id": 0, "style": 1})
        assert u["style"]["handle_glow"] is True
        pu = requests.get(f"{BASE}/users/{ctx['b']['id']}", headers=H(ctx["a"]["token"])).json()
        assert (pu.get("name_style") or pu.get("ns") or pu.get("style") or {}).get("handle_glow") is True or "handle_glow" in str(pu), pu.keys()
        requests.put(f"{BASE}/me/name-colors", headers=H(ctx["b"]["token"]), json={"handle_glow": False})
        assert not (db.users.find_one({"user_id": ctx["b"]["id"]}, {"_id": 0, "style": 1}).get("style") or {}).get("handle_glow")


# ---- Live: fb badge in chat + recap PNG with top gifters
class TestLiveFamilyRecap:
    def test_chat_fb_for_host_and_sub(self, ctx):
        h = H(ctx["h"]["token"])
        assert requests.put(f"{BASE}/me/subscription", headers=h, json={"enabled": True, "price_coins": 20, "perks": ""}).status_code == 200
        s = requests.post(f"{BASE}/users/{ctx['h']['id']}/subscribe", headers=H(ctx["b"]["token"]))
        assert s.status_code == 200, s.text
        r = requests.post(f"{BASE}/streams", headers=h, json={"title": "TEST_ i50 live"})
        assert r.status_code == 200, r.text
        ctx["sid"] = sid = r.json()["stream_id"]
        for k in ("h", "b", "g"):
            assert requests.post(f"{BASE}/streams/{sid}/chat", headers=H(ctx[k]["token"]), json={"text": f"hello from {k}"}).status_code == 200
        chat = requests.get(f"{BASE}/streams/{sid}/live", headers=h).json()["chat"]
        by = {c["user_id"]: c for c in chat if c.get("user_id")}
        assert by[ctx["h"]["id"]]["fb"]["emoji"] == "🔥" and by[ctx["h"]["id"]]["fb"]["emblem"]["text"] == "TF"
        assert by[ctx["b"]["id"]]["fb"]["emoji"] == "🔥"
        assert by[ctx["g"]["id"]]["fb"] is None

    def test_recap_png_with_top3(self, ctx):
        sid = ctx["sid"]
        requests.post(f"{BASE}/streams/{sid}/heartbeat", headers=H(ctx["h"]["token"]))  # host heartbeat (stream auto-ends after 30s)
        no = requests.get(f"{BASE}/streams/{sid}/recap-card.png", headers=H(ctx["h"]["token"]))
        assert no.status_code == 200
        from PIL import Image
        h0 = Image.open(io.BytesIO(no.content)).size[1]
        for k, gid in (("b", "rose"), ("g", "diamond")):
            gr = requests.post(f"{BASE}/streams/{sid}/gift", headers=H(ctx[k]["token"]), json={"gift_id": gid})
            assert gr.status_code == 200, gr.text
        rec = requests.get(f"{BASE}/streams/{sid}/recap", headers=H(ctx["h"]["token"])).json()
        assert len(rec["top3"]) == 2 and rec["top3"][0]["coins"] >= rec["top3"][1]["coins"]
        png = requests.get(f"{BASE}/streams/{sid}/recap-card.png", headers=H(ctx["h"]["token"]))
        assert png.status_code == 200 and png.headers["content-type"] == "image/png"
        img = Image.open(io.BytesIO(png.content))
        assert img.size[0] == 1080 and img.size[1] > h0, (h0, img.size)
        assert requests.get(f"{BASE}/streams/{sid}/recap-card.png", headers=H(ctx["b"]["token"])).status_code == 404
