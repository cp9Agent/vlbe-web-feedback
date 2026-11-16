# Iteration 17: page style (name colours etc.), AI writer/buddy/category, Jev topics/quality/spam, STT/TTS, ended_at+save leftover
import io
import json
import os
import time
import uuid

import pytest
import requests
from PIL import Image
from pymongo import MongoClient

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]


def jpg(c=(60, 160, 90)):
    b = io.BytesIO(); Image.new("RGB", (64, 64), c).save(b, "JPEG"); return b.getvalue()


def register(tag):
    em = f"test_{tag}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": em, "password": "test1234", "name": f"TEST_{tag}"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"h": {"Authorization": f"Bearer {d['token']}"}, "id": d["user"]["user_id"], "token": d["token"]}


def upload(u, data=None, name="a.jpg", ct="image/jpeg"):
    r = requests.post(f"{API}/upload", headers=u["h"], files={"file": (name, data or jpg(), ct)})
    assert r.status_code == 200, r.text
    return r.json()["path"]


def wait_for(fn, secs=15):
    end = time.time() + secs
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


def sse_events(resp):
    evs, kind = [], None
    for line in resp.iter_lines(decode_unicode=True):
        if line.startswith("event:"):
            kind = line[6:].strip()
        elif line.startswith("data:"):
            evs.append((kind, json.loads(line[5:].strip())))
    return evs


@pytest.fixture(scope="module")
def users():
    us = {k: register(k) for k in ("i17a", "i17b", "i17c")}
    yield us
    for u in [v for v in us.values() if isinstance(v, dict)]:
        requests.delete(f"{API}/me", headers=u["h"])


STYLE = {"name_color": "#ff00aa", "handle_color": "#00FFCC", "name_font": "graffiti", "name_glow": True, "glow_color": "#FFFF00",
         "bg_type": "gradient", "bg_color": "#112233", "bg_color2": "#445566", "card_color": "#222222", "border_color": "#FF0000",
         "button_color": "#00FF00", "text_color": "#FFFFFF", "sections_order": ["top8", "about", "bogus"], "hidden_sections": ["badges"], "everywhere": True}


