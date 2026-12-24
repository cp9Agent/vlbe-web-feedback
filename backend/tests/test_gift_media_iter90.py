# Gift Media (AI cinematic clips / sfx / cues) admin API tests - iteration 90/91
# NO paid generation: /generate is only called with invalid inputs. Reuses heart's existing cue (iter 90).
# PUT /admin/gift-assets/{gid} uses action: draft | publish | unpublish. Heart is restored + left unpublished; rose untouched.
import os

import pytest
import requests
from dotenv import load_dotenv

load_dotenv('/app/frontend/.env')
BASE_URL = os.environ.get('EXPO_PUBLIC_BACKEND_URL').rstrip('/')
API = f"{BASE_URL}/api"
ADMIN_EMAIL = "aremasin@gmail.com"
ADMIN_PW = os.environ.get("ADMIN_PASSWORD")
STATE = {}


def _login(email, pw):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw}, timeout=30)
    if r.status_code != 200:
        pytest.skip(f"login failed {email}: {r.status_code} {r.text[:200]}")
    d = r.json()
    return d.get("token") or d.get("access_token")


@pytest.fixture(scope="module")
def admin():
    if not ADMIN_PW:
        pytest.skip("ADMIN_PASSWORD not in env")
    s = requests.Session()
    s.headers.update({"Authorization": f"Bearer {_login(ADMIN_EMAIL, ADMIN_PW)}"})
    return s


@pytest.fixture(scope="module")
def maya():
    s = requests.Session()
    s.headers.update({"Authorization": f"Bearer {_login('maya@buddystream.app', 'demo1234')}"})
    return s


def _row(admin, gid):
    r = admin.get(f"{API}/admin/gift-assets", timeout=30)
    assert r.status_code == 200
    return next(g for g in r.json()["gifts"] if g["id"] == gid)


def _catalog_gift(admin, gid):
    r = admin.get(f"{API}/gifts/catalog", timeout=30)
    assert r.status_code == 200
    d = r.json()
    gifts = d if isinstance(d, list) else d.get("gifts", [])
    return next(g for g in gifts if g["id"] == gid)


