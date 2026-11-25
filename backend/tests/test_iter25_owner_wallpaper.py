import os, io, time, uuid, base64, datetime
import pytest, requests
from pymongo import MongoClient
from dotenv import load_dotenv
from PIL import Image, ImageDraw

load_dotenv("/app/backend/.env")
load_dotenv("/app/frontend/.env")
BASE_URL = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ["DB_NAME"]
OWNER_EMAIL = "arelmasin@gmail.com"
ADMIN_EMAIL = os.environ["ADMIN_EMAIL"]
ADMIN_PASSWORD = os.environ["ADMIN_PASSWORD"]

mc = MongoClient(MONGO_URL)
db = mc[DB_NAME]


def api(path):
    return f"{BASE_URL}/api{path}"


def login(email, password="demo1234"):
    r = requests.post(api("/auth/login"), json={"email": email, "password": password})
    assert r.status_code == 200, f"login {email} -> {r.status_code} {r.text}"
    return r.json()["token"]


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def landscape_jpeg():
    """A real-looking landscape photo: blue sky gradient, sun, green hills."""
    w, h = 640, 400
    img = Image.new("RGB", (w, h))
    px = img.load()
    for y in range(h):
        t = y / h
        px0 = (int(90 + 60 * t), int(150 + 60 * t), int(230 - 40 * t))
        for x in range(w):
            px[x, y] = px0
    d = ImageDraw.Draw(img)
    d.ellipse([480, 40, 560, 120], fill=(255, 240, 150))
    d.polygon([(0, 300), (180, 180), (360, 300)], fill=(60, 140, 70))
    d.polygon([(260, 320), (460, 200), (640, 320)], fill=(40, 110, 55))
    d.rectangle([0, 300, w, h], fill=(50, 120, 60))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return buf.getvalue()


# ---------------- Owner coin drip (10,000/sec) ----------------
class TestOwnerDrip:
    def test_owner_drip_increases(self):
        owner = db.users.find_one({"email": OWNER_EMAIL, "role": "admin"})
        if not owner:
            pytest.skip("owner account not present")
        orig_coins = owner.get("coins", 0)
        orig_drip = owner.get("drip_at")
        token = "TEST_sess_" + uuid.uuid4().hex
        db.user_sessions.insert_one({
            "session_token": token, "user_id": owner["user_id"],
            "expires_at": datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=1),
            "created_at": datetime.datetime.now(datetime.timezone.utc)})
        try:
            # set drip_at to 5s ago and a known coin baseline
            db.users.update_one({"user_id": owner["user_id"]}, {"$set": {
                "coins": 0,
                "drip_at": datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(seconds=5)}})
            r1 = requests.get(api("/wallet"), headers=auth(token))
            assert r1.status_code == 200, r1.text
            c1 = r1.json()["coins"]
            time.sleep(3)
            r2 = requests.get(api("/wallet"), headers=auth(token))
            assert r2.status_code == 200, r2.text
            c2 = r2.json()["coins"]
            print(f"owner coins c1={c1} c2={c2} delta={c2-c1}")
            assert c1 >= 50000, f"expected >=50000 after 5s drip, got {c1}"
            assert c2 - c1 >= 25000, f"expected +~30000 over 3s, got {c2-c1}"
            # also /auth/me applies drip and returns email
            me = requests.get(api("/auth/me"), headers=auth(token))
            assert me.status_code == 200
            assert me.json()["email"] == OWNER_EMAIL
        finally:
            db.user_sessions.delete_one({"session_token": token})
            db.users.update_one({"user_id": owner["user_id"]},
                                {"$set": {"coins": orig_coins, "drip_at": orig_drip}} if orig_drip is not None
                                else {"$set": {"coins": orig_coins}, "$unset": {"drip_at": ""}})

    def test_owner_drip_capped(self):
        owner = db.users.find_one({"email": OWNER_EMAIL, "role": "admin"})
        if not owner:
            pytest.skip("owner account not present")
        orig_coins = owner.get("coins", 0)
        orig_drip = owner.get("drip_at")
        token = "TEST_sess_" + uuid.uuid4().hex
        db.user_sessions.insert_one({
            "session_token": token, "user_id": owner["user_id"],
            "expires_at": datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=1),
            "created_at": datetime.datetime.now(datetime.timezone.utc)})
        try:
            db.users.update_one({"user_id": owner["user_id"]}, {"$set": {
                "coins": 10**12,
                "drip_at": datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(seconds=100)}})
            r = requests.get(api("/wallet"), headers=auth(token))
            assert r.status_code == 200
            assert r.json()["coins"] == 10**12, "coins must be capped at 1e12"
        finally:
            db.user_sessions.delete_one({"session_token": token})
            db.users.update_one({"user_id": owner["user_id"]},
                                {"$set": {"coins": orig_coins, "drip_at": orig_drip}} if orig_drip is not None
                                else {"$set": {"coins": orig_coins}, "$unset": {"drip_at": ""}})


