#!/usr/bin/env python3
"""Writes the trimmed Noto Kufi Arabic used for headings (src/assets/fonts).

The @fontsource "arabic" file (about 121 KB) also carries Arabic
presentation forms and the scripts of other languages. Kurdish, Arabic and
Persian text is typed in U+0600-06FF, so the app loads this 54 KB core
first; the full file stays behind it for the rare characters it lacks
(see FACES in src/lib/fonts.js). Every OpenType feature and the whole weight
axis are kept, so the core draws exactly what the full file draws.

Needs fontTools with Brotli (pip install fonttools brotli). Run from the
repository root after updating @fontsource-variable/noto-kufi-arabic:

    python3 scripts/subset-fonts.py
"""

from pathlib import Path

from fontTools import subset

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "node_modules/@fontsource-variable/noto-kufi-arabic/files/noto-kufi-arabic-arabic-wght-normal.woff2"
TARGET = ROOT / "src/assets/fonts/noto-kufi-arabic-core-wght.woff2"

# Keep in step with KUFI_CORE_RANGE in src/lib/fonts.js.
UNICODES = "U+0600-06FF,U+200C-200F,U+2010-2011"


def main():
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    options.notdef_outline = True
    font = subset.load_font(str(SOURCE), options)
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=subset.parse_unicodes(UNICODES))
    subsetter.subset(font)
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    subset.save_font(font, str(TARGET), options)
    print(f"{TARGET.relative_to(ROOT)}: {TARGET.stat().st_size} bytes, {len(font.getGlyphOrder())} glyphs")


if __name__ == "__main__":
    main()
