# Iteration 86: Cinematic Gift Engine (rarities, studio, idempotent sends) + kick blocks LiveKit token
import os, uuid, time
import pytest
import requests
from dotenv import load_dotenv

load_dotenv('/app/frontend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
RARS = ["common", "rare", "epic", "legendary", "mythical", "celestial", "primordial"]


def login(email, pw="demo1234"):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw})
    if r.status_code != 200:
        pytest.skip(f"login failed {email}: {r.status_code}")
    d = r.json()
    return {"Authorization": f"Bearer {d['token']}"}, d["user"]["user_id"]


@pytest.fixture(scope="module")
def users():
    return {n: login(f"{n}@buddystream.app") for n in ("maya", "ava", "sam")}


@pytest.fixture(scope="module")
def admin():
    pw = os.environ.get("ADMIN_PASSWORD")
    if not pw:
        pytest.skip("no ADMIN_PASSWORD")
    return login("aremasin@gmail.com", pw)


@pytest.fixture(scope="module")
def live(users):
    M = users["maya"][0]
    r = requests.post(f"{API}/streams", headers=M, json={"title": "TEST_iter86 gifts", "category": "Just Chatting"})
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    yield sid
    requests.post(f"{API}/streams/{sid}/end", headers=M)


# Catalog / rarities
class TestCatalog:
    def test_catalog_rarities(self, users):
        d = requests.get(f"{API}/gifts/catalog", headers=users["ava"][0]).json()
        assert d["rarities"] == RARS
        assert len(d["gifts"]) > 0
        bad = [g["id"] for g in d["gifts"] if g.get("rarity") not in RARS]
        assert not bad, bad

    def test_catalog_excludes_drafts(self, users):
        d = requests.get(f"{API}/gifts/catalog", headers=users["ava"][0]).json()
        for g in d["gifts"]:
            if g.get("studio"):
                assert g.get("published") is True, g


