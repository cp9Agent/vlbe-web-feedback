"""Backend workflow tests for VlBΞ LOOPZ and VlBΞ ScreenCast.

Runs against a live backend when TEST_BASE / EXPO_PUBLIC_BACKEND_URL is set, using the same
HTTP API as the apps (register -> upload -> create -> feed -> view -> react -> gift -> analytics,
ScreenCast consent/permissions/layout/termination). Skips cleanly when no backend is reachable.
"""
import io
import os
import uuid

import pytest
import requests
from dotenv import load_dotenv
from PIL import Image

load_dotenv("/app/frontend/.env")
load_dotenv("/app/backend/.env")
API = (os.environ.get("TEST_BASE") or os.environ.get("EXPO_PUBLIC_BACKEND_URL") or "http://localhost:8001").rstrip("/") + "/api"
CREATED = []
FILES = []


def _api_up():
    try:
        return requests.get(f"{API}/gifts", timeout=5).status_code in (200, 401)
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _api_up(), reason="No VlBΞ backend reachable for HTTP workflow tests")


def register(prefix):
    email = f"test_{prefix}_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "test1234", "name": f"TEST_{prefix}", "birthdate": "1996-05-20"}, timeout=30)
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    return {"uid": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}}


def upload_png(u):
    b = io.BytesIO()
    Image.new("RGB", (64, 96), (180, 130, 50)).save(b, "PNG")
    r = requests.post(f"{API}/upload", headers=u["h"], files={"file": ("loopz.png", b.getvalue(), "image/png")}, timeout=30)
    assert r.status_code == 200, r.text
    p = r.json()["path"]
    FILES.append(p)
    return p


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for uid in CREATED:
        try:
            from pymongo import MongoClient
            db = MongoClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017"))[os.environ.get("DB_NAME", "test_database")]
            db.users.delete_one({"user_id": uid})
            for c in ("posts", "follows", "loopz_views", "loopz_gifts", "loopz_gift_claims", "loopz_feedback", "loopz_preferences", "loopz_sound_favorites", "loopz_sounds", "loopz_chains", "loopz_together", "streams", "live_alerts"):
                db[c].delete_many({"user_id": uid})
                db[c].delete_many({"owner_id": uid})
                db[c].delete_many({"follower_id": uid})
            for p in FILES:
                db.files.delete_one({"storage_path": p})
        except Exception:
            pass


