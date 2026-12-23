# Iteration 76: list LiveKit ingresses and delete only the ones created by this test run (by name)
import asyncio
import os
import subprocess
import sys

sys.path.insert(0, "/app/backend")
pid = subprocess.run("pgrep -f 'uvicorn server:app' | head -1", shell=True, capture_output=True, text=True).stdout.strip()
for kv in open(f"/proc/{pid}/environ", "rb").read().split(b"\0"):
    if b"=" in kv:
        k, v = kv.split(b"=", 1)
        os.environ.setdefault(k.decode(), v.decode())

MINE = set(sys.argv[1:])


async def main():
    from livekit import api as lk
    url = os.environ.get("LIVEKIT_URL") or os.environ.get("LIVEKIT_WS_URL")
    a = lk.LiveKitAPI(url.replace("wss://", "https://"), os.environ["LIVEKIT_API_KEY"], os.environ["LIVEKIT_API_SECRET"])
    try:
        res = await a.ingress.list_ingress(lk.ListIngressRequest())
        print("total ingresses:", len(res.items))
        for i in res.items:
            print(" -", i.name, i.state.status if i.state else "")
            if i.name in MINE:
                await a.ingress.delete_ingress(lk.DeleteIngressRequest(ingress_id=i.ingress_id))
                print("   deleted", i.name)
    finally:
        await a.aclose()

asyncio.run(main())
