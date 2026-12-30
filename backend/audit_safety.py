"""Small, dependency-free safety primitives shared by audited endpoints."""
from __future__ import annotations

import time
from collections import OrderedDict, deque
from typing import Callable


class UploadTooLarge(ValueError):
    pass


async def read_upload_limited(upload, limit: int) -> bytes:
    """Read at most limit + 1 bytes from a multipart spool; never load an oversized body."""
    if limit < 0:
        raise ValueError("limit must be non-negative")
    first = await upload.read(limit + 1)
    if len(first) > limit:
        raise UploadTooLarge
    if not first:
        return b""
    # Multipart spools are usually read in one operation. Avoid copying a full
    # valid video/audio/frame just to check its length. Handle short reads too.
    extra = await upload.read(limit + 1 - len(first))
    if not extra:
        return first
    payload = bytearray(first)
    payload.extend(extra)
    while len(payload) <= limit:
        chunk = await upload.read(min(64 * 1024, limit + 1 - len(payload)))
        if not chunk:
            return bytes(payload)
        payload.extend(chunk)
    raise UploadTooLarge


class SlidingWindowLimiter:
    """Bound memory without resetting the rate history of active users.

    Keys are ordered by last accepted request; expired keys can be removed cheaply.
    Saturation rejects new keys temporarily instead of evicting active histories.
    The existing application uses one event loop per worker; check is synchronous.
    """
    def __init__(self, window: float, max_keys: int, clock: Callable[[], float] = time.monotonic):
        if window <= 0 or max_keys <= 0:
            raise ValueError("positive window and capacity required")
        self.window = window
        self.max_keys = max_keys
        self.clock = clock
        self.hits: OrderedDict[str, deque[float]] = OrderedDict()

    def allow(self, key: str, max_hits: int) -> bool:
        if max_hits < 1:
            return False
        now = self.clock()
        cutoff = now - self.window
        while self.hits:
            first_key, first = next(iter(self.hits.items()))
            if first and first[-1] > cutoff:
                break
            self.hits.pop(first_key)
        queue = self.hits.get(key)
        if queue is None:
            if len(self.hits) >= self.max_keys:
                return False
            queue = self.hits[key] = deque()
        while queue and queue[0] <= cutoff:
            queue.popleft()
        if len(queue) >= max_hits:
            return False
        queue.append(now)
        self.hits.move_to_end(key)
        return True


def wallet_admin_allowed(user: dict, owner_email: str, configured_admin_email: str | None) -> bool:
    """Only the two explicitly designated staff identities may view/disburse platform profits."""
    def normalized(value):
        return value.strip().lower() if isinstance(value, str) else ""
    allowed = {normalized(owner_email), normalized(configured_admin_email)} - {""}
    return user.get("role") == "admin" and normalized(user.get("email")) in allowed


def verified_apple_email(claims: dict) -> str | None:
    """Never accept an email supplied by the client as a verified identity."""
    email = claims.get("email")
    if claims.get("email_verified") not in (True, "true") or not isinstance(email, str):
        return None
    return email.strip().lower() or None


class SustainedAlerts:
    """Emit an alert once per sustained breach; re-arm only after recovery.

    Inputs are minute samples and cumulative API counters. A sparse request
    sample is unknown, not evidence of healthy or unhealthy latency.
    """
    def __init__(self, consecutive: int = 3, min_requests: int = 30):
        self.consecutive = consecutive
        self.min_requests = min_requests
        self.previous: tuple[int, int] | None = None
        self.streak: dict[str, int] = {}
        self.active: set[str] = set()

    def observe(self, sample: dict) -> list[tuple[str, str]]:
        req = sample.get("requests") or {}
        cpu = sample.get("cpu") or {}
        total, errors = req.get("count", 0), req.get("errors", 0)
        previous = self.previous
        self.previous = (total, errors)
        cpu_pct = max((cpu.get(k) or 0) for k in ("process_pct", "container_pct"))
        signals: dict[str, tuple[bool | None, str]] = {
            "cpu": (cpu_pct >= 80, f"CPU {cpu_pct:.1f}%"),
        }
        if previous is not None and total >= previous[0] and errors >= previous[1] and total - previous[0] >= self.min_requests:
            rate = 100 * (errors - previous[1]) / (total - previous[0])
            p95 = req.get("p95_ms")
            signals["api_errors"] = (rate > 0.5, f"API server error rate {rate:.2f}%")
            signals["api_latency"] = (None if p95 is None else p95 > 300, f"API recent p95 {p95} ms")
        else:
            signals.update({"api_errors": (None, ""), "api_latency": (None, "")})
        alerts = []
        for kind, (breached, message) in signals.items():
            if breached is None:
                self.streak[kind] = 0
                continue
            if not breached:
                self.streak[kind] = 0
                self.active.discard(kind)
                continue
            self.streak[kind] = min(self.consecutive, self.streak.get(kind, 0) + 1)
            if self.streak[kind] >= self.consecutive and kind not in self.active:
                alerts.append((kind, message))
        return alerts

    def mark_delivered(self, kind: str) -> None:
        self.active.add(kind)
