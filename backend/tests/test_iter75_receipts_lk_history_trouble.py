# Iteration 75: Purchase Receipts (/wallet/store-purchases), Live Status History (/admin/livekit-history), media_trouble in stream_out
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", os.environ.get("EXPO_BACKEND_URL", "")).rstrip("/")
ADMIN_EMAIL = "aremasin@gmail.com"
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD")
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
TAG = f"TEST_{uuid.uuid4().hex[:6]}"


def _login(email, pw):
    return requests.post(f"{BASE_URL}/api/auth/login", json={"email": email, "password": pw}, timeout=30)


def _h(tok):
    return {"Authorization": f"Bearer {tok}"}


@pytest.fixture(scope="module")
def admin_h():
    if not ADMIN_PASSWORD:
        pytest.skip("ADMIN_PASSWORD not set")
    r = _login(ADMIN_EMAIL, ADMIN_PASSWORD)
    if r.status_code != 200:
        pytest.skip(f"admin login failed {r.status_code}")
    return _h(r.json()["token"])


@pytest.fixture(scope="module")
def maya():
    r = _login("maya@buddystream.app", "demo1234")
    assert r.status_code == 200
    tok = r.json()["token"]
    me = requests.get(f"{BASE_URL}/api/auth/me", headers=_h(tok), timeout=30).json()
    return _h(tok), me["user_id"]


@pytest.fixture(scope="module")
def sam():
    r = _login("sam@buddystream.app", "demo1234")
    assert r.status_code == 200
    tok = r.json()["token"]
    me = requests.get(f"{BASE_URL}/api/auth/me", headers=_h(tok), timeout=30).json()
    return _h(tok), me["user_id"]


# ---- Purchase receipts ----
@pytest.fixture(scope="module")
def test_orders(maya, sam):
    _, uid = maya
    _, sid = sam
    t = datetime.utcnow()
    ids = {
        "paypal": f"ord_test{TAG}pp", "razorpay": f"ord_test{TAG}upi", "stripe": f"ord_test{TAG}card",
        "rc": f"rc_test{TAG}gp", "refund": f"ord_test{TAG}ref", "pending": f"ord_test{TAG}pend", "other": f"ord_test{TAG}sam",
    }
    docs = [
        {"order_id": ids["paypal"], "user_id": uid, "pack_id": "coins_550", "coins": 550, "usd": 4.99, "credited": True, "status": "paid", "provider": "paypal", "created_at": t - timedelta(minutes=1)},
        {"order_id": ids["razorpay"], "user_id": uid, "pack_id": "coins_550", "coins": 550, "usd": 4.99, "credited": True, "status": "paid", "provider": "razorpay", "created_at": t - timedelta(minutes=2)},
        {"order_id": ids["stripe"], "user_id": uid, "pack_id": "coins_550", "coins": 550, "usd": 4.99, "credited": True, "status": "paid", "provider": "stripe", "created_at": t - timedelta(minutes=3)},
        {"order_id": ids["rc"], "user_id": uid, "pack_id": "coins_550", "coins": 550, "usd": 4.99, "credited": True, "status": "paid", "provider": "google play", "restored": True, "created_at": t - timedelta(minutes=4)},
        {"order_id": ids["refund"], "user_id": uid, "pack_id": "coins_550", "coins": 550, "usd": 4.99, "credited": True, "status": "refunded", "provider": "paypal", "created_at": t - timedelta(minutes=5)},
        {"order_id": ids["pending"], "user_id": uid, "pack_id": "coins_550", "coins": 550, "usd": 4.99, "credited": False, "status": "created", "provider": "paypal", "created_at": t - timedelta(minutes=6)},
        {"order_id": ids["other"], "user_id": sid, "pack_id": "coins_550", "coins": 550, "usd": 4.99, "credited": True, "status": "paid", "provider": "paypal", "created_at": t},
    ]
    db.orders.insert_many(docs)
    yield ids
    db.orders.delete_many({"order_id": {"$in": list(ids.values())}})


