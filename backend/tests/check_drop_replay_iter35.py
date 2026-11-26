# Iteration 35: unit check of drop_recent_replay (moderation pause removes last 3 replay frames)
import asyncio
import os
import sys
import uuid

sys.path.insert(0, "/app/backend")
import server  # noqa: E402


async def main():
    sid = f"TEST_drop_{uuid.uuid4().hex[:6]}"
    await server.db.streams.insert_one({"stream_id": sid, "user_id": "TEST_x", "is_live": False, "replay_frames": [f"f{i}" for i in range(5)], "replay_count": 5})
    await server.drop_recent_replay(sid)
    s = await server.db.streams.find_one({"stream_id": sid}, {"_id": 0})
    print("after 1st drop:", s["replay_frames"], s["replay_count"])
    ok1 = s["replay_frames"] == ["f0", "f1"] and s["replay_count"] == 2
    await server.drop_recent_replay(sid)
    s = await server.db.streams.find_one({"stream_id": sid}, {"_id": 0})
    print("after 2nd drop:", s["replay_frames"], s["replay_count"])
    ok2 = s["replay_frames"] == [] and s["replay_count"] == 0
    await server.db.streams.delete_one({"stream_id": sid})
    print("PASS" if ok1 and ok2 else "FAIL")


asyncio.run(main())
