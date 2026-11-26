# Iteration 36: viewer clip draft + editor post flow, name/@username colours, feedback idea voting, new changelog alerts
import io
import os
import time
import uuid

import pytest
import requests
from PIL import Image
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
ADMIN = {"email": "aremasin@gmail.com", "password": "8643543188"}
TP = "test1234"


def H(t):
    return {"Authorization": f"Bearer {t}"}


def jpeg(color):
    b = io.BytesIO()
    Image.new("RGB", (64, 64), color).save(b, "JPEG")
    return b.getvalue()


def register(name, bd="1990-01-01"):
    email = f"test_i36_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": TP, "name": name, "birthdate": bd})
    assert r.status_code == 200, r.text
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email, "username": d["user"]["username"]}


def push(u, sid, color):
    return requests.post(f"{BASE}/streams/{sid}/frame", headers=H(u["token"]), files={"file": ("f.jpg", io.BytesIO(jpeg(color)), "image/jpeg")})


def clip_posts(host, tok):
    return [p for p in requests.get(f"{BASE}/users/{host['id']}/posts", headers=H(tok)).json() if (p.get("live") or {}).get("clip")]


def wait_ready(sid, job, tok, n=12):
    for _ in range(n):
        d = requests.get(f"{BASE}/streams/{sid}/clip/{job}", headers=H(tok)).json()
        if d.get("status") == "ready":
            return d
        time.sleep(1)
    return d


@pytest.fixture(scope="module")
def c():
    x = {"host": register("TEST_I36Host"), "viewer": register("TEST_I36Viewer"), "other": register("TEST_I36Other")}
    r = requests.post(f"{BASE}/streams", headers=H(x["host"]["token"]), json={"title": "TEST i36 live"})
    assert r.status_code == 200, r.text
    x["sid"] = r.json()["stream_id"]
    x["fb_ids"] = []
    yield x
    requests.post(f"{BASE}/streams/{x['sid']}/end", headers=H(x["host"]["token"]))
    for f in x["fb_ids"]:
        db.feedback.delete_one({"feedback_id": f})
    db.clip_jobs.delete_many({"stream_id": x["sid"]})
    for k in ("host", "viewer", "other"):
        requests.delete(f"{BASE}/me", headers=H(x[k]["token"]))


