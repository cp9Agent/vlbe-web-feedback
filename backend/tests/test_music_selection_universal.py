"""Universal music selection + audio editing backend tests.

Covers the shared policy, clip bounds, licensing/context enforcement, region blocks, drafts,
profile music, Glimpse music stickers, post music and post music replacement.
"""
import base64
import hashlib
import os
import uuid

import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv("/app/frontend/.env")
load_dotenv("/app/backend/.env")
API = (os.environ.get("TEST_BASE") or os.environ.get("EXPO_PUBLIC_BACKEND_URL") or "http://localhost:8001").rstrip("/") + "/api"
DB = MongoClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017"))[os.environ.get("DB_NAME", "test_database")]
MP3 = b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\xff\xfb\x90\x64" + b"\x00" * 4096
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=")
CREATED = []
FILES = []
DRAFTS = []
POSTS = []
SOUND_KEYS = []
BLOCKED_KEYS = []


def register(prefix):
    email = f"test_{prefix}_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "test1234", "name": f"TEST_{prefix}", "birthdate": "1996-05-20"}, timeout=30)
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    return {"uid": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}}


def upload_audio(u):
    r = requests.post(f"{API}/upload", headers=u["h"], files={"file": ("song.mp3", MP3, "audio/mpeg")}, timeout=30)
    assert r.status_code == 200, r.text
    p = r.json()["path"]
    FILES.append(p)
    return p


def upload_image(u):
    r = requests.post(f"{API}/upload", headers=u["h"], files={"file": ("clip.png", PNG, "image/png")}, timeout=30)
    assert r.status_code == 200, r.text
    p = r.json()["path"]
    FILES.append(p)
    return p


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for uid in CREATED:
        DB.users.delete_one({"user_id": uid})
        DB.music_drafts.delete_many({"user_id": uid})
        DB.music_favorites.delete_many({"user_id": uid})
        DB.music_recent.delete_many({"user_id": uid})
        DB.music_reports.delete_many({"reporter_id": uid})
        DB.glimpses.delete_many({"user_id": uid})
        DB.posts.delete_many({"user_id": uid})
    if SOUND_KEYS:
        DB.loopz_sounds.delete_many({"_id": {"$in": SOUND_KEYS}})
    for src, ext in BLOCKED_KEYS:
        DB.music_blocks.delete_many({"source": src, "ext_id": ext})
    for p in FILES:
        DB.files.delete_one({"storage_path": p})


@pytest.fixture(scope="module")
def user():
    return register("music")


@pytest.fixture(scope="module")
def other():
    return register("music2")


def base_sel(path, **kw):
    s = {"source": "upload", "path": path, "title": "TEST_Music", "artist": "TEST_Artist", "duration": 20, "start_sec": 1, "end_sec": 11,
         "volume": 0.6, "original_volume": 0.8, "fade_in": 1, "fade_out": 2, "loop": True, "beat_sync": False, "label": "chorus", "context": "post"}
    s.update(kw)
    return s


class TestPolicy:
    def test_policy_limits_and_contexts(self, user):
        r = requests.get(f"{API}/music/policy?source=deezer&duration=30&context=post", headers=user["h"], timeout=20)
        assert r.status_code == 200, r.text
        p = r.json()
        assert p["max_clip_sec"] == 30 and "post" in p["contexts"] and "live" not in p["contexts"]
        assert p["frame_rate"] == 30 and p["lyrics_allowed"] is False
        r = requests.get(f"{API}/music/policy?source=upload&duration=120&context=profile", headers=user["h"], timeout=20)
        p = r.json()
        assert p["max_clip_sec"] == 30 and "live" in p["contexts"] and p["lyrics_allowed"] is True
        assert p["region_allowed"] is True