def test_loopz_create_feed_view_react_save_analytics_and_follow():
    author = register("lzauthor")
    viewer = register("lzviewer")
    img = upload_png(author)
    r = requests.post(f"{API}/loopz", headers=author["h"], json={
        "image": img, "caption": "First LOOPZ test", "media_type": "image",
        "clips": [{"media_path": img, "media_type": "image", "duration_ms": 6000}],
        "loopz": {"mode": "quick", "quick_loop": True, "category": "comedy", "hashtags": ["loopz", "test"], "audience": "all",
                  "permissions": {"comments": True, "remix": True, "continue": True, "download": True, "sound_reuse": True, "gifts": True},
                  "studio": {"aspect": "9:16", "loop": True, "seamless_loop": True, "transition": "fade",
                             "edit": {"transform": {"scale": 1.1}, "adjustments": {"brightness": 0.2}, "filter": "golden", "effects": ["grain"]}}},
    }, timeout=30)
    assert r.status_code == 200, r.text
    post = r.json()
    pid = post["post_id"]
    assert post["kind"] == "loopz" and post["loopz"]["mode"] == "quick" and post["loopz"]["quick_loop"] is True
    assert post["loopz"]["studio"]["edit"]["filter"] == "golden"

    requests.post(f"{API}/users/{author['uid']}/follow", headers=viewer["h"], timeout=30)
    feed = requests.get(f"{API}/loopz/feed?tab=following", headers=viewer["h"], timeout=30)
    assert feed.status_code == 200, feed.text
    assert any(x["post_id"] == pid for x in feed.json()["items"])
    cat = requests.get(f"{API}/loopz/feed?tab=comedy", headers=viewer["h"], timeout=30)
    assert any(x["post_id"] == pid for x in cat.json()["items"])
    detail = requests.get(f"{API}/loopz/{pid}", headers=viewer["h"], timeout=30)
    assert detail.status_code == 200 and detail.json()["loopz"]["permissions"]["remix"] is True

    liked = requests.post(f"{API}/posts/{pid}/like", headers=viewer["h"], timeout=30)
    assert liked.status_code == 200 and liked.json()["liked"] is True
    reacted = requests.post(f"{API}/loopz/{pid}/react", headers=viewer["h"], json={"emoji": "🔥"}, timeout=30)
    assert reacted.status_code == 200 and reacted.json()["my_reaction"] == "🔥"
    saved = requests.post(f"{API}/loopz/{pid}/save", headers=viewer["h"], timeout=30)
    assert saved.status_code == 200 and saved.json()["saved"] is True
    view = requests.post(f"{API}/loopz/{pid}/view", headers=viewer["h"], json={"watch_ms": 5900, "duration_ms": 6000, "completed": True, "replay": False, "source": "feed"}, timeout=30)
    assert view.status_code == 200 and view.json()["counted"] is True
    notint = requests.post(f"{API}/loopz/{pid}/not-interested", headers=viewer["h"], timeout=30)
    assert notint.status_code == 200
    feed2 = requests.get(f"{API}/loopz/feed?tab=foryou", headers=viewer["h"], timeout=30)
    assert not any(x["post_id"] == pid for x in feed2.json()["items"])
    reset = requests.post(f"{API}/loopz/reset-recommendations", headers=viewer["h"], timeout=30)
    assert reset.status_code == 200
    feed3 = requests.get(f"{API}/loopz/feed?tab=foryou", headers=viewer["h"], timeout=30)
    assert any(x["post_id"] == pid for x in feed3.json()["items"])

    prefs = requests.get(f"{API}/loopz/preferences", headers=viewer["h"], timeout=30)
    assert prefs.status_code == 200 and "interests" in prefs.json()
    prefs2 = requests.put(f"{API}/loopz/preferences", headers=viewer["h"], json={"interests": ["comedy"], "autoplay": False, "data_saver": True}, timeout=30)
    assert prefs2.status_code == 200 and "comedy" in prefs2.json()["interests"] and prefs2.json()["data_saver"] is True

    patch = requests.patch(f"{API}/loopz/{pid}", headers=author["h"], json={"caption": "Edited caption", "loopz": {"audience": "all", "permissions": {"remix": False}}}, timeout=30)
    assert patch.status_code == 200 and patch.json()["caption"] == "Edited caption"
    assert patch.json()["loopz"]["permissions"]["remix"] is False
    remix = requests.post(f"{API}/loopz/{pid}/remix", headers=viewer["h"], json={"image": img, "caption": "nope", "media_type": "image", "loopz": {}}, timeout=30)
    assert remix.status_code == 403

    pin = requests.post(f"{API}/loopz/{pid}/pin", headers=author["h"], timeout=30)
    assert pin.status_code == 200 and pin.json()["pinned"] is True
    arch = requests.post(f"{API}/loopz/{pid}/archive", headers=author["h"], timeout=30)
    assert arch.status_code == 200 and arch.json()["archived"] is True
    arch2 = requests.post(f"{API}/loopz/{pid}/archive", headers=author["h"], timeout=30)
    assert arch2.status_code == 200 and arch2.json()["archived"] is False

    analytics = requests.get(f"{API}/loopz/analytics", headers=author["h"], timeout=30)
    assert analytics.status_code == 200, analytics.text
    a = analytics.json()
    assert a["totals"]["views"] >= 1 and a["totals"]["unique_viewers"] >= 1
    assert a["totals"]["likes"] >= 1 and a["totals"]["saves"] >= 1 and a["totals"]["reactions"] >= 1
    assert any(v["post_id"] == pid for v in a["videos"])


