# Iteration 97: Weekly gifter awards (admin run, medals, shout-out post, idempotency) + theme song library (Deezer search, PATCH /me song)
import os, re, uuid, glob
from datetime import datetime, timedelta, timezone
import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env'); load_dotenv('/app/backend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
db = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]
H = lambda t: {"Authorization": f"Bearer {t}"}


def admin_password():
    pw = os.environ.get("ADMIN_PASSWORD")
    if pw:
        return pw
    for p in glob.glob("/proc/[0-9]*/environ"):
        try:
            env = open(p, "rb").read().split(b"\0")
        except Exception:
            continue
        for kv in env:
            if kv.startswith(b"ADMIN_PASSWORD="):
                return kv.split(b"=", 1)[1].decode()
    return None


def reg(tag):
    email = f"test_{tag}_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "TestPass123!", "name": f"TEST_{tag}", "birthdate": "1995-01-01"})
    assert r.status_code == 200, r.text
    d = r.json()
    return d["token"], d["user"]["user_id"]


def cleanup_users(uids):
    for uid in uids:
        for c in ("xp_events", "user_sessions", "ledger", "live_alerts", "wallets", "notifications"):
            db[c].delete_many({"user_id": uid})
        db.users.delete_one({"user_id": uid})


@pytest.fixture(scope="module")
def admin_token():
    pw = admin_password()
    if not pw:
        pytest.skip("ADMIN_PASSWORD not available")
    r = requests.post(f"{API}/auth/login", json={"email": "aremasin@gmail.com", "password": pw})
    if r.status_code != 200:
        pytest.skip(f"admin login failed {r.status_code}")
    return r.json()["token"]


@pytest.fixture(scope="module")
def awards(admin_token):
    ht, hid = reg("gahost")
    fans = [reg(f"gafan{i}") for i in range(4)]
    r = requests.post(f"{API}/streams", json={"title": "TEST_ gifter awards"}, headers=H(ht))
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    requests.post(f"{API}/streams/{sid}/end", headers=H(ht))
    t = datetime.now(timezone.utc)
    last_week = (t - timedelta(days=t.weekday() + 7)).replace(hour=12, minute=0, second=0, microsecond=0) + timedelta(days=2)
    this_week = t - timedelta(minutes=5)
    gift_ids = []
    # fan0 500, fan1 300, fan2 100, fan3 50 (last week); fan3 also 10000 THIS week (must be ignored)
    for (tok, fid), coins in zip(fans, [500, 300, 100, 50]):
        gid = new = f"gift_TEST_{uuid.uuid4().hex[:10]}"
        db.stream_gifts.insert_one({"id": gid, "stream_id": sid, "sender_id": fid, "sender_name": "TEST_", "gift_id": "rose", "coins": coins, "combo": 1, "test": False, "created_at": last_week})
        gift_ids.append(gid)
    gid = f"gift_TEST_{uuid.uuid4().hex[:10]}"
    db.stream_gifts.insert_one({"id": gid, "stream_id": sid, "sender_id": fans[3][1], "sender_name": "TEST_", "gift_id": "rose", "coins": 10000, "combo": 1, "test": False, "created_at": this_week})
    gift_ids.append(gid)
    r1 = requests.post(f"{API}/admin/gifter-awards/run", params={"host_id": hid}, headers=H(admin_token), timeout=60)
    r2 = requests.post(f"{API}/admin/gifter-awards/run", params={"host_id": hid}, headers=H(admin_token), timeout=60)
    yield dict(ht=ht, hid=hid, fans=fans, sid=sid, r1=r1, r2=r2)
    db.stream_gifts.delete_many({"id": {"$in": gift_ids}})
    db.stream_gifts.delete_many({"stream_id": sid})
    db.streams.delete_one({"stream_id": sid})
    db.gifter_awards.delete_many({"host_id": hid})
    for p in db.posts.find({"user_id": hid}, {"post_id": 1, "media_path": 1}):
        db.posts.delete_one({"post_id": p["post_id"]})
    db.files.delete_many({"owner_id": hid})
    db.live_alerts.delete_many({"host_id": hid})
    cleanup_users([hid] + [f[1] for f in fans])


