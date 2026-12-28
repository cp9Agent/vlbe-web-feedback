"""Stdlib-only tests for perf_runtime (no FastAPI, MongoDB or network needed).

Run from backend/: python3 -m unittest -v test_perf_runtime
"""
import gzip
import json
import unittest

import perf_runtime as pr


class FakeClock:
    def __init__(self, start=0.0):
        self.now = float(start)

    def __call__(self):
        return self.now

    def advance(self, secs):
        self.now += secs


class CacheTests(unittest.TestCase):
    def test_bounded_lru_bytes_entries_ttl_and_resize(self):
        clock = FakeClock(100.0)
        c = pr.BoundedTTLCache("t", max_bytes=12, max_item=6, ttl_sec=10, max_entries=3, clock=clock)
        self.assertTrue(c.put("a", b"1234"))
        self.assertTrue(c.put("b", b"5678"))
        self.assertEqual(c.get("a"), b"1234")  # a becomes most recently used
        self.assertTrue(c.put("c", b"abcd"))
        self.assertEqual(c.bytes_used, 12)
        self.assertTrue(c.put("d", b"efgh"))  # evicts least recently used (b)
        self.assertIsNone(c.get("b"))
        self.assertEqual(c.bytes_used, 12)
        self.assertFalse(c.put("big", b"1234567"))  # item over max_item rejected
        st = c.stats()
        self.assertEqual(st["rejected_oversize"], 1)
        self.assertEqual(st["entries"], 3)
        self.assertEqual(st["hits"], 1)
        self.assertEqual(st["evictions"], 1)
        self.assertEqual(st["misses"], 1)
        self.assertEqual(c.resize(8), 8)  # shrinks to 2 items at most
        self.assertLessEqual(c.bytes_used, 8)
        clock.advance(11)
        self.assertIsNone(c.get("a"))
        self.assertEqual(len(c), 0)
        self.assertGreaterEqual(st["evictions"] + c.stats()["expirations"], 1)

    def test_resize_shrinks_and_rejects_new_oversize(self):
        clock = FakeClock()
        c = pr.BoundedTTLCache("m", max_bytes=8, max_item=4, ttl_sec=60, max_entries=10, clock=clock)
        for i in range(4):
            c.put(str(i), b"xxxx")
        self.assertGreaterEqual(c.bytes_used, 4)
        c.resize(4, 4)
        self.assertLessEqual(c.bytes_used, 4)
        self.assertFalse(c.put("x", b"12345"))
        # Even when max_item is larger than max_bytes, an item cannot exceed the byte budget.
        existing = c.bytes_used
        c.resize(4, 8)
        self.assertFalse(c.put("y", b"123456"))
        self.assertIsNone(c.get("y"))
        self.assertEqual(c.bytes_used, existing)


class ModeTests(unittest.TestCase):
    def test_sustained_thresholds_cooldown_and_step_down(self):
        c = pr.AdaptiveModeController(up_hold_sec=20, down_hold_sec=60, cooldown_sec=60, hysteresis_pct=5)
        self.assertIsNone(c.evaluate(50, now=0))
        self.assertIsNone(c.evaluate(87, now=1))
        self.assertIsNone(c.evaluate(87, now=20))  # 19 s < 20 s hold
        ch = c.evaluate(87, now=22)
        self.assertEqual((ch["from"], ch["to"]), ("normal", "protect"))
        self.assertIsNone(c.evaluate(40, now=50))  # lower band starts being sustained
        self.assertIsNone(c.evaluate(40, now=81))  # 59 s < 60 s down hold (cooldown ends at 82)
        self.assertIsNone(c.evaluate(40, now=109))  # still below hold
        ch2 = c.evaluate(40, now=110)  # hold and cooldown both met; one step down
        self.assertEqual((ch2["from"], ch2["to"]), ("protect", "constrained"))
        self.assertIsNone(c.evaluate(40, now=111))  # starts optimize candidate, cooldown pending
        self.assertIsNone(c.evaluate(40, now=170))  # 59 s < 60 s down hold
        ch3 = c.evaluate(40, now=171)  # cooldown 61 s and hold 60 s met
        self.assertEqual((ch3["from"], ch3["to"]), ("constrained", "optimize"))
        self.assertIsNone(c.evaluate(50, now=240))  # above hysteresis boundary (55)
        self.assertIsNone(c.evaluate(50, now=260))  # no downgrade without hysteresis
        self.assertEqual(c.mode, "optimize")

    def test_hysteresis_stops_boundary_flapping(self):
        c = pr.AdaptiveModeController(up_hold_sec=20, down_hold_sec=60, cooldown_sec=60, hysteresis_pct=5)
        c.evaluate(65, now=0)
        ch = c.evaluate(65, now=21)
        self.assertEqual(ch["to"], "optimize")
        self.assertIsNone(c.evaluate(58, now=200))  # above 60 - 5 = 55: no downgrade
        self.assertIsNone(c.evaluate(57.5, now=400))
        self.assertEqual(c.mode, "optimize")
        # Below the hysteresis boundary, one step down after cooldown and hold.
        self.assertIsNone(c.evaluate(54, now=500))
        self.assertIsNone(c.evaluate(54, now=559))
        ch2 = c.evaluate(54, now=560)
        self.assertEqual((ch2["from"], ch2["to"]), ("optimize", "normal"))

    def test_target_band_boundaries(self):
        c = pr.AdaptiveModeController()
        self.assertEqual(c.target_mode(59.9), "normal")
        self.assertEqual(c.target_mode(60), "optimize")
        self.assertEqual(c.target_mode(74.9), "optimize")
        self.assertEqual(c.target_mode(75), "constrained")
        self.assertEqual(c.target_mode(84.9), "constrained")
        self.assertEqual(c.target_mode(85), "protect")


