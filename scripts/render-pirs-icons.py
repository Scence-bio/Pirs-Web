#!/usr/bin/env python3
"""Render Pirs logo PNGs — Dial/timer ring + RTL ؟ (option B)."""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "icons"
PURPLE = (70, 23, 143, 255)  # #46178F
RING = (91, 42, 168, 255)  # #5B2AA8
GOLD = (255, 193, 7, 255)  # #FFC107
WHITE = (255, 255, 255, 255)

FONT_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/System/Library/Fonts/SFArabic.ttf",
    "/System/Library/Fonts/Supplemental/Tahoma.ttf",
    "/Library/Fonts/Arial Unicode.ttf",
]


def pick_font() -> str:
    for path in FONT_CANDIDATES:
        if Path(path).exists():
            return path
    raise SystemExit("No Arabic-capable font found for ؟")


def polar(cx: float, cy: float, r: float, deg: float) -> tuple[float, float]:
    # 0° = 3 o'clock, CCW — convert from clock degrees (0 = 12 o'clock, CW)
    rad = math.radians(deg - 90)
    return cx + r * math.cos(rad), cy + r * math.sin(rad)


def ring_wedge(draw: ImageDraw.ImageDraw, cx, cy, r_out, r_in, start_deg, end_deg, fill):
    """Pie-annulus wedge from start_deg→end_deg (clock degrees, clockwise)."""
    steps = max(8, int(abs(end_deg - start_deg) / 3))
    outer = [polar(cx, cy, r_out, start_deg + (end_deg - start_deg) * i / steps) for i in range(steps + 1)]
    inner = [
        polar(cx, cy, r_in, end_deg - (end_deg - start_deg) * i / steps) for i in range(steps + 1)
    ]
    draw.polygon(outer + inner, fill=fill)


def draw_logo(size: int, font_path: str, *, maskable: bool = False) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pad = int(size * 0.10) if maskable else 0
    inner = size - pad * 2
    ox = oy = pad

    d.rounded_rectangle((ox, oy, ox + inner, oy + inner), radius=int(inner * 0.22), fill=PURPLE)

    cx = ox + inner * 0.5
    cy = oy + inner * 0.46
    r_out = inner * 0.30
    stroke = max(3, int(inner * 0.095))
    r_in = r_out - stroke

    # Full dial ring
    d.ellipse([cx - r_out, cy - r_out, cx + r_out, cy + r_out], outline=RING, width=stroke)

    # Gold countdown wedge ~10–12 o'clock (300°→0° clock)
    ring_wedge(d, cx, cy, r_out + 1, r_in - 1, -55, 8, GOLD)

    # RTL ؟ — prefer font glyph, optically centered in dial
    font = ImageFont.truetype(font_path, int(inner * 0.42))
    text = "؟"
    bbox = d.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx = cx - tw / 2 - bbox[0]
    ty = cy - th / 2 - bbox[1] - inner * 0.02
    # Draw white ؟ without its own dot (we'll paint gold dial-dot)
    # Cover default dot by drawing gold circle after
    d.text((tx, ty), text, font=font, fill=WHITE)

    # Gold dial-dot covering ؟ period for brand accent
    dot_r = max(4, int(inner * 0.065))
    # Estimate ؟ dot position under glyph
    dot_cx = cx - inner * 0.01
    dot_cy = cy + inner * 0.22
    d.ellipse(
        [dot_cx - dot_r, dot_cy - dot_r, dot_cx + dot_r, dot_cy + dot_r],
        fill=GOLD,
    )
    return img


def write_svg() -> None:
    svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="پرس">
  <rect width="512" height="512" rx="112" fill="#46178F"/>
  <circle cx="256" cy="236" r="150" fill="none" stroke="#5B2AA8" stroke-width="50"/>
  <path fill="#FFC107" d="M256 86 A150 150 0 0 0 170 122
        L198 172 A100 100 0 0 1 256 136 Z"/>
  <path fill="none" stroke="#FFC107" stroke-width="50" stroke-linecap="butt"
        d="M170 122 A150 150 0 0 1 256 86"/>
  <text x="256" y="252" text-anchor="middle" dominant-baseline="middle"
        font-family="Tahoma, 'Segoe UI', 'Noto Sans Arabic', Arial, sans-serif"
        font-size="210" font-weight="800" fill="#FFFFFF">؟</text>
  <circle cx="252" cy="378" r="34" fill="#FFC107"/>
</svg>
"""
    (ROOT / "public" / "favicon.svg").write_text(svg, encoding="utf-8")
    print("wrote favicon.svg")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    font_path = pick_font()
    targets = [
        ("icon-192.png", 192, False),
        ("icon-512.png", 512, False),
        ("maskable-192.png", 192, True),
        ("maskable-512.png", 512, True),
        ("apple-touch-icon.png", 180, False),
    ]
    for name, size, maskable in targets:
        path = OUT / name
        draw_logo(size, font_path, maskable=maskable).save(path, "PNG")
        print("wrote", path)

    preview = ROOT / "public" / "brand-logo.png"
    draw_logo(1024, font_path, maskable=False).save(preview, "PNG")
    print("wrote", preview)
    write_svg()


if __name__ == "__main__":
    main()
