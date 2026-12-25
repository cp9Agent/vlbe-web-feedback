"""Iteration 111: VlBΞ Vision 'Every live' preset (live_preset) on /api/me/vision."""
import os

import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv("/app/frontend/.env")
load_dotenv("/app/backend/.env")
BASE = os.environ.get("EXPO_PUBLIC_BACKEND_URL").rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]


def H(t):
    return {"Authorization": f"Bearer {t}"}


@pytest.fixture(scope="module")
def leo():
    # use leo (viewer acct in UI tests) and restore his original vision doc afterwards
    r = requests.post(f"{BASE}/auth/login", json={"email": "leo@buddystream.app", "password": "demo1234"})
    r.raise_for_status()
    t, uid = r.json()["token"], r.json()["user"]["user_id"]
    orig = (mdb.users.find_one({"user_id": uid}, {"_id": 0, "vision": 1}) or {}).get("vision")
    created = []
    yield t, uid, created
    for fid in created:
        requests.post(f"{BASE}/me/vision/custom/{fid}/remove", headers=H(t))
    if orig is None:
        mdb.users.update_one({"user_id": uid}, {"$unset": {"vision": ""}})
    else:
        mdb.users.update_one({"user_id": uid}, {"$set": {"vision": orig}})


def _make(t, created, name):
    r = requests.post(f"{BASE}/me/vision/custom", headers=H(t), json={"name": name, "settings": {"on": True, "smooth": 0.6, "grade": "warm"}})
    assert r.status_code == 200, r.text
    fid = r.json()["id"]
    assert fid.startswith("vf_")
    created.append(fid)
    return fid


# GET has live_preset key; starts null once cleared
def test_get_has_live_preset_key(leo):
    t, _, _ = leo
    requests.put(f"{BASE}/me/vision", headers=H(t), json={"live_preset": {"custom_id": None, "filter": None}})
    r = requests.get(f"{BASE}/me/vision", headers=H(t))
    assert r.status_code == 200
    assert "live_preset" in r.json()
    assert r.json()["live_preset"] is None


# save valid preset -> GET reflects
def test_save_and_get(leo):
    t, _, created = leo
    fid = _make(t, created, "TEST_every live")
    r = requests.put(f"{BASE}/me/vision", headers=H(t), json={"live_preset": {"custom_id": fid, "filter": "glow"}})
    assert r.status_code == 200 and r.json()["ok"] is True
    lp = requests.get(f"{BASE}/me/vision", headers=H(t)).json()["live_preset"]
    assert lp == {"custom_id": fid, "filter": "glow"}


# unknown custom_id -> 404, preset unchanged
def test_unknown_custom_404(leo):
    t, _, _ = leo
    before = requests.get(f"{BASE}/me/vision", headers=H(t)).json()["live_preset"]
    r = requests.put(f"{BASE}/me/vision", headers=H(t), json={"live_preset": {"custom_id": "vf_doesnotexist", "filter": "glow"}})
    assert r.status_code == 404
    assert requests.get(f"{BASE}/me/vision", headers=H(t)).json()["live_preset"] == before


# unknown filter -> 400
def test_unknown_filter_400(leo):
    t, _, _ = leo
    r = requests.put(f"{BASE}/me/vision", headers=H(t), json={"live_preset": {"custom_id": None, "filter": "bogus"}})
    assert r.status_code == 400


# filter-only and custom-only presets; 'none' filter normalised to null
def test_partial_presets(leo):
    t, _, created = leo
    r = requests.put(f"{BASE}/me/vision", headers=H(t), json={"live_preset": {"custom_id": None, "filter": "glow"}})
    assert r.status_code == 200
    assert requests.get(f"{BASE}/me/vision", headers=H(t)).json()["live_preset"] == {"custom_id": None, "filter": "glow"}
    fid = created[0]
    r = requests.put(f"{BASE}/me/vision", headers=H(t), json={"live_preset": {"custom_id": fid, "filter": "none"}})
    assert r.status_code == 200
    assert requests.get(f"{BASE}/me/vision", headers=H(t)).json()["live_preset"] == {"custom_id": fid, "filter": None}


# {custom_id:null, filter:null} clears
def test_clear(leo):
    t, _, _ = leo
    r = requests.put(f"{BASE}/me/vision", headers=H(t), json={"live_preset": {"custom_id": None, "filter": None}})
    assert r.status_code == 200
    assert requests.get(f"{BASE}/me/vision", headers=H(t)).json()["live_preset"] is None


# other PUT fields don't touch live_preset
def test_other_put_keeps_preset(leo):
    t, _, created = leo
    fid = created[0]
    requests.put(f"{BASE}/me/vision", headers=H(t), json={"live_preset": {"custom_id": fid, "filter": "glow"}})
    r = requests.put(f"{BASE}/me/vision", headers=H(t), json={"favorites": ["glow"]})
    assert r.status_code == 200
    assert requests.get(f"{BASE}/me/vision", headers=H(t)).json()["live_preset"]["custom_id"] == fid


# removing another custom filter keeps preset; removing the preset's filter clears it
def test_remove_clears_preset(leo):
    t, _, created = leo
    fid = created[0]
    other = _make(t, created, "TEST_other look")
    requests.put(f"{BASE}/me/vision", headers=H(t), json={"live_preset": {"custom_id": fid, "filter": "glow"}})
    r = requests.post(f"{BASE}/me/vision/custom/{other}/remove", headers=H(t))
    assert r.status_code == 200
    assert requests.get(f"{BASE}/me/vision", headers=H(t)).json()["live_preset"]["custom_id"] == fid
    r = requests.post(f"{BASE}/me/vision/custom/{fid}/remove", headers=H(t))
    assert r.status_code == 200
    g = requests.get(f"{BASE}/me/vision", headers=H(t)).json()
    assert g["live_preset"] is None
    assert all(c["id"] != fid for c in g["custom"])


# auth required
def test_requires_auth():
    assert requests.get(f"{BASE}/me/vision").status_code in (401, 403)
    assert requests.put(f"{BASE}/me/vision", json={"live_preset": {"filter": "glow"}}).status_code in (401, 403)
