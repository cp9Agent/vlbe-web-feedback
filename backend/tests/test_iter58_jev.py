# Iteration 58: Jev decisions — /api/ai/category (Choice) over HTTP; Noul + Score via jev_ask (used by background moderation)
import asyncio
import os
import sys
import uuid

import pytest
import requests
from pymongo import MongoClient

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"


@pytest.fixture(scope="module")
def tok():
    email = f"test_it58j_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": "TEST_Jev58", "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    yield d["token"]
    MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]].users.delete_many({"user_id": d["user"]["user_id"]})


def test_category_choice_route(tok):
    for _ in range(3):
        r = requests.post(f"{BASE}/ai/category", json={"title": "Ranked Valorant grind with viewers"}, headers={"Authorization": f"Bearer {tok}"}, timeout=60)
        if r.status_code != 503:
            break
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["category"] in ("Just Chatting", "Gaming", "Music", "IRL", "Art", "Sports", "Cooking")
    assert d["category"] == "Gaming"
    print("category", d)


def test_noul_and_score_direct():
    from typesafe_sdk import Noul, Score
    from jev import jev_ask

    async def go():
        n = await jev_ask({"message": "BUY CHEAP CRYPTO NOW visit scam.biz!!!", "same_person_recent_messages": []},
                          {"spam": Noul(instructions="Is this live-stream chat message spam: repeated junk, flooding, keyboard mashing, self-promotion or link spam?")})
        s = await jev_ask({"post_caption": "My first sourdough loaf", "comment": "Beautiful crumb! What hydration did you use?"},
                          {"quality": Score(instructions="How valuable is this comment to other readers of the post?",
                                            criteria=["spam or rude", "low effort", "okay", "good, relevant", "great, thoughtful or funny"])})
        return n, s
    n, s = asyncio.run(go())
    assert n is not None and s is not None, "jev returned None (see backend log for 429/err)"
    nv = n.nouls["spam"].noul
    assert 0 <= nv <= 1 and nv >= 0.5
    sc = s.scores["quality"]
    print("noul", nv, "score", sc)
    assert 0 <= sc.score <= 4
    assert sc.score >= 2
