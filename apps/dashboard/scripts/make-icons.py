#!/usr/bin/env python3
"""Draws the app icons and the iPhone startup pictures from the Atrigrid mark.

    python3 apps/dashboard/scripts/make-icons.py      (needs Pillow)

The mark is the one in public/favicon.svg and src/components/BrandMark.vue, on a
32-unit grid: a brand rounded square, a faint 3x3 grid of dots, and a triangle
with a node on each corner. Change it there and here together, then run this and
commit the PNGs. The screen list must match SPLASH_SCREENS in vite.config.ts.
"""
from pathlib import Path

from PIL import Image, ImageDraw

PUBLIC = Path(__file__).resolve().parent.parent / "public"
BRAND = (10, 103, 136)  # --brand, light theme
WHITE = (255, 255, 255)
LIGHT_BG = (238, 244, 248)  # --bg, light theme
DARK_BG = (7, 22, 31)  # --bg, dark theme
SS = 4  # supersampling, for smooth edges

FAINT_DOTS = [(9, 9), (23, 9), (9, 16), (16, 16), (23, 16), (16, 23)]
NODES = [(9, 23), (16, 9), (23, 23)]

# iPhone screens: points wide, points high, pixel density.
SCREENS = [
    (440, 956, 3), (430, 932, 3), (420, 912, 3), (428, 926, 3), (414, 896, 3), (414, 896, 2),
    (414, 736, 3), (402, 874, 3), (393, 852, 3), (390, 844, 3), (375, 812, 3), (375, 667, 2),
]


def mark(size: int, *, square: bool, scale: float = 1.0) -> Image.Image:
    """The mark at `size` px. `square` fills the whole tile with the brand colour
    (for masks and iOS, which round the corners themselves); otherwise the corners
    are rounded and transparent. `scale` shrinks the drawing inside the tile."""
    px = size * SS
    img = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    if square:
        draw.rectangle([0, 0, px, px], fill=BRAND)
    else:
        draw.rounded_rectangle([0, 0, px - 1, px - 1], radius=px * 9 / 32, fill=BRAND)

    unit = px * scale / 32
    offset = px * (1 - scale) / 2

    def at(x: float, y: float) -> tuple[float, float]:
        return (offset + x * unit, offset + y * unit)

    def dot(layer: ImageDraw.ImageDraw, x: float, y: float, r: float, fill) -> None:
        cx, cy = at(x, y)
        layer.ellipse([cx - r * unit, cy - r * unit, cx + r * unit, cy + r * unit], fill=fill)

    faint = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    faint_draw = ImageDraw.Draw(faint)
    for x, y in FAINT_DOTS:
        dot(faint_draw, x, y, 1.25, (255, 255, 255, round(255 * 0.42)))
    img.alpha_composite(faint)

    corners = [at(x, y) for x, y in NODES]
    draw.line(corners + [corners[0]], fill=WHITE, width=round(2 * unit), joint="curve")
    for x, y in NODES:
        dot(draw, x, y, 2.9, WHITE)
    return img.resize((size, size), Image.LANCZOS)


def save(img: Image.Image, path: Path, *, opaque: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if opaque:
        flat = Image.new("RGB", img.size, BRAND)
        flat.paste(img, mask=img.split()[3])
        img = flat
    img.save(path, optimize=True)
    print(f"{path.relative_to(PUBLIC)}  {path.stat().st_size / 1024:.1f} kB")


def splash(width: int, height: int, ratio: int, background) -> Image.Image:
    canvas = Image.new("RGB", (width * ratio, height * ratio), background)
    tile = mark(round(width * ratio * 0.24), square=False)
    canvas.paste(tile, ((canvas.width - tile.width) // 2, (canvas.height - tile.height) // 2), tile)
    return canvas


def main() -> None:
    save(mark(192, square=False), PUBLIC / "icons/icon-192.png")
    save(mark(512, square=False), PUBLIC / "icons/icon-512.png")
    # Maskable: launchers cut any shape out of it, so the drawing stays inside the middle.
    save(mark(512, square=True, scale=0.68), PUBLIC / "icons/icon-maskable-512.png", opaque=True)
    # iOS rounds the corners itself and shows transparency as black.
    save(mark(180, square=True, scale=0.86), PUBLIC / "apple-touch-icon.png", opaque=True)
    for width, height, ratio in SCREENS:
        for name, background in (("", LIGHT_BG), ("-dark", DARK_BG)):
            path = PUBLIC / f"splash/{width}x{height}@{ratio}{name}.png"
            path.parent.mkdir(parents=True, exist_ok=True)
            # Two flat colours and a small mark: a palette keeps each file to a few kB.
            splash(width, height, ratio, background).quantize(64).save(path, optimize=True)
    files = list((PUBLIC / "splash").glob("*.png"))
    print(f"splash/  {len(files)} files, {sum(p.stat().st_size for p in files) / 1024:.0f} kB")


if __name__ == "__main__":
    main()
