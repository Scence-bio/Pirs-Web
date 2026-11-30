#!/usr/bin/env python3
"""Render Pirs logo PNGs from the RTL ؟ + gold-check brand mark."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "icons"
PURPLE = (70, 23, 143, 255)
PURPLE_DEEP = (45, 11, 102, 255)
GOLD = (255, 193, 7, 255)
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


def draw_logo(size: int, font_path: str, *, maskable: bool = False) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pad = int(size * 0.10) if maskable else 0
    inner = size - pad * 2
    ox = oy = pad

    d.rounded_rectangle((ox, oy, ox + inner, oy + inner), radius=int(inner * 0.22), fill=PURPLE)

    font = ImageFont.truetype(font_path, int(inner * 0.62))
    text = "؟"
    bbox = d.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx = ox + (inner - tw) / 2 - bbox[0]
    ty = oy + (inner - th) / 2 - bbox[1] - inner * 0.06
    d.text((tx, ty), text, font=font, fill=WHITE)

    bs = int(inner * 0.30)
    bx = ox + inner - bs - int(inner * 0.07)
    by = oy + inner - bs - int(inner * 0.07)
    d.rounded_rectangle((bx, by, bx + bs, by + bs), radius=int(bs * 0.24), fill=GOLD)
    cw = max(3, int(bs * 0.13))
    d.line(
        [
            (bx + bs * 0.22, by + bs * 0.52),
            (bx + bs * 0.43, by + bs * 0.72),
            (bx + bs * 0.80, by + bs * 0.28),
        ],
        fill=PURPLE_DEEP,
        width=cw,
        joint="curve",
    )
    return img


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

    svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="پرس">
  <rect width="512" height="512" rx="112" fill="#46178F"/>
  <text x="256" y="290" text-anchor="middle" dominant-baseline="middle"
        font-family="Tahoma, 'Segoe UI', 'Noto Sans Arabic', Arial, sans-serif"
        font-size="280" font-weight="800" fill="#FFFFFF">؟</text>
  <rect x="318" y="318" width="138" height="138" rx="34" fill="#FFC107"/>
  <path fill="none" stroke="#2D0B66" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"
        d="M348 388 l32 34 68-76"/>
</svg>
"""
    (ROOT / "public" / "favicon.svg").write_text(svg, encoding="utf-8")
    print("wrote favicon.svg")


if __name__ == "__main__":
    main()
