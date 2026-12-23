"""Builds the VlBΞ liquid-gold glass logo assets from the original graffiti lettering.

The lettering is traced from the original icon (assets/brand/original-icon.png), so the shape,
typography, drips and proportions are preserved exactly. Materials are SVG lighting
(specular bevel, Fresnel-style rim light, internal reflections) rendered with headless Chromium.

Run:  python scripts/brand/build_logo.py   (needs: pip install potracer pillow numpy playwright; playwright install chromium)
"""
import asyncio
import pathlib

import numpy as np
import potrace
from PIL import Image, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / "assets" / "brand"
IMG = ROOT / "assets" / "images"
OUT.mkdir(parents=True, exist_ok=True)

# Trace the red lettering of the original icon so the shape, drips and proportions stay exactly the same.
SRC = OUT / "original-icon.png"
SCALE = 3
_im = np.array(Image.open(SRC).convert("RGB")).astype(float)
_red = np.clip(((_im[..., 0] - np.maximum(_im[..., 1], _im[..., 2])) - 50) / 60, 0, 1)
_ys, _xs = np.where(_red > 0.5)
_x0, _x1, _y0, _y1 = _xs.min() - 4, _xs.max() + 5, _ys.min() - 4, _ys.max() + 5
_crop = Image.fromarray((_red[_y0:_y1, _x0:_x1] * 255).astype("uint8"))
_big = _crop.resize((_crop.width * SCALE, _crop.height * SCALE), Image.LANCZOS).filter(ImageFilter.GaussianBlur(2.2))
_bm = potrace.Bitmap(np.array(_big) < 128)  # potracer fills the False pixels
_parts = []
for c in _bm.trace(turdsize=30, alphamax=1.1, opticurve=True, opttolerance=0.3):
    sp = c.start_point
    d = [f"M{sp.x:.1f},{sp.y:.1f}"]
    for g in c.segments:
        if g.is_corner:
            d.append(f"L{g.c.x:.1f},{g.c.y:.1f} L{g.end_point.x:.1f},{g.end_point.y:.1f}")
        else:
            d.append(f"C{g.c1.x:.1f},{g.c1.y:.1f} {g.c2.x:.1f},{g.c2.y:.1f} {g.end_point.x:.1f},{g.end_point.y:.1f}")
    _parts.append(" ".join(d) + " Z")
D = " ".join(_parts)
W, H = float(_big.width), float(_big.height)
upm = H * 1.25  # size unit for effects (≈ letter height)
top, cap = 0.0, H
PAD = upm * 0.14
VB = f"{-PAD:.0f} {-PAD:.0f} {W + 2 * PAD:.0f} {H + 2 * PAD + upm * 0.06:.0f}"
VBW, VBH = W + 2 * PAD, H + 2 * PAD + upm * 0.06
DEPTH = 10  # extrusion layers for 3D thickness