class RuntimeTests(unittest.TestCase):
    def test_percentiles_and_path_normalization(self):
        self.assertEqual(pr.percentile([100, 200, 300, 400, 500], 50), 300)
        self.assertEqual(pr.percentile([100, 200, 300, 400, 500], 95), 480)
        self.assertEqual(pr.percentile([100, 200, 300, 400, 500], 99), 496)
        self.assertIsNone(pr.percentile([], 95))
        self.assertEqual(pr.normalize_path("/api/posts/post_abc123/like"), "/api/posts/:id/like")
        self.assertEqual(pr.normalize_path("/api/users/" + "a" * 36), "/api/users/:id")
        self.assertEqual(pr.normalize_path(""), "/")

    def test_request_metrics_errors_routes_cache_and_background(self):
        clock = FakeClock(1000.0)
        r = pr.PerfRuntime(clock=clock, monotonic=clock)
        r.observe_request("GET", "/api/feed", 200, 100.0)
        r.observe_request("GET", "/api/feed", 200, 300.0)
        r.observe_request("POST", "/api/posts/post_abc123/like", 500, 900.0)
        r.observe_request("GET", "/api/feed", 404, 50.0)
        r.background_started()
        r.background_finished()
        r.background_started()
        r.background_finished(failed=True, kind="ValueError", detail="x" * 500)
        cache = pr.BoundedTTLCache("media", clock=clock)
        cache.put("k", b"1234")
        cache.get("k")
        cache.get("missing")
        r.register_cache_provider(lambda: {"media": cache.stats()})
        r.register_background_provider(lambda: {"active": 0, "finished": r.bg_finished, "failed": r.bg_failed})
        out = r.overview()
        req = out["requests"]
        self.assertEqual(req["count"], 4)
        self.assertEqual(req["errors"], 1)
        self.assertEqual(req["client_errors"], 1)
        self.assertEqual(req["error_rate_pct"], 25.0)
        self.assertEqual(req["peak_ms"], 900.0)
        self.assertEqual(req["p50_ms"], 200.0)
        self.assertEqual(req["top_routes"][0]["path"], "/api/posts/:id/like")
        self.assertEqual(len(req["recent_errors"]), 1)
        self.assertNotIn("x" * 201, json.dumps(out["background"]))
        self.assertEqual(out["background"]["failed"], 1)
        self.assertEqual(out["cache"]["media"]["hits"], 1)
        self.assertEqual(out["leak_indicator"]["status"], "collecting")
        self.assertEqual(r.current_mode(), "normal")

    def test_leak_indicator_flags_sustained_growth(self):
        hist = [{"t": float(i * 600), "rss_mb": 200.0 + i * 25.0} for i in range(6)]
        ind = pr.PerfRuntime._leak_indicator(hist)
        self.assertEqual(ind["status"], "leak_suspected")
        flat = [{"t": float(i * 600), "rss_mb": 200.0 + (i % 2)} for i in range(6)]
        self.assertEqual(pr.PerfRuntime._leak_indicator(flat)["status"], "stable")


class GZipApp:
    def __init__(self, status=200, ctype="application/json", chunks=(), declare_length=True):
        self.status = status
        self.ctype = ctype
        self.chunks = list(chunks)
        self.declare_length = declare_length

    async def __call__(self, scope, receive, send):
        raw_len = sum(len(c) for c in self.chunks)
        headers = [(b"content-type", self.ctype.encode())]
        if self.declare_length:
            headers.append((b"content-length", str(raw_len).encode()))
        await send({"type": "http.response.start", "status": self.status, "headers": headers})
        for i, chunk in enumerate(self.chunks):
            more = i < len(self.chunks) - 1
            await send({"type": "http.response.body", "body": chunk, "more_body": more})
        if not self.chunks:
            await send({"type": "http.response.body", "body": b"", "more_body": False})


async def run_asgi(app, path="/api/feed", method="GET", headers=None):
    scope = {
        "type": "http", "method": method, "path": path,
        "headers": [(k.encode(), v.encode()) for k, v in (headers or {}).items()],
    }
    sent = []

    async def receive():
        return {"type": "http.request", "body": b"", "more": False}

    async def send(msg):
        sent.append(msg)

    await app(scope, receive, send)
    return sent


