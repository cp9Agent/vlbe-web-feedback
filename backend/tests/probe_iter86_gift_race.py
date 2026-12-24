# Iteration 86 probe: concurrent sends with the SAME event_id (retry storm) must charge once and never 500
import os, uuid, requests, concurrent.futures as cf
from dotenv import load_dotenv
load_dotenv('/app/frontend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'


def login(n):
    d = requests.post(f"{API}/auth/login", json={"email": f"{n}@buddystream.app", "password": "demo1234"}).json()
    return {"Authorization": f"Bearer {d['token']}"}


M, A = login("maya"), login("ava")
sid = requests.post(f"{API}/streams", headers=M, json={"title": "TEST_iter86 race", "category": "Just Chatting"}).json()["stream_id"]
try:
    cat = requests.get(f"{API}/gifts/catalog", headers=A).json()["gifts"]
    g = min((x for x in cat if not x.get("studio")), key=lambda x: x["coins"])
    for trial in range(3):
        b0 = requests.get(f"{API}/wallet", headers=A).json()["coins"]
        eid = f"TEST_{uuid.uuid4().hex}"
        with cf.ThreadPoolExecutor(4) as ex:
            rs = list(ex.map(lambda _: requests.post(f"{API}/streams/{sid}/gift", headers=A, json={"gift_id": g["id"], "event_id": eid}), range(4)))
        b1 = requests.get(f"{API}/wallet", headers=A).json()["coins"]
        print(f"trial {trial}: statuses={[r.status_code for r in rs]} charged={b0 - b1} (expected {g['coins']})")
finally:
    print("end", requests.post(f"{API}/streams/{sid}/end", headers=M).status_code)
