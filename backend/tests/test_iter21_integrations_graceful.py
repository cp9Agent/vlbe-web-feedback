# Iteration 21: SendGrid/PayPal/Razorpay/Twilio graceful degradation (no provider keys set)
# Run: set -a; . frontend/.env; set +a; pytest backend/tests/test_iter21_integrations_graceful.py -n 0 -v   (tests share module state)
import os
import uuid
from datetime import date

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_PUBLIC_BACKEND_URL") or os.environ.get("EXPO_BACKEND_URL")).rstrip("/") + "/api"
RET = (os.environ.get("EXPO_PUBLIC_BACKEND_URL") or os.environ.get("EXPO_BACKEND_URL")).rstrip("/") + "/api/payments/return"


def _env(key):
    for line in open("/app/backend/.env"):
        if line.startswith(key + "="):
            return line.split("=", 1)[1].strip().strip('"')


DB = MongoClient(_env("MONGO_URL"))[_env("DB_NAME")]
S = {}
CREATED = []
PAYOUTS = []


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
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email, "user": d["user"]}


def login(email, pw):
    r = requests.post(f"{BASE}/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module", autouse=True)
def setup_teardown():
    S["adult"] = reg("pay", "1990-01-01")
    S["teen"] = reg("payteen", yrs_ago(15))
    S["admin"] = login(_env("ADMIN_EMAIL"), _env("ADMIN_PASSWORD"))
    DB.users.update_one({"user_id": S["adult"]["id"]}, {"$set": {"diamonds_balance": 40000, "diamonds_earned": 40000}})
    yield
    for pid in PAYOUTS:  # reject leftovers (refunds fee); paid ones: revert fee manually
        r = requests.post(f"{BASE}/admin/payouts/{pid}/rejected", headers=h(S["admin"]))
        if r.status_code == 404 and DB.payouts.find_one({"payout_id": pid, "status": "paid"}):
            DB.admin_wallet.update_one({"_id": "platform"}, {"$inc": {"balance_usd": -5.0, "lifetime_usd": -5.0}})
    DB.admin_ledger.delete_many({"payout_id": {"$in": PAYOUTS}})
    for t in CREATED:
        requests.delete(f"{BASE}/me", headers=h(t))


# --- providers
def test_providers_flags():
    r = requests.get(f"{BASE}/payments/providers", headers=h(S["adult"]["token"]))
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["stripe"] is True
    assert d["paypal"] is False and d["razorpay"] is False
    assert d["payout_paypal"] is False and d["payout_upi"] is False
    assert isinstance(d["inr_per_usd"], float)


# --- checkout
@pytest.mark.parametrize("prov,label", [("paypal", "PayPal"), ("razorpay", "Razorpay")])
def test_checkout_unset_providers_503(prov, label):
    r = requests.post(f"{BASE}/payments/checkout", headers=h(S["adult"]["token"]),
                      json={"pack_id": "coins_100", "return_url": RET, "accept_terms": True, "provider": prov})
    assert r.status_code == 503, r.text
    assert "isn't set up yet" in r.json()["detail"] and label in r.json()["detail"]
    assert DB.orders.count_documents({"user_id": S["adult"]["id"], "provider": prov}) == 0


def test_checkout_unknown_provider_400():
    r = requests.post(f"{BASE}/payments/checkout", headers=h(S["adult"]["token"]),
                      json={"pack_id": "coins_100", "return_url": RET, "accept_terms": True, "provider": "bitcoin"})
    assert r.status_code == 400, r.text
    assert "Unknown payment method" in r.json()["detail"]


def test_checkout_stripe_path_unchanged():
    r = requests.post(f"{BASE}/payments/checkout", headers=h(S["adult"]["token"]),
                      json={"pack_id": "coins_100", "return_url": RET, "accept_terms": True})
    assert r.status_code in (200, 503), r.text
    if r.status_code == 200:
        assert r.json()["checkout_url"].startswith("https://")
    else:
        assert "temporarily unavailable" in r.json()["detail"]
    S["stripe_status"] = r.status_code


def test_checkout_teen_403():
    r = requests.post(f"{BASE}/payments/checkout", headers=h(S["teen"]["token"]),
                      json={"pack_id": "coins_100", "return_url": RET, "accept_terms": True, "provider": "paypal"})
    assert r.status_code == 403, r.text


# --- payout validation
@pytest.mark.parametrize("method,dest,msg", [
    ("paypal", "notanemail", "PayPal"),
    ("paypal", "a@b", "PayPal"),
    ("upi", "foo", "UPI"),
    ("upi", "name@bank1", "UPI"),
    ("crypto", "whatever@x.com", "Unknown payout method"),
])
def test_payout_bad_destination_400(method, dest, msg):
    r = requests.post(f"{BASE}/wallet/payout", headers=h(S["adult"]["token"]), json={"diamonds": 10000, "destination": dest, "method": method})
    assert r.status_code == 400, r.text
    assert msg in r.json()["detail"]
    u = DB.users.find_one({"user_id": S["adult"]["id"]})
    assert u["diamonds_balance"] == 40000


def test_payout_teen_403():
    r = requests.post(f"{BASE}/wallet/payout", headers=h(S["teen"]["token"]), json={"diamonds": 10000, "destination": "x@y.com", "method": "paypal"})
    assert r.status_code == 403, r.text