class TestSelectionsAndDrafts:
    def test_selection_saves_draft_and_limits(self, user, other):
        path = upload_audio(user)
        r = requests.post(f"{API}/music/selection", headers=user["h"], json={"selection": base_sel(path), "context": "post", "save_draft": True}, timeout=30)
        assert r.status_code == 200, r.text
        d = r.json()
        sel = d["selection"]
        assert sel["start_sec"] == 1 and sel["end_sec"] == 11 and sel["volume"] == 0.6 and sel["fade_in"] == 1 and sel["fade_out"] == 2
        assert sel["loop"] is True and sel["label"] == "chorus" and sel["license"]
        assert d["draft_id"]
        draft_id = d["draft_id"]
        DRAFTS.append(draft_id)

        # Draft timestamps persist and only the owner can read/update it.
        g = requests.get(f"{API}/music/drafts/{draft_id}", headers=user["h"], timeout=20)
        assert g.status_code == 200 and g.json()["selection"]["end_sec"] == 11
        assert requests.get(f"{API}/music/drafts/{draft_id}", headers=other["h"], timeout=20).status_code == 404
        upd = requests.post(f"{API}/music/selection", headers=user["h"], json={"selection": base_sel(path, start_sec=4, end_sec=9), "context": "post", "draft_id": draft_id}, timeout=30)
        assert upd.status_code == 200 and upd.json()["selection"]["start_sec"] == 4 and upd.json()["draft_id"] == draft_id

        # Clip longer than the profile limit is rejected.
        bad = requests.post(f"{API}/music/selection", headers=user["h"], json={"selection": base_sel(path, start_sec=0, end_sec=40, fade_in=0, fade_out=0, duration=90), "context": "profile"}, timeout=30)
        assert bad.status_code == 400 and "30" in bad.text
        # Fades longer than the clip, bad volume and too-short clips are rejected.
        for over in ({"fade_in": 6, "fade_out": 6}, {"volume": 1.5}, {"start_sec": 5, "end_sec": 5.2}, {"original_volume": -0.1}):
            kw = {"fade_in": 0, "fade_out": 0}
            kw.update(over)
            rr = requests.post(f"{API}/music/selection", headers=user["h"], json={"selection": base_sel(path, **kw), "context": "post"}, timeout=30)
            assert rr.status_code == 400, f"{over} -> {rr.status_code} {rr.text}"

    def test_region_block_and_live_licensing(self, user, other):
        path = upload_audio(user)
        blocked = requests.post(f"{API}/music/selection", headers=user["h"],
                               json={"selection": base_sel(path, region="XX", blocked_regions=["XX"]), "context": "post"}, timeout=30)
        assert blocked.status_code == 403 and "region" in blocked.text.lower()
        live = requests.post(f"{API}/music/selection", headers=user["h"], json={"selection": base_sel(path, end_sec=8), "context": "live"}, timeout=30)
        assert live.status_code == 200, live.text
        # A stored account region cannot be lifted by a client-supplied region field.
        DB.users.update_one({"user_id": user["uid"]}, {"$set": {"region": "XX"}})
        try:
            spoof = requests.post(f"{API}/music/selection", headers=user["h"],
                                  json={"selection": base_sel(path, region="US", blocked_regions=["XX"]), "context": "post"}, timeout=30)
            assert spoof.status_code == 403 and "region" in spoof.text.lower()
        finally:
            DB.users.update_one({"user_id": user["uid"]}, {"$unset": {"region": ""}})
        # Legacy profile song shapes are now clamped by the same 30-second validator.
        legacy_bad = requests.patch(f"{API}/me", headers=user["h"],
                                    json={"song": {"path": path, "title": "TEST", "artist": "A", "duration": 40, "start_sec": 0, "end_sec": 31, "fade_in": 0, "fade_out": 0, "context": "profile"}}, timeout=30)
        assert legacy_bad.status_code == 400
        legacy_ok = requests.patch(f"{API}/me", headers=user["h"], json={"song": {"path": path, "title": "TEST legacy"}}, timeout=30)
        assert legacy_ok.status_code == 200, legacy_ok.text
        prof = requests.get(f"{API}/users/{user['uid']}", headers=user["h"], timeout=20).json()
        assert prof["song"].get("start_sec") == 0 and prof["song"].get("end_sec", 0) <= 30 and prof["song"].get("max_clip_sec") == 30
        # Other people's uploads cannot be selected.
        stolen = requests.post(f"{API}/music/selection", headers=user["h"], json={"selection": base_sel(path), "context": "post", "draft_id": "mdraft_nope"}, timeout=30)
        assert stolen.status_code == 404
        other_try = requests.post(f"{API}/music/selection", headers=other["h"], json={"selection": base_sel(path), "context": "post"}, timeout=30)
        assert other_try.status_code == 400 and "Upload" in other_try.text

    def test_deezer_preview_post_allowed_live_denied(self, user, other):
        path = upload_audio(other)
        # Another user's file is rejected for upload selections.
        r = requests.post(f"{API}/music/selection", headers=user["h"], json={"selection": base_sel(path), "context": "post"}, timeout=30)
        assert r.status_code == 400 and "Upload" in r.text
        try:
            sr = requests.get(f"{API}/music/search?q=daft%20punk", headers=user["h"], timeout=25)
            items = sr.json().get("items", []) if sr.status_code == 200 else []
        except requests.RequestException:
            items = []
        if not items:
            pytest.skip("Deezer search unavailable")
        ext = items[0]["ext_id"]
        post_sel = {"source": "deezer", "ext_id": ext, "start_sec": 5, "end_sec": 15, "volume": 0.5, "fade_in": 1, "fade_out": 1, "loop": True}
        ok = requests.post(f"{API}/music/selection", headers=user["h"], json={"selection": post_sel, "context": "post"}, timeout=30)
        assert ok.status_code == 200, ok.text
        assert ok.json()["selection"]["url"] and ok.json()["selection"]["duration"] >= 30
        assert ok.json()["selection"]["lyrics"] == []  # unlicensed lyrics are not stored
        live = requests.post(f"{API}/music/selection", headers=user["h"], json={"selection": post_sel, "context": "live"}, timeout=30)
        assert live.status_code == 403 and "live" in live.text.lower()


