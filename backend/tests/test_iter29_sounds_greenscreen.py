# Iteration 29: custom gift sounds + 8-pad live sound board, guest-request cancel, away heartbeat/sweep, green-screen wallpaper
import io
import math
import os
import struct
import time
import uuid
import wave
from datetime import datetime, timedelta, timezone

import pytest
import requests
from PIL import Image
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
PERSON = os.path.join(os.path.dirname(__file__), "assets", "person.jpg")


def H(t):
    return {"Authorization": f"Bearer {t}"}


def wav_bytes(secs=1.0, freq=440):
    b = io.BytesIO()
    w = wave.open(b, "wb")
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
    w.writeframes(b"".join(struct.pack("<h", int(8000 * math.sin(2 * math.pi * freq * i / 16000))) for i in range(int(16000 * secs))))
    w.close()
    return b.getvalue()


def solid_jpeg(color, size=(400, 600)):
    b = io.BytesIO()
    Image.new("RGB", size, color).save(b, "JPEG")
    return b.getvalue()


def register(name, birthdate):
    email = f"test_snd_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": birthdate})
    assert r.status_code == 200, r.text
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    return {"token": d["token"], "id": d["user"]["user_id"]}


@pytest.fixture(scope="module")
def ctx():
    c = {"host": register("TEST_SndHost", "1990-01-01"), "viewer": register("TEST_SndViewer", "1991-01-01"),
         "teen": register("TEST_SndTeen", "2011-06-01"), "sounds": []}
    r = requests.post(f"{BASE}/streams", headers=H(c["host"]["token"]), json={"title": "TEST sound live"})
    assert r.status_code == 200, r.text
    c["sid"] = r.json()["stream_id"]
    yield c
    requests.post(f"{BASE}/streams/{c['sid']}/end", headers=H(c["host"]["token"]))
    for s in c["sounds"]:
        requests.delete(f"{BASE}/sounds/{s}", headers=H(c["host"]["token"]))
    db.stream_sounds.delete_many({"stream_id": c["sid"]})
    for k in ("host", "viewer", "teen"):
        requests.delete(f"{BASE}/me", headers=H(c[k]["token"]))


# --- audio search (Deezer songs / Freesound effects) ---
class TestSearch:
    def test_songs_search_deezer(self, ctx):
        r = requests.get(f"{BASE}/sounds/search", params={"kind": "songs", "q": "happy"}, headers=H(ctx["host"]["token"]))
        assert r.status_code == 200, r.text
        res = r.json()["results"]
        assert len(res) > 0
        assert res[0]["source"] == "deezer" and res[0]["preview_url"].startswith("http") and res[0]["ext_id"]
        ctx["deezer_id"] = res[0]["ext_id"]

    def test_sound_effects_graceful_503(self, ctx):
        r = requests.get(f"{BASE}/sounds/search", params={"kind": "sounds", "q": "horn"}, headers=H(ctx["host"]["token"]))
        assert r.status_code == 503 and "isn't set up yet" in r.json()["detail"]

    def test_teen_forbidden(self, ctx):
        t = H(ctx["teen"]["token"])
        assert requests.get(f"{BASE}/sounds/search", params={"kind": "songs", "q": "happy"}, headers=t).status_code == 403
        assert requests.get(f"{BASE}/sounds/mine", headers=t).status_code == 403
        assert requests.get(f"{BASE}/streamer/sounds", headers=t).status_code == 403
        assert requests.put(f"{BASE}/streamer/pad", headers=t, json={"pad": 0, "sound_id": None}).status_code == 403


