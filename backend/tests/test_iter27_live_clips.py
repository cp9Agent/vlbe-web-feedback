# Iteration 27: viewer clips of a live (POST /streams/{sid}/clip) -> clip post on the HOST's Saved Lives, credited to the viewer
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


def H(t):
    return {"Authorization": f"Bearer {t}"}


def jpeg(color):
    b = io.BytesIO()
    Image.new("RGB", (64, 64), color).save(b, "JPEG")
    return b.getvalue()


def register(name, birthdate):
    email = f"test_clip_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": birthdate})
    assert r.status_code == 200, r.text
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    return {"token": d["token"], "id": d["user"]["user_id"], "username": d["user"].get("username")}


def push(host, sid, color):
    return requests.post(f"{BASE}/streams/{sid}/frame", headers=H(host["token"]), files={"file": ("f.jpg", io.BytesIO(jpeg(color)), "image/jpeg")})


@pytest.fixture(scope="module")
def ctx():
    maya = requests.post(f"{BASE}/auth/login", json={"email": "maya@buddystream.app", "password": "demo1234"}).json()
    c = {"maya": {"token": maya["token"], "id": maya["user"]["user_id"], "username": maya["user"]["username"]},
         "host": register("TEST_ClipHost", "1990-01-01"), "host2": register("TEST_ClipHost2", "1990-01-01"),
         "viewer": register("TEST_ClipViewer", "1991-01-01"), "teen": register("TEST_ClipTeen", "2011-06-01")}
    c["sid"] = requests.post(f"{BASE}/streams", headers=H(c["host"]["token"]), json={"title": "TEST clip live"}).json()["stream_id"]
    c["sid2"] = requests.post(f"{BASE}/streams", headers=H(c["host2"]["token"]), json={"title": "TEST no frames"}).json()["stream_id"]
    yield c
    sids = [c["sid"], c["sid2"]]
    requests.post(f"{BASE}/streams/{c['sid']}/end", headers=H(c["host"]["token"]))
    requests.post(f"{BASE}/streams/{c['sid2']}/end", headers=H(c["host2"]["token"]))
    paths = [f["storage_path"] for f in db.files.find({"storage_path": {"$regex": "/clips/(" + "|".join(sids) + ")/"}})]
    for k in ("host", "host2", "viewer", "teen"):
        requests.delete(f"{BASE}/me", headers=H(c[k]["token"]))
    db.clip_jobs.delete_many({"stream_id": {"$in": sids}})
    db.files.update_many({"storage_path": {"$in": paths}}, {"$set": {"is_deleted": True}})


class TestClipErrors:
    def test_host_cannot_clip_own_live(self, ctx):
        r = requests.post(f"{BASE}/streams/{ctx['sid']}/clip", headers=H(ctx["host"]["token"]))
        assert r.status_code == 400 and "Viewers make clips" in r.json()["detail"]

    def test_unknown_stream_404(self, ctx):
        assert requests.post(f"{BASE}/streams/live_nope123/clip", headers=H(ctx["maya"]["token"])).status_code == 404

    def test_teen_cannot_clip_adult_live_404(self, ctx):
        assert requests.post(f"{BASE}/streams/{ctx['sid']}/clip", headers=H(ctx["teen"]["token"])).status_code == 404

    def test_kicked_viewer_403(self, ctx):
        r = requests.post(f"{BASE}/streams/{ctx['sid']}/kick", headers=H(ctx["host"]["token"]), json={"user_id": ctx["viewer"]["id"]})
        assert r.status_code == 200, r.text
        assert requests.post(f"{BASE}/streams/{ctx['sid']}/clip", headers=H(ctx["viewer"]["token"])).status_code == 403

    def test_unauthenticated_401(self, ctx):
        assert requests.post(f"{BASE}/streams/{ctx['sid']}/clip").status_code == 401


