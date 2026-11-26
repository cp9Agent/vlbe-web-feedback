# Iteration 35: feedback (user -> admin review), VYBE alerts (changelog + admin events + unread), Discord webhook connect
import uuid

import pytest
import requests

from test_iter31_ban_viewers_security_pads import ADMIN, BASE, H, db

TP = "test1234"
CHANGELOG_IDS = ["2026-06-sounds", "2026-06-security", "2026-06-replays", "2026-06-games", "2026-06-feedback", "2026-06-discord"]


def register(name, birthdate="1990-01-01"):
    email = f"test_i35_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": TP, "name": name, "birthdate": birthdate})
    assert r.status_code == 200, r.text
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


@pytest.fixture(scope="module")
def c():
    x = {"user": register("TEST_I35User"), "other": register("TEST_I35Other"), "teen": register("TEST_I35Teen", "2011-03-03")}
    x["admin"] = requests.post(f"{BASE}/auth/login", json=ADMIN).json()["token"]
    x["fb_ids"], x["alert_ids"], x["sids"] = [], [], []
    yield x
    for f in x["fb_ids"]:
        db.feedback.delete_one({"feedback_id": f})
    for a in x["alert_ids"]:
        db.app_alerts.delete_one({"alert_id": a})
    for s in x["sids"]:
        requests.post(f"{BASE}/streams/{s}/end", headers=H(x["user"]["token"]))
    for k in ("user", "other", "teen"):
        tok = requests.post(f"{BASE}/auth/login", json={"email": x[k]["email"], "password": TP}).json().get("token")
        requests.delete(f"{BASE}/me", headers=H(tok))


# --- Feedback ---
class TestFeedback:
    def test_short_feedback_400(self, c):
        r = requests.post(f"{BASE}/feedback", headers=H(c["user"]["token"]), json={"text": " a ", "topic": "idea"})
        assert r.status_code == 400

    def test_send_and_admin_reviews(self, c):
        txt = f"TEST_ feedback {uuid.uuid4().hex[:6]}"
        r = requests.post(f"{BASE}/feedback", headers=H(c["user"]["token"]), json={"text": txt, "topic": "bug"})
        assert r.status_code == 200 and r.json()["ok"] is True
        fb = db.feedback.find_one({"text": txt}, {"_id": 0})
        assert fb and fb["topic"] == "bug" and fb["status"] == "new" and fb["user_id"] == c["user"]["id"]
        c["fb_ids"].append(fb["feedback_id"])
        # non-admin can't list or review
        assert requests.get(f"{BASE}/admin/feedback", headers=H(c["user"]["token"])).status_code == 403
        assert requests.post(f"{BASE}/admin/feedback/{fb['feedback_id']}/reviewed", headers=H(c["user"]["token"])).status_code == 403
        rows = requests.get(f"{BASE}/admin/feedback", headers=H(c["admin"])).json()
        row = next(x for x in rows if x["feedback_id"] == fb["feedback_id"])
        assert "_id" not in row and row["user"]["user_id"] == c["user"]["id"] and row["text"] == txt
        assert requests.post(f"{BASE}/admin/feedback/{fb['feedback_id']}/reviewed", headers=H(c["admin"])).status_code == 200
        rows = requests.get(f"{BASE}/admin/feedback", headers=H(c["admin"])).json()
        assert next(x for x in rows if x["feedback_id"] == fb["feedback_id"])["status"] == "reviewed"

    def test_rate_limit(self, c):
        codes = []
        for i in range(11):
            r = requests.post(f"{BASE}/feedback", headers=H(c["other"]["token"]), json={"text": f"TEST_ rl {i} {uuid.uuid4().hex[:4]}"})
            codes.append(r.status_code)
            if r.status_code == 429:
                print("429 detail:", r.json().get("detail"))
        for f in db.feedback.find({"user_id": c["other"]["id"]}, {"feedback_id": 1}):
            c["fb_ids"].append(f["feedback_id"])
        assert 429 in codes, codes