# --- pick / upload / list / delete ---
class TestLibrary:
    def test_pick_deezer(self, ctx):
        h = H(ctx["host"]["token"])
        q = requests.get(f"{BASE}/sounds/search", params={"kind": "songs", "q": "happy pharrell"}, headers=h).json()["results"]
        r = requests.post(f"{BASE}/sounds/pick", headers=h, json={"source": "deezer", "ext_id": q[0]["ext_id"]}, timeout=90)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["sound_id"].startswith("snd") and d["url"].startswith("http") and d["source"] == "deezer"
        ctx["sounds"].append(d["sound_id"]); ctx["deezer_snd"] = d["sound_id"]
        mine = requests.get(f"{BASE}/sounds/mine", headers=h).json()
        assert any(s["sound_id"] == d["sound_id"] for s in mine["sounds"])
        assert len(mine["builtins"]) == 8 and mine["builtins"][0]["sound_id"] == "builtin:airhorn"

    def test_pick_unknown_source_and_bad_id(self, ctx):
        h = H(ctx["host"]["token"])
        assert requests.post(f"{BASE}/sounds/pick", headers=h, json={"source": "spotify", "ext_id": "1"}).status_code == 400
        assert requests.post(f"{BASE}/sounds/pick", headers=h, json={"source": "deezer", "ext_id": "999999999999"}).status_code == 404

    def test_upload_clean(self, ctx):
        h = H(ctx["host"]["token"])
        r = requests.post(f"{BASE}/sounds/upload", headers=h, data={"title": "TEST my beep"},
                          files={"file": ("beep.wav", io.BytesIO(wav_bytes()), "audio/wav")}, timeout=90)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["title"] == "TEST my beep" and d["source"] == "upload" and d["path"]
        ctx["sounds"].append(d["sound_id"]); ctx["upload_snd"] = d["sound_id"]

    def test_upload_slur_title_422(self, ctx):
        r = requests.post(f"{BASE}/sounds/upload", headers=H(ctx["host"]["token"]), data={"title": "TEST white power anthem"},
                          files={"file": ("beep.wav", io.BytesIO(wav_bytes()), "audio/wav")}, timeout=90)
        assert r.status_code == 422 and "can't be used on VlBΞ" in r.json()["detail"]

    def test_upload_too_small_and_bad_ext(self, ctx):
        h = H(ctx["host"]["token"])
        assert requests.post(f"{BASE}/sounds/upload", headers=h, files={"file": ("a.wav", io.BytesIO(b"x" * 10), "audio/wav")}).status_code == 400
        assert requests.post(f"{BASE}/sounds/upload", headers=h, files={"file": ("a.txt", io.BytesIO(b"x" * 3000), "text/plain")}).status_code == 400


# --- pads + gift sounds config ---
class TestConfig:
    def test_default_pads(self, ctx):
        d = requests.get(f"{BASE}/streamer/sounds", headers=H(ctx["viewer"]["token"])).json()
        assert [p["sound_id"] for p in d["pads"]] == [f"builtin:{k}" for k in ("airhorn", "applause", "drumroll", "rimshot", "bell", "laser", "boing", "siren")]

    def test_set_pad_and_invalid(self, ctx):
        h = H(ctx["host"]["token"])
        snd = ctx.get("upload_snd") or "builtin:laser"
        assert requests.put(f"{BASE}/streamer/pad", headers=h, json={"pad": 2, "sound_id": snd}).status_code == 200
        assert requests.put(f"{BASE}/streamer/pad", headers=h, json={"pad": 8, "sound_id": snd}).status_code == 400
        assert requests.put(f"{BASE}/streamer/pad", headers=h, json={"pad": 1, "sound_id": "snd_nope"}).status_code == 404
        assert requests.put(f"{BASE}/streamer/pad", headers=h, json={"pad": 7, "sound_id": None}).status_code == 200
        pads = requests.get(f"{BASE}/streamer/sounds", headers=h).json()["pads"]
        assert pads[2]["sound_id"] == snd and pads[7] is None

    def test_gift_sound_set_and_reset(self, ctx):
        h = H(ctx["host"]["token"])
        snd = ctx.get("upload_snd") or "builtin:bell"
        assert requests.put(f"{BASE}/streamer/gift-sound", headers=h, json={"gift_id": "rose", "sound_id": snd}).status_code == 200
        assert requests.put(f"{BASE}/streamer/gift-sound", headers=h, json={"gift_id": "nogift", "sound_id": snd}).status_code == 404
        assert requests.get(f"{BASE}/streamer/sounds", headers=h).json()["gift_sounds"]["rose"]["sound_id"] == snd
        live = requests.get(f"{BASE}/streams/{ctx['sid']}/live", headers=H(ctx["viewer"]["token"])).json()
        assert live["gift_sounds"]["rose"]["sound_id"] == snd
        requests.put(f"{BASE}/streamer/gift-sound", headers=h, json={"gift_id": "heart", "sound_id": "builtin:siren"})
        assert requests.put(f"{BASE}/streamer/gift-sound", headers=h, json={"gift_id": "heart", "sound_id": None}).status_code == 200
        assert "heart" not in requests.get(f"{BASE}/streamer/sounds", headers=h).json()["gift_sounds"]


