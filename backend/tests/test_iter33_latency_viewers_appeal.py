# Iteration 33: snapshot latency (frame-seq), viewer count parity w/ ghost admin, 0.3s pad stop throttle, pad play 429, appeal admin contact profile
import os
import time
import uuid

import pytest
import requests

from test_iter31_ban_viewers_security_pads import ADMIN, BASE, H, owner_token, db

TP = "test1234"
IMG = open(os.path.join(os.path.dirname(__file__), "assets", "person.jpg"), "rb").read()


def register(name):
    email = f"test_i33_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": TP, "name": name, "birthdate": "1990-01-01"})
    assert r.status_code == 200, r.text
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


@pytest.fixture(scope="module")
def c():
    x = {k: register(f"TEST_I33{k.title()}") for k in ("host", "sec", "viewer", "victim", "victim2")}
    x["admin"] = requests.post(f"{BASE}/auth/login", json=ADMIN).json()["token"]
    x["admin_id"] = requests.get(f"{BASE}/auth/me", headers=H(x["admin"])).json()["user_id"]
    requests.post(f"{BASE}/users/{x['sec']['id']}/security", headers=H(x["host"]["token"]))
    r = requests.post(f"{BASE}/streams", headers=H(x["host"]["token"]), json={"title": "TEST i33 live"})
    assert r.status_code == 200, r.text
    x["sid"] = r.json()["stream_id"]
    yield x
    for v in ("victim", "victim2"):
        requests.post(f"{BASE}/admin/users/{x[v]['id']}/unban", headers=H(x["admin"]))
    requests.post(f"{BASE}/streams/{x['sid']}/end", headers=H(x["host"]["token"]))
    db.messages.delete_many({"sender_id": {"$in": [x["victim"]["id"], x["victim2"]["id"]]}, "appeal": True})
    for k in ("host", "sec", "viewer", "victim", "victim2"):
        tok = requests.post(f"{BASE}/auth/login", json={"email": x[k]["email"], "password": TP}).json().get("token")
        requests.delete(f"{BASE}/me", headers=H(tok))


def push_frame(c):
    return requests.post(f"{BASE}/streams/{c['sid']}/frame", headers=H(c["host"]["token"]), files={"file": ("frame.jpg", IMG, "image/jpeg")})


# --- Snapshot latency: frame-seq endpoint ---
class TestFrameSeq:
    def test_requires_auth(self, c):
        assert requests.get(f"{BASE}/streams/{c['sid']}/frame-seq").status_code == 401

    def test_unknown_stream_404(self, c):
        assert requests.get(f"{BASE}/streams/live_nope_{uuid.uuid4().hex[:6]}/frame-seq", headers=H(c["viewer"]["token"])).status_code == 404

    def test_seq_increments_immediately(self, c):
        t = H(c["viewer"]["token"])
        base = requests.get(f"{BASE}/streams/{c['sid']}/frame-seq", headers=t).json()
        assert base["is_live"] is True and isinstance(base["seq"], int)
        seqs, durs = [], []
        for _ in range(5):
            t0 = time.time()
            r = push_frame(c)
            durs.append(round(time.time() - t0, 3))
            assert r.status_code == 200, r.text
            got = requests.get(f"{BASE}/streams/{c['sid']}/frame-seq", headers=t).json()["seq"]
            assert got == r.json()["seq"], f"frame-seq {got} lags upload {r.json()['seq']}"
            seqs.append(got)
            time.sleep(0.2)
        print("upload durations", durs, "seqs", seqs)
        assert seqs == list(range(base["seq"] + 1, base["seq"] + 6))
        f = requests.get(f"{BASE}/streams/{c['sid']}/frame", headers=t)
        assert f.status_code == 200 and f.headers["content-type"].startswith("image/") and len(f.content) > 1000

    def test_frame_seq_fast(self, c):
        t = H(c["viewer"]["token"])
        ds = []
        for _ in range(5):
            t0 = time.time()
            requests.get(f"{BASE}/streams/{c['sid']}/frame-seq", headers=t)
            ds.append(time.time() - t0)
        print("frame-seq latencies", [round(d, 3) for d in ds])
        assert sorted(ds)[2] < 0.4