# --- Alerts ---
class TestAlerts:
    def test_changelog_seeded_and_unread(self, c):
        r = requests.get(f"{BASE}/alerts", headers=H(c["user"]["token"]))
        assert r.status_code == 200
        d = r.json()
        ids = [a["alert_id"] for a in d["alerts"]]
        for cid in CHANGELOG_IDS:
            assert cid in ids, cid
        assert all("_id" not in a for a in d["alerts"])
        assert d["unread"] >= 6 and d["unread"] == sum(a["unread"] for a in d["alerts"])

    def test_seen_resets_unread(self, c):
        assert requests.post(f"{BASE}/alerts/seen", headers=H(c["user"]["token"])).status_code == 200
        d = requests.get(f"{BASE}/alerts", headers=H(c["user"]["token"])).json()
        assert d["unread"] == 0 and not any(a["unread"] for a in d["alerts"])

    def test_admin_posts_event(self, c):
        assert requests.post(f"{BASE}/admin/alerts", headers=H(c["user"]["token"]), json={"title": "x", "body": "y"}).status_code == 403
        assert requests.post(f"{BASE}/admin/alerts", headers=H(c["admin"]), json={"title": "  ", "body": "y"}).status_code == 400
        title = f"TEST_ event {uuid.uuid4().hex[:6]}"
        r = requests.post(f"{BASE}/admin/alerts", headers=H(c["admin"]), json={"title": title, "body": "TEST_ body", "kind": "event"})
        assert r.status_code == 200
        a = db.app_alerts.find_one({"title": title}, {"_id": 0})
        assert a and a["kind"] == "event"
        c["alert_ids"].append(a["alert_id"])
        d = requests.get(f"{BASE}/alerts", headers=H(c["user"]["token"])).json()
        assert d["alerts"][0]["title"] == title and d["alerts"][0]["unread"] is True and d["unread"] == 1
        d2 = requests.get(f"{BASE}/alerts", headers=H(c["other"]["token"])).json()
        assert any(x["title"] == title for x in d2["alerts"])


# --- Discord ---
class TestDiscord:
    def test_bad_url_400(self, c):
        r = requests.put(f"{BASE}/me/discord", headers=H(c["user"]["token"]), json={"webhook": "https://example.com/hook"})
        assert r.status_code == 400 and "Webhooks" in r.json()["detail"]

    def test_fake_webhook_400(self, c):
        r = requests.put(f"{BASE}/me/discord", headers=H(c["user"]["token"]), json={"webhook": "https://discord.com/api/webhooks/123456789/TEST_fakeToken-abc"})
        assert r.status_code == 400 and "doesn't work" in r.json()["detail"], r.text

    def test_teen_403(self, c):
        r = requests.put(f"{BASE}/me/discord", headers=H(c["teen"]["token"]), json={"webhook": ""})
        assert r.status_code == 403

    def test_connected_flag_and_disconnect(self, c):
        t = H(c["user"]["token"])
        assert requests.get(f"{BASE}/auth/me", headers=t).json()["discord_connected"] is False
        # simulate a connected webhook (no real Discord); go-live must still work when the post fails
        db.users.update_one({"user_id": c["user"]["id"]}, {"$set": {"discord_webhook": "https://discord.com/api/webhooks/1/TEST_x"}})
        assert requests.get(f"{BASE}/auth/me", headers=t).json()["discord_connected"] is True
        r = requests.post(f"{BASE}/streams", headers=t, json={"title": "TEST i35 discord live"})
        assert r.status_code == 200, r.text
        c["sids"].append(r.json()["stream_id"])
        r = requests.put(f"{BASE}/me/discord", headers=t, json={"webhook": ""})
        assert r.status_code == 200 and r.json()["connected"] is False
        assert requests.get(f"{BASE}/auth/me", headers=t).json()["discord_connected"] is False
