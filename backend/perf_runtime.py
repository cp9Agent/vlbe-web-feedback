"""Bounded runtime performance telemetry, adaptive resource modes and safe HTTP middleware.

This module uses only the Python standard library so it can be tested without FastAPI, MongoDB,
network access or optional backend dependencies. It never stores request bodies, tokens, user
content or financial data in metrics.
"""
from __future__ import annotations

import gzip
import math
import os
import re
import threading
import time
from collections import OrderedDict, deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Optional


# ---------------------------------------------------------------------------
# Bounded TTL + LRU cache
# ---------------------------------------------------------------------------
class BoundedTTLCache:
    """Thread-safe byte-bounded LRU cache with per-entry TTL and bounded entry count."""

    def __init__(self, name: str, max_bytes: int = 32 * 1024 * 1024, max_item: int = 8 * 1024 * 1024,
                 ttl_sec: float = 600.0, max_entries: int = 256, clock: Callable[[], float] = time.monotonic):
        self.name = name
        self._max_bytes = max(0, int(max_bytes))
        self._max_item = max(0, int(max_item))
        self._ttl = max(0.0, float(ttl_sec))
        self._max_entries = max(1, int(max_entries))
        self._clock = clock
        self._lock = threading.Lock()
        self._data: "OrderedDict[str, tuple[float, bytes]]" = OrderedDict()
        self._item_sizes: dict[str, int] = {}
        self._bytes = 0
        self._hits = 0
        self._misses = 0
        self._evictions = 0
        self._expirations = 0
        self._puts = 0
        self._rejected = 0

    def __len__(self) -> int:
        with self._lock:
            self._purge_expired_locked(self._clock())
            return len(self._data)

    @property
    def bytes_used(self) -> int:
        with self._lock:
            self._purge_expired_locked(self._clock())
            return self._bytes

    def _purge_expired_locked(self, now: float) -> None:
        if not self._data:
            return
        for key in [k for k, (exp, _) in self._data.items() if exp <= now]:
            self._remove_locked(key)
            self._expirations += 1

    def _remove_locked(self, key: str) -> None:
        self._data.pop(key, None)
        size = self._item_sizes.pop(key, 0)
        self._bytes = max(0, self._bytes - size)

    def get(self, key: str, default: Any = None) -> Any:
        now = self._clock()
        with self._lock:
            entry = self._data.get(key)
            if entry is None:
                self._misses += 1
                return default
            expires_at, value = entry
            if expires_at <= now:
                self._remove_locked(key)
                self._expirations += 1
                self._misses += 1
                return default
            self._data.move_to_end(key)
            self._hits += 1
            return value

    def put(self, key: str, value: Any, size: Optional[int] = None) -> bool:
        item_size = max(0, int(size if size is not None else len(value)))
        with self._lock:
            max_bytes, max_item = self._max_bytes, self._max_item
        if max_bytes <= 0 or item_size > max_item or item_size > max_bytes:
            with self._lock:
                self._rejected += 1
            return False
        now = self._clock()
        with self._lock:
            if len(self._data) % 64 == 0:
                self._purge_expired_locked(now)
            if key in self._data:
                self._remove_locked(key)
            while self._data and (self._bytes + item_size > self._max_bytes or len(self._data) >= self._max_entries):
                old_key, _ = next(iter(self._data.items()))
                self._remove_locked(old_key)
                self._evictions += 1
            self._data[key] = (now + self._ttl, value)
            self._item_sizes[key] = item_size
            self._bytes += item_size
            self._puts += 1
            return True

    def pop(self, key: str, default: Any = None) -> Any:
        with self._lock:
            entry = self._data.get(key)
            if entry is None:
                return default
            self._remove_locked(key)
            if entry[0] <= self._clock():
                self._expirations += 1
                return default
            return entry[1]

    def resize(self, max_bytes: int, max_item: Optional[int] = None) -> int:
        with self._lock:
            self._max_bytes = max(0, int(max_bytes))
            if max_item is not None:
                self._max_item = max(0, int(max_item))
            now = self._clock()
            self._purge_expired_locked(now)
            for key, (_, value) in list(self._data.items()):
                if self._item_sizes.get(key, 0) > self._max_item:
                    self._remove_locked(key)
                    self._evictions += 1
            while self._data and (self._bytes > self._max_bytes or len(self._data) > self._max_entries):
                old_key, _ = next(iter(self._data.items()))
                self._remove_locked(old_key)
                self._evictions += 1
            return self._bytes

    def stats(self) -> dict:
        with self._lock:
            self._purge_expired_locked(self._clock())
            lookups = self._hits + self._misses
            return {
                "name": self.name,
                "entries": len(self._data),
                "max_entries": self._max_entries,
                "bytes": self._bytes,
                "max_bytes": self._max_bytes,
                "max_item_bytes": self._max_item,
                "ttl_sec": self._ttl,
                "puts": self._puts,
                "hits": self._hits,
                "misses": self._misses,
                "evictions": self._evictions,
                "expirations": self._expirations,
                "rejected_oversize": self._rejected,
                "hit_rate_pct": round((self._hits / lookups) * 100.0, 1) if lookups else None,
            }


