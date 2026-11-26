# Iteration 45: Jev playbook sanity - /api/ai/category (Choice) + direct jev_ask Score/Noul.
# Run: cd backend && set -a; . ./.env; . ../frontend/.env; set +a; python tests/jev_check_iter45.py
import asyncio
import os
import sys

import requests

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"


def route_check():
    t = requests.post(f"{BASE}/auth/login", json={"email": "sam@buddystream.app", "password": "demo1234"}).json()["token"]
    r = requests.post(f"{BASE}/ai/category", headers={"Authorization": f"Bearer {t}"}, json={"title": "Playing Minecraft speedrun with chat"})
    print("ai/category", r.status_code, r.text[:200])


async def direct():
    from jev import jev_ask
    from typesafe_sdk import Noul, Score
    r = await jev_ask({"post_caption": "Our trip to Rome", "comment": "Loved the photo at the Colosseum, which camera did you use?"},
                      {"quality": Score(instructions="How valuable is this comment?", criteria=["spam or rude", "low effort", "okay", "good, relevant", "great, thoughtful or funny"])})
    s = r.scores["quality"] if r else None
    print("score", getattr(s, "score", None), getattr(s, "probabilities", getattr(s, "probs", None)) if s else None)
    r2 = await jev_ask({"message": "BUY CHEAP CRYPTO NOW at scam.link!!!"}, {"spam": Noul(instructions="Is this spam?")})
    print("noul", r2.nouls["spam"].noul if r2 else None)


route_check()
asyncio.run(direct())
