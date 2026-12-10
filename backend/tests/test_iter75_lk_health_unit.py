# Iteration 75: check_livekit_health() unit test against an ISOLATED scratch DB (never touches the app DB)
import asyncio
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))


@pytest.fixture(scope="module")
def srv():
    import server
    from motor.motor_asyncio import AsyncIOMotorClient
    return server, AsyncIOMotorClient


def test_health_records_and_alerts(srv):
    server, Motor = srv

    async def run():
        client = Motor(os.environ["MONGO_URL"])
        scratch = client[os.environ["DB_NAME"] + "_t75scratch"]
        real_db, real_check, real_h = server.db, server.livekit_check, dict(server._lk_health)
        server.db = scratch
        try:
            await scratch.users.insert_one({"user_id": "TEST_admin", "role": "admin"})
            results = []

            async def fake():
                return results.pop(0)
            server.livekit_check = fake

            async def tick(ready):
                results.append({"ready": ready, "message": "TEST ok" if ready else "TEST down"})
                server._lk_health["at"] = None
                await server.check_livekit_health()
                return (await scratch.system_state.find_one({"key": "livekit_health"}))["status"], await scratch.live_alerts.count_documents({})

            s1 = await tick(False)
            assert s1[1] == 0 and s1[0] != "down"          # 1 failure: no alert yet
            assert await server.live_video_trouble() is False
            s2 = await tick(False)
            assert s2 == ("down", 1)                      # 2 in a row: down alert
            assert server._lk_health["status"] == "down" and await server.live_video_trouble() is True
            s3 = await tick(False)
            assert s3 == ("down", 1)                      # still down: no duplicate alert
            s4 = await tick(True)
            assert s4 == ("ok", 2)                        # recovered: ok alert
            kinds = [a["kind"] async for a in scratch.live_alerts.find({}).sort("created_at", 1)]
            assert kinds == ["livekit_down", "livekit_ok"]
            assert await scratch.livekit_checks.count_documents({}) == 4
            # cache cold-start reads from system_state
            server._lk_health["status"] = "unknown"
            await scratch.system_state.update_one({"key": "livekit_health"}, {"$set": {"status": "down"}})
            assert await server.live_video_trouble() is True
        finally:
            server.db, server.livekit_check = real_db, real_check
            server._lk_health.clear()
            server._lk_health.update(real_h)
            await client.drop_database(os.environ["DB_NAME"] + "_t75scratch")

    asyncio.run(run())
