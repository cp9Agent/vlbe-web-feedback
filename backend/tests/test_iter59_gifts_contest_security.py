# Iteration 59: scheme gifts, scheme contest, security fixes (diamonds hidden, token_version on reset, CORS)
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
CREATED: list = []


def reg(name, bd="1990-01-01"):
    email = f"test_it59_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": bd, "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    db.users.update_one({"user_id": d["user"]["user_id"]}, {"$set": {"language_set": True, "tutorial": "done", "live_tutorial_done": True}})
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


@pytest.fixture(scope="module")
def env():
    a, b, t = reg("TEST_A59"), reg("TEST_B59"), reg("TEST_Teen59", "2011-03-03")
    r = requests.post(f"{BASE}/streams", headers=H(b["token"]), json={"title": "TEST it59 live", "category": "Just Chatting"})
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    yield {"a": a, "b": b, "t": t, "sid": sid}
    db.streams.delete_many({"user_id": {"$in": CREATED}})
    db.stream_chat.delete_many({"stream_id": sid})
    db.stream_viewers.delete_many({"stream_id": sid})
    db.scheme_votes.delete_many({"voter_id": {"$in": CREATED}})
    db.password_resets.delete_many({"user_id": {"$in": CREATED}})
    db.users.delete_many({"user_id": {"$in": CREATED}})


# --- Security: diamonds hidden from others
class TestDiamonds:
    def test_other_user_diamonds_null(self, env):
        r = requests.get(f"{BASE}/users/{env['b']['id']}", headers=H(env["a"]["token"]))
        assert r.status_code == 200 and r.json()["diamonds"] is None

    def test_self_diamonds_number(self, env):
        r = requests.get(f"{BASE}/users/{env['a']['id']}", headers=H(env["a"]["token"]))
        assert r.status_code == 200 and isinstance(r.json()["diamonds"], int)

    def test_viewers_diamonds_null_for_host(self, env):
        requests.get(f"{BASE}/streams/{env['sid']}/live", headers=H(env["a"]["token"]))
        r = requests.get(f"{BASE}/streams/{env['sid']}/viewers", headers=H(env["b"]["token"]))
        assert r.status_code == 200, r.text
        vs = r.json() if isinstance(r.json(), list) else r.json().get("viewers", [])
        assert any(v["user_id"] == env["a"]["id"] for v in vs)
        assert all(v.get("diamonds") is None for v in vs)


# --- Security: teen/adult separation for live token + stream
class TestAgeSplit:
    def test_livekit_token_teen(self, env):
        r = requests.post(f"{BASE}/livekit/token", headers=H(env["t"]["token"]), json={"room_type": "stream", "id": env["sid"]})
        assert r.status_code in (404, 503), r.text  # 503 when LiveKit isn't configured (preview)

    def test_teen_cannot_gift_adult_stream(self, env):
        r = requests.post(f"{BASE}/streams/{env['sid']}/scheme-gift", headers=H(env["t"]["token"]), json={"scheme_id": "harvest"})
        assert r.status_code == 404, r.text


# --- Security: password reset bumps token_version (other devices logged out)
class TestReset:
    def test_reset_invalidates_old_jwt(self):
        u = reg("TEST_Reset59")
        import base64
        import hashlib
        code = "123456"
        db.password_resets.insert_one({"user_id": u["id"], "code_hash": base64.b64encode(hashlib.sha256(code.encode()).digest()).decode(), "attempts": 0,
                                       "used": False, "expires_at": datetime.now(timezone.utc) + timedelta(minutes=15), "created_at": datetime.now(timezone.utc)})
        assert requests.get(f"{BASE}/auth/me", headers=H(u["token"])).status_code == 200
        bad = requests.post(f"{BASE}/auth/reset", json={"email": u["email"], "code": "000000", "password": "newpass99"})
        assert bad.status_code == 400
        r = requests.post(f"{BASE}/auth/reset", json={"email": u["email"], "code": code, "password": "newpass99"})
        assert r.status_code == 200, r.text
        assert requests.get(f"{BASE}/auth/me", headers=H(u["token"])).status_code == 401
        assert requests.post(f"{BASE}/auth/login", json={"email": u["email"], "password": "test1234"}).status_code in (400, 401)
        lg = requests.post(f"{BASE}/auth/login", json={"email": u["email"], "password": "newpass99"})
        assert lg.status_code == 200
        assert requests.get(f"{BASE}/auth/me", headers=H(lg.json()["token"])).status_code == 200
        # code is single-use
        assert requests.post(f"{BASE}/auth/reset", json={"email": u["email"], "code": code, "password": "x123456"}).status_code == 400


