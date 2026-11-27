# Iteration 59: in-process check that /livekit/token for a stream refuses the other age group (fake LiveKit cfg, no real video)
import asyncio
import os
import sys
import uuid

os.environ.update({"LIVEKIT_API_KEY": "APIfaketest", "LIVEKIT_API_SECRET": "fakesecretfakesecretfakesecret12", "LIVEKIT_URL": "wss://fake.livekit.cloud"})
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import httpx  # noqa: E402
import server  # noqa: E402

server.ensure_safety_monitor = lambda *a, **k: None


async def main():
    ids = []
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=server.app), base_url="http://t") as c:
        async def reg(bd):
            r = await c.post("/api/auth/register", json={"email": f"test_lk59_{uuid.uuid4().hex[:8]}@example.com", "password": "test1234", "name": "TEST_LK", "birthdate": bd, "language": "English (US)"})
            d = r.json()
            ids.append(d["user"]["user_id"])
            return {"Authorization": f"Bearer {d['token']}"}
        try:
            host, adult, teen, teen2 = await reg("1990-01-01"), await reg("1991-01-01"), await reg("2011-02-02"), await reg("2011-04-04")
            sid = (await c.post("/api/streams", headers=host, json={"title": "TEST lk", "category": "Just Chatting"})).json()["stream_id"]
            for name, h in (("host", host), ("adult", adult), ("teen", teen)):
                r = await c.post("/api/livekit/token", headers=h, json={"room_type": "stream", "id": sid})
                print(name, r.status_code, (r.json().get("publish") if r.status_code == 200 else r.text))
            # teen streamer: insert a live directly (teens can't go live via API) and test adult viewer
            tsid = "live_test_" + uuid.uuid4().hex[:8]
            await server.db.streams.insert_one({"stream_id": tsid, "user_id": ids[2], "title": "TEST teen", "category": "Just Chatting", "is_live": True, "viewers": 0, "created_at": server.now(), "last_heartbeat": server.now()})
            for name, h in (("adult->teen", adult), ("teen2->teen", teen2)):
                r = await c.post("/api/livekit/token", headers=h, json={"room_type": "stream", "id": tsid})
                print(name, r.status_code)
        finally:
            await server.db.streams.delete_many({"user_id": {"$in": ids}})
            await server.db.users.delete_many({"user_id": {"$in": ids}})


asyncio.run(main())