# ---------------- Admin wallet + mail payout ----------------
class TestAdminWallet:
    def test_admin_wallet_fields(self):
        token = login(ADMIN_EMAIL, ADMIN_PASSWORD)
        r = requests.get(api("/admin/wallet"), headers=auth(token))
        assert r.status_code == 200, r.text
        j = r.json()
        assert "mail_to" in j and j["mail_to"].get("name") == "Arel Cain-Levy"
        assert j["mail_to"].get("line1") == "511 W. Main Street"
        assert "mail_requests" in j and isinstance(j["mail_requests"], list)

    def test_mail_payout_zero_balance_400(self):
        token = login(ADMIN_EMAIL, ADMIN_PASSWORD)
        w = db.admin_wallet.find_one({"_id": "platform"}) or {}
        orig = w.get("balance_usd", 0)
        if orig and orig > 0:
            pytest.skip("platform balance non-zero; skipping zero-balance test")
        r = requests.post(api("/admin/wallet/mail-payout"), headers=auth(token))
        assert r.status_code == 400, f"expected 400 on zero balance, got {r.status_code} {r.text}"

    def test_mail_payout_with_balance(self):
        token = login(ADMIN_EMAIL, ADMIN_PASSWORD)
        w = db.admin_wallet.find_one({"_id": "platform"}) or {}
        orig_bal = w.get("balance_usd", 0)
        orig_life = w.get("lifetime_usd", 0)
        created_id = None
        try:
            db.admin_wallet.update_one({"_id": "platform"}, {"$set": {"balance_usd": 12.34}}, upsert=True)
            r = requests.post(api("/admin/wallet/mail-payout"), headers=auth(token))
            assert r.status_code == 200, r.text
            # balance zeroed
            w2 = db.admin_wallet.find_one({"_id": "platform"})
            assert round(w2.get("balance_usd", -1), 2) == 0.0
            # record created in owner_payouts
            rec = db.owner_payouts.find_one(sort=[("created_at", -1)])
            assert rec is not None and round(rec.get("usd", 0), 2) == 12.34
            assert rec.get("mail_to", {}).get("name") == "Arel Cain-Levy"
            created_id = rec.get("id")
            # appears in admin wallet GET mail_requests
            r2 = requests.get(api("/admin/wallet"), headers=auth(token))
            ids = [m.get("id") for m in r2.json().get("mail_requests", [])]
            assert created_id in ids
        finally:
            # cleanup: remove the test payout record + ledger, restore balances
            if created_id:
                db.owner_payouts.delete_one({"id": created_id})
                db.admin_ledger.delete_one({"ref": created_id, "type": "owner_mail_payout"})
            db.admin_wallet.update_one({"_id": "platform"},
                                       {"$set": {"balance_usd": orig_bal, "lifetime_usd": orig_life}}, upsert=True)


# ---------------- App wallpaper ----------------
class TestAppWallpaper:
    def test_wallpaper_flow(self):
        token = login("maya@buddystream.app")
        me0 = requests.get(api("/auth/me"), headers=auth(token)).json()
        orig_wp = me0.get("wallpaper")
        try:
            # upload a safe landscape photo
            up = requests.post(api("/upload"), headers=auth(token),
                               files={"file": ("land.jpg", landscape_jpeg(), "image/jpeg")})
            assert up.status_code == 200, up.text
            path = up.json()["path"]
            # set wallpaper (AI vision safety check runs)
            r = requests.put(api("/me/wallpaper"), headers=auth(token), json={"path": path})
            assert r.status_code == 200, f"safe wallpaper rejected: {r.status_code} {r.text}"
            assert r.json()["wallpaper"] == path
            # /auth/me reflects it
            me1 = requests.get(api("/auth/me"), headers=auth(token)).json()
            assert me1.get("wallpaper") == path
            # not-owned / bogus path -> 400
            rb = requests.put(api("/me/wallpaper"), headers=auth(token),
                              json={"path": "vybe/uploads/other/doesnotexist.jpg"})
            assert rb.status_code == 400, f"expected 400 for not-owned path, got {rb.status_code}"
            # null removes
            rn = requests.put(api("/me/wallpaper"), headers=auth(token), json={"path": None})
            assert rn.status_code == 200 and rn.json()["wallpaper"] is None
        finally:
            requests.put(api("/me/wallpaper"), headers=auth(token), json={"path": orig_wp})


# ---------------- Stream wallpaper ----------------
class TestStreamWallpaper:
    def test_stream_wallpaper_host_and_nonhost(self):
        s = db.streams.find_one({"is_live": True})
        if not s:
            pytest.skip("no live stream available")
        host = db.users.find_one({"user_id": s["user_id"]})
        host_token = login(host["email"])
        sid = s["stream_id"]
        orig_wp = s.get("wallpaper")
        try:
            up = requests.post(api("/upload"), headers=auth(host_token),
                               files={"file": ("land.jpg", landscape_jpeg(), "image/jpeg")})
            assert up.status_code == 200, up.text
            path = up.json()["path"]
            r = requests.put(api(f"/streams/{sid}/wallpaper"), headers=auth(host_token), json={"path": path})
            assert r.status_code == 200, f"host set stream wallpaper failed: {r.status_code} {r.text}"
            assert r.json()["wallpaper"] == path
            # live state includes wallpaper (viewer-facing /live endpoint)
            st = requests.get(api(f"/streams/{sid}/live"), headers=auth(host_token))
            assert st.status_code == 200 and st.json().get("wallpaper") == path, \
                f"/live wallpaper={st.json().get('wallpaper')}"
            # non-host -> 404
            other = db.users.find_one({"email": {"$regex": "@buddystream.app$"}, "user_id": {"$ne": host["user_id"]}})
            other_token = login(other["email"])
            rn = requests.put(api(f"/streams/{sid}/wallpaper"), headers=auth(other_token), json={"path": path})
            assert rn.status_code == 404, f"expected 404 for non-host, got {rn.status_code}"
        finally:
            requests.put(api(f"/streams/{sid}/wallpaper"), headers=auth(host_token), json={"path": orig_wp})


# ---------------- Quick regression ----------------
class TestRegression:
    def test_wallet_profile_streams(self):
        token = login("maya@buddystream.app")
        assert requests.get(api("/wallet"), headers=auth(token)).status_code == 200
        assert requests.get(api("/auth/me"), headers=auth(token)).status_code == 200
        assert requests.get(api("/streams"), headers=auth(token)).status_code == 200
