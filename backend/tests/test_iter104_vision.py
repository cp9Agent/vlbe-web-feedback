"""Iteration 104: VlBΞ Vision - prefs sanitising, custom filters, marketplace, live Sync."""
import os

import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv("/app/frontend/.env")
load_dotenv("/app/backend/.env")
BASE = os.environ.get("EXPO_PUBLIC_BACKEND_URL").rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]


def login(email):
    r = requests.post(f"{BASE}/auth/login", json={"email": email, "password": "demo1234"})
    r.raise_for_status()
    return r.json()["token"], r.json()["user"]["user_id"]


def H(t):
    return {"Authorization": f"Bearer {t}"}


@pytest.fixture(scope="module")
def maya():
    t, uid = login("maya@buddystream.app")
    created_market = []
    yield t, uid, created_market
    # cleanup: only what we created; leave maya's vision unset
    for fid in created_market:
        mdb.vision_market.delete_one({"filter_id": fid})
    mdb.users.update_one({"user_id": uid}, {"$unset": {"vision": ""}})


# Prefs: GET defaults + PUT sanitising
def test_vision_prefs_sanitised(maya):
    t, uid, _ = maya
    r = requests.get(f"{BASE}/me/vision", headers=H(t))
    assert r.status_code == 200
    d = r.json()
    assert set(d) == {"settings", "signature", "favorites", "recent", "custom"}
    bad = {"grade": "noir", "gradeAmt": 500, "exposure": -999, "lightAngle": 720, "light": "laser", "bg": "blur", "bgUrl": "http://evil.com/x.png",
           "lipColor": "red", "fxColor": "#ABCDEF", "hack": "x", "smooth": True, "fx": "fire"}
    r = requests.put(f"{BASE}/me/vision", json={"settings": bad, "signature": False, "favorites": ["c_noir", "l_ring"], "recent": ["c_noir"]}, headers=H(t))
    assert r.status_code == 200 and r.json() == {"ok": True}
    d = requests.get(f"{BASE}/me/vision", headers=H(t)).json()
    s = d["settings"]
    assert s["gradeAmt"] == 100 and s["exposure"] == -100 and s["lightAngle"] == 360
    assert "light" not in s and "hack" not in s and "lipColor" not in s and "smooth" not in s
    assert s["bgUrl"] is None and s["fxColor"] == "#ABCDEF" and s["grade"] == "noir" and s["fx"] == "fire" and s["bg"] == "blur"
    assert d["signature"] is False and d["favorites"] == ["c_noir", "l_ring"] and d["recent"] == ["c_noir"]


@pytest.mark.parametrize("url,ok", [("https://cdn.x.com/a.jpg", True), ("anim:galaxy", True), ("anim:club", True), ("anim:evil", False), ("javascript:alert(1)", False)])
def test_vision_bgurl_rules(maya, url, ok):
    t, _, _ = maya
    assert requests.put(f"{BASE}/me/vision", json={"settings": {"bg": "image", "bgUrl": url}}, headers=H(t)).status_code == 200
    s = requests.get(f"{BASE}/me/vision", headers=H(t)).json()["settings"]
    assert s["bgUrl"] == (url if ok else None)


def test_vision_invalid_settings_type(maya):
    t, _, _ = maya
    r = requests.put(f"{BASE}/me/vision", json={"settings": "nope"}, headers=H(t))
    assert r.status_code in (400, 422)