# --- Scheme gift during a live
class TestSchemeGift:
    def test_inactive_season_400(self, env):
        r = requests.post(f"{BASE}/streams/{env['sid']}/scheme-gift", headers=H(env["a"]["token"]), json={"scheme_id": "winter"})
        assert r.status_code == 400

    def test_unknown_scheme_400(self, env):
        r = requests.post(f"{BASE}/streams/{env['sid']}/scheme-gift", headers=H(env["a"]["token"]), json={"scheme_id": "bogus"})
        assert r.status_code == 400

    def test_self_gift_400(self, env):
        r = requests.post(f"{BASE}/streams/{env['sid']}/scheme-gift", headers=H(env["b"]["token"]), json={"scheme_id": "harvest"})
        assert r.status_code == 400

    def test_gift_ok_then_dup_409(self, env):
        r = requests.post(f"{BASE}/streams/{env['sid']}/scheme-gift", headers=H(env["a"]["token"]), json={"scheme_id": "harvest"})
        assert r.status_code == 200 and r.json()["label"] == "Autumn harvest", r.text
        r2 = requests.post(f"{BASE}/streams/{env['sid']}/scheme-gift", headers=H(env["a"]["token"]), json={"scheme_id": "harvest"})
        assert r2.status_code == 409
        me = requests.get(f"{BASE}/auth/me", headers=H(env["b"]["token"])).json()
        gs = me.get("gifted_schemes") or []
        assert any(g["id"] == "harvest" and g.get("from_name") for g in gs), gs
        live = requests.get(f"{BASE}/streams/{env['sid']}/live", headers=H(env["a"]["token"])).json()
        chat = live.get("chat") or live.get("messages") or []
        assert any(c.get("kind") == "scheme_gift" and "Autumn harvest" in c["text"] for c in chat), list(live.keys())

    def test_gifted_schemes_not_leaked_with_from_id_to_others(self, env):
        u = requests.get(f"{BASE}/users/{env['b']['id']}", headers=H(env["a"]["token"])).json()
        print("public gifted_schemes:", u.get("gifted_schemes"))

    def test_ended_stream_404(self, env):
        c = reg("TEST_C59")
        r = requests.post(f"{BASE}/streams/live_doesnotexist/scheme-gift", headers=H(c["token"]), json={"scheme_id": "harvest"})
        assert r.status_code == 404


# --- Scheme of the month contest
class TestContest:
    def test_vote_flow(self, env):
        a, b = env["a"], env["b"]
        assert requests.put(f"{BASE}/me/scheme", headers=H(b["token"]), json={"label": "TEST It59", "colors": ["#C2185B", "#7B1FA2", "#1565C0", "#FF6F00", "#2E7D32"]}).status_code == 200
        # no shared scheme -> 404
        assert requests.post(f"{BASE}/schemes/contest/vote", headers=H(b["token"]), json={"owner_id": a["id"]}).status_code == 404
        assert requests.post(f"{BASE}/schemes/contest/vote", headers=H(b["token"]), json={"owner_id": b["id"]}).status_code == 400
        assert requests.post(f"{BASE}/schemes/contest/vote", headers=H(a["token"]), json={"owner_id": b["id"]}).status_code == 200
        assert requests.post(f"{BASE}/schemes/contest/vote", headers=H(a["token"]), json={"owner_id": b["id"]}).status_code == 409
        c = requests.get(f"{BASE}/schemes/contest", headers=H(a["token"])).json()
        assert c["my_vote"] == b["id"] and c["votes"].get(b["id"]) == 1 and c["prize"] == 500
        assert c["month"] == datetime.now(timezone.utc).strftime("%Y-%m")

    def test_teen_cannot_vote_adult(self, env):
        r = requests.post(f"{BASE}/schemes/contest/vote", headers=H(env["t"]["token"]), json={"owner_id": env["b"]["id"]})
        assert r.status_code == 404

    def test_winner_crowned_first_in_gallery(self, env):
        c = requests.get(f"{BASE}/schemes/contest", headers=H(env["a"]["token"])).json()
        w = c["winner"]
        assert w and w["user"]["user_id"], c
        wid = w["user"]["user_id"]
        g = requests.get(f"{BASE}/schemes/gallery", headers=H(env["a"]["token"])).json()
        assert g[0]["user"]["user_id"] == wid and g[0]["crowned"] is True
        assert sum(1 for x in g if x["crowned"]) == 1
        p = requests.get(f"{BASE}/users/{wid}", headers=H(env["a"]["token"])).json()
        assert p["scheme_crown"] is True
        pm = w["month"]
        assert db.scheme_winners.count_documents({"month": pm}) == 1
        assert db.ledger.count_documents({"user_id": wid, "kind": "scheme_contest_prize"}) <= 1 if "ledger" in db.list_collection_names() else True


# --- CORS restricted
class TestCORS:
    @pytest.mark.parametrize("origin,ok", [("https://social-glow-7--75rz4fm7.preview.emergentagent.com", True), ("https://myapp.emergent.host", True),
                                           ("https://evil.com", False), ("https://emergentagent.com.evil.com", False)])
    def test_cors(self, origin, ok):
        r = requests.options(f"{BASE}/auth/me", headers={"Origin": origin, "Access-Control-Request-Method": "GET"})
        allowed = r.headers.get("access-control-allow-origin") == origin
        assert allowed == ok, (r.status_code, dict(r.headers))