# ---------------------------------------------------------------------------
# Adaptive resource modes with sustained thresholds, hysteresis and cooldown
# ---------------------------------------------------------------------------
MODES = ("normal", "optimize", "constrained", "protect")
MODE_INDEX = {m: i for i, m in enumerate(MODES)}
# Starts of each non-normal band. Normal < 60, optimize 60-74, constrained 75-84, protect >= 85.
BAND_START = (0.0, 60.0, 75.0, 85.0)
MODE_CACHE_BYTES = {
    "normal": 32 * 1024 * 1024,
    "optimize": 16 * 1024 * 1024,
    "constrained": 8 * 1024 * 1024,
    "protect": 4 * 1024 * 1024,
}


def _iso(ts: Optional[float]) -> Optional[str]:
    if ts is None:
        return None
    return datetime.fromtimestamp(ts, timezone.utc).isoformat().replace("+00:00", "Z")


class AdaptiveModeController:
    """Memory-pressure mode state machine.

    Upgrade needs the higher band to be sustained for up_hold_sec. Downgrade moves one step at a
    time, needs the lower band to be sustained for down_hold_sec, and requires hysteresis below the
    boundary that started the current mode. Any two changes are separated by at least cooldown_sec.
    """

    def __init__(self, up_hold_sec: float = 20.0, down_hold_sec: float = 60.0, cooldown_sec: float = 60.0,
                 hysteresis_pct: float = 5.0, bands: tuple[float, ...] = BAND_START):
        self.up_hold_sec = max(0.0, float(up_hold_sec))
        self.down_hold_sec = max(0.0, float(down_hold_sec))
        self.cooldown_sec = max(0.0, float(cooldown_sec))
        self.hysteresis_pct = max(0.0, float(hysteresis_pct))
        self.bands = tuple(bands)
        self.mode = "normal"
        self.since: Optional[float] = None
        self.last_change: Optional[float] = None
        self.reason = "Starting in normal mode"
        self._candidate: Optional[str] = None
        self._candidate_since: Optional[float] = None

    def target_mode(self, mem_pct: float) -> str:
        if mem_pct >= self.bands[3]:
            return "protect"
        if mem_pct >= self.bands[2]:
            return "constrained"
        if mem_pct >= self.bands[1]:
            return "optimize"
        return "normal"

    def bands_dict(self) -> dict:
        return {
            "normal_below_pct": self.bands[1],
            "optimize_from_pct": self.bands[1],
            "constrained_from_pct": self.bands[2],
            "protect_from_pct": self.bands[3],
            "hysteresis_pct": self.hysteresis_pct,
            "up_hold_sec": self.up_hold_sec,
            "down_hold_sec": self.down_hold_sec,
            "cooldown_sec": self.cooldown_sec,
        }

    def evaluate(self, mem_pct: float, now: Optional[float] = None) -> Optional[dict]:
        now = time.time() if now is None else float(now)
        mem_pct = max(0.0, float(mem_pct))
        if self.since is None:
            self.since = now
        cur = MODE_INDEX[self.mode]
        wanted = MODE_INDEX[self.target_mode(mem_pct)]
        if wanted == cur:
            self._candidate = None
            self._candidate_since = None
            return None

        if wanted > cur:
            desired = MODES[wanted]
            hold = self.up_hold_sec
        else:
            desired = MODES[cur - 1]  # step down one mode at a time
            hold = self.down_hold_sec
            lower_bound = self.bands[cur] - self.hysteresis_pct
            if mem_pct > lower_bound:
                self._candidate = None
                self._candidate_since = None
                return None

        if self._candidate != desired:
            self._candidate = desired
            self._candidate_since = now
        since = self._candidate_since if self._candidate_since is not None else now
        if now - since < hold:
            return None
        if self.last_change is not None and now - self.last_change < self.cooldown_sec:
            return None

        old = self.mode
        self.mode = desired
        self.since = now
        self.last_change = now
        self._candidate = None
        self._candidate_since = None
        if desired == "protect":
            self.reason = f"Memory {mem_pct:.1f}% stayed at or above {self.bands[3]:.0f}%"
        elif desired == "constrained":
            self.reason = f"Memory {mem_pct:.1f}% stayed at or above {self.bands[2]:.0f}%"
        elif desired == "optimize":
            self.reason = f"Memory {mem_pct:.1f}% stayed at or above {self.bands[1]:.0f}%"
        else:
            self.reason = f"Memory {mem_pct:.1f}% stayed in the normal range"
        return {"from": old, "to": desired, "at": now, "at_iso": _iso(now), "memory_pct": round(mem_pct, 1), "reason": self.reason}