# Admin Gift Studio
class TestStudio:
    created = {}

    def test_non_admin_403(self, users):
        assert requests.get(f"{API}/admin/gift-studio", headers=users["ava"][0]).status_code == 403
        r = requests.post(f"{API}/admin/gift-studio", headers=users["ava"][0], json={"name": "TEST_x", "coins": 5})
        assert r.status_code == 403

    def test_list(self, admin):
        r = requests.get(f"{API}/admin/gift-studio", headers=admin[0])
        assert r.status_code == 200
        assert r.json()["rarities"] == RARS

    def test_invalid_video_path_400(self, admin):
        r = requests.post(f"{API}/admin/gift-studio", headers=admin[0], json={"name": "TEST_bad", "coins": 5, "video_path": "http://evil/x.webm"})
        assert r.status_code == 400

    def test_fake_upload_path_400(self, admin):
        # iter87: path with right prefix but never uploaded -> 400
        r = requests.post(f"{API}/admin/gift-studio", headers=admin[0], json={"name": "TEST_fake", "coins": 5, "video_path": "buddystream/uploads/nope/fake.webm"})
        assert r.status_code == 400, r.text

    def test_upload_sound(self, admin):
        r = requests.post(f"{API}/upload", headers=admin[0], files={"file": ("t.mp3", b"ID3" + b"\0" * 512, "audio/mpeg")})
        assert r.status_code == 200, r.text
        TestStudio.sound = r.json()["path"]

    def test_image_as_video_probe(self, admin):
        # report-only: is content type checked for video_path?
        r = requests.post(f"{API}/upload", headers=admin[0], files={"file": ("t.png", b"\x89PNG" + b"\0" * 64, "image/png")})
        r2 = requests.post(f"{API}/admin/gift-studio", headers=admin[0], json={"name": "TEST_img", "coins": 5, "video_path": r.json()["path"]})
        print("image-as-video status", r2.status_code, r2.text[:120])
        if r2.status_code == 200:
            TestStudio.created["img"] = r2.json()["id"]

    def test_publish_without_media_400(self, admin):
        r = requests.post(f"{API}/admin/gift-studio", headers=admin[0], json={"name": "TEST_nomedia", "coins": 5, "published": True})
        assert r.status_code == 400, r.text

    def test_rarity_auto_flag(self, admin):
        r = requests.post(f"{API}/admin/gift-studio", headers=admin[0], json={"name": "TEST_auto", "coins": 600, "rarity": None})
        assert r.status_code == 200, r.text
        d = r.json(); TestStudio.created["auto"] = d["id"]
        assert d["rarity_auto"] is True and d["rarity"] == "legendary" or d["rarity"] in RARS
        r2 = requests.put(f"{API}/admin/gift-studio/{d['id']}", headers=admin[0], json={"name": "TEST_auto", "coins": 600, "rarity": "rare"})
        assert r2.json()["rarity_auto"] is False and r2.json()["rarity"] == "rare"
        r3 = requests.put(f"{API}/admin/gift-studio/{d['id']}", headers=admin[0], json={"name": "TEST_auto", "coins": 600, "rarity": "auto"})
        assert r3.json()["rarity_auto"] is True and r3.json()["rarity"] == d["rarity"]

    def test_bad_price_400(self, admin):
        assert requests.post(f"{API}/admin/gift-studio", headers=admin[0], json={"name": "TEST_p", "coins": 0}).status_code == 400
        assert requests.post(f"{API}/admin/gift-studio", headers=admin[0], json={"name": "   ", "coins": 5}).status_code == 400

    def test_create_draft_not_in_catalog(self, admin, users):
        r = requests.post(f"{API}/admin/gift-studio", headers=admin[0], json={"name": "TEST_iter86 draft", "coins": 60, "duration": 99, "volume": 3})
        assert r.status_code == 200, r.text
        d = r.json()
        TestStudio.created["draft"] = d["id"]
        assert d["version"] == 1 and d["published"] is False
        assert d["rarity"] == "epic"
        assert d["duration"] == 15.0 and d["volume"] == 1.0
        assert "_id" not in d
        cat = requests.get(f"{API}/gifts/catalog", headers=users["ava"][0]).json()
        assert d["id"] not in [g["id"] for g in cat["gifts"]]
        lst = requests.get(f"{API}/admin/gift-studio", headers=admin[0]).json()["gifts"]
        assert d["id"] in [g["id"] for g in lst]

    def test_draft_cannot_be_sent(self, users, live):
        gid = TestStudio.created.get("draft")
        r = requests.post(f"{API}/streams/{live}/gift", headers=users["ava"][0], json={"gift_id": gid})
        assert r.status_code == 400

    def test_publish_version_increments(self, admin, users):
        gid = TestStudio.created["draft"]
        r = requests.put(f"{API}/admin/gift-studio/{gid}", headers=admin[0], json={"name": "TEST_iter86 pub", "coins": 1, "rarity": "mythical", "published": True, "sound_path": TestStudio.sound})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["version"] == 2 and d["published"] is True and d["rarity"] == "mythical" and d["name"] == "TEST_iter86 pub"
        cat = requests.get(f"{API}/gifts/catalog", headers=users["ava"][0]).json()
        g = next((x for x in cat["gifts"] if x["id"] == gid), None)
        assert g and g["studio"] is True and g["rarity"] == "mythical"

    def test_send_published_studio_gift(self, users, live):
        gid = TestStudio.created["draft"]
        r = requests.post(f"{API}/streams/{live}/gift", headers=users["ava"][0], json={"gift_id": gid, "event_id": f"TEST_{uuid.uuid4().hex}"})
        assert r.status_code == 200, r.text
        assert r.json()["gift_id"] == gid

    def test_put_404(self, admin):
        r = requests.put(f"{API}/admin/gift-studio/sg_nope", headers=admin[0], json={"name": "TEST_n", "coins": 5})
        assert r.status_code == 404

    def test_catalog_sorted_by_coins(self, users):
        cs = [g["coins"] for g in requests.get(f"{API}/gifts/catalog", headers=users["ava"][0]).json()["gifts"]]
        assert cs == sorted(cs)

    def test_delete_published_400(self, admin):
        r = requests.delete(f"{API}/admin/gift-studio/{TestStudio.created['draft']}", headers=admin[0])
        assert r.status_code == 400, r.text

    def test_delete_non_admin_403(self, users):
        assert requests.delete(f"{API}/admin/gift-studio/{TestStudio.created['draft']}", headers=users["ava"][0]).status_code == 403

    def test_unpublish_delete_cleanup(self, admin, users):
        # unpublish then DELETE our test gifts
        for gid in TestStudio.created.values():
            r = requests.put(f"{API}/admin/gift-studio/{gid}", headers=admin[0], json={"name": "TEST_iter86 retired", "coins": 1, "published": False})
            assert r.status_code == 200
            assert requests.delete(f"{API}/admin/gift-studio/{gid}", headers=admin[0]).status_code == 200
        lst = [g["id"] for g in requests.get(f"{API}/admin/gift-studio", headers=admin[0]).json()["gifts"]]
        assert all(g not in lst for g in TestStudio.created.values())
        cat = requests.get(f"{API}/gifts/catalog", headers=users["ava"][0]).json()
        ids = [g["id"] for g in cat["gifts"]]
        assert all(g not in ids for g in TestStudio.created.values())
        assert requests.delete(f"{API}/admin/gift-studio/sg_nope", headers=admin[0]).status_code in (400, 404)