# --- live sound board ---
class TestPadPlay:
    def test_viewer_forbidden(self, ctx):
        assert requests.post(f"{BASE}/streams/{ctx['sid']}/pad/0", headers=H(ctx["viewer"]["token"])).status_code == 403

    def test_host_play_and_rate_limit(self, ctx):
        h = H(ctx["host"]["token"])
        time.sleep(1)
        r = requests.post(f"{BASE}/streams/{ctx['sid']}/pad/0", headers=h)
        assert r.status_code == 200, r.text
        assert r.json()["sound"]["sound_id"] == "builtin:airhorn"
        assert requests.post(f"{BASE}/streams/{ctx['sid']}/pad/1", headers=h).status_code == 429
        time.sleep(0.9)
        assert requests.post(f"{BASE}/streams/{ctx['sid']}/pad/9", headers=h).status_code == 400
        live = requests.get(f"{BASE}/streams/{ctx['sid']}/live", headers=H(ctx["viewer"]["token"])).json()
        assert any(s["pad"] == 0 and s["sound"]["sound_id"] == "builtin:airhorn" for s in live["sounds"])


# --- delete clears pads/gift sounds ---
class TestDelete:
    def test_delete_clears_refs(self, ctx):
        h = H(ctx["host"]["token"])
        snd = ctx.get("upload_snd")
        if not snd:
            pytest.skip("upload failed")
        requests.put(f"{BASE}/streamer/pad", headers=h, json={"pad": 3, "sound_id": snd})
        requests.put(f"{BASE}/streamer/gift-sound", headers=h, json={"gift_id": "rose", "sound_id": snd})
        assert requests.delete(f"{BASE}/sounds/{snd}", headers=h).status_code == 200
        assert db.user_sounds.find_one({"sound_id": snd})["is_deleted"] is True
        d = requests.get(f"{BASE}/streamer/sounds", headers=h).json()
        assert d["pads"][3] is None and "rose" not in d["gift_sounds"]
        assert all(s["sound_id"] != snd for s in requests.get(f"{BASE}/sounds/mine", headers=h).json()["sounds"])
        assert requests.delete(f"{BASE}/sounds/{snd}", headers=H(ctx["viewer"]["token"])).status_code == 404


# --- guest request cancel ---
class TestGuestCancel:
    def test_cancel(self, ctx):
        v = H(ctx["viewer"]["token"])
        r = requests.post(f"{BASE}/streams/{ctx['sid']}/guests/request", headers=v)
        assert r.status_code == 200, r.text
        assert ctx["viewer"]["id"] in db.streams.find_one({"stream_id": ctx["sid"]})["guest_requests"]
        r = requests.post(f"{BASE}/streams/{ctx['sid']}/guests/cancel", headers=v)
        assert r.status_code == 200 and r.json()["requested"] is False
        assert ctx["viewer"]["id"] not in db.streams.find_one({"stream_id": ctx["sid"]}).get("guest_requests", [])