# ---------------------------------------------------------------------------
# Percentiles and process/host counters
# ---------------------------------------------------------------------------
def percentile(values: list[float], pct: float) -> Optional[float]:
    if not values:
        return None
    data = sorted(values)
    if len(data) == 1:
        return round(float(data[0]), 2)
    pos = (len(data) - 1) * (pct / 100.0)
    lo, hi = math.floor(pos), math.ceil(pos)
    if lo == hi:
        return round(float(data[lo]), 2)
    val = data[lo] + (data[hi] - data[lo]) * (pos - lo)
    return round(float(val), 2)


_ID_SEG = re.compile(
    r"^(?:\d+|[0-9a-fA-F]{8,}|[0-9a-fA-F]{8}-[0-9a-fA-F-]{8,}|"
    r"(?:post|user|live|gl|loopz|pr|cr|gt|lz|msg|sch|tid|la|mod|aiw|aii|tr|snd|nul)_[A-Za-z0-9_-]{3,})$"
)


def normalize_path(path: str) -> str:
    if not path:
        return "/"
    parts = []
    for seg in path.split("/"):
        if not seg:
            continue
        parts.append(":id" if _ID_SEG.match(seg) else seg[:40])
    out = "/" + "/".join(parts)
    return out[:180]


def _read_proc_memory() -> dict:
    page_kb = (os.sysconf("SC_PAGE_SIZE") if hasattr(os, "sysconf") else 4096) / 1024.0
    rss_mb = None
    try:
        parts = Path("/proc/self/statm").read_text().split()
        rss_mb = round(int(parts[1]) * page_kb / 1024.0, 1)
    except Exception:
        try:
            import resource
            rss_mb = round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0, 1)
        except Exception:
            rss_mb = None

    host_total = host_avail = None
    try:
        info = {}
        for line in Path("/proc/meminfo").read_text().splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                info[k] = float(v.strip().split()[0])
        if info.get("MemTotal"):
            host_total = info["MemTotal"] / 1024.0
            avail = info.get("MemAvailable")
            if avail is None:
                avail = info.get("MemFree", 0.0) + info.get("Buffers", 0.0) + info.get("Cached", 0.0)
            host_avail = avail / 1024.0
    except Exception:
        pass

    host_used_mb = host_pct = None
    if host_total and host_total > 0 and host_avail is not None:
        host_used_mb = round(max(0.0, host_total - host_avail), 1)
        host_pct = round((host_used_mb / host_total) * 100.0, 1)

    cg_used_mb = cg_limit_mb = cg_pct = None
    cg_candidates = (
        ("/sys/fs/cgroup/memory.current", "/sys/fs/cgroup/memory.max"),
        ("/sys/fs/cgroup/memory/memory.usage_in_bytes", "/sys/fs/cgroup/memory/memory.limit_in_bytes"),
    )
    for cur_path, max_path in cg_candidates:
        try:
            raw_cur = Path(cur_path).read_text().strip()
            raw_max = Path(max_path).read_text().strip()
            cur = int(raw_cur)
            lim = None if raw_max == "max" else int(raw_max)
            if cur >= 0 and lim and 0 < lim < (1 << 55):
                cg_used_mb = round(cur / (1024.0 * 1024.0), 1)
                cg_limit_mb = round(lim / (1024.0 * 1024.0), 1)
                cg_pct = round((cur / lim) * 100.0, 1)
                break
        except Exception:
            continue

    pct = cg_pct if cg_pct is not None else host_pct
    limit_mb = cg_limit_mb if cg_limit_mb is not None else (round(host_total, 1) if host_total else None)
    used_mb = cg_used_mb if cg_used_mb is not None else host_used_mb
    return {
        "rss_mb": rss_mb,
        "percent": pct if pct is not None else 0.0,
        "used_mb": used_mb,
        "limit_mb": limit_mb,
        "source": "container" if cg_pct is not None else ("host" if host_pct is not None else "unavailable"),
    }


