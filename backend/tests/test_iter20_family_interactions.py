# Iteration 20: streamer family name (PATCH /me family_name, GET /users/{uid}?family_of=host), register is_minor, cross-age like/repost 404
# Run: set -a; . frontend/.env; set +a; pytest backend/tests/test_iter20_family_interactions.py -n 0 -v   (tests share module state)
import io
import os
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_PUBLIC_BACKEND_URL") or os.environ.get("EXPO_BACKEND_URL")).rstrip("/") + "/api"
PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                    "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082")


def _env(key):
    for line in open("/app/backend/.env"):
        if line.startswith(key + "="):
            return line.split("=", 1)[1].strip().strip('"')


DB = MongoClient(_env("MONGO_URL"))[_env("DB_NAME")]
S = {}
CREATED = []


def h(tok):
    return {"Authorization": f"Bearer {tok}"}


def yrs_ago(n):
    t = date.today()
    return t.replace(year=t.year - n, day=min(t.day, 28)).isoformat()


def reg(tag, bd):
    email = f"test_{tag}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": f"TEST_{tag}", "birthdate": bd})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["token"])
    return {"token": d["token"], "id": d["user"]["user_id"], "user": d["user"]}


def post_with_image(tok, caption):
    up = requests.post(f"{BASE}/upload", headers=h(tok), files={"file": ("a.png", io.BytesIO(PNG), "image/png")})
    assert up.status_code == 200, up.text
    path = up.json().get("path") or up.json().get("storage_path")
    p = requests.post(f"{BASE}/posts", headers=h(tok), json={"image": path, "caption": caption})
    assert p.status_code == 200, p.text
    return p.json()["post_id"]


@pytest.fixture(scope="module", autouse=True)
def setup_teardown():
    S["host"] = reg("fhost", "1995-01-01")
    S["sub"] = reg("fsub", "1994-01-01")
    S["nonsub"] = reg("fnon", "1993-01-01")
    S["teen"] = reg("fteen", yrs_ago(15))
    S["teen2"] = reg("fteen2", yrs_ago(16))
    yield
    for t in CREATED:
        requests.delete(f"{BASE}/me", headers=h(t))


# --- register response carries is_minor
def test_register_is_minor_flags():
    assert S["teen"]["user"].get("is_minor") is True
    assert S["host"]["user"].get("is_minor") is False
    assert S["host"]["user"].get("needs_birthday") is False


# --- family name set / normalise / truncate / remove
def test_family_set_and_visible_on_profile():
    r = requests.patch(f"{BASE}/me", headers=h(S["host"]["token"]), json={"family_name": "  TEST   Night   Owls  "})
    assert r.status_code == 200, r.text
    g = requests.get(f"{BASE}/users/{S['host']['id']}", headers=h(S["nonsub"]["token"]))
    assert g.status_code == 200
    assert g.json()["family_name"] == "TEST Night Owls"


def test_family_truncated_to_24():
    r = requests.patch(f"{BASE}/me", headers=h(S["host"]["token"]), json={"family_name": "TEST" + "x" * 40})
    assert r.status_code == 200
    g = requests.get(f"{BASE}/users/{S['host']['id']}", headers=h(S["host"]["token"])).json()
    assert len(g["family_name"]) == 24


def test_family_remove_with_empty_string():
    requests.patch(f"{BASE}/me", headers=h(S["host"]["token"]), json={"family_name": ""})
    g = requests.get(f"{BASE}/users/{S['host']['id']}", headers=h(S["host"]["token"])).json()
    assert g["family_name"] == ""


def test_family_name_omitted_keeps_value():
    requests.patch(f"{BASE}/me", headers=h(S["host"]["token"]), json={"family_name": "TEST Owls"})
    requests.patch(f"{BASE}/me", headers=h(S["host"]["token"]), json={"bio": "TEST bio"})
    g = requests.get(f"{BASE}/users/{S['host']['id']}", headers=h(S["host"]["token"])).json()
    assert g["family_name"] == "TEST Owls"


# --- subscribe then family tag
def test_subscribe_flow():
    r = requests.put(f"{BASE}/me/subscription", headers=h(S["host"]["token"]), json={"enabled": True, "price_coins": 10, "perks": "TEST"})
    assert r.status_code == 200, r.text
    DB.users.update_one({"user_id": S["sub"]["id"]}, {"$set": {"coins": 50}})
    s = requests.post(f"{BASE}/users/{S['host']['id']}/subscribe", headers=h(S["sub"]["token"]))
    assert s.status_code == 200, s.text
    assert s.json()["balance"] == 40