# --- away heartbeat + sweep rules ---
class TestAwaySweep:
    def test_away_then_back(self, ctx):
        h, v, sid = H(ctx["host"]["token"]), H(ctx["viewer"]["token"]), ctx["sid"]
        assert requests.post(f"{BASE}/streams/{sid}/heartbeat", params={"away": "true"}, headers=h).status_code == 200
        live = requests.get(f"{BASE}/streams/{sid}/live", headers=v).json()
        assert live["paused"] is True and live["paused_reason"] == "away"
        requests.post(f"{BASE}/streams/{sid}/heartbeat", headers=h)
        live = requests.get(f"{BASE}/streams/{sid}/live", headers=v).json()
        assert live["paused"] is False and live["paused_reason"] is None

    def test_away_survives_5min_but_not_2h(self, ctx):
        h, v, sid = H(ctx["host"]["token"]), H(ctx["viewer"]["token"]), ctx["sid"]
        requests.post(f"{BASE}/streams/{sid}/heartbeat", params={"away": "true"}, headers=h)
        old = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(minutes=10)
        db.streams.update_one({"stream_id": sid}, {"$set": {"paused_at": old, "last_heartbeat": old}})
        requests.get(f"{BASE}/streams/{sid}/live", headers=v)
        assert db.streams.find_one({"stream_id": sid})["is_live"] is True
        requests.post(f"{BASE}/streams/{sid}/heartbeat", headers=h)  # back to live for later tests

    def test_background_paused_ends_after_2h(self, ctx):
        host2 = register("TEST_SndHost2", "1990-01-01")
        sid2 = requests.post(f"{BASE}/streams", headers=H(host2["token"]), json={"title": "TEST bg"}).json()["stream_id"]
        try:
            requests.post(f"{BASE}/streams/{sid2}/pause", headers=H(host2["token"]))
            old = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(hours=3)
            db.streams.update_one({"stream_id": sid2}, {"$set": {"paused_at": old, "last_heartbeat": old}})
            requests.get(f"{BASE}/streams/{ctx['sid']}/live", headers=H(ctx["viewer"]["token"]))
            assert db.streams.find_one({"stream_id": sid2})["is_live"] is False
        finally:
            requests.post(f"{BASE}/streams/{sid2}/end", headers=H(host2["token"]))
            requests.delete(f"{BASE}/me", headers=H(host2["token"]))

    def test_nonpaused_no_heartbeat_30s_ends(self, ctx):
        host3 = register("TEST_SndHost3", "1990-01-01")
        sid3 = requests.post(f"{BASE}/streams", headers=H(host3["token"]), json={"title": "TEST stale"}).json()["stream_id"]
        try:
            old = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(seconds=60)
            db.streams.update_one({"stream_id": sid3}, {"$set": {"last_heartbeat": old}})
            requests.get(f"{BASE}/streams/{ctx['sid']}/live", headers=H(ctx["viewer"]["token"]))
            assert db.streams.find_one({"stream_id": sid3})["is_live"] is False
        finally:
            requests.delete(f"{BASE}/me", headers=H(host3["token"]))


# --- green screen wallpaper ---
class TestGreenScreen:
    def _push(self, ctx, data):
        return requests.post(f"{BASE}/streams/{ctx['sid']}/frame", headers=H(ctx["host"]["token"]),
                             files={"file": ("f.jpg", io.BytesIO(data), "image/jpeg")}, timeout=120)

    def _get(self, ctx):
        r = requests.get(f"{BASE}/streams/{ctx['sid']}/frame", headers=H(ctx["viewer"]["token"]))
        assert r.status_code == 200, r.text
        return r.content

    def test_without_wallpaper_unchanged(self, ctx):
        person = open(PERSON, "rb").read()
        requests.post(f"{BASE}/streams/{ctx['sid']}/heartbeat", headers=H(ctx["host"]["token"]))
        assert self._push(ctx, person).status_code == 200
        assert self._get(ctx) == person

    def test_with_wallpaper_composited(self, ctx):
        h = H(ctx["host"]["token"])
        up = requests.post(f"{BASE}/upload", headers=h, files={"file": ("wp.jpg", io.BytesIO(solid_jpeg((0, 200, 0))), "image/jpeg")})
        assert up.status_code == 200, up.text
        r = requests.put(f"{BASE}/streams/{ctx['sid']}/wallpaper", headers=h, json={"path": up.json()["path"]}, timeout=60)
        assert r.status_code == 200, r.text
        person = open(PERSON, "rb").read()
        t = time.time()
        assert self._push(ctx, person).status_code == 200
        print(f"green-screen frame push took {time.time() - t:.2f}s")
        for _ in range(40):  # green screen is processed in the background now
            f = db.stream_frames.find_one({"stream_id": ctx["sid"]})
            if f and f.get("green_screen"):
                break
            time.sleep(0.25)
        out = self._get(ctx)
        assert out != person
        assert db.stream_frames.find_one({"stream_id": ctx["sid"]})["green_screen"] is True
        im = Image.open(io.BytesIO(out)).convert("RGB")
        assert im.size == (480, 720)
        corner = im.getpixel((5, 5))
        assert corner[1] > 150 and corner[0] < 80 and corner[2] < 80, corner  # background -> green wallpaper
        t = time.time()
        assert self._push(ctx, person).status_code == 200
        print(f"2nd green-screen push took {time.time() - t:.2f}s")
