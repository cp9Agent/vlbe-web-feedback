# Iteration 23: VlBΞ rename (backend msgs), family tag in live chat (fam), weekly top-supporters board
# Run: set -a; . frontend/.env; set +a; pytest backend/tests/test_iter23_vybe_family_supporters.py -v   (tests share module state)
import os
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_PUBLIC_BACKEND_URL") or os.environ.get("EXPO_BACKEND_URL")).rstrip("/") + "/api"


def _env(key):
    for line in open("/app/backend/.env"):
        if line.startswith(key + "="):
            return line.split("=", 1)[1].strip().strip('"')


DB = MongoClient(_env("MONGO_URL"))[_env("DB_NAME")]
S = {}
USERS = []
STREAMS = []
SUBS = []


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
    USERS.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


def login(email, pw):
    r = requests.post(f"{BASE}/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module", autouse=True)
def setup_teardown():
    S["host"] = reg("vhost", "1995-01-01")
    S["sub"] = reg("vsub", "1994-01-01")
    S["non"] = reg("vnon", "1993-01-01")
    S["g3"] = reg("vg3", "1992-01-01")
    for k in ("sub", "non", "g3"):
        DB.users.update_one({"user_id": S[k]["id"]}, {"$set": {"coins": 5000}})
    yield
    if os.environ.get("KEEP_ITER23"):  # keep data for UI test; cleanup ids written to /tmp/iter23_cleanup.txt
        open("/tmp/iter23_cleanup.txt", "w").write(repr({"users": USERS, "streams": STREAMS, "subs": [str(x) for x in SUBS]}))
        return
    DB.stream_gifts.delete_many({"stream_id": {"$in": STREAMS}})
    DB.stream_chat.delete_many({"stream_id": {"$in": STREAMS}})
    DB.streams.delete_many({"stream_id": {"$in": STREAMS}})
    for sid in SUBS:
        DB.subscriptions.delete_one({"_id": sid})
    DB.transactions.delete_many({"user_id": {"$in": USERS}})
    DB.wallets.delete_many({"user_id": {"$in": USERS}})
    DB.user_sessions.delete_many({"user_id": {"$in": USERS}})
    DB.users.delete_many({"user_id": {"$in": USERS}})


# --- VlBΞ rename: backend
def test_root_or_health_no_tapin():
    r = requests.get(f"{BASE}/")
    assert "tapin" not in r.text.lower()


def test_server_source_no_tapin():
    src = open("/app/backend/server.py").read().lower()
    assert "tapin" not in src and "tap in" not in src


# --- Family tag
def test_set_family_and_go_live():
    r = requests.patch(f"{BASE}/me", headers=h(S["host"]["token"]), json={"family_name": "TEST_Fam"})
    assert r.status_code == 200, r.text
    r = requests.post(f"{BASE}/streams", headers=h(S["host"]["token"]), json={"title": "TEST_vybe live", "category": "Just Chatting"})
    assert r.status_code == 200, r.text
    S["sid"] = r.json()["stream_id"]
    STREAMS.append(S["sid"])
    res = DB.subscriptions.insert_one({"subscriber_id": S["sub"]["id"], "streamer_id": S["host"]["id"],
                                       "expires_at": datetime.now(timezone.utc) + timedelta(days=30), "created_at": datetime.now(timezone.utc), "test_marker": "TEST_iter23"})
    SUBS.append(res.inserted_id)


def _chat(key, text):
    r = requests.post(f"{BASE}/streams/{S['sid']}/chat", headers=h(S[key]["token"]), json={"text": text})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def test_subscriber_chat_has_fam():
    S["sub_msg"] = _chat("sub", "hello from sub")
    S["non_msg"] = _chat("non", "hello from non")
    S["host_msg"] = _chat("host", "host says hi")
    live = requests.get(f"{BASE}/streams/{S['sid']}/live", headers=h(S["non"]["token"])).json()
    by = {c["id"]: c for c in live["chat"]}
    assert by[S["sub_msg"]]["fam"] == "TEST_Fam"
    assert by[S["sub_msg"]]["sub"] is True
    assert by[S["non_msg"]]["fam"] is None
    assert by[S["host_msg"]]["fam"] is None


def test_expired_sub_no_fam():
    DB.subscriptions.update_one({"_id": SUBS[0]}, {"$set": {"expires_at": datetime.now(timezone.utc) - timedelta(days=1)}})
    mid = _chat("sub", "after expiry")
    live = requests.get(f"{BASE}/streams/{S['sid']}/live", headers=h(S["sub"]["token"])).json()
    c = next(c for c in live["chat"] if c["id"] == mid)
    assert c["fam"] is None
    DB.subscriptions.update_one({"_id": SUBS[0]}, {"$set": {"expires_at": datetime.now(timezone.utc) + timedelta(days=30)}})