# Page style: PATCH /me validation + GET /users/{id} page_style + public style subset
class TestStyle:
    def test_save_style(self, users):
        a = users["i17a"]
        r = requests.patch(f"{API}/me", headers=a["h"], json={"style": STYLE})
        assert r.status_code == 200, r.text
        st = r.json()["style"]
        assert st == {"name_color": "#FF00AA", "handle_color": "#00FFCC", "name_font": "graffiti", "name_glow": True, "glow_color": "#FFFF00"}

    def test_page_style_get(self, users):
        a = users["i17a"]
        ps = requests.get(f"{API}/users/{a['id']}", headers=users["i17b"]["h"]).json()["page_style"]
        assert ps["bg_type"] == "gradient" and ps["card_color"] == "#222222" and ps["button_color"] == "#00FF00"
        assert ps["sections_order"][:2] == ["top8", "about"] and "bogus" not in ps["sections_order"] and len(ps["sections_order"]) == 6
        assert ps["hidden_sections"] == ["badges"] and ps["everywhere"] is True

    def test_invalid_hex_400(self, users):
        for bad in ("red", "#12345", "#GGGGGG", 123):
            r = requests.patch(f"{API}/me", headers=users["i17a"]["h"], json={"style": {**STYLE, "name_color": bad}})
            assert r.status_code == 400, (bad, r.text)

    def test_photo_requires_own_upload(self, users):
        a, b = users["i17a"], users["i17b"]
        r = requests.patch(f"{API}/me", headers=a["h"], json={"style": {"bg_type": "photo"}})
        assert r.status_code == 400
        other = upload(b)
        r = requests.patch(f"{API}/me", headers=a["h"], json={"style": {"bg_type": "photo", "bg_image": other}})
        assert r.status_code == 400
        mine = upload(a)
        r = requests.patch(f"{API}/me", headers=a["h"], json={"style": {**STYLE, "bg_type": "photo", "bg_image": mine}})
        assert r.status_code == 200, r.text
        assert requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["page_style"]["bg_image"] == mine

    def test_style_on_feed_comments_users_and_everywhere_toggle(self, users):
        a, b = users["i17a"], users["i17b"]
        requests.patch(f"{API}/me", headers=a["h"], json={"style": STYLE})
        requests.post(f"{API}/users/{a['id']}/follow", headers=b["h"])
        p = requests.post(f"{API}/posts", headers=a["h"], json={"image": upload(a), "caption": ""}).json()
        users["post_a"] = p["post_id"]
        requests.post(f"{API}/posts/{p['post_id']}/comments", headers=a["h"], json={"text": "TEST_i17 own comment"})
        feed = requests.get(f"{API}/feed", headers=b["h"]).json()
        fp = next(x for x in feed if x["post_id"] == p["post_id"])
        assert fp["author"]["style"]["name_color"] == "#FF00AA", fp["author"]
        cs = requests.get(f"{API}/posts/{p['post_id']}/comments", headers=b["h"]).json()
        assert cs[0]["author"]["style"]["name_font"] == "graffiti"
        ul = requests.get(f"{API}/users", headers=b["h"]).json()
        me = next((x for x in ul if x["user_id"] == a["id"]), None)
        if me:
            assert me["style"]["name_color"] == "#FF00AA"
        # everywhere off -> style subset gone in public objects, page_style still kept
        requests.patch(f"{API}/me", headers=a["h"], json={"style": {**STYLE, "everywhere": False}})
        feed = requests.get(f"{API}/feed", headers=b["h"]).json()
        fp = next(x for x in feed if x["post_id"] == p["post_id"])
        assert fp["author"].get("style") is None
        g = requests.get(f"{API}/users/{a['id']}", headers=b["h"]).json()
        assert g["page_style"]["name_color"] == "#FF00AA" and g["page_style"]["everywhere"] is False
        requests.patch(f"{API}/me", headers=a["h"], json={"style": STYLE})


# AI writer: caption/bio/title with each model
class TestAIWrite:
    @pytest.mark.parametrize("model,kind", [("claude", "caption"), ("gpt", "bio"), ("gemini", "title")])
    def test_write(self, users, model, kind):
        r = requests.post(f"{API}/ai/write", headers=users["i17c"]["h"], json={"kind": kind, "hint": "sunset beach skateboarding", "model": model}, timeout=90)
        assert r.status_code == 200, f"{model}: {r.status_code} {r.text}"
        assert len(r.json()["text"]) > 3

    def test_bad_model_kind(self, users):
        h = users["i17c"]["h"]
        assert requests.post(f"{API}/ai/write", headers=h, json={"kind": "caption", "model": "llama"}).status_code == 400
        assert requests.post(f"{API}/ai/write", headers=h, json={"kind": "poem", "model": "claude"}).status_code == 400


# AI buddy SSE stream + history + clear
class TestBuddy:
    @pytest.mark.parametrize("model", ["claude", "gpt", "gemini"])
    def test_stream(self, users, model):
        r = requests.post(f"{API}/ai/buddy", headers=users["i17c"]["h"], json={"text": "Give me one quick stream idea", "model": model}, stream=True, timeout=120)
        assert r.status_code == 200 and "text/event-stream" in r.headers["content-type"]
        evs = sse_events(r)
        kinds = [k for k, _ in evs]
        assert "error" not in kinds, f"{model}: {evs[-1]}"
        assert kinds.count("token") >= 1 and kinds[-1] == "done", kinds

    def test_perplexity_friendly_error(self, users):
        r = requests.post(f"{API}/ai/buddy", headers=users["i17c"]["h"], json={"text": "hi", "model": "perplexity"}, stream=True, timeout=60)
        evs = sse_events(r)
        assert evs and evs[-1][0] == "error" and "Perplexity isn't set up yet" in evs[-1][1]["message"], evs

    def test_history_and_clear(self, users):
        h = users["i17c"]["h"]
        hist = requests.get(f"{API}/ai/buddy", headers=h).json()
        roles = [m["role"] for m in hist]
        assert roles.count("assistant") >= 3 and roles.count("user") >= 4, roles
        assert all("_id" not in m and "user_id" not in m for m in hist)
        assert requests.delete(f"{API}/ai/buddy", headers=h).json()["ok"] is True
        assert requests.get(f"{API}/ai/buddy", headers=h).json() == []

    def test_bad_model(self, users):
        assert requests.post(f"{API}/ai/buddy", headers=users["i17c"]["h"], json={"text": "hi", "model": "x"}).status_code == 400


