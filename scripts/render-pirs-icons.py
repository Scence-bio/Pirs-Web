#!/usr/bin/env python3
"""Render the Pirs brand files: public/favicon.svg and the PNG app icons.

The mark is the bolt ؟ in amber on plum. Chrome draws the SVG once at 1024 px
and Pillow scales it to each icon size, so every PNG matches favicon.svg.
The "any" icons keep the rounded square. The maskable and Apple icons fill the
whole square, because the system applies its own mask, and the maskable mark
stays inside the safe zone.

Needs Google Chrome; set CHROME to its binary when it is not in the macOS default place.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
OUT = PUBLIC / "icons"
CHROME = os.environ.get("CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")

PLUM = "#2A0E25"
AMBER = "#FBBF24"
RENDER_PX = 1024


def icon_svg(*, rounded: bool, scale: float) -> str:
    """The mark on a 100 x 100 grid; (49, 50.7) is its centre."""
    corner = ' rx="22"' if rounded else ""
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="پرس">
  <rect width="100" height="100"{corner} fill="{PLUM}"/>
  <g transform="translate(50 50) scale({scale}) translate(-49 -50.7)" fill="none" stroke="{AMBER}" stroke-linecap="round">
    <path d="M64 30 A15 15 0 0 0 34 30 C34 38 49 39 51 46" stroke-width="11"/>
    <path d="M51 46 L45 59 L55 59 L47 73" stroke-width="8.5" stroke-linejoin="miter"/>
    <circle cx="47" cy="86" r="6.5" fill="{AMBER}" stroke="none"/>
  </g>
</svg>
"""


def render(svg_text: str, work: Path, name: str) -> Image.Image:
    src = work / f"{name}.svg"
    png = work / f"{name}.png"
    src.write_text(svg_text, encoding="utf-8")
    subprocess.run(
        [
            CHROME,
            "--headless=new",
            "--disable-gpu",
            "--hide-scrollbars",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--disable-background-networking",
            "--disable-component-update",
            "--mute-audio",
            f"--user-data-dir={work / 'chrome'}",
            "--default-background-color=00000000",
            f"--window-size={RENDER_PX},{RENDER_PX}",
            f"--screenshot={png}",
            src.as_uri(),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        timeout=120,
    )
    with Image.open(png) as im:
        return im.convert("RGBA")


def main() -> None:
    favicon = icon_svg(rounded=True, scale=0.86)
    (PUBLIC / "favicon.svg").write_text(favicon, encoding="utf-8")
    print("wrote", PUBLIC / "favicon.svg")

    OUT.mkdir(parents=True, exist_ok=True)
    # The throwaway Chrome profile lives in the temp folder and is removed afterwards.
    work = Path(tempfile.mkdtemp(prefix="pirs-icons-"))
    try:
        rounded = render(favicon, work, "rounded")
        full = render(icon_svg(rounded=False, scale=0.86), work, "full")
        maskable = render(icon_svg(rounded=False, scale=0.72), work, "maskable")
    finally:
        shutil.rmtree(work, ignore_errors=True)

    targets = [
        (rounded, 192, OUT / "icon-192.png"),
        (rounded, 512, OUT / "icon-512.png"),
        (maskable, 192, OUT / "maskable-192.png"),
        (maskable, 512, OUT / "maskable-512.png"),
        (full.convert("RGB"), 180, OUT / "apple-touch-icon.png"),
        (rounded, 1024, PUBLIC / "brand-logo.png"),
    ]
    for image, size, path in targets:
        image.resize((size, size), Image.LANCZOS).save(path, "PNG", optimize=True)
        print("wrote", path)


if __name__ == "__main__":
    main()