class TestUniversalIntegration:
    def test_profile_glimpse_post_and_post_music_edit(self, user):
        path = upload_audio(user)
        # Profile music keeps selection fields.
        r = requests.patch(f"{API}/me", headers=user["h"], json={"song": base_sel(path, end_sec=9, context="profile")}, timeout=30)
        assert r.status_code == 200, r.text
        prof = requests.get(f"{API}/users/{user['uid']}", headers=user["h"], timeout=20).json()
        assert prof["song"]["start_sec"] == 1 and prof["song"]["end_sec"] == 9 and prof["song"]["fade_out"] == 2 and prof["song"]["loop"] is True

        # Glimpse music sticker enforces clip limits and stores the selection.
        gl = requests.post(f"{API}/glimpses", headers=user["h"],
                           json={"text": "TEST music", "bg": "gold", "audience": "all",
                                 "stickers": [{"type": "music", **base_sel(path, end_sec=7, context="glimpse")}]}, timeout=30)
        assert gl.status_code == 200, gl.text
        gid = gl.json()["glimpse_id"]
        rows = requests.get(f"{API}/glimpses/user/{user['uid']}", headers=user["h"], timeout=20).json()
        sticker = next(s for g in rows if g["glimpse_id"] == gid for s in g["stickers"] if s["type"] == "music")
        assert sticker["start_sec"] == 1 and sticker["end_sec"] == 7 and sticker["volume"] == 0.6
        bad_gl = requests.post(f"{API}/glimpses", headers=user["h"],
                               json={"text": "TEST bad", "bg": "gold", "audience": "all",
                                     "stickers": [{"type": "music", **base_sel(path, duration=40, start_sec=0, end_sec=31, fade_in=0, fade_out=0, context="glimpse")}]}, timeout=30)
        assert bad_gl.status_code == 400

        # Post with music: clip is stored and returned hydrated.
        p = requests.post(f"{API}/posts", headers=user["h"],
                          json={"image": "", "caption": "TEST post music", "interactive": {"kind": "poll", "question": "Music?", "options": ["Yes", "No"]},
                                "music": base_sel(path, end_sec=8)}, timeout=30)
        assert p.status_code == 200, p.text
        post = p.json()
        pid = post["post_id"]
        assert post["music"]["start_sec"] == 1 and post["music"]["end_sec"] == 8 and post["music"]["title"] == "TEST_Music"

        # Replace/reposition post music without losing caption or poll.
        patched = requests.patch(f"{API}/posts/{pid}/music", headers=user["h"],
                                 json={"music": base_sel(path, start_sec=3, end_sec=10, fade_in=0.5, fade_out=0.5, label="verse")}, timeout=30)
        assert patched.status_code == 200, patched.text
        got = requests.get(f"{API}/posts/{pid}", headers=user["h"], timeout=20).json()
        assert got["caption"] == "TEST post music" and got["music"]["start_sec"] == 3 and got["music"]["end_sec"] == 10
        assert got["music"]["label"] == "verse" and got["interactive"]["question"] == "Music?"
        # Invalid reposition is rejected and the old edit remains.
        bad = requests.patch(f"{API}/posts/{pid}/music", headers=user["h"],
                             json={"music": base_sel(path, start_sec=0, end_sec=50, fade_in=0, fade_out=0)}, timeout=30)
        assert bad.status_code == 400
        still = requests.get(f"{API}/posts/{pid}", headers=user["h"], timeout=20).json()
        assert still["music"]["start_sec"] == 3 and still["caption"] == "TEST post music"
        # Another user cannot change this post's music.
        denied = requests.patch(f"{API}/posts/{pid}/music", headers=register("intruder")["h"], json={"music": None}, timeout=30)
        assert denied.status_code == 403
        # The owner can remove post music before it is published again, keeping the caption and poll.
        cleared = requests.patch(f"{API}/posts/{pid}/music", headers=user["h"], json={"music": None}, timeout=30)
        assert cleared.status_code == 200, cleared.text
        assert requests.get(f"{API}/posts/{pid}", headers=user["h"], timeout=20).json().get("music") is None

    def test_loopz_music_30s_cap_replace_remove(self, user):
        img = upload_image(user)
        audio = upload_audio(user)
        r = requests.post(f"{API}/loopz", headers=user["h"], json={
            "image": img, "caption": "TEST loopz music", "media_type": "image",
            "clips": [{"media_path": img, "media_type": "image", "duration_ms": 6000}],
            "music": base_sel(audio, start_sec=0, end_sec=10, fade_in=0, fade_out=0, context="loopz"),
        }, timeout=30)
        assert r.status_code == 200, r.text
        pid = r.json()["post_id"]
        got = requests.get(f"{API}/loopz/{pid}", headers=user["h"], timeout=20).json()
        assert got["music"]["end_sec"] == 10 and got["music"]["max_clip_sec"] <= 30
        # Loopz gets the same 30-second hard cap as every other surface.
        bad = requests.post(f"{API}/loopz", headers=user["h"], json={
            "image": img, "caption": "TEST loopz too long", "media_type": "image",
            "clips": [{"media_path": img, "media_type": "image", "duration_ms": 6000}],
            "music": base_sel(audio, start_sec=0, end_sec=31, fade_in=0, fade_out=0, duration=60, context="loopz"),
        }, timeout=30)
        assert bad.status_code == 400 and "30" in bad.text
        # Replace the clip, then remove the music entirely.
        rep = requests.patch(f"{API}/loopz/{pid}", headers=user["h"], json={"music": base_sel(audio, start_sec=2, end_sec=9, fade_in=0, fade_out=0, context="loopz")}, timeout=30)
        assert rep.status_code == 200, rep.text
        got = requests.get(f"{API}/loopz/{pid}", headers=user["h"], timeout=20).json()
        assert got["music"]["start_sec"] == 2 and got["music"]["end_sec"] == 9
        cleared = requests.patch(f"{API}/loopz/{pid}", headers=user["h"], json={"music": None}, timeout=30)
        assert cleared.status_code == 200, cleared.text
        assert requests.get(f"{API}/loopz/{pid}", headers=user["h"], timeout=20).json().get("music") is None
        SOUND_KEYS.append("lm_" + hashlib.sha1(f"upload:{audio}".encode()).hexdigest()[:16])

    def test_glimpse_music_feed_has_playable_url(self, user):
        try:
            sr = requests.get(f"{API}/music/search", params={"q": "adele"}, headers=user["h"], timeout=25)
            items = sr.json().get("items", []) if sr.status_code == 200 else []
        except requests.RequestException:
            items = []
        if not items:
            pytest.skip("Deezer search unavailable")
        it = items[0]
        sel = {"source": "deezer", "ext_id": it["ext_id"], "title": it["title"], "artist": it["artist"], "duration": 30,
               "start_sec": 4, "end_sec": 14, "volume": 0.6, "fade_in": 0, "fade_out": 0, "context": "glimpse"}
        r = requests.post(f"{API}/glimpses", headers=user["h"], json={"text": "TEST music feed", "bg": "gold", "audience": "all", "stickers": [{"type": "music", **sel}]}, timeout=30)
        assert r.status_code == 200, r.text
        gid = r.json()["glimpse_id"]
        sticker = next(s for s in r.json()["stickers"] if s["type"] == "music")
        assert sticker.get("url", "").startswith("http") and sticker.get("preview_url", "").startswith("http")
        feed = requests.get(f"{API}/glimpses/feed", headers=user["h"], timeout=30).json()
        row = next(x for u in feed for x in u["glimpses"] if x["glimpse_id"] == gid)
        feed_sticker = next(s for s in row["stickers"] if s["type"] == "music")
        assert feed_sticker.get("url", "").startswith("http") and feed_sticker.get("start_sec") == 4

    def test_muted_track_is_rejected_and_existing_selection_unplayable(self, user):
        try:
            sr = requests.get(f"{API}/music/search", params={"q": "adele"}, headers=user["h"], timeout=25)
            items = sr.json().get("items", []) if sr.status_code == 200 else []
        except requests.RequestException:
            items = []
        if not items:
            pytest.skip("Deezer search unavailable")
        it = items[0]
        ext = it["ext_id"]
        BLOCKED_KEYS.append(("deezer", ext))
        sel = {"source": "deezer", "ext_id": ext, "title": it["title"], "artist": it["artist"], "duration": 30,
               "start_sec": 1, "end_sec": 9, "volume": 0.5, "fade_in": 0, "fade_out": 0}
        p = requests.post(f"{API}/posts", headers=user["h"], json={"image": "", "caption": "TEST muted music", "interactive": {"kind": "poll", "question": "Muted?", "options": ["Yes", "No"]}, "music": sel}, timeout=30)
        assert p.status_code == 200, p.text
        pid = p.json()["post_id"]
        assert p.json()["music"]["url"].startswith("http")
        DB.music_blocks.insert_one({"source": "deezer", "ext_id": ext, "reason": "TEST copyright mute"})
        rejected = requests.post(f"{API}/music/selection", headers=user["h"], json={"selection": sel, "context": "post"}, timeout=30)
        assert rejected.status_code == 403 and "muted" in rejected.text.lower()
        got = requests.get(f"{API}/posts/{pid}", headers=user["h"], timeout=20).json()
        assert got["music"].get("muted") is True and got["music"].get("playable") is False and not got["music"].get("url")