# Jev: live category pick, post topics, comment quality, request spam, live chat spam
class TestJev:
    @pytest.mark.parametrize("title,cat", [("Baking chocolate cake live", "Cooking"), ("Ranked Valorant grind", "Gaming"), ("Acoustic guitar covers", "Music")])
    def test_category(self, users, title, cat):
        r = requests.post(f"{API}/ai/category", headers=users["i17c"]["h"], json={"title": title}, timeout=60)
        assert r.status_code == 200, r.text
        assert r.json()["category"] == cat, r.json()

    def test_topics_and_feed_filter(self, users):
        a, b = users["i17a"], users["i17b"]
        t = requests.get(f"{API}/topics", headers=a["h"]).json()
        assert {"id": "food", "label": "Food"} in t and len(t) == 10
        p = requests.post(f"{API}/posts", headers=a["h"], json={"image": upload(a), "caption": "TEST_i17 homemade ramen with soft boiled eggs 🍜"}).json()
        topic = wait_for(lambda: (mdb.posts.find_one({"post_id": p["post_id"]}) or {}).get("topic"), 20)
        assert topic == "food", topic
        f = requests.get(f"{API}/feed?topic=food", headers=b["h"]).json()
        assert any(x["post_id"] == p["post_id"] and x.get("topic") == "food" for x in f)
        assert all(x.get("topic") == "food" for x in f)
        assert requests.get(f"{API}/feed?topic=nope", headers=b["h"]).status_code == 400

    def test_comment_quality_best_sort(self, users):
        a, b = users["i17a"], users["i17b"]
        pid = users["post_a"]
        good = requests.post(f"{API}/posts/{pid}/comments", headers=b["h"], json={"text": "This framing is amazing, the colours look like an old film photo. What camera did you use?"}).json()
        time.sleep(1)
        bad = requests.post(f"{API}/posts/{pid}/comments", headers=b["h"], json={"text": "k"}).json()
        ok = wait_for(lambda: all(mdb.comments.find_one({"comment_id": c["comment_id"]}).get("quality") is not None for c in (good, bad)), 25)
        assert ok, "quality not scored"
        best = requests.get(f"{API}/posts/{pid}/comments?sort=best", headers=a["h"]).json()
        ids = [c["comment_id"] for c in best]
        assert ids.index(good["comment_id"]) < ids.index(bad["comment_id"])
        g = next(c for c in best if c["comment_id"] == good["comment_id"])
        assert g["best"] is True, mdb.comments.find_one({"comment_id": good["comment_id"]}).get("quality")
        new = requests.get(f"{API}/posts/{pid}/comments?sort=new", headers=a["h"]).json()
        assert new[0]["comment_id"] in (bad["comment_id"], good["comment_id"])

    def test_message_request_spam(self, users):
        b, c = users["i17b"], users["i17c"]
        r = requests.post(f"{API}/messages/{b['id']}", headers=c["h"], json={"text": "CONGRATS you won $5000 in crypto! Send your bank login at bit.ly/claim-now to receive it today"})
        assert r.status_code == 200 and r.json()["request"] is True, r.text

        def flagged():
            cv = requests.get(f"{API}/conversations", headers=b["h"]).json()
            x = next((x for x in cv if x["user"]["user_id"] == c["id"]), None)
            return x and x["request"] and x["spam"]
        assert wait_for(flagged, 20), mdb.contact_perms.find_one({"owner_id": b["id"], "other_id": c["id"]}, {"_id": 0})

    def test_live_chat_spam_hidden(self, users):
        a, b, c = users["i17a"], users["i17b"], users["i17c"]
        sid = requests.post(f"{API}/streams", headers=a["h"], json={"title": "TEST_i17 spam live", "category": "Just Chatting"}).json()["stream_id"]
        users["sid"] = sid
        requests.post(f"{API}/streams/{sid}/frame", headers=a["h"], files={"file": ("f.jpg", jpg(), "image/jpeg")})
        ids = []
        for _ in range(4):
            r = requests.post(f"{API}/streams/{sid}/chat", headers=b["h"], json={"text": "FREE COINS visit bit.ly/xxx FREE COINS visit bit.ly/xxx"})
            assert r.status_code == 200, r.text
            ids.append(r.json()["id"])
            time.sleep(0.5)
        norm = requests.post(f"{API}/streams/{sid}/chat", headers=c["h"], json={"text": "hey love the stream tonight!"}).json()
        assert wait_for(lambda: mdb.stream_chat.count_documents({"id": {"$in": ids}, "hidden": True}) >= 3, 25), \
            list(mdb.stream_chat.find({"id": {"$in": ids}}, {"_id": 0, "hidden": 1}))
        time.sleep(2)
        hidden = {d["id"] for d in mdb.stream_chat.find({"id": {"$in": ids}, "hidden": True})}
        other = [m["id"] for m in requests.get(f"{API}/streams/{sid}/live", headers=c["h"]).json()["chat"]]
        assert not (hidden & set(other)) and norm["id"] in other
        mine = requests.get(f"{API}/streams/{sid}/live", headers=b["h"]).json()["chat"]
        assert hidden <= {m["id"] for m in mine}
        assert "ns" in mine[0]

    def test_chat_ns_name_style(self, users):
        a, sid = users["i17a"], users["sid"]
        requests.post(f"{API}/streams/{sid}/chat", headers=a["h"], json={"text": "TEST_i17 host says hi"})
        chat = requests.get(f"{API}/streams/{sid}/live", headers=a["h"]).json()["chat"]
        assert chat[-1]["ns"]["name_color"] == "#FF00AA", chat[-1]