def logo_svg(mode: str = "dark", flat: bool = False, filters: bool = True) -> str:
    if flat:  # alpha mask: solid shape only
        return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{VB}"><path fill-rule="evenodd" d="{D}" fill="#fff"/></svg>'
    light = mode == "light"
    glow = "" if light else '<path fill-rule="evenodd" d="{D}" fill="#F5C24A" opacity="0.55" filter="url(#glow)"/>'.format(D=D)
    shadow = f'<path fill-rule="evenodd" d="{D}" fill="#6B4A16" opacity="0.35" filter="url(#soft)" transform="translate(0 {upm * 0.05:.0f})"/>' if light else ""
    ext = "".join(f'<path fill-rule="evenodd" d="{D}" fill="url(#side)" transform="translate({i * 1.4:.1f} {i * 2.6:.1f})"/>' for i in range(DEPTH, 0, -1))
    fx = 'filter="url(#bevel)"' if filters else ""
    gt = "translate(0 0.22)" if light else ""  # light mode: deeper champagne gold so it reads on white
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="{VB}" width="{VBW:.0f}" height="{VBH:.0f}">
<defs>
  <linearGradient id="gold" x1="0" y1="0" x2="0.35" y2="1" gradientTransform="{gt}">
    <stop offset="0" stop-color="#FFE9A8"/><stop offset="0.14" stop-color="#F2BE3C"/><stop offset="0.34" stop-color="#C98410"/>
    <stop offset="0.5" stop-color="#7E4A06"/><stop offset="0.64" stop-color="#D99A1E"/><stop offset="0.8" stop-color="#F8D46E"/><stop offset="1" stop-color="#6A3C05"/>
  </linearGradient>
  <linearGradient id="side" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7A4E10"/><stop offset="1" stop-color="#3B2406"/></linearGradient>
  <linearGradient id="iri" x1="0" y1="0" x2="1" y2="0.3">
    <stop offset="0" stop-color="#F7E7CE" stop-opacity="0"/><stop offset="0.2" stop-color="#E8A598" stop-opacity="0.26"/>
    <stop offset="0.4" stop-color="#E5E4E2" stop-opacity="0.18"/><stop offset="0.58" stop-color="#A78BFA" stop-opacity="0.24"/>
    <stop offset="0.76" stop-color="#60A5FA" stop-opacity="0.24"/><stop offset="1" stop-color="#F7E7CE" stop-opacity="0"/>
  </linearGradient>
  <linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#fff" stop-opacity="0.85"/><stop offset="0.38" stop-color="#fff" stop-opacity="0.12"/><stop offset="0.5" stop-color="#fff" stop-opacity="0"/>
  </linearGradient>
  <radialGradient id="core" cx="0.5" cy="0.62" r="0.6"><stop offset="0" stop-color="#FFD978" stop-opacity="0.28"/><stop offset="1" stop-color="#FFE7A3" stop-opacity="0"/></radialGradient>
  <clipPath id="shape"><path clip-rule="evenodd" fill-rule="evenodd" d="{D}"/></clipPath>
  <filter id="bevel" x="-5%" y="-5%" width="110%" height="110%">
    <feGaussianBlur in="SourceAlpha" stdDeviation="{upm * 0.022:.1f}" result="b"/>
    <feSpecularLighting in="b" surfaceScale="{upm * 0.012:.1f}" specularConstant="1.1" specularExponent="38" lighting-color="#FFF6DA" result="spec">
      <fePointLight x="{W * 0.3:.0f}" y="{top - upm * 1.2:.0f}" z="{upm * 1.6:.0f}"/>
    </feSpecularLighting>
    <feComposite in="spec" in2="SourceAlpha" operator="in" result="specIn"/>
    <feDiffuseLighting in="b" surfaceScale="{upm * 0.01:.1f}" diffuseConstant="1.05" lighting-color="#FFFFFF" result="dif">
      <feDistantLight azimuth="235" elevation="52"/>
    </feDiffuseLighting>
    <feComposite in="dif" in2="SourceAlpha" operator="in" result="difIn"/>
    <feBlend in="SourceGraphic" in2="difIn" mode="multiply" result="shaded"/>
    <feComposite in="shaded" in2="specIn" operator="arithmetic" k1="0" k2="1" k3="0.55" k4="0"/>
  </filter>
  <filter id="glow" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="{upm * 0.07:.0f}"/></filter>
  <filter id="soft" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="{upm * 0.04:.0f}"/></filter>
</defs>
{glow}{shadow}
<g>{ext}</g>
<path fill-rule="evenodd" d="{D}" fill="url(#gold)" {fx}/>
<g clip-path="url(#shape)">
  <rect x="{-PAD:.0f}" y="{top - PAD:.0f}" width="{VBW:.0f}" height="{VBH:.0f}" fill="url(#core)"/>
  <rect x="{-PAD:.0f}" y="{top - PAD:.0f}" width="{VBW:.0f}" height="{VBH:.0f}" fill="url(#iri)" opacity="{0.45 if light else 1}" style="mix-blend-mode:{'multiply' if light else 'screen'}"/>
  <rect x="{-PAD:.0f}" y="{top - PAD:.0f}" width="{VBW:.0f}" height="{cap * 0.62:.0f}" fill="url(#gloss)" opacity="{0.3 if light else 0.42}"/>