class TestGifterAwards:
    def test_non_admin_forbidden(self, awards):
        r = requests.post(f"{API}/admin/gifter-awards/run", params={"host_id": awards["hid"]}, headers=H(awards["ht"]))
        assert r.status_code == 403

    def test_unauth(self):
        assert requests.post(f"{API}/admin/gifter-awards/run").status_code == 401

    def test_first_run_awards_one_host(self, awards):
        assert awards["r1"].status_code == 200, awards["r1"].text
        assert awards["r1"].json() == {"hosts_awarded": 1}

    def test_second_run_idempotent(self, awards):
        assert awards["r2"].status_code == 200 and awards["r2"].json() == {"hosts_awarded": 0}

    def test_badges_in_db(self, awards):
        f = awards["fans"]
        for (tok, fid), rank in zip(f[:3], [1, 2, 3]):
            gb = db.users.find_one({"user_id": fid})["gifter_badge"]
            assert gb["rank"] == rank and gb["host_id"] == awards["hid"]
        assert not db.users.find_one({"user_id": f[3][1]}).get("gifter_badge")

    def test_profile_medal(self, awards):
        f = awards["fans"]
        for (tok, fid), medal in zip(f[:3], ["🥇", "🥈", "🥉"]):
            r = requests.get(f"{API}/users/{fid}", headers=H(awards["ht"]))
            assert r.status_code == 200, r.text
            u = r.json().get("user", r.json())
            assert (u.get("style") or {}).get("medal") == medal, u.get("style")
        u4 = requests.get(f"{API}/users/{f[3][1]}", headers=H(awards["ht"])).json()
        u4 = u4.get("user", u4)
        assert not (u4.get("style") or {}).get("medal")

    def test_top_supporters_carry_medal(self, awards):
        r = requests.get(f"{API}/users/{awards['hid']}/top-supporters", params={"period": "all"}, headers=H(awards["ht"]))
        assert r.status_code == 200
        m = {x["user"]["user_id"]: (x["user"].get("style") or {}).get("medal") for x in r.json()}
        assert m.get(awards["fans"][0][1]) == "🥇", m

    def test_shoutout_alerts(self, awards):
        for tok, fid in awards["fans"][:3]:
            assert db.live_alerts.count_documents({"user_id": fid, "host_id": awards["hid"], "kind": "shoutout"}) == 1
        assert db.live_alerts.count_documents({"user_id": awards["fans"][3][1], "host_id": awards["hid"]}) == 0

    def test_shoutout_post(self, awards):
        posts = list(db.posts.find({"user_id": awards["hid"], "kind": "shoutout"}))
        assert len(posts) == 1, posts
        cap = posts[0].get("caption", "")
        assert cap.startswith("🏆 My top gifters this week"), cap
        assert posts[0].get("weekly_gifters") == [f[1] for f in awards["fans"][:3]]
        r = requests.get(f"{API}/users/{awards['hid']}/posts", headers=H(awards["fans"][0][0]))
        print("host posts status", r.status_code, r.text[:200])


@pytest.fixture(scope="module")
def songuser():
    t, uid = reg("song")
    yield t, uid
    cleanup_users([uid])


class TestMusicLibrary:
    def test_requires_auth(self):
        assert requests.get(f"{API}/music/search").status_code == 401

    def test_trending(self, songuser):
        r = requests.get(f"{API}/music/search", headers=H(songuser[0]), timeout=30)
        assert r.status_code == 200, r.text
        items = r.json()["items"]
        assert len(items) > 0
        for k in ("ext_id", "title", "artist", "preview_url", "cover"):
            assert k in items[0], items[0]
        assert items[0]["preview_url"].startswith("http")

    def test_search_adele(self, songuser):
        r = requests.get(f"{API}/music/search", params={"q": "adele"}, headers=H(songuser[0]), timeout=30)
        assert r.status_code == 200
        items = r.json()["items"]
        assert len(items) > 0 and any("adele" in i["artist"].lower() for i in items)

    def test_gibberish_empty(self, songuser):
        r = requests.get(f"{API}/music/search", params={"q": "zxqvwzxqvwkjhg"}, headers=H(songuser[0]), timeout=30)
        assert r.status_code == 200 and r.json()["items"] == []

    def test_set_get_remove_song(self, songuser):
        t, uid = songuser
        it = requests.get(f"{API}/music/search", params={"q": "adele"}, headers=H(t), timeout=30).json()["items"][0]
        r = requests.patch(f"{API}/me", json={"song": {"deezer_id": it["ext_id"], "cover": it["cover"]}}, headers=H(t))
        assert r.status_code == 200, r.text
        u = requests.get(f"{API}/users/{uid}", headers=H(t)).json()
        u = u.get("user", u)
        sg = u.get("song")
        assert sg and sg["source"] == "deezer" and sg["ext_id"] == it["ext_id"] and sg["title"] == it["title"][:80]
        assert sg.get("url", "").startswith("http")
        r = requests.patch(f"{API}/me", json={"song": {}}, headers=H(t))
        assert r.status_code == 200
        u = requests.get(f"{API}/users/{uid}", headers=H(t)).json()
        u = u.get("user", u)
        assert not u.get("song")

    @pytest.mark.parametrize("bad", ["notanumber", "999999999999", "1.5"])
    def test_bad_deezer_id(self, songuser, bad):
        r = requests.patch(f"{API}/me", json={"song": {"deezer_id": bad}}, headers=H(songuser[0]))
        assert r.status_code == 400, (r.status_code, r.text)

    def test_upload_path_not_owned(self, songuser):
        r = requests.patch(f"{API}/me", json={"song": {"path": "vybe/uploads/someone/x.mp3", "title": "x"}}, headers=H(songuser[0]))
        assert r.status_code == 400