class TestLibraryHomeFavoritesReports:
    def test_home_search_favorites_recent_and_report(self, user):
        home = requests.get(f"{API}/music/home", params={"context": "post"}, headers=user["h"], timeout=40)
        assert home.status_code == 200, home.text
        data = home.json()
        for key in ("trending", "recent", "favorites", "recommended", "providers"):
            assert key in data, data
        assert isinstance(data["providers"], dict) and "jamendo" in data["providers"]
        # Policy endpoint keeps the 30-second cap for every context and provider.
        pol = requests.get(f"{API}/music/policy", params={"source": "jamendo", "duration": 240, "context": "loopz"}, headers=user["h"], timeout=20).json()
        assert pol["max_clip_sec"] == 30
        # Normal users cannot read copyright reports or mute tracks.
        assert requests.get(f"{API}/admin/music/reports", headers=user["h"], timeout=20).status_code == 403
        assert requests.post(f"{API}/admin/music/mute", headers=user["h"], json={"source": "deezer", "ext_id": "1"}, timeout=20).status_code == 403
        # Report an uploaded selection (always available) and get an idempotent response.
        audio = upload_audio(user)
        sel = base_sel(audio, end_sec=8, fade_in=0, fade_out=0, context="post")
        saved = requests.post(f"{API}/music/selection", headers=user["h"], json={"selection": sel, "context": "post"}, timeout=30)
        assert saved.status_code == 200, saved.text
        recent = requests.get(f"{API}/music/home", params={"context": "post"}, headers=user["h"], timeout=40).json()
        assert any(x.get("title") == "TEST_Music" for x in recent["recent"])
        rep = requests.post(f"{API}/music/report", headers=user["h"], json={"source": "upload", "ext_id": audio, "title": "TEST_Music", "artist": "TEST_Artist", "reason": "copyright", "note": "TEST report"}, timeout=20)
        assert rep.status_code == 200 and rep.json().get("ok") is True
        rep2 = requests.post(f"{API}/music/report", headers=user["h"], json={"source": "upload", "ext_id": audio, "title": "TEST_Music", "reason": "copyright"}, timeout=20)
        assert rep2.status_code == 200
        # Deezer favorites (skipped when the public provider is unreachable).
        try:
            sr = requests.get(f"{API}/music/search", params={"q": "adele", "sort": "popularity"}, headers=user["h"], timeout=25)
            items = sr.json().get("items", []) if sr.status_code == 200 else []
        except requests.RequestException:
            items = []
        if not items:
            pytest.skip("Deezer search unavailable")
        it = items[0]
        fav = requests.post(f"{API}/music/favorites", headers=user["h"], json=it, timeout=30)
        assert fav.status_code == 200 and fav.json()["favorited"] is True
        home2 = requests.get(f"{API}/music/home", params={"context": "post"}, headers=user["h"], timeout=40).json()
        assert any(x["ext_id"] == it["ext_id"] and x.get("favorite") for x in home2["favorites"])
        unfav = requests.post(f"{API}/music/favorites", headers=user["h"], json=it, timeout=30)
        assert unfav.status_code == 200 and unfav.json()["favorited"] is False