def test_family_tag_for_subscriber():
    g = requests.get(f"{BASE}/users/{S['sub']['id']}", params={"family_of": S["host"]["id"]}, headers=h(S["nonsub"]["token"]))
    assert g.status_code == 200
    assert g.json()["family"] == "TEST Owls"


def test_family_tag_none_for_nonsubscriber():
    g = requests.get(f"{BASE}/users/{S['nonsub']['id']}", params={"family_of": S["host"]["id"]}, headers=h(S["sub"]["token"]))
    assert g.json()["family"] is None


def test_family_tag_none_without_family_of():
    g = requests.get(f"{BASE}/users/{S['sub']['id']}", headers=h(S["nonsub"]["token"]))
    assert g.json()["family"] is None


def test_family_tag_none_for_host_self():
    g = requests.get(f"{BASE}/users/{S['host']['id']}", params={"family_of": S["host"]["id"]}, headers=h(S["sub"]["token"]))
    assert g.json()["family"] is None


def test_family_tag_none_for_bogus_host():
    g = requests.get(f"{BASE}/users/{S['sub']['id']}", params={"family_of": "user_nope"}, headers=h(S["nonsub"]["token"]))
    assert g.status_code == 200 and g.json()["family"] is None


def test_family_tag_gone_when_host_removes_family():
    requests.patch(f"{BASE}/me", headers=h(S["host"]["token"]), json={"family_name": ""})
    g = requests.get(f"{BASE}/users/{S['sub']['id']}", params={"family_of": S["host"]["id"]}, headers=h(S["nonsub"]["token"]))
    assert g.json()["family"] is None
    requests.patch(f"{BASE}/me", headers=h(S["host"]["token"]), json={"family_name": "TEST Owls"})


def test_family_tag_none_when_sub_expired():
    q = {"subscriber_id": S["sub"]["id"], "streamer_id": S["host"]["id"]}
    orig = DB.subscriptions.find_one(q)["expires_at"]
    DB.subscriptions.update_one(q, {"$set": {"expires_at": datetime.now(timezone.utc) - timedelta(days=1)}})
    try:
        g = requests.get(f"{BASE}/users/{S['sub']['id']}", params={"family_of": S["host"]["id"]}, headers=h(S["nonsub"]["token"]))
        assert g.json()["family"] is None
    finally:
        DB.subscriptions.update_one(q, {"$set": {"expires_at": orig}})


def test_family_of_teen_cannot_probe_adult():
    g = requests.get(f"{BASE}/users/{S['sub']['id']}", params={"family_of": S["host"]["id"]}, headers=h(S["teen"]["token"]))
    assert g.status_code == 404


# --- cross-age like / repost
def test_teen_like_adult_post_404():
    S["adult_pid"] = post_with_image(S["host"]["token"], "TEST adult post")
    r = requests.post(f"{BASE}/posts/{S['adult_pid']}/like", headers=h(S["teen"]["token"]))
    assert r.status_code == 404, r.text


def test_teen_repost_adult_post_404():
    r = requests.post(f"{BASE}/posts/{S['adult_pid']}/repost", headers=h(S["teen"]["token"]), json={"caption": ""})
    assert r.status_code == 404, r.text


def test_adult_like_repost_teen_post_404():
    S["teen_pid"] = post_with_image(S["teen"]["token"], "TEST teen post")
    a = requests.post(f"{BASE}/posts/{S['teen_pid']}/like", headers=h(S["host"]["token"]))
    b = requests.post(f"{BASE}/posts/{S['teen_pid']}/repost", headers=h(S["host"]["token"]), json={"caption": ""})
    assert (a.status_code, b.status_code) == (404, 404), (a.text, b.text)


def test_teen_like_repost_teen_post_ok():
    a = requests.post(f"{BASE}/posts/{S['teen_pid']}/like", headers=h(S["teen2"]["token"]))
    b = requests.post(f"{BASE}/posts/{S['teen_pid']}/repost", headers=h(S["teen2"]["token"]), json={"caption": ""})
    assert a.status_code == 200, a.text
    assert b.status_code == 200, b.text


def test_adult_like_adult_post_ok():
    a = requests.post(f"{BASE}/posts/{S['adult_pid']}/like", headers=h(S["sub"]["token"]))
    assert a.status_code == 200, a.text