def _read_cpu_counters() -> dict:
    out: dict[str, Any] = {"process_sec": None, "host_total": None, "host_idle": None, "container_usec": None}
    try:
        raw = Path("/proc/self/stat").read_text()
        rest = raw[raw.rfind(")") + 2:].split()
        hz = os.sysconf("SC_CLK_TCK")
        out["process_sec"] = (int(rest[11]) + int(rest[12])) / float(hz)
    except Exception:
        pass
    try:
        parts = Path("/proc/stat").read_text().splitlines()[0].split()
        nums = [int(x) for x in parts[1:9]]
        out["host_total"] = sum(nums)
        out["host_idle"] = nums[3] + nums[4]
    except Exception:
        pass
    for path in ("/sys/fs/cgroup/cpu.stat", "/sys/fs/cgroup/cpuacct/cpuacct.usage"):
        try:
            text = Path(path).read_text()
            if path.endswith("cpu.stat"):
                for line in text.splitlines():
                    if line.startswith("usage_usec "):
                        out["container_usec"] = int(line.split()[1])
                        break
            else:
                out["container_usec"] = int(text.strip()) / 1000.0
            if out["container_usec"] is not None:
                break
        except Exception:
            continue
    return out


def _cpu_pct(prev: Optional[float], cur: Optional[float], elapsed: float) -> Optional[float]:
    if prev is None or cur is None or elapsed <= 0:
        return None
    return round(max(0.0, min(100.0, ((cur - prev) / elapsed) * 100.0)), 1)