class TestGiftMedia:
    # list shape + snapshot
    def test_list_shape(self, admin):
        r = admin.get(f"{API}/admin/gift-assets", timeout=30)
        assert r.status_code == 200
        gifts = r.json()["gifts"]
        assert len(gifts) >= 14
        for g in gifts:
            assert isinstance(g["brief"], list) and len(g["brief"]) == 2
            for k in ("published", "version", "draft", "live", "has_source"):
                assert k in g["asset"], (g["id"], k)
        STATE["heart_before"] = next(g for g in gifts if g["id"] == "heart")["asset"]
        STATE["rose_before"] = next(g for g in gifts if g["id"] == "rose")["asset"]
        print("rose asset:", STATE["rose_before"])
        print("heart asset:", STATE["heart_before"])

    def test_non_admin_403(self, maya):
        assert maya.get(f"{API}/admin/gift-assets", timeout=30).status_code == 403
        assert maya.post(f"{API}/admin/gift-assets/heart/generate", json={"kind": "bogus", "prompt": "x"}, timeout=30).status_code == 403
        assert maya.put(f"{API}/admin/gift-assets/heart", json={}, timeout=30).status_code == 403

    # generate validation only (invalid inputs never start a paid job)
    def test_generate_validation(self, admin):
        r = admin.post(f"{API}/admin/gift-assets/heart/generate", json={"kind": "bogus", "prompt": "valid prompt here"}, timeout=30)
        assert r.status_code == 400, r.text
        r = admin.post(f"{API}/admin/gift-assets/heart/generate", json={"kind": "sfx", "prompt": "ab"}, timeout=30)
        assert r.status_code == 400, r.text
        r = admin.post(f"{API}/admin/gift-assets/nope_gift/generate", json={"kind": "sfx", "prompt": "heartbeat thumps"}, timeout=30)
        assert r.status_code == 404, r.text

    # PUT validation incl. new action field
    def test_put_validation(self, admin):
        heart = STATE["heart_before"]["draft"]
        assert heart["cues"], "heart should have the iter90 cue"
        cue = heart["cues"][0]
        STATE["cue"] = cue
        r = admin.put(f"{API}/admin/gift-assets/heart", json={"cues": [], "action": "publish"}, timeout=30)
        assert r.status_code == 400 and "before publishing" in r.text, r.text
        r = admin.put(f"{API}/admin/gift-assets/heart", json={"cues": [cue], "sound_path": cue["sound_path"], "action": "publish"}, timeout=30)
        assert r.status_code == 400 and "Timed sounds play along a clip" in r.text, r.text
        r = admin.put(f"{API}/admin/gift-assets/heart", json={"cues": [], "action": "bogus"}, timeout=30)
        assert r.status_code == 400 and "Unknown action" in r.text, r.text
        r = admin.put(f"{API}/admin/gift-assets/heart", json={"sound_path": "fake/path.mp3", "action": "draft"}, timeout=30)
        assert r.status_code == 400, r.text
        r = admin.put(f"{API}/admin/gift-assets/heart", json={"video_path": "fake/clip.mp4"}, timeout=30)
        assert r.status_code == 400, r.text
        # nothing changed
        assert _row(admin, "heart")["asset"]["version"] == STATE["heart_before"]["version"]

    # old 'published' bool is ignored -> treated as draft
    def test_legacy_published_flag_ignored(self, admin):
        cue = STATE["cue"]
        r = admin.put(f"{API}/admin/gift-assets/heart", json={"sound_path": cue["sound_path"], "cues": [], "volume": 0.5, "published": True}, timeout=30)
        assert r.status_code == 200, r.text
        assert r.json()["published"] is False
        assert r.json()["draft"]["volume"] == 0.5

    # publish (sound only) -> draft edit keeps live untouched -> unpublish reverts
    def test_publish_draft_unpublish_cycle(self, admin):
        cue = STATE["cue"]
        cat0 = _catalog_gift(admin, "heart")
        price = cat0["coins"]
        r = admin.put(f"{API}/admin/gift-assets/heart", json={"sound_path": cue["sound_path"], "cues": [], "volume": 0.5, "action": "publish"}, timeout=30)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["published"] is True and d["live"]["sound_path"] == cue["sound_path"] and d["live"]["volume"] == 0.5
        cg = _catalog_gift(admin, "heart")
        assert cg["coins"] == price and cg.get("sound_path") == cue["sound_path"] and cg.get("volume") == 0.5
        # draft save while live: viewers keep v-live
        r = admin.put(f"{API}/admin/gift-assets/heart", json={"sound_path": None, "cues": [cue], "volume": 0.3, "action": "draft"}, timeout=30)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["published"] is True, "draft must not unpublish a live gift"
        assert d["live"]["sound_path"] == cue["sound_path"] and d["live"]["volume"] == 0.5
        assert d["draft"]["volume"] == 0.3 and d["draft"]["sound_path"] is None and len(d["draft"]["cues"]) == 1
        cg = _catalog_gift(admin, "heart")
        assert cg.get("sound_path") == cue["sound_path"] and cg.get("volume") == 0.5 and not cg.get("cues")
        # unpublish -> original look
        r = admin.put(f"{API}/admin/gift-assets/heart", json={"sound_path": None, "cues": [cue], "volume": 0.85, "action": "unpublish"}, timeout=30)
        assert r.status_code == 200 and r.json()["published"] is False, r.text
        cg = _catalog_gift(admin, "heart")
        assert cg.get("sound_path") != cue["sound_path"] and not cg.get("cues") and cg["coins"] == price

    # restore heart draft to its iter90 state (1 cue, unpublished)
    def test_restore_heart(self, admin):
        b = STATE["heart_before"]["draft"]
        r = admin.put(f"{API}/admin/gift-assets/heart", json={"video_path": b["video_path"], "video_audio": b["video_audio"], "sound_path": b["sound_path"],
                                                              "cues": b["cues"], "volume": b["volume"], "action": "draft"}, timeout=30)
        assert r.status_code == 200, r.text
        a = _row(admin, "heart")["asset"]
        assert a["published"] is False and a["draft"]["cues"] == b["cues"]

    def test_rose_untouched(self, admin):
        rose = _row(admin, "rose")["asset"]
        # iter 93: rose is now published by the owner; this suite must just leave it unchanged
        assert rose == STATE["rose_before"]