# --- Viewer clip: no timer, draft, highlights, post chosen part ---
class TestClipDraft:
    def test_start_record_stop_draft(self, c):
        h, v, sid = c["host"], c["viewer"], c["sid"]
        assert push(h, sid, "red").status_code == 200
        r = requests.post(f"{BASE}/streams/{sid}/clip", headers=H(v["token"]))
        assert r.status_code == 200 and r.json()["job_id"].startswith("clip_"), r.text
        job = c["job"] = r.json()["job_id"]
        assert requests.post(f"{BASE}/streams/{sid}/clip", headers=H(v["token"])).status_code == 429
        # still recording past 15s (no timer)
        cols = ["green", "blue", "yellow", "purple", "orange", "pink", "cyan", "white", "gray", "brown", "navy", "olive", "teal", "maroon", "lime", "gold", "silver", "coral"]
        for i, col in enumerate(cols):
            time.sleep(1.1)
            assert push(h, sid, col).status_code == 200
            if i == 12:
                for t in ("lol hahaha 😂", "omg let's go 🔥", "LMAO dead"):
                    requests.post(f"{BASE}/streams/{sid}/chat", headers=H(c["other"]["token"]), json={"text": t})
        d = requests.get(f"{BASE}/streams/{sid}/clip/{job}", headers=H(v["token"])).json()
        assert d["status"] == "recording", d
        assert clip_posts(h, v["token"]) == []
        r = requests.post(f"{BASE}/streams/{sid}/clip/stop", headers=H(v["token"]))
        assert r.status_code == 200, r.text
        d = wait_ready(sid, job, v["token"])
        assert d["status"] == "ready" and d["posted"] is False, d
        print("frames:", len(d["frames"]), "highlights:", d["highlights"])
        stamps = db.clip_jobs.find_one({"job_id": job})["stamps"]
        gaps = [round((b - a).total_seconds(), 2) for a, b in zip(stamps, stamps[1:])]
        print("CAPTURE GAPS (s):", gaps)
        c["frames"] = d["frames"]
        assert len(d["frames"]) >= 5, len(d["frames"])  # recorded beyond the old 15s window (informational: cadence vs 1fps)
        assert d["highlights"] and all({"start", "end", "label"} <= set(hl) for hl in d["highlights"])
        assert all(0 <= hl["start"] <= hl["end"] < len(d["frames"]) for hl in d["highlights"])
        assert any(hl["label"].startswith("Big moment") for hl in d["highlights"]), d["highlights"]
        c["frames"] = d["frames"]
        time.sleep(1)
        assert clip_posts(h, v["token"]) == [], "viewer clip must not auto-post"

    def test_other_user_job_404(self, c):
        job = c.get("job") or pytest.skip("no job")
        assert requests.get(f"{BASE}/streams/{c['sid']}/clip/{job}", headers=H(c["other"]["token"])).status_code == 404
        r = requests.post(f"{BASE}/streams/{c['sid']}/clip/{job}/post", headers=H(c["other"]["token"]), json={"start": 0, "end": 1})
        assert r.status_code == 404

    def test_invalid_range_400(self, c):
        job = c.get("job") or pytest.skip("no job")
        n = len(c["frames"])
        for body in ({"start": 3, "end": 1}, {"start": -1, "end": 2}, {"start": 0, "end": n}):
            r = requests.post(f"{BASE}/streams/{c['sid']}/clip/{job}/post", headers=H(c["viewer"]["token"]), json=body)
            assert r.status_code == 400, (body, r.text)

    def test_over_120_frames_400(self, c):
        job = c.get("job") or pytest.skip("no job")
        fake = [f"x/{i}.jpg" for i in range(130)]
        db.clip_jobs.insert_one({"job_id": job + "_big", "stream_id": c["sid"], "user_id": c["viewer"]["id"], "status": "ready", "frames": fake, "done": True})
        r = requests.post(f"{BASE}/streams/{c['sid']}/clip/{job}_big/post", headers=H(c["viewer"]["token"]), json={"start": 0, "end": 129})
        assert r.status_code == 400, r.text
        db.clip_jobs.delete_one({"job_id": job + "_big"})

    def test_post_chosen_part_then_409(self, c):
        job = c.get("job") or pytest.skip("no job")
        h, v = c["host"], c["viewer"]
        r = requests.post(f"{BASE}/streams/{c['sid']}/clip/{job}/post", headers=H(v["token"]), json={"start": 2, "end": 6})
        assert r.status_code == 200 and r.json()["posted"] is True, r.text
        cl = clip_posts(h, v["token"])
        assert len(cl) == 1
        p = cl[0]
        assert p["live"]["frames"] == c["frames"][2:7] and p["image"] == c["frames"][2]
        assert p["live"]["clipped_by"]["user_id"] == v["id"] and p["live"]["clipped_by"].get("auto") is False
        assert requests.get(f"{BASE}/streams/{c['sid']}/clip/{job}", headers=H(v["token"])).json()["posted"] is True
        r = requests.post(f"{BASE}/streams/{c['sid']}/clip/{job}/post", headers=H(v["token"]), json={"start": 0, "end": 1})
        assert r.status_code == 409, r.text

    def test_not_ready_post_404(self, c):
        r = requests.post(f"{BASE}/streams/{c['sid']}/clip/clip_nope/post", headers=H(c["viewer"]["token"]), json={"start": 0, "end": 0})
        assert r.status_code == 404


# --- Name / @username colours ---
class TestNameColors:
    def test_set_colors_keeps_page_style(self, c):
        u = c["other"]
        r = requests.patch(f"{BASE}/me", headers=H(u["token"]), json={"style": {"bg_type": "solid", "bg_color": "#112233", "name_font": "bold", "name_color": "#AAAAAA"}})
        assert r.status_code == 200, r.text
        before = db.users.find_one({"user_id": u["id"]}, {"_id": 0, "style": 1})["style"]
        r = requests.put(f"{BASE}/me/name-colors", headers=H(u["token"]), json={"name_color": "#FF0000", "handle_color": "#00ff00"})
        assert r.status_code == 200 and r.json() == {"ok": True}, r.text
        st = db.users.find_one({"user_id": u["id"]}, {"_id": 0, "style": 1})["style"]
        assert st["name_color"] == "#FF0000" and st["handle_color"].lower() == "#00ff00"
        for k, v in before.items():
            if k != "name_color":
                assert st.get(k) == v, (k, st)
        pub = requests.get(f"{BASE}/users/{u['id']}", headers=H(c["viewer"]["token"])).json()
        sty = pub.get("style") or (pub.get("user") or {}).get("style")
        assert sty and sty["name_color"] == "#FF0000" and sty["handle_color"].lower() == "#00ff00", pub

    def test_invalid_color_400(self, c):
        for bad in ("red", "#12345", "#GGGGGG", "#1234567"):
            r = requests.put(f"{BASE}/me/name-colors", headers=H(c["other"]["token"]), json={"handle_color": bad})
            assert r.status_code == 400, (bad, r.text)

    def test_clear_color(self, c):
        u = c["other"]
        r = requests.put(f"{BASE}/me/name-colors", headers=H(u["token"]), json={"name_color": "", "handle_color": ""})
        assert r.status_code == 200
        st = db.users.find_one({"user_id": u["id"]}, {"_id": 0, "style": 1})["style"]
        assert not st.get("name_color") and not st.get("handle_color") and st.get("bg_color") == "#112233"

    def test_new_user_without_style(self, c):
        u = c["host"]
        r = requests.put(f"{BASE}/me/name-colors", headers=H(u["token"]), json={"handle_color": "#123456"})
        assert r.status_code == 200, r.text

    def test_user_with_null_style(self, c):
        u = c["viewer"]
        db.users.update_one({"user_id": u["id"]}, {"$set": {"style": None}})
        r = requests.put(f"{BASE}/me/name-colors", headers=H(u["token"]), json={"handle_color": "#123456"})
        assert r.status_code == 200, f"{r.status_code} {r.text}"