def test_loopz_signatures_sounds_gifts_and_moderation():
    a, b, c = register("lzsig"), register("lzremix"), register("lzmod")
    img = upload_png(a)
    img_b = upload_png(b)
    base = requests.post(f"{API}/loopz", headers=a["h"], json={"image": img, "caption": "Original", "media_type": "image",
        "loopz": {"mode": "standard", "category": "lifestyle", "audience": "all", "studio": {"loopz": True}}}, timeout=30)
    assert base.status_code == 200, base.text
    pid = base.json()["post_id"]

    # Remix / Continue / Vibe Back
    rmx = requests.post(f"{API}/loopz/{pid}/remix", headers=b["h"], json={"image": img_b, "caption": "Side by side", "media_type": "image", "loopz": {"remix_of": {"layout": "side_by_side"}, "layout": "side_by_side"}}, timeout=30)
    assert rmx.status_code == 200, rmx.text
    assert rmx.json()["loopz"]["mode"] == "remix" and rmx.json()["loopz"]["remix_of"]["post_id"] == pid
    cont = requests.post(f"{API}/loopz/{pid}/continue", headers=b["h"], json={"image": img_b, "caption": "My take", "media_type": "image", "loopz": {"continue_of": {"from_sec": 0, "to_sec": 6}}}, timeout=30)
    assert cont.status_code == 200, cont.text
    assert cont.json()["loopz"]["mode"] == "continue" and cont.json()["loopz"]["continue_of"]["to_sec"] == 6
    cmt = requests.post(f"{API}/posts/{pid}/comments", headers=b["h"], json={"text": "Great loop"}, timeout=30)
    assert cmt.status_code == 200, cmt.text
    cid = cmt.json()["comment_id"]
    vb = requests.post(f"{API}/loopz/{pid}/vibe-back", headers=b["h"], json={"image": img_b, "caption": "Vibe back", "media_type": "image", "comment_id": cid, "loopz": {}}, timeout=30)
    assert vb.status_code == 200, vb.text
    assert vb.json()["loopz"]["mode"] == "vibe_back" and vb.json()["loopz"]["reply_to"]["comment_id"] == cid

    # Loop Chain: owner starts, invited friend joins, owner removes participation.
    chain = requests.post(f"{API}/loopz/{pid}/chain", headers=a["h"], json={"title": "Test Chain", "invited": [f"@{os.environ.get('x', '')}"]}, timeout=30)
    assert chain.status_code == 200, chain.text
    chain_id = chain.json()["chain"]["chain_id"]
    join = requests.post(f"{API}/loopz/chains/{chain_id}/join", headers=b["h"], json={"image": img_b, "caption": "My chain clip", "media_type": "image", "loopz": {}}, timeout=30)
    assert join.status_code == 200, join.text
    assert join.json()["loopz"]["mode"] == "chain" and join.json()["loopz"]["chain"]["chain_id"] == chain_id
    ch = requests.get(f"{API}/loopz/chains/{chain_id}", headers=a["h"], timeout=30)
    assert ch.status_code == 200 and any(x["user_id"] == b["uid"] for x in ch.json()["chain"]["contributors"])
    manage = requests.post(f"{API}/loopz/chains/{chain_id}/manage", headers=a["h"], json={"remove_user_id": b["uid"], "open": False}, timeout=30)
    assert manage.status_code == 200 and manage.json()["chain"]["open"] is False

    # Loop Together: owner invites, friend adds a clip, owner publishes.
    tog = requests.post(f"{API}/loopz/together", headers=a["h"], json={"title": "Together Test", "invited": []}, timeout=30)
    assert tog.status_code == 200, tog.text
    tid = tog.json()["together"]["id"]
    clip = requests.post(f"{API}/loopz/together/{tid}/clip", headers=a["h"], json={"image": img, "media_type": "image", "duration_ms": 6000}, timeout=30)
    assert clip.status_code == 200 and len(clip.json()["together"]["clips"]) == 1
    pub = requests.post(f"{API}/loopz/together/{tid}/publish", headers=a["h"], json={"image": img, "caption": "Together published", "media_type": "image", "loopz": {}}, timeout=30)
    assert pub.status_code == 200 and pub.json()["loopz"]["mode"] == "together"

    # Original sound, favorite, sound match, copyright report.
    sound = requests.post(f"{API}/loopz/sounds/original", headers=a["h"], json={"path": img, "title": "bad"}, timeout=30)
    assert sound.status_code == 400  # image is not audio; audio ownership is enforced

    sounds = requests.get(f"{API}/loopz/sounds?q=gold", headers=b["h"], timeout=30)
    assert sounds.status_code == 200 and len(sounds.json()["sounds"]) >= 1
    key = sounds.json()["sounds"][0]["sound_key"]
    fav = requests.post(f"{API}/loopz/sounds/{key}/favorite", headers=b["h"], timeout=30)
    assert fav.status_code == 200 and fav.json()["favorited"] is True
    rep = requests.post(f"{API}/loopz/sounds/{key}/report", headers=b["h"], json={"reason": "copyright", "note": "test"}, timeout=30)
    assert rep.status_code == 200
    videos = requests.get(f"{API}/loopz/sounds/{key}/videos", headers=b["h"], timeout=30)
    assert videos.status_code == 200 and "items" in videos.json()

    # Gifts: balance, retry idempotency, no self-gift.
    gifts = requests.get(f"{API}/gifts", headers=b["h"], timeout=30)
    if gifts.status_code == 200 and gifts.json().get("gifts"):
        gid = gifts.json()["gifts"][0]["id"]
        selfgift = requests.post(f"{API}/loopz/{pid}/gift", headers=a["h"], json={"gift_id": gid, "event_id": "self-gift-event-1"}, timeout=30)
        assert selfgift.status_code == 400
        eid = f"test-gift-{uuid.uuid4().hex[:12]}"
        gift = requests.post(f"{API}/loopz/{pid}/gift", headers=b["h"], json={"gift_id": gid, "event_id": eid}, timeout=30)
        if gift.status_code == 200:
            again = requests.post(f"{API}/loopz/{pid}/gift", headers=b["h"], json={"gift_id": gid, "event_id": eid}, timeout=30)
            assert again.status_code == 200 and again.json().get("duplicate") is True
            ana = requests.get(f"{API}/loopz/analytics", headers=a["h"], timeout=30).json()
            assert ana["totals"]["gift_earnings"] >= gift.json().get("coins", 0)

    # Reports: LOOPZ kind accepted and unauthorized moderation blocked.
    report = requests.post(f"{API}/reports", headers=b["h"], json={"kind": "loopz", "target_id": pid, "reason": "spam", "note": "test"}, timeout=30)
    assert report.status_code == 200, report.text
    mod = requests.post(f"{API}/loopz/{pid}/moderate", headers=b["h"], json={"action": "hide", "reason": "test"}, timeout=30)
    assert mod.status_code == 403
    modadmin = requests.post(f"{API}/loopz/{pid}/moderate", headers=a["h"], json={"action": "hide"}, timeout=30)
    assert modadmin.status_code == 403  # creator is not a moderator
    archived = requests.post(f"{API}/loopz/{pid}/archive", headers=a["h"], timeout=30)
    assert archived.status_code == 200
    deleted = requests.delete(f"{API}/loopz/{pid}", headers=a["h"], timeout=30)
    assert deleted.status_code == 200
    gone = requests.get(f"{API}/loopz/{pid}", headers=b["h"], timeout=30)
    assert gone.status_code == 404