class TestReceipts:
    def test_requires_auth(self):
        assert requests.get(f"{BASE_URL}/api/wallet/store-purchases", timeout=30).status_code == 401

    def test_receipts_list(self, maya, test_orders):
        r = requests.get(f"{BASE_URL}/api/wallet/store-purchases", headers=maya[0], timeout=30)
        assert r.status_code == 200, r.text
        rows = r.json()
        by = {x["id"]: x for x in rows}
        for k in ["id", "store", "coins", "usd", "status", "ok", "restored", "created_at"]:
            assert k in by[test_orders["paypal"]]
        assert by[test_orders["paypal"]]["store"] == "PayPal" and by[test_orders["paypal"]]["coins"] == 550 and by[test_orders["paypal"]]["usd"] == 4.99
        assert by[test_orders["paypal"]]["ok"] is True and by[test_orders["paypal"]]["status"] == "Added to wallet"
        assert by[test_orders["razorpay"]]["store"] == "UPI"
        assert by[test_orders["stripe"]]["store"] == "Card"
        assert by[test_orders["rc"]]["store"] == "Google Play" and by[test_orders["rc"]]["restored"] is True
        assert by[test_orders["refund"]]["status"] == "Refunded" and by[test_orders["refund"]]["ok"] is False
        assert test_orders["pending"] not in by  # uncredited web order is not a receipt
        assert test_orders["other"] not in by  # another user's order never leaks
        ts = [x["created_at"] for x in rows]
        assert ts == sorted(ts, reverse=True)
        assert by[test_orders["paypal"]]["created_at"].endswith("+00:00")

    def test_other_user_sees_own(self, sam, test_orders):
        rows = requests.get(f"{BASE_URL}/api/wallet/store-purchases", headers=sam[0], timeout=30).json()
        ids = {x["id"] for x in rows}
        assert test_orders["other"] in ids and test_orders["paypal"] not in ids


# ---- Live status history ----
@pytest.fixture(scope="module")
def lk_docs():
    t = datetime.utcnow()
    docs = [
        {"at": t - timedelta(days=2, minutes=20), "ready": False, "message": f"{TAG} keys rejected", "test_tag": TAG},
        {"at": t - timedelta(days=2, minutes=10), "ready": False, "message": f"{TAG} keys rejected", "test_tag": TAG},
        {"at": t - timedelta(days=2), "ready": True, "message": f"{TAG} ok", "test_tag": TAG},
    ]
    res = db.livekit_checks.insert_many(docs)
    yield docs
    db.livekit_checks.delete_many({"_id": {"$in": res.inserted_ids}})


class TestLiveKitHistory:
    def test_non_admin_forbidden(self, maya):
        assert requests.get(f"{BASE_URL}/api/admin/livekit-history", headers=maya[0], timeout=30).status_code == 403

    def test_history_shape_and_outage(self, admin_h, lk_docs):
        r = requests.get(f"{BASE_URL}/api/admin/livekit-history", headers=admin_h, timeout=30)
        assert r.status_code == 200, r.text
        d = r.json()
        assert len(d["days"]) == 7
        dates = [x["date"] for x in d["days"]]
        assert dates == sorted(dates, reverse=True)
        assert dates[0] == datetime.now(timezone.utc).date().isoformat()
        day = (lk_docs[0]["at"]).date().isoformat()
        row = next(x for x in d["days"] if x["date"] == day)
        assert row["checks"] >= 3 and row["failed"] >= 2
        o = [x for x in d["outages"] if TAG in x["message"]]
        assert len(o) == 1 and o[0]["end"] is not None and o[0]["start"] < o[0]["end"]
        assert d["last_check"] is not None

    def test_scheduler_records_checks(self):
        # check_livekit_health() runs every 10 min from the background loop and writes a doc per run
        n = db.livekit_checks.count_documents({"test_tag": {"$exists": False}, "at": {"$gte": datetime.utcnow() - timedelta(hours=1)}})
        assert n >= 1
        st = db.system_state.find_one({"key": "livekit_health"}, {"_id": 0})
        assert st and st.get("status") in ("ok", "down", "unknown")


# ---- media_trouble on stream_out ----
class TestMediaTrouble:
    def test_streams_include_media_trouble(self, maya):
        r = requests.get(f"{BASE_URL}/api/streams", headers=maya[0], timeout=30)
        assert r.status_code == 200
        ss = r.json()
        assert all("media_trouble" in s for s in ss)
        expected = (db.system_state.find_one({"key": "livekit_health"}) or {}).get("status") == "down"
        sid = ss[0]["stream_id"] if ss else db.streams.find_one({}, sort=[("created_at", -1)])["stream_id"]
        one = requests.get(f"{BASE_URL}/api/streams/{sid}", headers=maya[0], timeout=30).json()
        assert one["media_trouble"] is expected