</g>
<path fill-rule="evenodd" d="{D}" fill="none" stroke="#FFF8E6" stroke-opacity="0.75" stroke-width="{upm * 0.008:.1f}"/>
<path fill-rule="evenodd" d="{D}" fill="none" stroke="#5A3A08" stroke-opacity="0.35" stroke-width="{upm * 0.004:.1f}" transform="translate(0 {upm * 0.01:.1f})"/>
</svg>'''


def page(body: str, w: int, h: int, bg: str = "transparent") -> str:
    return f'<html><body style="margin:0;width:{w}px;height:{h}px;background:{bg};display:flex;align-items:center;justify-content:center;overflow:hidden">{body}</body></html>'


OBSIDIAN = "radial-gradient(circle at 50% 46%, #2A1E0A 0%, #120D06 38%, #050505 72%, #000 100%)"


def framed(svg: str, frac: float, w: int, h: int) -> str:
    s = svg.replace("<svg ", "<svg style='width:100%;height:auto' ", 1)
    return f'<div style="width:{w * frac:.0f}px;display:flex">{s}</div>'


async def main():
    from playwright.async_api import async_playwright
    dark, light, mask = logo_svg("dark"), logo_svg("light"), logo_svg(flat=True)
    (OUT / "vibe-mark.svg").write_text(dark)          # scalable brand mark (dark backgrounds)
    (OUT / "vibe-mark-light.svg").write_text(light)   # scalable brand mark (light backgrounds)
    (OUT / "vibe-mark-flat.svg").write_text(mask)     # one-colour mask
    lw, lh = 2048, int(2048 * VBH / VBW)
    jobs = [
        (OUT / "logo-dark.png", page(framed(dark, 1, lw, lh), lw, lh), lw, lh),
        (OUT / "logo-light.png", page(framed(light, 1, lw, lh), lw, lh), lw, lh),
        (OUT / "logo-mask.png", page(framed(mask, 1, lw, lh), lw, lh), lw, lh),
        (OUT / "logo-static.png", page(framed(logo_svg("dark", filters=False), 1, 1024, int(1024 * VBH / VBW)), 1024, int(1024 * VBH / VBW)), 1024, int(1024 * VBH / VBW)),
        (IMG / "icon.png", page(framed(dark, 0.8, 1024, 1024), 1024, 1024, OBSIDIAN), 1024, 1024),
        (IMG / "adaptive-icon.png", page(framed(dark, 0.6, 1024, 1024), 1024, 1024), 1024, 1024),
        (IMG / "splash-image.png", page(framed(dark, 0.9, 1024, 1024), 1024, 1024), 1024, 1024),
        (IMG / "favicon.png", page(framed(dark, 0.9, 196, 196), 196, 196, OBSIDIAN), 196, 196),
        (IMG / "app-image.png", page(framed(dark, 0.8, 1024, 1024), 1024, 1024, OBSIDIAN), 1024, 1024),
    ]
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for path, html, w, h in jobs:
            pg = await b.new_page(viewport={"width": w, "height": h})
            await pg.set_content(html)
            await pg.screenshot(path=str(path), omit_background=True)
            await pg.close()
            print("wrote", path.relative_to(ROOT), w, h)
        await b.close()
    # lighter 1024-wide copies used inside the app
    (OUT / "app").mkdir(exist_ok=True)
    for n in ("logo-dark", "logo-light", "logo-mask"):
        im = Image.open(OUT / f"{n}.png")
        im.resize((1024, round(1024 * im.height / im.width)), Image.LANCZOS).save(OUT / "app" / f"{n}.png", optimize=True)
    print("aspect", round(VBW / VBH, 4))


asyncio.run(main())