def test_screencast_consent_guest_permissions_layouts_and_termination():
    host, guest, other = register("schost"), register("scguest"), register("scother")
    r = requests.post(f"{API}/streams", headers=host["h"], json={"title": "ScreenCast test live", "category": "Gaming"}, timeout=30)
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]

    # Viewers and unapproved guests cannot start; consent is mandatory.
    deny = requests.post(f"{API}/streams/{sid}/screencast/start", headers=other["h"], json={"consent": True}, timeout=30)
    assert deny.status_code == 403
    noconsent = requests.post(f"{API}/streams/{sid}/screencast/start", headers=host["h"], json={"consent": False}, timeout=30)
    assert noconsent.status_code == 400
    badlayout = requests.post(f"{API}/streams/{sid}/screencast/settings", headers=host["h"], json={"layout": "nonsense"}, timeout=30)
    assert badlayout.status_code == 400

    hoststart = requests.post(f"{API}/streams/{sid}/screencast/start", headers=host["h"], json={"consent": True, "audio": True, "keep_camera": True, "layout": "split", "resolution": "1080p", "fps": 60}, timeout=30)
    assert hoststart.status_code == 200, hoststart.text
    sc = hoststart.json()["screencast"]
    assert sc["active"] is True and sc["layout"] == "split" and sc["shares"][0]["is_host"] is True
    live = requests.get(f"{API}/streams/{sid}/live", headers=guest["h"], timeout=30)
    assert live.status_code == 200 and live.json()["screencast"]["active"] is True
    assert live.json()["screencast"]["shares"][0]["fps"] == 60

    # Guest asks to join as a guest, requests ScreenCast, host approves; guest can start; host can spotlight/revoke.
    requests.post(f"{API}/streams/{sid}/join", headers=guest["h"], json={"audio_only": False}, timeout=30)
    req = requests.post(f"{API}/streams/{sid}/screencast/request", headers=guest["h"], timeout=30)
    assert req.status_code == 403  # not a guest yet if join failed (capacity/flow) -- guest request requires guest role
    # If join succeeded, request must work:
    if requests.get(f"{API}/streams/{sid}/live", headers=guest["h"], timeout=30).json().get("my_role") == "guest":
        req = requests.post(f"{API}/streams/{sid}/screencast/request", headers=guest["h"], timeout=30)
        assert req.status_code == 200
        approve = requests.post(f"{API}/streams/{sid}/screencast/approve", headers=host["h"], json={"user_id": guest["uid"]}, timeout=30)
        assert approve.status_code == 200 and guest["uid"] in approve.json()["screencast"]["approved"]
        gstart = requests.post(f"{API}/streams/{sid}/screencast/start", headers=guest["h"], json={"consent": True}, timeout=30)
        assert gstart.status_code == 200
        sc2 = gstart.json()["screencast"]
        assert len(sc2["shares"]) == 2
        spot = requests.post(f"{API}/streams/{sid}/screencast/settings", headers=host["h"], json={"spotlight": guest["uid"]}, timeout=30)
        assert spot.status_code == 200 and spot.json()["screencast"]["spotlight"] == guest["uid"]
        spy = requests.post(f"{API}/streams/{sid}/screencast/settings", headers=guest["h"], json={"layout": "full"}, timeout=30)
        assert spy.status_code == 403
        gevent = requests.post(f"{API}/streams/{sid}/screencast/stop", headers=guest["h"], timeout=30)
        assert gevent.status_code == 200
        revoke = requests.post(f"{API}/streams/{sid}/screencast/revoke", headers=host["h"], json={"user_id": guest["uid"]}, timeout=30)
        assert revoke.status_code == 200 and guest["uid"] not in revoke.json()["screencast"]["approved"]
        blocked = requests.post(f"{API}/streams/{sid}/screencast/start", headers=guest["h"], json={"consent": True}, timeout=30)
        assert blocked.status_code == 403

    # Unauthorized viewer can't terminate; host stops own; security/admin termination path enforced.
    term = requests.post(f"{API}/streams/{sid}/screencast/terminate", headers=other["h"], json={"user_id": host["uid"]}, timeout=30)
    assert term.status_code == 403
    stop = requests.post(f"{API}/streams/{sid}/screencast/stop", headers=host["h"], timeout=30)
    assert stop.status_code == 200 and stop.json()["screencast"]["active"] is False
    live2 = requests.get(f"{API}/streams/{sid}/live", headers=guest["h"], timeout=30)
    assert live2.json()["screencast"]["active"] is False
