"""One-time generator for TapIn's 3D gift artwork -> frontend/assets/gifts/{id}.png (transparent)."""
import asyncio
import io
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from PIL import Image
import base64
from emergentintegrations.llm.chat import LlmChat, UserMessage

load_dotenv(Path(__file__).parent.parent / ".env")
OUT = Path(__file__).parent.parent.parent / "frontend/assets/gifts"
OUT.mkdir(parents=True, exist_ok=True)

STYLE = ("A single premium 3D rendered live-stream gift icon, ultra glossy and luxurious, octane render, soft studio lighting, "
         "rim light, subtle sparkles and glints, vibrant saturated colors, centered, the whole object fully visible with margin, "
         "no text, no shadow on the ground, isolated on a perfectly flat solid pure green #00FF00 chroma key background. Object: ")
GIFTS = {
    "rose": "a single velvet crimson red rose with glossy dew drops and a gold-trimmed stem",
    "heart": "a big puffy glossy pink heart balloon with a gold ribbon and tiny floating hearts",
    "fire": "a stylized blazing fire flame in orange and yellow with a glowing hot core",
    "balloons": "a bunch of five shiny metallic balloons in pink, blue, gold and purple with curly ribbons",
    "star": "a chunky shiny gold five-pointed superstar with a happy sparkle and glowing aura",
    "diamond": "a huge brilliant-cut cyan diamond gem with prismatic rainbow refraction",
    "music": "a glowing purple and cyan neon microphone with floating golden music notes",
    "rocket": "a cartoon purple and pink rocket ship blasting off with fiery exhaust",
    "trophy": "a gleaming gold champion trophy cup with jewels and a laurel wreath",
    "supercar": "a red luxury sports supercar, three-quarter front view, chrome rims, glowing headlights",
    "yacht": "a white and gold luxury mega yacht on a small splash of turquoise water",
    "galaxy": "a glowing purple ringed planet with swirling nebula and orbiting golden stars",
    "universe": "a cosmic infinity symbol made of glowing pink and violet galaxy light with stars",
    "world": "a glossy earth globe wrapped in a golden orbit ring with a tiny airplane and confetti",
}


def key_out(data: bytes) -> Image.Image:
    im = Image.open(io.BytesIO(data)).convert("RGBA")
    px = im.load()
    w, h = im.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            spill = g - max(r, b)
            if spill > 60:
                px[x, y] = (r, g, b, 0)
            elif spill > 20:  # soften edges and remove green spill
                px[x, y] = (r, max(r, b), b, int(255 * (60 - spill) / 40))
    bbox = im.getbbox()
    if bbox:
        im = im.crop(bbox)
    side = max(im.size)
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.paste(im, ((side - im.size[0]) // 2, (side - im.size[1]) // 2))
    return canvas.resize((320, 320), Image.LANCZOS)


async def make(gen, gid, desc, sem):
    async with sem:
        for attempt in range(3):
            try:
                chat = LlmChat(api_key=gen, session_id=f"gift-{gid}-{attempt}", system_message="You create premium 3D game-quality icon art.")
                chat.with_model("gemini", "gemini-3-pro-image-preview").with_params(modalities=["image", "text"])
                _, imgs = await chat.send_message_multimodal_response(UserMessage(text=STYLE + desc))
                key_out(base64.b64decode(imgs[0]["data"])).save(OUT / f"{gid}.png", optimize=True)
                print("ok", gid, flush=True)
                return
            except Exception as e:
                print("retry", gid, attempt, e, flush=True)


async def main():
    gen = os.environ["EMERGENT_LLM_KEY"]
    only = sys.argv[1:] or list(GIFTS)
    sem = asyncio.Semaphore(5)
    await asyncio.gather(*(make(gen, g, GIFTS[g], sem) for g in only))


asyncio.run(main())
