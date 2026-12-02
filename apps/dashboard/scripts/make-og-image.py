#!/usr/bin/env python3
"""Draws public/og.png, the picture shown when a link to the site is shared
(WhatsApp, Facebook, X, Slack, LinkedIn …).

    python3 apps/dashboard/scripts/make-og-image.py   (needs Pillow with raqm, fonttools, brotli)

1200 x 630, the size every one of them crops well. Text is set in Readex Pro, the
site's own face, read from node_modules. Commit the PNG after running this.
"""
import importlib.util
import io
from pathlib import Path

from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
FONTS = ROOT / "node_modules/@fontsource-variable/readex-pro/files"

# The mark is drawn by make-icons.py; reuse it rather than drawing it twice.
_spec = importlib.util.spec_from_file_location("make_icons", HERE / "make-icons.py")
icons = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(icons)

W, H = 1200, 630
BG = (238, 244, 248)  # --bg
INK = (12, 34, 49)  # --ink
INK_2 = (61, 85, 102)  # --ink-2
BRAND = icons.BRAND
DOT = (10, 103, 136, 40)


def font(script: str, size: int, weight: int) -> ImageFont.FreeTypeFont:
    """Readex Pro at `weight`, from the woff2 the site ships."""
    ttf = TTFont(FONTS / f"readex-pro-{script}-wght-normal.woff2")
    ttf.flavor = None
    buf = io.BytesIO()
    ttf.save(buf)
    buf.seek(0)
    face = ImageFont.truetype(buf, size, layout_engine=ImageFont.Layout.RAQM)
    face.set_variation_by_axes([weight])
    return face


def main() -> None:
    img = Image.new("RGBA", (W, H), BG + (255,))

    # The grid: a faint field of dots on the right, a few joined into a network.
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    step = 42
    for gx in range(0, 12):
        for gy in range(0, 16):
            x, y = 720 + gx * step, 21 + gy * step
            draw.ellipse([x - 3, y - 3, x + 3, y + 3], fill=DOT)
    nodes = [(846, 147), (1014, 105), (972, 315), (1140, 273), (888, 483), (1098, 525)]
    edges = [(0, 1), (0, 2), (1, 2), (1, 3), (2, 3), (2, 4), (3, 5), (4, 5)]
    for a, b in edges:
        draw.line([nodes[a], nodes[b]], fill=BRAND + (90,), width=4)
    for x, y in nodes:
        draw.ellipse([x - 13, y - 13, x + 13, y + 13], fill=BG + (255,))
        draw.ellipse([x - 9, y - 9, x + 9, y + 9], fill=BRAND + (255,))
    img.alpha_composite(layer)

    # The words, on the left.
    left = 84
    tile = icons.mark(112, square=False)
    img.alpha_composite(tile.resize((112, 112), Image.LANCZOS), (left, 96))

    text = ImageDraw.Draw(img)
    text.text((left - 4, 238), "Atrigrid", font=font("latin", 104, 600), fill=INK)
    text.text(
        (left, 374), "An open sensing grid for Tripoli", font=font("latin", 40, 400), fill=INK_2
    )
    text.text(
        (left, 432),
        "شبكة استشعار مفتوحة لطرابلس",
        font=font("arabic", 40, 400),
        fill=INK_2,
        direction="rtl",
        language="ar",
    )
    text.text(
        (left, 528), "Live air quality · Water and power next", font=font("latin", 28, 500), fill=BRAND
    )

    out = ROOT / "public/og.png"
    img.convert("RGB").save(out, optimize=True)
    print(f"{out.relative_to(ROOT)}: {out.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
