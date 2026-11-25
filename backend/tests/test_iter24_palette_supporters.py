# Iteration 24: top-supporters hides hidden users BEFORE the top-10 limit; theme palette tokens (logo red, muted accents)
# Run: set -a; . frontend/.env; set +a; pytest backend/tests/test_iter24_palette_supporters.py -v
import os
import re
import uuid
from datetime import datetime, timezone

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
USERS, STREAMS, GIFTS = [], [], []


def h(t):
    return {"Authorization": f"Bearer {t}"}


def reg(tag, bd="1994-02-02"):
    email = f"test_{tag}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": f"TEST_{tag}", "birthdate": bd})
    assert r.status_code == 200, r.text
    d = r.json()
    USERS.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"]}


@pytest.fixture(scope="module", autouse=True)
def setup():
    S["host"] = reg("p24host")
    S["viewer"] = reg("p24view")
    sid = f"stream_TEST_{uuid.uuid4().hex[:8]}"
    DB.streams.insert_one({"stream_id": sid, "user_id": S["host"]["id"], "title": "TEST p24", "status": "ended", "created_at": datetime.now(timezone.utc)})
    STREAMS.append(sid)
    S["sid"] = sid
    # 6 hidden gifters (birthdate removed) give the MOST; 11 visible gifters give less
    S["hidden"], S["visible"] = [], []
    for i in range(6):
        u = reg(f"p24hid{i}")
        DB.users.update_one({"user_id": u["id"]}, {"$unset": {"birthdate": ""}})
        S["hidden"].append(u["id"])
    for i in range(11):
        S["visible"].append(reg(f"p24vis{i}")["id"])
    for i, uid in enumerate(S["hidden"]):
        GIFTS.append(f"gift_TEST_{uuid.uuid4().hex[:8]}")
        DB.stream_gifts.insert_one({"id": GIFTS[-1], "stream_id": sid, "sender_id": uid, "sender_name": "x", "gift_id": "rose", "coins": 10000 + i, "test": False, "created_at": datetime.now(timezone.utc)})
    for i, uid in enumerate(S["visible"]):
        GIFTS.append(f"gift_TEST_{uuid.uuid4().hex[:8]}")
        DB.stream_gifts.insert_one({"id": GIFTS[-1], "stream_id": sid, "sender_id": uid, "sender_name": "x", "gift_id": "rose", "coins": 100 + i, "test": False, "created_at": datetime.now(timezone.utc)})
    yield
    DB.stream_gifts.delete_many({"id": {"$in": GIFTS}})
    DB.streams.delete_many({"stream_id": {"$in": STREAMS}})
    DB.user_sessions.delete_many({"user_id": {"$in": USERS}})
    DB.wallets.delete_many({"user_id": {"$in": USERS}})
    DB.transactions.delete_many({"user_id": {"$in": USERS}})
    DB.users.delete_many({"user_id": {"$in": USERS}})


# --- top-supporters: hidden users filtered before $limit -> full 10 visible rows
def test_top_supporters_returns_10_visible_when_hidden_top():
    r = requests.get(f"{BASE}/users/{S['host']['id']}/top-supporters", headers=h(S["viewer"]["token"]))
    assert r.status_code == 200, r.text
    rows = r.json()
    ids = [x["user"]["user_id"] for x in rows]
    assert len(rows) == 10, rows
    assert not set(ids) & set(S["hidden"])
    coins = [x["coins"] for x in rows]
    assert coins == sorted(coins, reverse=True) and coins[0] == 110 and coins[-1] == 101


def test_top_supporters_no_sensitive_fields():
    r = requests.get(f"{BASE}/users/{S['host']['id']}/top-supporters", headers=h(S["viewer"]["token"]))
    for row in r.json():
        assert "email" not in row["user"] and "password_hash" not in row["user"] and "_id" not in row["user"]


def test_top_supporters_unauth():
    r = requests.get(f"{BASE}/users/{S['host']['id']}/top-supporters")
    assert r.status_code in (401, 403)


# --- palette tokens (static check of theme.ts)
def test_theme_logo_red_and_muted_accents():
    src = open("/app/frontend/src/theme.ts").read()
    logos = re.findall(r'logo:\s*"(#[0-9A-Fa-f]{6})"', src)
    assert logos == ["#C8322F", "#E04A43"], logos
    for bad in ("#FFE600", "#C6FF00", "#FF2D95", "#E0207F", "#9FD600", "#E6C800"):
        assert bad.lower() not in src.lower(), bad