class MiddlewareTests(unittest.IsolatedAsyncioTestCase):
    async def test_gzip_compresses_json_and_bypasses_media_sse_and_small(self):
        rt = pr.PerfRuntime()
        payload = json.dumps({"items": list(range(500))}).encode()
        app = pr.SelectiveGZipMiddleware(GZipApp(chunks=[payload]), runtime=rt, minimum_size=100, max_size=100000)
        sent = await run_asgi(app, headers={"accept-encoding": "gzip"})
        start, body = sent[0], sent[1]
        hdrs = {k.decode().lower(): v.decode() for k, v in start["headers"]}
        self.assertEqual(hdrs["content-encoding"], "gzip")
        self.assertEqual(int(hdrs["content-length"]), len(body["body"]))
        self.assertEqual(gzip.decompress(body["body"]), payload)
        self.assertEqual(rt.compression["responses"], 1)
        self.assertEqual(rt.compression["bytes_in"], len(payload))

        # No Accept-Encoding: untouched.
        sent2 = await run_asgi(app)
        self.assertNotIn(b"content-encoding", b"".join(k for k, _ in sent2[0]["headers"]))

        # Image/png bypasses compression.
        png_app = pr.SelectiveGZipMiddleware(GZipApp(ctype="image/png", chunks=[payload]), runtime=rt, minimum_size=100)
        sent3 = await run_asgi(png_app, headers={"accept-encoding": "gzip"})
        self.assertNotIn(b"content-encoding", b"".join(k for k, _ in sent3[0]["headers"]))

        # SSE bypasses compression.
        sse_app = pr.SelectiveGZipMiddleware(GZipApp(ctype="text/event-stream", chunks=[payload]), runtime=rt, minimum_size=1)
        sent4 = await run_asgi(sse_app, headers={"accept-encoding": "gzip"})
        self.assertNotIn(b"content-encoding", b"".join(k for k, _ in sent4[0]["headers"]))

        # Small JSON is not compressed.
        small_app = pr.SelectiveGZipMiddleware(GZipApp(chunks=[b'{"ok":true}']), runtime=rt, minimum_size=100)
        sent5 = await run_asgi(small_app, headers={"accept-encoding": "gzip"})
        self.assertNotIn(b"content-encoding", b"".join(k for k, _ in sent5[0]["headers"]))

    async def test_gzip_oversize_stream_is_flushed_once_without_duplicates(self):
        rt = pr.PerfRuntime()
        chunks = [b"a" * 10, b"b" * 10, b"c" * 10]
        app = pr.SelectiveGZipMiddleware(GZipApp(chunks=chunks), runtime=rt, minimum_size=1, max_size=20)
        sent = await run_asgi(app, headers={"accept-encoding": "gzip"})
        self.assertNotIn(b"content-encoding", b"".join(k for k, _ in sent[0]["headers"]))
        body = b"".join(m.get("body", b"") for m in sent[1:])
        self.assertEqual(body, b"".join(chunks))
        self.assertEqual(len(body), 30)
        self.assertFalse(sent[-1].get("more_body", False))
        self.assertEqual(rt.compression["responses"], 0)

    async def test_gzip_single_oversize_final_chunk_bypasses(self):
        rt = pr.PerfRuntime()
        payload = b"z" * 50
        app = pr.SelectiveGZipMiddleware(GZipApp(chunks=[payload]), runtime=rt, minimum_size=1, max_size=20)
        sent = await run_asgi(app, headers={"accept-encoding": "gzip"})
        self.assertNotIn(b"content-encoding", b"".join(k for k, _ in sent[0]["headers"]))
        self.assertEqual(b"".join(m.get("body", b"") for m in sent[1:]), payload)
        self.assertFalse(sent[-1].get("more_body", False))

    async def test_perf_middleware_records_route_and_skips_media(self):
        rt = pr.PerfRuntime()
        inner = GZipApp(chunks=[b'{"ok":true}'], declare_length=False)
        app = pr.PerfMiddleware(pr.SelectiveGZipMiddleware(inner), rt)
        sent = await run_asgi(app, path="/api/feed")
        self.assertTrue(any(k.lower() == b"server-timing" for k, _ in sent[0]["headers"]))
        self.assertEqual(rt.requests_total, 1)
        self.assertEqual(rt.overview()["requests"]["count"], 1)
        self.assertEqual(rt.active_requests(), 0)

        await run_asgi(app, path="/api/files/video.mp4")
        await run_asgi(app, path="/api/streams/live_x/frame")
        await run_asgi(app, path="/api/tts")
        self.assertEqual(rt.requests_total, 1)  # media/stream endpoints excluded

        await run_asgi(app, path="/api/feed", method="HEAD")
        self.assertEqual(rt.requests_total, 2)
        self.assertEqual(rt.active_requests(), 0)

    async def test_perf_middleware_counts_unhandled_exception_as_500(self):
        class Boom:
            async def __call__(self, scope, receive, send):
                raise RuntimeError("boom")

        rt = pr.PerfRuntime()
        with self.assertRaises(RuntimeError):
            await run_asgi(pr.PerfMiddleware(Boom(), rt), path="/api/feed")
        self.assertEqual(rt.errors_total, 1)
        self.assertEqual(rt.active_requests(), 0)


if __name__ == "__main__":
    unittest.main()