# --- Feedback idea voting ---
class TestIdeaVoting:
    def test_ideas_and_votes(self, c):
        txt = f"TEST_ idea {uuid.uuid4().hex[:6]}"
        bug = f"TEST_ bug {uuid.uuid4().hex[:6]}"
        assert requests.post(f"{BASE}/feedback", headers=H(c["host"]["token"]), json={"text": txt, "topic": "idea"}).status_code == 200
        assert requests.post(f"{BASE}/feedback", headers=H(c["host"]["token"]), json={"text": bug, "topic": "bug"}).status_code == 200
        fid = db.feedback.find_one({"text": txt})["feedback_id"]
        bid = db.feedback.find_one({"text": bug})["feedback_id"]
        c["fb_ids"] += [fid, bid]
        rows = requests.get(f"{BASE}/feedback/ideas", headers=H(c["viewer"]["token"])).json()
        assert all(r["topic"] != "bug" for r in rows) and not any(r["feedback_id"] == bid for r in rows)
        row = next(r for r in rows if r["feedback_id"] == fid)
        assert row["votes"] == 0 and row["my_vote"] is False and row["mine"] is False and "voters" not in row
        mine = next(r for r in requests.get(f"{BASE}/feedback/ideas", headers=H(c["host"]["token"])).json() if r["feedback_id"] == fid)
        assert mine["mine"] is True
        # own idea -> 400 ; bug -> 404 ; unknown -> 404
        assert requests.post(f"{BASE}/feedback/{fid}/vote", headers=H(c["host"]["token"])).status_code == 400
        assert requests.post(f"{BASE}/feedback/{bid}/vote", headers=H(c["viewer"]["token"])).status_code == 404
        assert requests.post(f"{BASE}/feedback/fb_nope/vote", headers=H(c["viewer"]["token"])).status_code == 404
        # toggle
        assert requests.post(f"{BASE}/feedback/{fid}/vote", headers=H(c["viewer"]["token"])).json() == {"voted": True}
        assert requests.post(f"{BASE}/feedback/{fid}/vote", headers=H(c["other"]["token"])).json() == {"voted": True}
        row = next(r for r in requests.get(f"{BASE}/feedback/ideas", headers=H(c["viewer"]["token"])).json() if r["feedback_id"] == fid)
        assert row["votes"] == 2 and row["my_vote"] is True
        rows = requests.get(f"{BASE}/feedback/ideas", headers=H(c["viewer"]["token"])).json()
        v = [r["votes"] for r in rows]
        assert v == sorted(v, reverse=True)
        assert requests.post(f"{BASE}/feedback/{fid}/vote", headers=H(c["viewer"]["token"])).json() == {"voted": False}
        row = next(r for r in requests.get(f"{BASE}/feedback/ideas", headers=H(c["viewer"]["token"])).json() if r["feedback_id"] == fid)
        assert row["votes"] == 1 and row["my_vote"] is False
        # admin sorted by votes
        adm = requests.post(f"{BASE}/auth/login", json=ADMIN).json()["token"]
        arows = requests.get(f"{BASE}/admin/feedback", headers=H(adm)).json()
        av = [r.get("votes", 0) for r in arows]
        assert av == sorted(av, reverse=True)
        assert next(r for r in arows if r["feedback_id"] == fid)["votes"] == 1

    def test_unauth_401(self):
        assert requests.get(f"{BASE}/feedback/ideas").status_code == 401


# --- Changelog alerts ---
class TestAlerts:
    def test_new_alerts_present(self, c):
        ids = [a["alert_id"] for a in requests.get(f"{BASE}/alerts", headers=H(c["viewer"]["token"])).json()["alerts"]]
        for a in ("2026-06-clip-editor", "2026-06-name-colors", "2026-06-idea-voting"):
            assert a in ids, (a, ids[:10])
