# Iteration 93: GET /api/files/{path} byte ranges (206/416/200) + faststart MP4 for the rose cinematic clip
import os
import struct

import pytest
import requests
from dotenv import load_dotenv

load_dotenv('/app/frontend/.env')
BASE_URL = os.environ.get('EXPO_PUBLIC_BACKEND_URL').rstrip('/')
API = f"{BASE_URL}/api"
ROSE = "buddystream/uploads/gift-assets/rose/f7e838cdae014b59bc870f38cc14ce31.mp4"
URL = f"{API}/files/{ROSE}"


@pytest.fixture(scope="module")
def tok():
    r = requests.post(f"{API}/auth/login", json={"email": "ava@buddystream.app", "password": "demo1234"}, timeout=30)
    if r.status_code != 200:
        pytest.skip("ava login failed")
    bearer = r.json()["token"]
    m = requests.get(f"{API}/auth/media-token", headers={"Authorization": f"Bearer {bearer}"}, timeout=30)
    assert m.status_code == 200
    TOK["bearer"] = bearer
    return m.json()["token"]


TOK = {}


@pytest.fixture(scope="module")
def full(tok):
    r = requests.get(URL, params={"token": tok}, timeout=60)
    assert r.status_code == 200, r.text[:200]
    return r


# Full download without Range
def test_full_200(full):
    assert full.headers.get("accept-ranges") == "bytes"
    assert full.headers.get("content-type", "").startswith("video/mp4")
    assert len(full.content) > 10000


# Range bytes=0-1 -> 206 two bytes
def test_range_0_1(tok, full):
    size = len(full.content)
    r = requests.get(URL, params={"token": tok}, headers={"Range": "bytes=0-1"}, timeout=30)
    assert r.status_code == 206
    assert r.headers.get("content-range") == f"bytes 0-1/{size}"
    assert r.headers.get("accept-ranges") == "bytes"
    assert r.content == full.content[:2]
    assert r.headers.get("content-length") == "2"


# Suffix range bytes=-100 -> last 100 bytes
def test_suffix_range(tok, full):
    size = len(full.content)
    r = requests.get(URL, params={"token": tok}, headers={"Range": "bytes=-100"}, timeout=30)
    assert r.status_code == 206
    assert r.headers.get("content-range") == f"bytes {size - 100}-{size - 1}/{size}"
    assert r.content == full.content[-100:]


# Open-ended range bytes=N- -> rest
def test_open_range(tok, full):
    size = len(full.content)
    r = requests.get(URL, params={"token": tok}, headers={"Range": f"bytes={size - 10}-"}, timeout=30)
    assert r.status_code == 206
    assert r.content == full.content[-10:]


# Out-of-range -> 416 with bytes */size
def test_out_of_range_416(tok, full):
    size = len(full.content)
    r = requests.get(URL, params={"token": tok}, headers={"Range": f"bytes={size + 10}-{size + 20}"}, timeout=30)
    assert r.status_code == 416
    assert r.headers.get("content-range") == f"bytes */{size}"


# Unauthenticated still 401
def test_unauth_401():
    r = requests.get(URL, headers={"Range": "bytes=0-1"}, timeout=30)
    assert r.status_code == 401


# Faststart: moov atom precedes mdat
def test_faststart_moov_first(full):
    data = full.content
    i, order = 0, []
    while i + 8 <= len(data) and len(order) < 12:
        sz, typ = struct.unpack(">I4s", data[i:i + 8])
        typ = typ.decode("latin1")
        order.append((typ, i))
        if sz == 1:
            sz = struct.unpack(">Q", data[i + 8:i + 16])[0]
        if sz < 8:
            break
        i += sz
    names = [t for t, _ in order]
    print("atoms", order)
    assert "moov" in names and "mdat" in names
    assert names.index("moov") < names.index("mdat")


# Catalog: rose is published with the cinematic clip
def test_catalog_rose_cinematic(tok):
    r = requests.get(f"{API}/gifts/catalog", headers={"Authorization": f"Bearer {TOK['bearer']}"}, timeout=30)
    assert r.status_code == 200
    data = r.json()
    gifts = data if isinstance(data, list) else data.get("gifts", [])
    rose = next(g for g in gifts if g.get("id") == "rose" or g.get("gift_id") == "rose")
    print({k: v for k, v in rose.items() if k != "cues"})
    blob = str(rose)
    assert ROSE in blob
    assert rose.get("price", rose.get("coins")) == 1