class TestClipFlow:
    def test_clip_creates_host_post(self, ctx):
        # iter36: viewer clips have no timer -> start, stop, then post the chosen part from the draft
        h, sid, maya = ctx["host"], ctx["sid"], ctx["maya"]
        before = len([p for p in requests.get(f"{BASE}/users/{h['id']}/posts", headers=H(maya["token"])).json()])
        assert push(h, sid, "red").status_code == 200
        r = requests.post(f"{BASE}/streams/{sid}/clip", headers=H(maya["token"]))
        assert r.status_code == 200 and r.json()["clipping"] is True and r.json()["job_id"].startswith("clip_"), r.text
        job = r.json()["job_id"]
        r2 = requests.post(f"{BASE}/streams/{sid}/clip", headers=H(maya["token"]))
        assert r2.status_code == 429, r2.text
        r3 = requests.post(f"{BASE}/streams/{ctx['sid2']}/clip", headers=H(maya["token"]))
        assert r3.status_code == 200
        ctx["job2"] = r3.json()["job_id"]
        for col in ("green", "blue", "yellow", "purple"):
            time.sleep(1.5)
            assert push(h, sid, col).status_code == 200
        assert requests.post(f"{BASE}/streams/{sid}/clip/stop", headers=H(maya["token"])).status_code == 200
        assert requests.post(f"{BASE}/streams/{ctx['sid2']}/clip/stop", headers=H(maya["token"])).status_code == 200
        for _ in range(12):
            d = requests.get(f"{BASE}/streams/{sid}/clip/{job}", headers=H(maya["token"])).json()
            if d["status"] == "ready":
                break
            time.sleep(1)
        assert d["status"] == "ready" and d["frames"], d
        assert len(requests.get(f"{BASE}/users/{h['id']}/posts", headers=H(maya["token"])).json()) == before  # no auto-post
        r = requests.post(f"{BASE}/streams/{sid}/clip/{job}/post", headers=H(maya["token"]), json={"start": 0, "end": len(d["frames"]) - 1})
        assert r.status_code == 200, r.text
        posts = requests.get(f"{BASE}/users/{h['id']}/posts", headers=H(maya["token"])).json()
        clips = [p for p in posts if (p.get("live") or {}).get("clip")]
        assert len(posts) == before + 1 and len(clips) == 1, posts
        p = clips[0]
        ctx["clip_post"] = p
        assert p["kind"] == "live" and (p.get("user_id") or p["author"]["user_id"]) == h["id"]
        assert p["live"]["clipped_by"]["user_id"] == maya["id"] and p["live"]["clipped_by"]["username"] == maya["username"]
        assert p["live"]["frames"] == d["frames"] and p["image"] == p["live"]["frames"][0]
        assert len(p["live"]["frames"]) == len(set(p["live"]["frames"]))
        assert p["caption"].startswith("Clip from")

    def test_clip_frames_downloadable(self, ctx):
        p = ctx.get("clip_post") or pytest.skip("no clip post")
        for path in p["live"]["frames"]:
            r = requests.get(f"{BASE}/files/{path}", headers=H(ctx["maya"]["token"]))
            assert r.status_code == 200 and r.headers["content-type"].startswith("image/jpeg") and r.content[:2] == b"\xff\xd8"

    def test_clip_visible_in_post_detail(self, ctx):
        p = ctx.get("clip_post") or pytest.skip("no clip post")
        r = requests.get(f"{BASE}/posts/{p['post_id']}", headers=H(ctx["maya"]["token"]))
        assert r.status_code == 200 and r.json()["live"]["clip"] is True

    def test_no_frames_no_post(self, ctx):
        job = ctx.get("job2") or pytest.skip("no job")
        for _ in range(8):
            d = requests.get(f"{BASE}/streams/{ctx['sid2']}/clip/{job}", headers=H(ctx["maya"]["token"])).json()
            if d["status"] == "ready":
                break
            time.sleep(1)
        assert d["status"] == "ready" and d["frames"] == []
        assert requests.post(f"{BASE}/streams/{ctx['sid2']}/clip/{job}/post", headers=H(ctx["maya"]["token"]), json={"start": 0, "end": 0}).status_code == 400
        posts = requests.get(f"{BASE}/users/{ctx['host2']['id']}/posts", headers=H(ctx["maya"]["token"])).json()
        assert posts == []

    def test_clip_allowed_again_after_done(self, ctx):
        time.sleep(1.5)
        r = requests.post(f"{BASE}/streams/{ctx['sid']}/clip", headers=H(ctx["maya"]["token"]))
        assert r.status_code == 200, r.text
        assert requests.post(f"{BASE}/streams/{ctx['sid']}/clip/stop", headers=H(ctx["maya"]["token"])).status_code == 200
