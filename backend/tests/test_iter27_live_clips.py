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
        h, sid, maya = ctx["host"], ctx["sid"], ctx["maya"]
        before = len([p for p in requests.get(f"{BASE}/users/{h['id']}/posts", headers=H(maya["token"])).json()])
        assert push(h, sid, "red").status_code == 200
        r = requests.post(f"{BASE}/streams/{sid}/clip", headers=H(maya["token"]))
        assert r.status_code == 200 and r.json() == {"clipping": True, "seconds": 15}
        # repeat within 30s -> 429
        r2 = requests.post(f"{BASE}/streams/{sid}/clip", headers=H(maya["token"]))
        assert r2.status_code == 429, r2.text
        # no-frames stream clipped in parallel
        assert requests.post(f"{BASE}/streams/{ctx['sid2']}/clip", headers=H(maya["token"])).status_code == 200
        t0 = time.time()
        for col in ("green", "blue", "yellow", "purple"):
            time.sleep(1.5)
            assert push(h, sid, col).status_code == 200
        time.sleep(max(0, 18 - (time.time() - t0)))
        posts = requests.get(f"{BASE}/users/{h['id']}/posts", headers=H(maya["token"])).json()
        clips = [p for p in posts if (p.get("live") or {}).get("clip")]
        assert len(posts) == before + 1 and len(clips) == 1, posts
        p = clips[0]
        ctx["clip_post"] = p
        assert p["kind"] == "live" and (p.get("user_id") or p["author"]["user_id"]) == h["id"]
        assert p["live"]["clipped_by"] == {"user_id": maya["id"], "username": maya["username"]}
        assert 1 <= len(p["live"]["frames"]) <= 15 and p["image"] == p["live"]["frames"][0]
        print("frames:", len(p["live"]["frames"]), p["live"]["frames"])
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
        posts = requests.get(f"{BASE}/users/{ctx['host2']['id']}/posts", headers=H(ctx["maya"]["token"])).json()
        assert posts == []

    def test_clip_allowed_again_after_30s(self, ctx):
        db.clip_jobs.update_many({"stream_id": ctx["sid"], "user_id": ctx["maya"]["id"]}, {"$set": {"created_at": db.clip_jobs.find_one({"stream_id": ctx["sid"]})["created_at"].replace(year=2000)}})
        r = requests.post(f"{BASE}/streams/{ctx['sid']}/clip", headers=H(ctx["maya"]["token"]))
        assert r.status_code == 200
        # informational: no new frames pushed during this window - does the stale last frame still produce a clip?
        time.sleep(18)
        clips = [p for p in requests.get(f"{BASE}/users/{ctx['host']['id']}/posts", headers=H(ctx["maya"]["token"])).json() if (p.get("live") or {}).get("clip")]
        print("STALE-FRAME clip posts:", len(clips), [len(p["live"]["frames"]) for p in clips])
