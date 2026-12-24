"""AI gift media for the VlBΞ Cinematic Gift Engine, through fal.ai on the Emergent Universal Key.

- clip:   fal-ai/kling-video/v2.5-turbo/pro/text-to-video  (5 s, 9:16 cinematic render on black)
- synced: fal-ai/mmaudio-v2  (sound generated *from the clip's motion*, returned muxed into the clip,
          so footsteps/roars/engine land on the matching frames: one shared clock = the video itself)
- sfx:    fal-ai/elevenlabs/sound-effects/v2  (one-shot sound for a timed cue or the gift's main sound)
"""
import os
import time
from typing import Any
from urllib.parse import urlparse

import requests

PROXY = os.environ.get("INTEGRATION_PROXY_URL", "https://integrations.emergentagent.com").rstrip("/")
CONTROL_BASE = f"{PROXY}/api/v1/fal"
PUBLIC_QUEUE_BASE = f"{CONTROL_BASE}/queue"
QUEUE_ORIGIN = "https://queue.fal.run"

EP_CLIP = "fal-ai/kling-video/v2.5-turbo/pro/text-to-video"
EP_SYNC = "fal-ai/mmaudio-v2"
EP_SFX = "fal-ai/elevenlabs/sound-effects/v2"

VISUAL_SUFFIX = (", centered hero shot, isolated on a pure black background, photoreal cinematic 3D render, physically based materials, "
                 "dramatic rim lighting, realistic reflections, shallow depth of field, subtle motion blur, smooth camera move, no text, no people, no logos")
NEGATIVE = "text, watermark, people, faces, hands, blurry, low quality, flat cartoon, sticker, emoji"

# One visual + one sound brief per built-in gift, written so the sound matches what is on screen.
BRIEFS: dict[str, tuple[str, str]] = {
    "rose": ("A single crimson rose blooms in slow motion, dew drops glisten, petals unfurl and a few drift away", "soft petal rustle, gentle dew drip, airy shimmer as the rose opens"),
    "heart": ("A glossy ruby glass heart pulses and beats, warm light radiating with each beat", "deep warm heartbeat thumps in sync with each pulse, soft glassy resonance"),
    "fire": ("A swirling column of realistic fire erupts upward with embers and smoke", "fire ignition whoosh, roaring flames, crackling embers"),
    "balloons": ("A bouquet of shiny metallic balloons floats upward, one pops into confetti", "balloon rubber squeaks, string flutter, one sharp balloon pop with confetti rustle"),
    "star": ("A brilliant golden star bursts into existence, spinning with sparkling light rays", "bright crystalline sparkle rise, shimmering star twinkle, airy whoosh"),
    "diamond": ("A flawless diamond spins, refracting rainbow light, then shatters into glittering shards that re-form", "crystalline chimes, glass ping on impact, diamond shattering into tinkling shards"),
    "music": ("Golden musical notes and a glowing vinyl record swirl around a stage spotlight", "vinyl record scratch, crowd cheer swell, short bright guitar strum"),
    "rocket": ("A chrome rocket ignites on a launch pad and blasts upward through smoke and fire", "rocket engine ignition, roaring combustion, launch rumble rising and fading upward"),
    "trophy": ("A solid gold championship trophy rises on a pedestal as gold confetti falls", "heavy metallic clink, stadium crowd roar, confetti cannon burst"),
    "supercar": ("A red hypercar drives in, revs, drifts in a half circle with tire smoke and stops", "engine ignition, high-revving V12 acceleration, gear shift, tire screech, brake squeal"),
    "yacht": ("A luxury white superyacht glides across sparkling ocean water at sunset, waves splashing", "ocean waves, bow splashing through water, deep ship horn, seagull calls"),
    "galaxy": ("A spiral galaxy forms, stars swirling into a glowing core with nebula clouds", "deep cosmic rumble, shimmering stellar tones, slow airy swirl"),
    "universe": ("A cosmic big-bang explosion expands into planets and nebulae, ending in a glowing infinity symbol", "massive deep boom, expanding energy whoosh, cosmic shimmer tail"),
    "world": ("A photoreal Earth spins as golden flight paths light up between continents", "jet airplane flyby whoosh, deep gong resonance, soft wind"),
}


class UniversalMediaError(Exception):
    pass


class InsufficientCreditsError(UniversalMediaError):
    pass


def _headers(extra: dict | None = None) -> dict:
    h = {"Authorization": f"Bearer {os.environ['EMERGENT_LLM_KEY']}", "Content-Type": "application/json"}
    if os.environ.get("job_id"):
        h["X-App-ID"] = h["X-Job-ID"] = os.environ["job_id"]
    if os.environ.get("run_id"):
        h["X-Environment-ID"] = os.environ["run_id"]
    return {**h, **(extra or {})}