class PerfRuntime:
    def __init__(self, clock: Callable[[], float] = time.time, monotonic: Callable[[], float] = time.monotonic):
        self._clock = clock
        self._monotonic = monotonic
        self.started_at = clock()
        self._started_mono = monotonic()
        self._lock = threading.Lock()
        self._mode_controller = AdaptiveModeController()
        self._pending_mode_changes: deque = deque()
        self.alerts: deque = deque(maxlen=50)
        self.history: deque = deque(maxlen=360)
        self._last_sample_mono: Optional[float] = None
        self._last_history_wall: float = 0.0
        self._last_counters: Optional[dict] = None
        self._current: dict = {}
        self._cache_provider: Optional[Callable[[], dict]] = None
        self._background_provider: Optional[Callable[[], dict]] = None
        self._peak_mem_pct = 0.0
        self._peak_rss_mb = 0.0
        self._peak_cpu = 0.0
        self._peak_host_cpu = 0.0
        self._peak_container_cpu = 0.0
        self._peak_active_requests = 0
        self._active_requests = 0

        self.requests_total = 0
        self.errors_total = 0
        self.client_errors_total = 0
        self.slow_total = 0
        self.peak_ms = 0.0
        self._latencies: deque = deque(maxlen=4096)
        self._routes: "OrderedDict[str, dict]" = OrderedDict()
        self._recent_errors: deque = deque(maxlen=20)
        self.compression = {"responses": 0, "bytes_in": 0, "bytes_out": 0}

        self.bg_started = 0
        self.bg_finished = 0
        self.bg_failed = 0
        self._dead_letters: deque = deque(maxlen=20)

    # -- providers ---------------------------------------------------------
    def register_cache_provider(self, fn: Optional[Callable[[], dict]]) -> None:
        self._cache_provider = fn

    def register_background_provider(self, fn: Optional[Callable[[], dict]]) -> None:
        self._background_provider = fn

    # -- request tracking --------------------------------------------------
    def inc_active_requests(self) -> None:
        with self._lock:
            self._active_requests += 1
            self._peak_active_requests = max(self._peak_active_requests, self._active_requests)

    def dec_active_requests(self) -> None:
        with self._lock:
            self._active_requests = max(0, self._active_requests - 1)

    def active_requests(self) -> int:
        with self._lock:
            return self._active_requests

    def observe_request(self, method: str, path: str, status: int, duration_ms: float, route: Optional[str] = None) -> None:
        method = (method or "GET").upper()[:10]
        label = normalize_path(route or path)
        key = f"{method} {label}"
        duration_ms = max(0.0, round(float(duration_ms), 2))
        now = self._clock()
        with self._lock:
            self.requests_total += 1
            if status >= 500:
                self.errors_total += 1
            elif status >= 400:
                self.client_errors_total += 1
            if duration_ms > 500:
                self.slow_total += 1
            self.peak_ms = max(self.peak_ms, duration_ms)
            self._latencies.append(duration_ms)
            entry = self._routes.get(key)
            if entry is None:
                if len(self._routes) >= 80:
                    self._routes.popitem(last=False)
                entry = {"method": method, "path": label, "count": 0, "errors": 0, "durations": deque(maxlen=256)}
                self._routes[key] = entry
            else:
                self._routes.move_to_end(key)
            entry["count"] += 1
            if status >= 500:
                entry["errors"] += 1
            entry["durations"].append(duration_ms)
            if status >= 500:
                self._recent_errors.append({
                    "at": _iso(now), "method": method, "path": label,
                    "status": int(status), "duration_ms": duration_ms,
                })

    def record_compression(self, bytes_in: int, bytes_out: int) -> None:
        with self._lock:
            self.compression["responses"] += 1
            self.compression["bytes_in"] += max(0, int(bytes_in))
            self.compression["bytes_out"] += max(0, int(bytes_out))

    def _request_summary_locked(self) -> dict:
        vals = list(self._latencies)
        total = self.requests_total
        errors = self.errors_total
        routes = []
        for entry in self._routes.values():
            ds = list(entry["durations"])
            routes.append({
                "method": entry["method"], "path": entry["path"], "count": entry["count"], "errors": entry["errors"],
                "avg_ms": round(sum(ds) / len(ds), 2) if ds else None,
                "p50_ms": percentile(ds, 50), "p95_ms": percentile(ds, 95), "p99_ms": percentile(ds, 99),
                "max_ms": round(max(ds), 2) if ds else None,
            })
        routes.sort(key=lambda r: (r["p95_ms"] or 0), reverse=True)
        return {
            "count": total,
            "errors": errors,
            "client_errors": self.client_errors_total,
            "error_rate_pct": round((errors / total) * 100.0, 3) if total else 0.0,
            "client_error_rate_pct": round((self.client_errors_total / total) * 100.0, 3) if total else 0.0,
            "slow_over_500ms": self.slow_total,
            "avg_ms": round(sum(vals) / len(vals), 2) if vals else None,
            "p50_ms": percentile(vals, 50),
            "p95_ms": percentile(vals, 95),
            "p99_ms": percentile(vals, 99),
            "peak_ms": round(self.peak_ms, 2),
            "sample_window": len(vals),
            "active_requests": self._active_requests,
            "peak_active_requests": self._peak_active_requests,
            "recent_errors": list(self._recent_errors),
            "top_routes": routes[:12],
        }

    # -- background job diagnostics ---------------------------------------
    def background_started(self) -> None:
        with self._lock:
            self.bg_started += 1

    def background_finished(self, failed: bool = False, kind: str = "", detail: str = "") -> None:
        now = self._clock()
        with self._lock:
            self.bg_finished += 1
            if failed:
                self.bg_failed += 1
                self._dead_letters.append({"at": _iso(now), "kind": (kind or "task")[:80], "detail": (detail or "background job failed")[:200]})

    # -- sampling + adaptive mode -----------------------------------------
    def sample_system(self, force: bool = False) -> dict:
        now_mono = self._monotonic()
        with self._lock:
            if not force and self._last_sample_mono is not None and (now_mono - self._last_sample_mono) < 1.0:
                return dict(self._current)
        wall = self._clock()
        mem = _read_proc_memory()
        counters = _read_cpu_counters()
        with self._lock:
            elapsed = (now_mono - self._last_sample_mono) if self._last_sample_mono is not None else 0.0
            prev = self._last_counters
            proc_pct = _cpu_pct(prev.get("process_sec") if prev else None, counters.get("process_sec"), elapsed)
            host_pct = None
            if prev and prev.get("host_total") is not None and counters.get("host_total") is not None and elapsed > 0:
                dtotal = counters["host_total"] - prev["host_total"]
                didle = counters["host_idle"] - prev["host_idle"]
                if dtotal > 0:
                    host_pct = round(max(0.0, min(100.0, (1.0 - didle / dtotal) * 100.0)), 1)
            container_pct = _cpu_pct(prev.get("container_usec") if prev else None, counters.get("container_usec"), elapsed)
            self._last_counters = counters
            self._last_sample_mono = now_mono

            proc_pct = proc_pct if proc_pct is not None else 0.0
            host_pct = host_pct if host_pct is not None else 0.0
            container_pct = container_pct if container_pct is not None else 0.0
            self._peak_cpu = max(self._peak_cpu, proc_pct)
            self._peak_host_cpu = max(self._peak_host_cpu, host_pct)
            self._peak_container_cpu = max(self._peak_container_cpu, container_pct)
            mem_pct = float(mem.get("percent") or 0.0)
            rss_mb = float(mem.get("rss_mb") or 0.0)
            self._peak_mem_pct = max(self._peak_mem_pct, mem_pct)
            self._peak_rss_mb = max(self._peak_rss_mb, rss_mb)

            change = self._mode_controller.evaluate(mem_pct, wall)
            if change:
                self._pending_mode_changes.append(change)
                self.alerts.append({
                    "at": change["at_iso"], "at_ts": change["at"],
                    "severity": "critical" if change["to"] == "protect" else ("warning" if change["to"] == "constrained" else "info"),
                    "code": f"mode_{change['to']}", "from": change["from"], "to": change["to"],
                    "message": f"Resource mode changed from {change['from']} to {change['to']}: {change['reason']}.",
                    "action": self._mode_action(change["to"]),
                })

            req = self._request_summary_locked()
            snapshot = {
                "timestamp": wall,
                "time": _iso(wall),
                "uptime_sec": round(now_mono - self._started_mono, 2),
                "mode": self._mode_controller.mode,
                "mode_since": _iso(self._mode_controller.since),
                "mode_reason": self._mode_controller.reason,
                "mode_thresholds": self._mode_controller.bands_dict(),
                "cpu": {
                    "process_pct": proc_pct, "peak_process_pct": round(self._peak_cpu, 1),
                    "host_pct": host_pct, "peak_host_pct": round(self._peak_host_cpu, 1),
                    "container_pct": container_pct, "peak_container_pct": round(self._peak_container_cpu, 1),
                    "cpus": os.cpu_count(),
                },
                "memory": {
                    "rss_mb": rss_mb, "peak_rss_mb": round(self._peak_rss_mb, 1),
                    "percent": round(mem_pct, 1), "peak_percent": round(self._peak_mem_pct, 1),
                    "used_mb": mem.get("used_mb"), "limit_mb": mem.get("limit_mb"),
                    "source": mem.get("source"),
                },
                "requests": req,
                "compression": dict(self.compression),
            }
            self._current = snapshot

            if wall - self._last_history_wall >= 10.0 or not self.history:
                self._last_history_wall = wall
                self.history.append({
                    "t": wall, "time": _iso(wall),
                    "cpu_pct": proc_pct, "host_cpu_pct": host_pct, "container_cpu_pct": container_pct,
                    "memory_pct": round(mem_pct, 1), "rss_mb": rss_mb,
                    "p50_ms": req["p50_ms"], "p95_ms": req["p95_ms"], "p99_ms": req["p99_ms"],
                    "avg_ms": req["avg_ms"], "error_rate_pct": req["error_rate_pct"],
                    "requests": req["count"], "mode": self._mode_controller.mode,
                })
            return snapshot

    @staticmethod
    def _mode_action(mode: str) -> str:
        return {
            "normal": "Normal operation. Keep monitoring.",
            "optimize": "Trim media and wallpaper caches, shorten cache lifetime and keep nonessential preloading low.",
            "constrained": "Keep the smaller cache caps, release idle media models and prioritize active live, call and payment work.",
            "protect": "Alert administrators, keep only essential caches, defer nonessential background work and protect active sessions.",
        }.get(mode, "")

    def take_mode_change(self) -> Optional[dict]:
        with self._lock:
            return self._pending_mode_changes.popleft() if self._pending_mode_changes else None

    def current_mode(self) -> str:
        return self._mode_controller.mode

    def overview(self) -> dict:
        with self._lock:
            current = dict(self._current)
            req = self._request_summary_locked()
            cache_provider = self._cache_provider
            bg_provider = self._background_provider
            hist = list(self.history)
            alerts = list(self.alerts)
            comp = dict(self.compression)
            mode = self._mode_controller.mode
            thresholds = self._mode_controller.bands_dict()
            since = self._mode_controller.since
            reason = self._mode_controller.reason
            uptime = round(self._monotonic() - self._started_mono, 2)
            started = self.started_at
            cpu = dict(current.get("cpu") or {})
            memory = dict(current.get("memory") or {})
        cache = None
        if cache_provider:
            try:
                cache = cache_provider()
            except Exception as exc:
                cache = {"error": type(exc).__name__}
        bg = None
        if bg_provider:
            try:
                bg = bg_provider()
            except Exception as exc:
                bg = {"error": type(exc).__name__}
        leak = self._leak_indicator(hist)
        return {
            "generated_at": time.time(),
            "uptime_sec": uptime,
            "started_at": _iso(started),
            "mode": mode,
            "mode_since": _iso(since),
            "mode_reason": reason,
            "mode_thresholds": thresholds,
            "cpu": cpu,
            "memory": memory,
            "requests": req,
            "compression": comp,
            "cache": cache,
            "background": bg,
            "history": hist[-120:],
            "alerts": list(reversed(alerts)),
            "leak_indicator": leak,
        }

    @staticmethod
    def _leak_indicator(history: list[dict]) -> dict:
        points = [h for h in history if isinstance(h.get("rss_mb"), (int, float)) and h.get("rss_mb", 0) > 0]
        if len(points) < 4:
            return {"status": "collecting", "message": "Not enough memory samples yet.", "growth_mb_per_hour": None}
        first, last = points[0], points[-1]
        hours = max(1.0 / 3600.0, (float(last.get("t", 0)) - float(first.get("t", 0))) / 3600.0)
        growth = round(float(last["rss_mb"]) - float(first["rss_mb"]), 1)
        rate = round(growth / hours, 1)
        if abs(growth) >= 80 and rate >= 40:
            status = "leak_suspected"
            msg = f"RSS grew {growth} MB ({rate} MB/h) over the sample window. Inspect cache sizes, task counts and media buffers."
        elif abs(growth) >= 25 and rate >= 15:
            status = "watch"
            msg = f"RSS changed {growth} MB ({rate} MB/h) over the sample window."
        else:
            status = "stable"
            msg = f"RSS changed {growth} MB ({rate} MB/h) over the sample window."
        return {"status": status, "message": msg, "growth_mb": growth, "growth_mb_per_hour": rate,
                "window_sec": round((float(last.get("t", 0)) - float(first.get("t", 0))), 1),
                "samples": len(points)}