def test_no_family_name_no_fam():
    requests.patch(f"{BASE}/me", headers=h(S["host"]["token"]), json={"family_name": ""})
    mid = _chat("sub", "no family now")
    live = requests.get(f"{BASE}/streams/{S['sid']}/live", headers=h(S["sub"]["token"])).json()
    assert next(c for c in live["chat"] if c["id"] == mid)["fam"] is None
    r = requests.patch(f"{BASE}/me", headers=h(S["host"]["token"]), json={"family_name": "TEST_Fam"})
    assert r.status_code == 200


# --- Top supporters
def test_top_supporters_empty():
    r = requests.get(f"{BASE}/users/{S['host']['id']}/top-supporters", headers=h(S["non"]["token"]))
    assert r.status_code == 200, r.text
    assert r.json() == []


def _gift(key, gid):
    r = requests.post(f"{BASE}/streams/{S['sid']}/gift", headers=h(S[key]["token"]), json={"gift_id": gid})
    assert r.status_code == 200, r.text
    return r.json()


def test_gifts_rank():
    _gift("non", "diamond")  # 100
    _gift("non", "star")     # 50
    _gift("sub", "balloons")  # 25
    _gift("g3", "rocket")    # 500
    r = requests.get(f"{BASE}/users/{S['host']['id']}/top-supporters", headers=h(S["sub"]["token"]))
    assert r.status_code == 200
    rows = r.json()
    assert [x["user"]["user_id"] for x in rows] == [S["g3"]["id"], S["non"]["id"], S["sub"]["id"]]
    assert [x["coins"] for x in rows] == [500, 150, 25]
    assert "password_hash" not in rows[0]["user"] and "email" not in rows[0]["user"]


def test_admin_test_gift_excluded():
    atok = login(_env("ADMIN_EMAIL"), _env("ADMIN_PASSWORD"))
    g = _gift_tok(atok, "supercar")
    assert g["test"] is True
    rows = requests.get(f"{BASE}/users/{S['host']['id']}/top-supporters", headers=h(S["sub"]["token"])).json()
    assert len(rows) == 3 and all(x["user"]["name"] != "Test gift" for x in rows)
    assert rows[0]["coins"] == 500


def _gift_tok(tok, gid):
    r = requests.post(f"{BASE}/streams/{S['sid']}/gift", headers=h(tok), json={"gift_id": gid})
    assert r.status_code == 200, r.text
    return r.json()


def test_old_gifts_excluded():
    old = datetime.now(timezone.utc) - timedelta(days=8)
    DB.stream_gifts.insert_one({"id": "gift_TEST_old", "stream_id": S["sid"], "sender_id": S["sub"]["id"], "sender_name": "x", "gift_id": "trophy",
                                "coins": 9999, "combo": 1, "test": False, "created_at": old})
    rows = requests.get(f"{BASE}/users/{S['host']['id']}/top-supporters", headers=h(S["sub"]["token"])).json()
    assert next(x for x in rows if x["user"]["user_id"] == S["sub"]["id"])["coins"] == 25


def test_across_multiple_lives():
    # end and start a new live; gifts on new live should accumulate with old
    requests.post(f"{BASE}/streams/{S['sid']}/end", headers=h(S["host"]["token"]))
    r = requests.post(f"{BASE}/streams", headers=h(S["host"]["token"]), json={"title": "TEST_vybe live 2", "category": "Just Chatting"})
    assert r.status_code == 200
    S["sid"] = r.json()["stream_id"]
    STREAMS.append(S["sid"])
    _gift("sub", "trophy")  # +1000 -> 1025
    rows = requests.get(f"{BASE}/users/{S['host']['id']}/top-supporters", headers=h(S["non"]["token"])).json()
    assert rows[0]["user"]["user_id"] == S["sub"]["id"] and rows[0]["coins"] == 1025


def test_teen_cannot_see_adult_board():
    teen = reg("vteen", yrs_ago(15))
    r = requests.get(f"{BASE}/users/{S['host']['id']}/top-supporters", headers=h(teen["token"]))
    assert r.status_code == 404


def test_unauth_rejected():
    r = requests.get(f"{BASE}/users/{S['host']['id']}/top-supporters")
    assert r.status_code in (401, 403)


def test_hidden_gifter_excluded():
    # gifter loses birthdate -> hidden for viewers
    DB.users.update_one({"user_id": S["g3"]["id"]}, {"$set": {"birthdate": None}})
    rows = requests.get(f"{BASE}/users/{S['host']['id']}/top-supporters", headers=h(S["non"]["token"])).json()
    assert S["g3"]["id"] not in [x["user"]["user_id"] for x in rows]
    DB.users.update_one({"user_id": S["g3"]["id"]}, {"$set": {"birthdate": "1992-01-01"}})


def test_prepare_ui_state():
    # leave state for UI: host live with family, sub chat present, gifts present. Record ids for UI test
    S["sub_msg2"] = _chat("sub", "fam ui msg")
    with open("/tmp/iter23_state.txt", "w") as f:
        f.write(f"{S['sid']}\n{S['host']['id']}\n{S['sub_msg2']}\n{S['sub']['email']}\n{S['host']['email']}\n")