# Custom filters + Marketplace
def test_custom_and_marketplace_flow(maya):
    t, uid, created = maya
    st, sid = login("sam@buddystream.app")
    r = requests.post(f"{BASE}/me/vision/custom", json={"name": "TEST_Gold Glow", "settings": {"grade": "golden", "warmth": 300, "junk": 1}}, headers=H(t))
    assert r.status_code == 200, r.text
    item = r.json()
    assert item["id"].startswith("vf_") and item["name"] == "TEST_Gold Glow" and item["settings"]["warmth"] == 100 and "junk" not in item["settings"]
    assert any(c["id"] == item["id"] for c in requests.get(f"{BASE}/me/vision", headers=H(t)).json()["custom"])
    # empty name rejected
    assert requests.post(f"{BASE}/me/vision/custom", json={"name": "", "settings": {}}, headers=H(t)).status_code == 422
    # publish
    r = requests.post(f"{BASE}/vision/market", json={"custom_id": item["id"]}, headers=H(t))
    assert r.status_code == 200, r.text
    fid = r.json()["filter_id"]
    created.append(fid)
    assert requests.post(f"{BASE}/vision/market", json={"custom_id": item["id"]}, headers=H(t)).status_code == 409
    assert requests.post(f"{BASE}/vision/market", json={"custom_id": "vf_nope"}, headers=H(t)).status_code == 404
    # browse/search as sam
    rows = requests.get(f"{BASE}/vision/market", params={"q": "test_gold"}, headers=H(st)).json()
    row = next(x for x in rows if x["filter_id"] == fid)
    assert row["mine"] is False and row["owner"]["user_id"] == uid and row["uses"] == 0 and "_id" not in row and "name_lc" not in row
    assert all(x["filter_id"] != fid for x in requests.get(f"{BASE}/vision/market", params={"q": "zzqqxx"}, headers=H(st)).json())
    assert next(x for x in requests.get(f"{BASE}/vision/market", headers=H(t)).json() if x["filter_id"] == fid)["mine"] is True
    # use increments
    u = requests.post(f"{BASE}/vision/market/{fid}/use", headers=H(st))
    assert u.status_code == 200 and u.json()["settings"]["grade"] == "golden"
    assert mdb.vision_market.find_one({"filter_id": fid})["uses"] == 1
    # non-owner cannot remove
    assert requests.post(f"{BASE}/vision/market/{fid}/remove", headers=H(st)).status_code == 404
    assert requests.post(f"{BASE}/vision/market/{fid}/remove", headers=H(t)).status_code == 200
    assert all(x["filter_id"] != fid for x in requests.get(f"{BASE}/vision/market", headers=H(st)).json())
    assert requests.post(f"{BASE}/vision/market/{fid}/use", headers=H(st)).status_code == 404
    # republish after soft remove allowed
    r2 = requests.post(f"{BASE}/vision/market", json={"custom_id": item["id"]}, headers=H(t))
    assert r2.status_code == 200
    created.append(r2.json()["filter_id"])
    # remove custom
    assert requests.post(f"{BASE}/me/vision/custom/{item['id']}/remove", headers=H(t)).status_code == 200
    assert all(c["id"] != item["id"] for c in requests.get(f"{BASE}/me/vision", headers=H(t)).json()["custom"])


# Sync: host-only, shown in /live
def test_vision_sync_host_only(maya):
    t, uid, _ = maya
    st, _ = login("sam@buddystream.app")
    r = requests.post(f"{BASE}/streams", json={"title": "TEST_vision live", "category": "Just Chatting"}, headers=H(t))
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    try:
        assert requests.post(f"{BASE}/streams/{sid}/vision-sync", json={"settings": {"grade": "noir"}}, headers=H(st)).status_code == 404
        r = requests.post(f"{BASE}/streams/{sid}/vision-sync", json={"settings": {"grade": "noir", "contrast": 999, "x": 1}}, headers=H(t))
        assert r.status_code == 200 and r.json()["vision_sync"]["settings"]["contrast"] == 100
        live = requests.get(f"{BASE}/streams/{sid}/live", headers=H(st)).json()
        assert live["vision_sync"]["settings"]["grade"] == "noir" and "x" not in live["vision_sync"]["settings"]
        r = requests.post(f"{BASE}/streams/{sid}/vision-sync", json={"settings": None}, headers=H(t))
        assert r.status_code == 200 and r.json()["vision_sync"] is None
        assert requests.get(f"{BASE}/streams/{sid}/live", headers=H(st)).json()["vision_sync"] is None
    finally:
        requests.post(f"{BASE}/streams/{sid}/end", headers=H(t))
        mdb.streams.delete_one({"stream_id": sid})
        mdb.glimpses.delete_many({"live_stream_id": sid})