# Idempotent gift send
class TestIdempotent:
    def test_same_event_id_charged_once(self, users, live):
        A = users["ava"][0]
        cat = requests.get(f"{API}/gifts/catalog", headers=A).json()["gifts"]
        cheap = min((g for g in cat if not g.get("studio")), key=lambda g: g["coins"])
        b0 = requests.get(f"{API}/wallet", headers=A).json()["coins"]
        if b0 < cheap["coins"]:
            pytest.skip("ava out of coins")
        eid = f"TEST_{uuid.uuid4().hex}"
        r1 = requests.post(f"{API}/streams/{live}/gift", headers=A, json={"gift_id": cheap["id"], "event_id": eid})
        assert r1.status_code == 200, r1.text
        r2 = requests.post(f"{API}/streams/{live}/gift", headers=A, json={"gift_id": cheap["id"], "event_id": eid})
        assert r2.status_code == 200, r2.text
        d1, d2 = r1.json(), r2.json()
        assert d2.get("duplicate") is True and d1.get("duplicate") is None
        assert d1["id"] == d2["id"]
        assert d1["balance"] == d2["balance"] == b0 - cheap["coins"]
        assert requests.get(f"{API}/wallet", headers=A).json()["coins"] == b0 - cheap["coins"]

    def test_no_event_id_charges_each(self, users, live):
        A = users["ava"][0]
        cat = requests.get(f"{API}/gifts/catalog", headers=A).json()["gifts"]
        cheap = min((g for g in cat if not g.get("studio")), key=lambda g: g["coins"])
        b0 = requests.get(f"{API}/wallet", headers=A).json()["coins"]
        if b0 < cheap["coins"]:
            pytest.skip("ava out of coins")
        r = requests.post(f"{API}/streams/{live}/gift", headers=A, json={"gift_id": cheap["id"]})
        assert r.status_code == 200 and r.json()["balance"] == b0 - cheap["coins"]


# Kick -> LiveKit token blocked
class TestKick:
    def test_kicked_viewer_token_403(self, users, live):
        S, sid_uid = users["sam"]
        pre = requests.post(f"{API}/livekit/token", headers=S, json={"room_type": "stream", "id": live})
        print("pre-kick token", pre.status_code)
        assert pre.status_code in (200, 503)
        r = requests.post(f"{API}/streams/{live}/kick", headers=users["maya"][0], json={"user_id": sid_uid})
        assert r.status_code == 200 and r.json()["kicked"] is True
        t = requests.post(f"{API}/livekit/token", headers=S, json={"room_type": "stream", "id": live})
        assert t.status_code == 403, t.text
        j = requests.post(f"{API}/streams/{live}/join", headers=S)
        print("join after kick", j.status_code)

    def test_non_host_cannot_kick(self, users, live):
        r = requests.post(f"{API}/streams/{live}/kick", headers=users["ava"][0], json={"user_id": users["sam"][1]})
        assert r.status_code in (403, 404)