# ---------------------------------------------------------------------------
# ASGI middleware
# ---------------------------------------------------------------------------
_SKIP_PREFIXES = ("/api/files/", "/api/tts", "/api/p/", "/api/s/", "/health")
_SKIP_PATTERNS = (
    re.compile(r"^/api/streams/[^/]+/(?:frame|guest-frame)(?:/|$)"),
)
_COMPRESSIBLE_TYPES = ("application/json", "application/problem+json", "text/plain", "text/html", "text/css",
                       "application/javascript", "text/javascript", "application/xml", "text/xml")


class PerfMiddleware:
    """ASGI request timer. Adds bounded percentile stats and active-request gauges."""

    def __init__(self, app, runtime: PerfRuntime):
        self.app = app
        self.runtime = runtime

    @staticmethod
    def _is_media_skip(path: str) -> bool:
        if path.startswith(_SKIP_PREFIXES):
            return True
        return any(p.match(path) for p in _SKIP_PATTERNS)

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            return await self.app(scope, receive, send)
        path = scope.get("path", "") or ""
        if self._is_media_skip(path):
            return await self.app(scope, receive, send)
        runtime = self.runtime
        start = time.perf_counter()
        status = 0
        content_type = ""
        recorded = False

        def record(final_status: int) -> None:
            nonlocal recorded
            if recorded:
                return
            recorded = True
            if content_type.startswith("text/event-stream"):
                return
            route = None
            route_obj = scope.get("route")
            if route_obj is not None:
                route = getattr(route_obj, "path", None)
            runtime.observe_request(scope.get("method", "GET"), path, final_status or 500,
                                    (time.perf_counter() - start) * 1000.0, route=route)

        runtime.inc_active_requests()

        async def send_wrapper(message):
            nonlocal status, content_type
            if message.get("type") == "http.response.start":
                status = int(message.get("status", 0))
                for k, v in message.get("headers") or []:
                    if k.lower() == b"content-type":
                        content_type = v.decode("latin1", "ignore").lower()
                        break
                elapsed_ms = (time.perf_counter() - start) * 1000.0
                headers = list(message.get("headers") or [])
                headers.append((b"server-timing", f"app;dur={elapsed_ms:.1f}".encode("ascii")))
                message = {**message, "headers": headers}
            elif message.get("type") == "http.response.body" and not message.get("more_body", False):
                record(status)
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        except Exception:
            record(500)
            raise
        finally:
            if not recorded:
                record(status if status else 499)
            runtime.dec_active_requests()