# --- Viewer counts: /live == /viewers == /streams == /streams/{sid}; ghost never counted ---
class TestViewerCounts:
    def test_counts_match_and_ghost_excluded(self, c):
        requests.post(f"{BASE}/streams/{c['sid']}/heartbeat", headers=H(c["host"]["token"]))
        for who in ("viewer", "sec"):
            requests.get(f"{BASE}/streams/{c['sid']}/live", headers=H(c[who]["token"]))
        requests.get(f"{BASE}/streams/{c['sid']}?join=true", headers=H(c["admin"]))
        requests.get(f"{BASE}/streams/{c['sid']}/live", headers=H(c["admin"]))
        lst = requests.get(f"{BASE}/streams/{c['sid']}/viewers", headers=H(c["host"]["token"])).json()
        lv = requests.get(f"{BASE}/streams/{c['sid']}/live", headers=H(c["host"]["token"])).json()
        st = requests.get(f"{BASE}/streams/{c['sid']}", headers=H(c["host"]["token"])).json()
        feed = [s for s in requests.get(f"{BASE}/streams", headers=H(c["viewer"]["token"])).json() if s["stream_id"] == c["sid"]]
        vals = {"list": lst["count"], "live": lv["viewers"], "stream": st["viewers"], "feed": feed[0]["viewers"] if feed else None}
        print(vals)
        assert vals == {k: 2 for k in vals}, vals
        assert c["admin_id"] not in [u["user_id"] for u in lst["viewers"]]
        assert not db.stream_viewers.find_one({"stream_id": c["sid"], "user_id": c["admin_id"]})


# --- Sound board: 0.3s stop throttle, 0.7s play throttle ---
class TestPadThrottle:
    def test_stop_throttle(self, c):
        t = H(c["host"]["token"])
        time.sleep(0.5)
        r1 = requests.post(f"{BASE}/streams/{c['sid']}/pad/2/stop", headers=t)
        r2 = requests.post(f"{BASE}/streams/{c['sid']}/pad/2/stop", headers=t)
        assert r1.status_code == 200, r1.text
        assert r2.status_code == 429 and r2.json()["detail"] == "Slow down a little", r2.text
        time.sleep(0.35)
        assert requests.post(f"{BASE}/streams/{c['sid']}/pad/2/stop", headers=t).status_code == 200

    def test_play_back_to_back_429(self, c):
        t = H(c["host"]["token"])
        time.sleep(0.8)
        r1 = requests.post(f"{BASE}/streams/{c['sid']}/pad/0", headers=t)
        r2 = requests.post(f"{BASE}/streams/{c['sid']}/pad/1", headers=t)
        assert r1.status_code == 200, r1.text
        assert r2.status_code == 429, r2.text


# --- Banned user appeal: admin contact profile ---
class TestAppealContact:
    def test_appealed_banned_user_sees_admin_contact(self, c):
        assert requests.post(f"{BASE}/admin/users/{c['victim']['id']}/ban", headers=H(c["admin"]), json={"reason": "TEST i33"}).status_code == 200
        tok = requests.post(f"{BASE}/auth/login", json={"email": c["victim"]["email"], "password": TP}).json()["token"]
        c["victim"]["token"] = tok
        ap = requests.post(f"{BASE}/appeal", headers=H(tok), json={"text": "TEST i33 appeal"}).json()
        aid = ap.get("admin_id")
        assert aid, ap
        r = requests.get(f"{BASE}/users/{aid}", headers=H(tok))
        assert r.status_code == 200, r.text
        d = r.json()
        print(d)
        assert d["name"] == "VYBE Admin" and d["admin_contact"] is True
        real = db.users.find_one({"user_id": aid}, {"_id": 0, "email": 1, "username": 1, "name": 1})
        txt = str(d)
        assert real["email"] not in txt and (real.get("username") or "zzz") not in txt, "real admin identity leaked"

    def test_not_appealed_banned_user_gets_404(self, c):
        requests.post(f"{BASE}/admin/users/{c['victim2']['id']}/ban", headers=H(c["admin"]), json={"reason": "TEST i33"})
        tok = requests.post(f"{BASE}/auth/login", json={"email": c["victim2"]["email"], "password": TP}).json()["token"]
        otok, oid = owner_token()
        assert requests.get(f"{BASE}/users/{oid}", headers=H(tok)).status_code == 404

    def test_normal_user_cannot_see_ghost_admin(self, c):
        assert requests.get(f"{BASE}/users/{c['admin_id']}", headers=H(c["viewer"]["token"])).status_code == 404