def _payout_and_admin(method, dest, action):
    w0 = requests.get(f"{BASE}/admin/wallet", headers=h(S["admin"])).json()["balance_usd"]
    r = requests.post(f"{BASE}/wallet/payout", headers=h(S["adult"]["token"]), json={"diamonds": 10000, "destination": dest, "method": method})
    assert r.status_code == 200, r.text
    pid = r.json()["payout_id"]
    PAYOUTS.append(pid)
    assert r.json()["usd"] == 45.0 and r.json()["platform_fee_usd"] == 5.0
    p = DB.payouts.find_one({"payout_id": pid})
    assert p["method"] == method and p["destination"] == dest and p["status"] == "pending"
    # second while pending -> 409
    r2 = requests.post(f"{BASE}/wallet/payout", headers=h(S["adult"]["token"]), json={"diamonds": 10000, "destination": dest, "method": method})
    assert r2.status_code == 409
    a = requests.post(f"{BASE}/admin/payouts/{pid}/{action}", headers=h(S["admin"]))
    assert a.status_code == 200, a.text
    assert a.json()["status"] == action
    p = DB.payouts.find_one({"payout_id": pid})
    assert p["status"] == action
    assert "provider_ref" not in p  # no automatic send without keys
    w1 = requests.get(f"{BASE}/admin/wallet", headers=h(S["admin"])).json()["balance_usd"]
    return w0, w1


def test_payout_paypal_admin_paid():
    w0, w1 = _payout_and_admin("paypal", "streamer@paypal.com", "paid")
    assert round(w1 - w0, 2) == 5.0
    S["after_paid"] = DB.users.find_one({"user_id": S["adult"]["id"]})["diamonds_balance"]
    assert S["after_paid"] == 30000


def test_payout_manual_admin_paid():
    _payout_and_admin("manual", "$TESTcashtag", "paid")
    assert DB.users.find_one({"user_id": S["adult"]["id"]})["diamonds_balance"] == 20000


def test_payout_upi_admin_rejected_refunds():
    w0, w1 = _payout_and_admin("upi", "test.name@okaxis", "rejected")
    assert round(w1 - w0, 2) == 0.0
    assert DB.users.find_one({"user_id": S["adult"]["id"]})["diamonds_balance"] == 20000


def test_admin_payout_twice_404():
    p = DB.payouts.find_one({"user_id": S["adult"]["id"], "status": "paid"})
    r = requests.post(f"{BASE}/admin/payouts/{p['payout_id']}/rejected", headers=h(S["admin"]))
    assert r.status_code == 404


# --- password reset
def test_forgot_503():
    r = requests.post(f"{BASE}/auth/forgot", json={"email": S["adult"]["email"]})
    assert r.status_code == 503, r.text
    assert "isn't set up yet" in r.json()["detail"]


def test_reset_wrong_code_400():
    r = requests.post(f"{BASE}/auth/reset", json={"email": S["adult"]["email"], "code": "000000", "password": "newpass123"})
    assert r.status_code == 400, r.text
    assert "wrong or expired" in r.json()["detail"]
    # password unchanged
    login(S["adult"]["email"], "test1234")


# --- notify prefs + phone
def test_notify_email_digest_saves():
    t = h(S["adult"]["token"])
    r = requests.put(f"{BASE}/me/notify", headers=t, json={"email_digest": True})
    assert r.status_code == 200, r.text
    assert r.json()["email_ready"] is False and r.json()["sms_ready"] is False
    g = requests.get(f"{BASE}/me/notify", headers=t).json()
    assert g["email_digest"] is True and g["sms_alerts"] is False and g["phone_verified"] is False
    assert g["verify_ready"] is False
    assert requests.get(f"{BASE}/auth/me", headers=t).json()["email_digest"] is True
    requests.put(f"{BASE}/me/notify", headers=t, json={"email_digest": False})
    assert requests.get(f"{BASE}/me/notify", headers=t).json()["email_digest"] is False


def test_sms_alerts_without_phone_400():
    r = requests.put(f"{BASE}/me/notify", headers=h(S["adult"]["token"]), json={"sms_alerts": True})
    assert r.status_code == 400, r.text
    assert "Verify your phone" in r.json()["detail"]


def test_phone_start_503():
    r = requests.post(f"{BASE}/me/phone/start", headers=h(S["adult"]["token"]), json={"phone": "+15551234567"})
    assert r.status_code == 503, r.text
    assert "isn't set up yet" in r.json()["detail"]
    r = requests.post(f"{BASE}/me/phone/check", headers=h(S["adult"]["token"]), json={"phone": "+15551234567", "code": "123456"})
    assert r.status_code == 503


def test_auth_me_fields():
    d = requests.get(f"{BASE}/auth/me", headers=h(S["adult"]["token"])).json()
    assert d["needs_phone"] is False and d["phone_verified"] is False
    assert "email_digest" in d and d["sms_alerts"] is False
    assert S["adult"]["user"]["needs_phone"] is False  # register response too


# --- razorpay webhook
def test_razorpay_webhook_bad_sig_400():
    r = requests.post(f"{BASE}/payments/razorpay/webhook", data=b'{"event":"payment_link.paid"}',
                      headers={"Content-Type": "application/json", "X-Razorpay-Signature": "deadbeef"})
    assert r.status_code == 400, r.text
    r = requests.post(f"{BASE}/payments/razorpay/webhook", data=b'{}', headers={"Content-Type": "application/json"})
    assert r.status_code == 400