# STT / TTS
class TestSpeech:
    def test_stt(self, users):
        data = open("/tmp/speech.mp3", "rb").read()
        r = requests.post(f"{API}/stt", headers=users["i17c"]["h"], files={"file": ("rec.mp3", data, "audio/mpeg")}, timeout=60)
        assert r.status_code == 200, r.text
        assert "welcome" in r.json()["text"].lower(), r.json()

    def test_tts_not_configured(self, users):
        r = requests.get(f"{API}/tts", params={"text": "hi", "token": users["i17c"]["token"]})
        assert r.status_code == 503 and "Voices aren't set up yet" in r.text
        assert requests.get(f"{API}/tts", params={"text": "hi"}).status_code == 401
        v = requests.get(f"{API}/tts/voices", headers=users["i17c"]["h"]).json()
        assert v["ready"] is False and "rachel" in v["voices"]


# Leftover iter16: end -> ended_at, then save to profile
class TestEndSave:
    def test_end_and_save(self, users):
        a, sid = users["i17a"], users["sid"]
        assert requests.post(f"{API}/streams/{sid}/end", headers=a["h"]).json()["ok"] is True
        assert mdb.streams.find_one({"stream_id": sid}).get("ended_at") is not None
        r = requests.post(f"{API}/streams/{sid}/save", headers=a["h"], json={"caption": "TEST_i17 saved"})
        assert r.status_code == 200, r.text
        assert requests.post(f"{API}/streams/{sid}/save", headers=a["h"], json={}).status_code == 409