def _trusted_queue_url(value: str) -> str:
    c, base = urlparse(value), urlparse(PUBLIC_QUEUE_BASE)
    if (c.scheme != base.scheme or c.netloc != base.netloc or c.username or c.password
            or c.fragment or not c.path.startswith(base.path.rstrip("/") + "/")):
        raise UniversalMediaError("Proxy returned an untrusted media queue URL")
    return value


def _get_with_retry(url: str, timeout: int, deadline: float, attempts: int = 5) -> requests.Response:
    delay = 1
    for i in range(attempts):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise UniversalMediaError("Timed out waiting for media generation")
        try:
            return requests.get(url, headers=_headers(), timeout=min(timeout, remaining))
        except (requests.ConnectTimeout, requests.ReadTimeout, requests.ConnectionError) as exc:
            if i == attempts - 1:
                raise UniversalMediaError("Polling failed after transient network errors") from exc
            time.sleep(max(0, min(delay, deadline - time.monotonic())))
            delay *= 2
    raise AssertionError("unreachable")


def run_media_generation(endpoint_id: str, payload: dict[str, Any], timeout_seconds: int = 900) -> dict:
    submit = requests.post(f"{CONTROL_BASE}/proxy", json=payload, timeout=60,
                           headers=_headers({"X-Fal-Target-Url": f"{QUEUE_ORIGIN}/{endpoint_id}"}))
    if submit.status_code == 402:
        raise InsufficientCreditsError("Insufficient Universal Key credits for this generation")
    submit.raise_for_status()  # never retry the submit (it may already be billed)
    body = submit.json()
    status_url, response_url = _trusted_queue_url(body["status_url"]), _trusted_queue_url(body["response_url"])
    deadline = time.monotonic() + timeout_seconds
    while time.monotonic() < deadline:
        r = _get_with_retry(status_url, 30, deadline)
        r.raise_for_status()
        st = r.json()
        status = (st.get("status") or "").upper()
        if status in {"COMPLETED", "OK"}:
            if st.get("error"):
                raise UniversalMediaError(f"Media generation failed: {st['error']}")
            result = _get_with_retry(response_url, 60, deadline)
            result.raise_for_status()
            return result.json()
        if status in {"FAILED", "CANCELLED", "CANCELED", "ERROR"}:
            raise UniversalMediaError(f"Media generation failed: {status}")
        time.sleep(3)
    raise UniversalMediaError("Timed out waiting for media generation")


def clip_payload(prompt: str) -> dict:
    return {"prompt": prompt.strip()[:1500] + VISUAL_SUFFIX, "aspect_ratio": "9:16", "duration": "5", "negative_prompt": NEGATIVE, "cfg_scale": 0.5}


def synced_payload(video_url: str, prompt: str, duration: float) -> dict:
    return {"video_url": video_url, "prompt": prompt.strip()[:500], "negative_prompt": "music, singing, speech, voices",
            "duration": max(1.0, min(30.0, duration)), "num_steps": 25, "cfg_strength": 4.5}


def sfx_payload(prompt: str, duration: float | None) -> dict:
    p = {"text": prompt.strip()[:450], "prompt_influence": 0.5, "output_format": "mp3_44100_192"}
    if duration:
        p["duration_seconds"] = max(0.5, min(22.0, duration))
    return p


def result_url(kind: str, res: dict) -> str:
    f = res.get("audio" if kind == "sfx" else "video") or {}
    url = f.get("url") if isinstance(f, dict) else None
    if not url:
        raise UniversalMediaError("The model returned no media")
    return url


def faststart(data: bytes) -> bytes:
    """Move the MP4 index to the front so phones start playing before the whole clip downloads."""
    import subprocess, tempfile
    try:
        import imageio_ffmpeg
        exe = imageio_ffmpeg.get_ffmpeg_exe()
        with tempfile.TemporaryDirectory() as d:
            src, dst = f"{d}/in.mp4", f"{d}/out.mp4"
            open(src, "wb").write(data)
            subprocess.run([exe, "-v", "error", "-y", "-i", src, "-c", "copy", "-movflags", "+faststart", dst], check=True, timeout=60)
            return open(dst, "rb").read()
    except Exception:
        return data  # still playable, just slower to start


def download(url: str) -> bytes:
    r = requests.get(url, timeout=180)
    r.raise_for_status()
    if len(r.content) > 80 * 1024 * 1024:
        raise UniversalMediaError("Generated file is too large")
    return r.content
