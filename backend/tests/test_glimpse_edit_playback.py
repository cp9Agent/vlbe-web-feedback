"""Glimpse photo/video edit metadata tests.

Covers saving and reading edit metadata for photos and videos, sanitising unsafe values,
preserving edits without text, and checking that media posts with empty captions still work.
"""
import io
import os
import uuid

import pytest
import requests
from dotenv import load_dotenv
from PIL import Image
from pymongo import MongoClient

load_dotenv("/app/frontend/.env")
load_dotenv("/app/backend/.env")
API = (os.environ.get("TEST_BASE") or os.environ.get("EXPO_PUBLIC_BACKEND_URL") or "http://localhost:8001").rstrip("/") + "/api"
DB = MongoClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017"))[os.environ.get("DB_NAME", "test_database")]
CREATED = []
FILES = []


def register(prefix):
    email = f"test_{prefix}_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "test1234", "name": f"TEST_{prefix}", "birthdate": "1996-05-20"}, timeout=30)
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    return {"uid": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}}


def upload_jpg(u):
    b = io.BytesIO()
    Image.new("RGB", (64, 48), (200, 40, 90)).save(b, "JPEG")
    r = requests.post(f"{API}/upload", headers=u["h"], files={"file": ("glimpse.jpg", b.getvalue(), "image/jpeg")}, timeout=30)
    assert r.status_code == 200, r.text
    p = r.json()["path"]
    FILES.append(p)
    return p


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for uid in CREATED:
        DB.users.delete_one({"user_id": uid})
        DB.glimpses.delete_many({"user_id": uid})
    for p in FILES:
        DB.files.delete_one({"storage_path": p})


def sample_edit():
    return {
        "version": 1,
        "transform": {"scale": 1.4, "x": 0.1, "y": -0.2, "rotation": 90, "flipH": True, "flipV": False, "cropAspect": "1:1"},
        "adjustments": {"brightness": 0.3, "contrast": -0.2, "saturation": 0.5, "exposure": 0.1, "warmth": 0.4, "sharpness": 0.2},
        "filter": "golden",
        "effects": ["grain", "vignette"],
        "overlays": [
            {"id": "ov1", "kind": "text", "text": "TEST caption overlay", "x": 0.2, "y": 0.3, "scale": 1.2, "rotation": -10, "color": "#F5F5F5", "size": 30},
            {"id": "ov2", "kind": "gif", "url": "https://media.giphy.com/media/abc/giphy.gif", "aspect": 1.5, "x": 0.4, "y": 0.5, "scale": 1, "rotation": 0},
            {"id": "ov3", "kind": "drawing", "points": [{"x": 0.1, "y": 0.1}, {"x": 0.5, "y": 0.6}], "stroke": "#D4AF37", "strokeWidth": 10, "x": 0, "y": 0, "scale": 1, "rotation": 0, "start": 0.5, "end": 2.5},
        ],
        "video": {"clips": [{"id": "c1", "start": 0, "end": 2.5}, {"id": "c2", "start": 3, "end": 5}], "speed": 1.5, "transition": "fade", "originalVolume": 0.4},
    }


def test_photo_glimpse_edit_roundtrip():
    u = register("gedit")
    path = upload_jpg(u)
    edit = sample_edit()
    r = requests.post(f"{API}/glimpses", headers=u["h"], json={"media_path": path, "text": "", "bg": "obsidian", "audience": "all", "edit": edit}, timeout=30)
    assert r.status_code == 200, r.text
    g = r.json()
    assert g["media_type"] == "image"
    assert g["edit"]["filter"] == "golden"
    assert g["edit"]["transform"]["scale"] == 1.4 and g["edit"]["transform"]["flipH"] is True
    assert g["edit"]["adjustments"]["warmth"] == 0.4
    assert g["edit"]["effects"] == ["grain", "vignette"]
    assert len(g["edit"]["overlays"]) == 3
    assert g["edit"]["video"]["clips"][1]["start"] == 3 and g["edit"]["video"]["speed"] == 1.5
    rows = requests.get(f"{API}/glimpses/user/{u['uid']}", headers=u["h"], timeout=20).json()
    got = next(x for x in rows if x["glimpse_id"] == g["glimpse_id"])
    assert got["edit"]["overlays"][0]["text"] == "TEST caption overlay"
    assert got["edit"]["video"]["transition"] == "fade" and got["edit"]["video"]["originalVolume"] == 0.4


def test_edit_sanitised_and_overlay_only_glimpse():
    u = register("gedit2")
    path = upload_jpg(u)
    bad = {
        "transform": {"scale": 99, "x": 9, "y": -9, "rotation": 9999, "cropAspect": "evil"},
        "adjustments": {"brightness": 9, "contrast": -9, "warmth": "nan"},
        "filter": "not-a-filter",
        "effects": ["grain", "evil", "vignette"],
        "overlays": [
            {"kind": "evil", "text": "x"},
            {"kind": "gif", "url": "javascript:alert(1)"},
            {"kind": "text", "text": ""},
            {"kind": "drawing", "points": [{"x": 9, "y": -2}]},
            {"kind": "text", "text": "TEST safe overlay", "x": 9, "y": -9, "scale": 100},
        ],
        "video": {"clips": [{"start": 10, "end": 5}, {"start": 0, "end": 2}], "speed": 99, "transition": "bogus", "originalVolume": 9},
    }
    r = requests.post(f"{API}/glimpses", headers=u["h"], json={"media_path": path, "text": "", "bg": "obsidian", "audience": "all", "edit": bad}, timeout=30)
    assert r.status_code == 200, r.text
    e = r.json()["edit"]
    assert e["filter"] == "none"
    assert e["effects"] == ["grain", "vignette"]
    assert e["transform"]["scale"] == 6 and e["transform"]["cropAspect"] == "original"
    assert e["adjustments"]["brightness"] == 1 and e["adjustments"]["contrast"] == -1
    assert len(e["overlays"]) == 1 and e["overlays"][0]["text"] == "TEST safe overlay"
    assert e["overlays"][0]["x"] == 1.5 and e["overlays"][0]["scale"] == 5
    assert e["video"]["clips"] == [{"id": "clip_0", "start": 0, "end": 2}]
    assert e["video"]["speed"] == 4 and e["video"]["transition"] == "none" and e["video"]["originalVolume"] == 1

    # Text overlay only is a valid text Glimpse even without caption or media.
    r = requests.post(f"{API}/glimpses", headers=u["h"], json={"text": "", "bg": "gold", "audience": "all", "edit": {"overlays": [{"kind": "emoji", "text": "🔥", "x": 0.3, "y": 0.3}]}}, timeout=30)
    assert r.status_code == 200, r.text
    assert r.json()["media_type"] == "text" and r.json()["edit"]["overlays"][0]["text"] == "🔥"

    # Empty edit with no media/text/stickers is rejected.
    r = requests.post(f"{API}/glimpses", headers=u["h"], json={"text": "", "bg": "obsidian", "audience": "all", "edit": {"filter": "none"}}, timeout=30)
    assert r.status_code == 400