class SelectiveGZipMiddleware:
    """Compress only small-to-medium JSON/text responses; never media, ranges or SSE streams."""

    def __init__(self, app, runtime: Optional[PerfRuntime] = None, minimum_size: int = 1024,
                 max_size: int = 512 * 1024, compresslevel: int = 5):
        self.app = app
        self.runtime = runtime
        self.minimum_size = minimum_size
        self.max_size = max_size
        self.compresslevel = compresslevel

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http" or scope.get("method") == "HEAD":
            return await self.app(scope, receive, send)
        path = scope.get("path", "") or ""
        if path.startswith(("/api/files/", "/api/tts", "/health")):
            return await self.app(scope, receive, send)
        headers_in = {k.decode("latin1").lower(): v.decode("latin1") for k, v in scope.get("headers") or []}
        accepts = "gzip" in (headers_in.get("accept-encoding") or "").lower()
        if not accepts:
            return await self.app(scope, receive, send)

        state: dict[str, Any] = {"active": False, "start": None, "chunks": [], "size": 0, "bypass": False}

        async def send_wrapper(message):
            mtype = message.get("type")
            if mtype == "http.response.start":
                status = int(message.get("status", 0))
                raw_headers = list(message.get("headers") or [])
                hdrs = {k.decode("latin1").lower(): v.decode("latin1") for k, v in raw_headers}
                ctype = (hdrs.get("content-type") or "").split(";")[0].strip().lower()
                ok = (status == 200 and ctype in _COMPRESSIBLE_TYPES
                      and "content-encoding" not in hdrs and "content-range" not in hdrs)
                if not ok:
                    state["bypass"] = True
                    await send(message)
                    return
                state["active"] = True
                state["start"] = message
                state["raw_headers"] = raw_headers
                state["status"] = status
                return
            if mtype == "http.response.body":
                if not state["active"] or state["bypass"]:
                    await send(message)
                    return
                body = message.get("body", b"") or b""
                if body:
                    state["chunks"].append(body)
                    state["size"] += len(body)
                more = bool(message.get("more_body", False))
                if state["size"] > self.max_size:
                    # Too large to buffer safely: flush every collected chunk once, uncompressed,
                    # then let any later chunks stream through untouched.
                    state["bypass"] = True
                    state["active"] = False
                    start_msg = state["start"]
                    await send({**start_msg, "headers": state["raw_headers"]})
                    for chunk in state["chunks"]:
                        await send({"type": "http.response.body", "body": chunk, "more_body": True})
                    state["chunks"] = []
                    state["start"] = None
                    if not more:
                        await send({"type": "http.response.body", "body": b"", "more_body": False})
                    return
                if more:
                    return
                raw = b"".join(state["chunks"])
                if len(raw) < self.minimum_size:
                    await send({**state["start"], "headers": state["raw_headers"]})
                    if raw:
                        await send({"type": "http.response.body", "body": raw, "more_body": False})
                    else:
                        await send({"type": "http.response.body", "body": b"", "more_body": False})
                else:
                    comp = gzip.compress(raw, compresslevel=self.compresslevel)
                    headers = [(k, v) for k, v in state["raw_headers"]
                               if k.decode("latin1").lower() not in ("content-length", "content-encoding", "vary")]
                    headers.append((b"content-encoding", b"gzip"))
                    headers.append((b"vary", b"Accept-Encoding"))
                    headers.append((b"content-length", str(len(comp)).encode("ascii")))
                    await send({**state["start"], "headers": headers})
                    await send({"type": "http.response.body", "body": comp, "more_body": False})
                    if self.runtime is not None:
                        self.runtime.record_compression(len(raw), len(comp))
                state["active"] = False
                state["start"] = None
                state["chunks"] = []
                state["size"] = 0
                return
            await send(message)

        await self.app(scope, receive, send_wrapper)


# Shared runtime instance for the backend process.
runtime = PerfRuntime()
