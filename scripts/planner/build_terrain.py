#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy>=2", "pillow>=11", "rasterio>=1.4", "requests>=2.32"]
# ///
"""
Builds the gateway planner's terrain pack: ground heights and building heights
for one area, in the single file the dashboard and the command-line tool read.

    uv run scripts/planner/build_terrain.py --cache ~/.cache/atrigrid-terrain

Sources (downloaded into --cache on the first run, about 3 GB):
  - Ground: Copernicus DEM GLO-30, 30 m. A surface model: it includes part of
    the height of buildings, which step 3 below takes back out.
  - Buildings: GlobalBuildingAtlas, outlines and one height per building.
    The heights are CC BY-NC 4.0 (non-commercial); the outlines are ODbL.
    Its heights run far too low for tall buildings in Tripoli (a 25 m block
    comes out near 8 m), so two more sources correct them:
  - GHSL GHS-BUILT-H R2023A: the average building height of every 100 m
    square (CC BY 4.0). Buildings in a square are scaled up until their
    average matches it.
  - OpenStreetMap, fetched fresh on each run unless cached (ODbL):
      * where a building carries a height or a number of floors, that wins;
      * buildings the atlas does not have are added. The atlas is some years
        old and misses buildings. An added
        building takes its tagged height, else the typical height of the
        buildings around it.
    A building missing from both can be drawn on openstreetmap.org; it shows
    up here on the next run (delete osm-buildings.json from --cache first).

Steps:
  1. Cut the ground grid for the area out of the DEM tile.
  2. Correct the building heights, then draw every building into a grid of
     4 m cells, valued with its height.
  3. Estimate bare ground: the DEM saw roofs over the built share of each 30 m
     cell, so take (built share x mean building height) off it, but never go
     below the lowest point the DEM saw within 60 m.
  4. Write the pack, and the building outlines the map draws in 3D.

Format of the pack: see apps/dashboard/src/lib/planner/terrain.ts.
"""

from __future__ import annotations

import argparse
import datetime
import gzip
import json
import math
import re
import struct
import sys
import time
import zipfile
from pathlib import Path

import numpy as np
import rasterio
import requests
from PIL import Image, ImageDraw
from rasterio.windows import from_bounds

DEM_URL = (
    "https://copernicus-dem-30m.s3.amazonaws.com/"
    "Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM/"
    "Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM.tif"
)
GBA = "https://huggingface.co/datasets/zhu-xlab"
GBA_TILE = "africa/e035_n35_e040_n30"
GBA_FILES = {
    "heights.json": f"{GBA}/GBA.LoD1/resolve/main/LoD1/{GBA_TILE}.json",
    "outlines-odbl.geojson": f"{GBA}/GBA.ODbLPolygon/resolve/main/{GBA_TILE}.geojson",
    "outlines-other.geojson": f"{GBA}/GBA.LoD1/resolve/main/Polygon/{GBA_TILE}.geojson",
}

GHSL_URL = (
    "https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GHSL/GHS_BUILT_H_GLOBE_R2023A/"
    "GHS_BUILT_H_ANBH_E2018_GLOBE_R2023A_54009_100/V1-0/tiles/"
    "GHS_BUILT_H_ANBH_E2018_GLOBE_R2023A_54009_100_V1_0_{tile}.zip"
)
OVERPASS = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
)
OVERLAP_PRESENT = 0.2  # an OpenStreetMap building this much covered by the atlas is already there
MIN_ADDED_M2 = 12.0  # smaller outlines are sheds and kiosks
NEAR_M = 150.0  # "the buildings around it", for the height of an added building
FALLBACK_FLOORS = 2  # an added building with no tag and no neighbours
FLOOR_M = 3.2  # one storey, for buildings tagged with floors only
MAX_SCALE = 4.0  # never stretch a building's height by more than this

EARTH_R = 6378137.0
GROUND_SCALE = 0.1  # stored in decimetres
BUILDING_SCALE = 0.5  # stored in half metres, so at most 127.5 m
MAGIC = b"AGTP1\n"


def fetch(url: str, dest: Path) -> Path:
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    print(f"  downloading {dest.name} ...", flush=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    with requests.get(url, stream=True, timeout=120) as r:
        r.raise_for_status()
        with open(tmp, "wb") as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)
    tmp.rename(dest)
    return dest


def mercator_x(lon: float) -> float:
    return math.radians(lon) * EARTH_R


def mercator_y(lat: float) -> float:
    return math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * EARTH_R


def lonlat(x: float, y: float) -> tuple[float, float]:
    return math.degrees(x / EARTH_R), math.degrees(2 * math.atan(math.exp(y / EARTH_R)) - math.pi / 2)


def read_buildings(cache: Path, bbox: tuple[float, float, float, float]) -> list[dict]:
    """Buildings inside the area: rings in lon/lat and a height in metres."""
    south, west, north, east = bbox
    x0, x1 = mercator_x(west) - 300, mercator_x(east) + 300
    y0, y1 = mercator_y(south) - 300, mercator_y(north) + 300
    print("  reading building heights ...", flush=True)
    heights = json.load(open(cache / "heights.json"))
    first_point = re.compile(r'"coordinates": \[ \[ (?:\[ )?\[ ([\d.\-]+), ([\d.\-]+)')
    out = []
    for name in ("outlines-odbl.geojson", "outlines-other.geojson"):
        print(f"  scanning {name} ...", flush=True)
        with open(cache / name) as f:
            for line in f:
                m = first_point.search(line)
                if not m:
                    continue
                x, y = float(m.group(1)), float(m.group(2))
                if not (x0 <= x <= x1 and y0 <= y <= y1):
                    continue
                feature = json.loads(line.rstrip().rstrip(","))
                p = feature["properties"]
                h = heights.get(p["source"] + p["id"] + p["region"])
                if h is None:
                    continue
                g = feature["geometry"]
                polygons = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
                out.append(
                    {
                        "source": p["source"],
                        "height": float(h["height"]),
                        "polygons": [[[lonlat(*pt) for pt in ring] for ring in poly] for poly in polygons],
                    }
                )
    return out


def ring_area_m2(ring: list[tuple[float, float]], m_lon: float, m_lat: float) -> float:
    a = 0.0
    for (x0, y0), (x1, y1) in zip(ring, ring[1:]):
        a += x0 * m_lon * y1 * m_lat - x1 * m_lon * y0 * m_lat
    return abs(a) / 2


def centroid(ring: list[tuple[float, float]]) -> tuple[float, float]:
    return sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)


def inside(pt: tuple[float, float], ring: list[tuple[float, float]]) -> bool:
    x, y = pt
    hit = False
    for (x0, y0), (x1, y1) in zip(ring, ring[1:]):
        if (y0 > y) != (y1 > y) and x < (x1 - x0) * (y - y0) / (y1 - y0) + x0:
            hit = not hit
    return hit


def scale_to_area_average(buildings: list[dict], ghsl_tif: Path, m_lon: float, m_lat: float) -> None:
    """Scales heights so each 100 m square's average matches GHSL's. Never scales down."""
    from rasterio.warp import transform

    with rasterio.open(ghsl_tif) as ds:
        cs = [centroid(b["polygons"][0][0]) for b in buildings]
        xs, ys = transform("EPSG:4326", ds.crs, [c[0] for c in cs], [c[1] for c in cs])
        band = ds.read(1)
        cells: dict[tuple[int, int], list[dict]] = {}
        for b, x, y in zip(buildings, xs, ys):
            r, c = ds.index(x, y)
            b["area"] = sum(ring_area_m2(poly[0], m_lon, m_lat) for poly in b["polygons"])
            b["raw"] = b["height"]
            if 0 <= r < ds.height and 0 <= c < ds.width and band[r, c] > 0:
                cells.setdefault((r, c), []).append(b)
        scaled = 0
        for (r, c), group in cells.items():
            area = sum(b["area"] for b in group)
            if area <= 0:
                continue
            mean = sum(b["height"] * b["area"] for b in group) / area
            factor = min(MAX_SCALE, float(band[r, c]) / max(mean, 0.5))
            if factor > 1:
                for b in group:
                    b["height"] *= factor
                scaled += len(group)
    print(f"  {scaled} buildings scaled up to their 100 m square's average height")


def tagged_metres(tags: dict) -> float | None:
    """Height from OpenStreetMap tags: a height in metres, else floors."""
    try:
        if "height" in tags:
            metres = float(tags["height"].lower().replace("m", "").strip())
        else:
            metres = float(tags["building:levels"]) * FLOOR_M
    except (KeyError, ValueError):
        return None
    return metres if 2 <= metres <= 200 else None


def osm_buildings(cache: Path, bbox: tuple[float, float, float, float]) -> list[dict]:
    """Every building OpenStreetMap has in the area: outline rings and a tagged height or None."""
    dest = cache / "osm-buildings.json"
    if not dest.exists():
        south, west, north, east = bbox
        box = f"{south},{west},{north},{east}"
        query = (
            f'[out:json][timeout:150];(way["building"]({box});'
            f'relation["building"]["type"="multipolygon"]({box}););out geom tags;'
        )
        wait, error = 10.0, None
        for attempt in range(6):
            for url in OVERPASS:
                try:
                    r = requests.post(url, data={"data": query}, timeout=200,
                                      headers={"User-Agent": "atrigrid-terrain-build/1.0"})
                    r.raise_for_status()
                    dest.write_text(json.dumps(r.json()["elements"]))
                    break
                except Exception as e:  # noqa: BLE001 - try the next server
                    error = e
            if dest.exists():
                break
            print(f"  OpenStreetMap servers busy, waiting {wait:.0f} s ...", flush=True)
            time.sleep(wait)
            wait *= 2
        else:
            # The pack is still worth building without it.
            print(f"  OpenStreetMap not fetched ({error}); continuing without it")
            return []
    out = []
    for e in json.loads(dest.read_text()):
        if e["type"] == "way":
            lines = [e.get("geometry") or []]
        else:
            lines = [m.get("geometry") or [] for m in e.get("members", []) if m.get("role") != "inner"]
        rings = [[(pt["lon"], pt["lat"]) for pt in line] for line in lines]
        # Only closed outlines; a relation's outline split over several ways is skipped.
        rings = [ring for ring in rings if len(ring) >= 4 and ring[0] == ring[-1]]
        if rings:
            out.append({"rings": rings, "metres": tagged_metres(e.get("tags", {}))})
    return out


def add_missing(buildings: list[dict], osm: list[dict], bbox: tuple[float, float, float, float],
                m_lon: float, m_lat: float) -> dict:
    """Adds the OpenStreetMap buildings the atlas lacks. Returns the counts."""
    south, west, north, east = bbox
    cell = 2.0
    cols, rows = round((east - west) * m_lon / cell), round((north - south) * m_lat / cell)

    def to_px(pt: tuple[float, float]) -> tuple[float, float]:
        return (pt[0] - west) * m_lon / cell, (north - pt[1]) * m_lat / cell

    image = Image.new("1", (cols, rows), 0)
    draw = ImageDraw.Draw(image)
    for b in buildings:
        for poly in b["polygons"]:
            draw.polygon([to_px(p) for p in poly[0]], fill=1)
    have = np.asarray(image, dtype=bool)

    # Heights of the atlas buildings, by 150 m square, for "the buildings around it".
    near: dict[tuple[int, int], list[float]] = {}
    for b in buildings:
        x, y = centroid(b["polygons"][0][0])
        near.setdefault((int(x * m_lon // NEAR_M), int(y * m_lat // NEAR_M)), []).append(b["height"])

    stats = {"osm": 0, "present": 0, "small": 0, "added": 0, "tagged": 0, "from_neighbours": 0,
             "fallback": 0, "area": 0.0}
    added = []
    for o in osm:
        for ring in o["rings"]:
            x, y = centroid(ring)
            if not (west <= x <= east and south <= y <= north):
                continue
            stats["osm"] += 1
            area = ring_area_m2(ring, m_lon, m_lat)
            pts = [to_px(p) for p in ring]
            x0, y0 = max(0, math.floor(min(p[0] for p in pts))), max(0, math.floor(min(p[1] for p in pts)))
            x1, y1 = min(cols, math.ceil(max(p[0] for p in pts)) + 1), min(rows, math.ceil(max(p[1] for p in pts)) + 1)
            if x1 <= x0 or y1 <= y0:
                continue
            small = Image.new("1", (x1 - x0, y1 - y0), 0)
            ImageDraw.Draw(small).polygon([(px - x0, py - y0) for px, py in pts], fill=1)
            mask = np.asarray(small, dtype=bool)
            if mask.sum() and (mask & have[y0:y1, x0:x1]).sum() / mask.sum() >= OVERLAP_PRESENT:
                stats["present"] += 1
                continue
            if area < MIN_ADDED_M2 or not mask.sum():
                stats["small"] += 1
                continue
            if o["metres"] is not None:
                height, how = o["metres"], "tagged"
            else:
                kx, ky = int(x * m_lon // NEAR_M), int(y * m_lat // NEAR_M)
                around = [h for dx in (-1, 0, 1) for dy in (-1, 0, 1) for h in near.get((kx + dx, ky + dy), [])]
                if len(around) >= 3:
                    height, how = float(np.median(around)), "from_neighbours"
                else:
                    height, how = FALLBACK_FLOORS * FLOOR_M, "fallback"
            stats[how] += 1
            stats["added"] += 1
            stats["area"] += area
            added.append({"source": "osm-added", "height": height, "raw": height, "area": area,
                          "polygons": [[ring]]})
    buildings.extend(added)
    print(f"  OpenStreetMap has {stats['osm']} buildings here: {stats['present']} already in the atlas, "
          f"{stats['small']} too small to count, {stats['added']} added "
          f"({stats['tagged']} with a tagged height, {stats['from_neighbours']} with the height typical "
          f"around them, {stats['fallback']} at {FALLBACK_FLOORS} floors), {stats['area'] / 1e4:.1f} ha of roofs")
    return stats


def osm_tagged(osm: list[dict]) -> list[tuple[float, float, float]]:
    """Buildings OpenStreetMap gives a height or floor count for: lon, lat, metres."""
    return [(*centroid(o["rings"][0]), o["metres"]) for o in osm if o["metres"] is not None]


def apply_osm(buildings: list[dict], tagged: list[tuple[float, float, float]]) -> None:
    boxes = []
    for b in buildings:
        ring = b["polygons"][0][0]
        boxes.append((min(p[0] for p in ring), min(p[1] for p in ring),
                      max(p[0] for p in ring), max(p[1] for p in ring)))
    raw_err, fixed_err, hits = [], [], 0
    for lon, lat, metres in tagged:
        for b, (x0, y0, x1, y1) in zip(buildings, boxes):
            if x0 <= lon <= x1 and y0 <= lat <= y1 and inside((lon, lat), b["polygons"][0][0]):
                raw_err.append(b.get("raw", b["height"]) - metres)
                fixed_err.append(b["height"] - metres)
                b["height"] = metres
                hits += 1
                break
    if hits:
        med = lambda v: float(np.median(v))  # noqa: E731
        print(f"  {hits} buildings take their height from OpenStreetMap. Against those, the "
              f"atlas alone was {med(raw_err):+.1f} m off (median); after scaling, {med(fixed_err):+.1f} m")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cache", type=Path, required=True, help="folder for the downloaded source files")
    ap.add_argument("--out", type=Path, default=Path("apps/dashboard/public/planner-data"))
    ap.add_argument("--name", default="tripoli")
    ap.add_argument("--bbox", default="34.37,35.78,34.48,35.92", help="south,west,north,east")
    ap.add_argument("--ghsl-tile", default="R5_C22", help="GHSL tile that covers the area")
    ap.add_argument("--cell", type=float, default=4.0, help="size of a building cell, metres")
    ap.add_argument("--min-height", type=float, default=2.5,
                    help="buildings the source rates lower than this are raised to it, metres")
    args = ap.parse_args()

    south, west, north, east = (float(v) for v in args.bbox.split(","))
    args.cache.mkdir(parents=True, exist_ok=True)
    args.out.mkdir(parents=True, exist_ok=True)

    print("1. sources")
    dem_path = fetch(DEM_URL.format(lat=math.floor(south), lon=math.floor(west)), args.cache / "dem.tif")
    for name, url in GBA_FILES.items():
        fetch(url, args.cache / name)
    ghsl_zip = fetch(GHSL_URL.format(tile=args.ghsl_tile), args.cache / f"ghsl-{args.ghsl_tile}.zip")
    ghsl_tif = args.cache / f"ghsl-{args.ghsl_tile}.tif"
    if not ghsl_tif.exists():
        with zipfile.ZipFile(ghsl_zip) as z:
            ghsl_tif.write_bytes(z.read(next(n for n in z.namelist() if n.endswith(".tif"))))

    print("2. ground")
    with rasterio.open(dem_path) as dem:
        window = from_bounds(west, south, east, north, dem.transform).round_offsets().round_lengths()
        surface = dem.read(1, window=window).astype(np.float32)
        t = dem.window_transform(window)
    g_rows, g_cols = surface.shape
    # The DEM's values sit at pixel centres. Shift the box by half a pixel so the
    # grid's outer rows and columns lie exactly on the box edge, as the pack says.
    px, py = t.a, -t.e
    g_west, g_north = t.c + px / 2, t.f - py / 2
    g_east, g_south = g_west + px * (g_cols - 1), g_north - py * (g_rows - 1)
    print(f"  {g_rows} x {g_cols} points, {surface.min():.0f} to {surface.max():.0f} m")

    print("3. buildings")
    buildings = read_buildings(args.cache, (g_south, g_west, g_north, g_east))
    m_lat = math.pi * EARTH_R / 180
    m_lon = m_lat * math.cos(math.radians((g_south + g_north) / 2))
    scale_to_area_average(buildings, ghsl_tif, m_lon, m_lat)
    atlas_count = len(buildings)
    osm = osm_buildings(args.cache, (g_south, g_west, g_north, g_east))
    apply_osm(buildings, osm_tagged(osm))
    added = add_missing(buildings, osm, (g_south, g_west, g_north, g_east), m_lon, m_lat)
    b_rows = round((g_north - g_south) * m_lat / args.cell)
    b_cols = round((g_east - g_west) * m_lon / args.cell)
    image = Image.new("L", (b_cols, b_rows), 0)
    draw = ImageDraw.Draw(image)

    def to_px(pt: tuple[float, float]) -> tuple[float, float]:
        return ((pt[0] - g_west) / (g_east - g_west) * b_cols, (g_north - pt[1]) / (g_north - g_south) * b_rows)

    raised = 0
    # Lowest first, so where outlines overlap the taller building wins.
    for b in sorted(buildings, key=lambda b: b["height"]):
        if b["height"] < args.min_height:
            b["height"] = args.min_height
            raised += 1
        code = max(1, min(255, round(b["height"] / BUILDING_SCALE)))
        for poly in b["polygons"]:
            draw.polygon([to_px(p) for p in poly[0]], fill=code)
            for hole in poly[1:]:
                draw.polygon([to_px(p) for p in hole], fill=0)
    grid = np.asarray(image, dtype=np.uint8)
    built = grid > 0
    print(f"  {len(buildings)} buildings, {b_rows} x {b_cols} cells of {args.cell:g} m, "
          f"{built.mean() * 100:.1f}% built, {raised} raised to {args.min_height:g} m")

    print("4. bare ground")
    # For each ground point, the built share and mean building height of the
    # 30 m around it, then: ground = what the DEM saw - share x mean height.
    ry, rx = b_rows / (g_rows - 1), b_cols / (g_cols - 1)
    heights_m = grid.astype(np.float32) * BUILDING_SCALE
    ground = surface.copy()
    for r in range(g_rows):
        a0, a1 = max(0, round((r - 0.5) * ry)), min(b_rows, round((r + 0.5) * ry))
        if a1 <= a0:
            continue
        for c in range(g_cols):
            c0, c1 = max(0, round((c - 0.5) * rx)), min(b_cols, round((c + 0.5) * rx))
            if c1 <= c0:
                continue
            ground[r, c] -= heights_m[a0:a1, c0:c1].mean()
    # Never below the lowest point the DEM saw within 60 m: a block of tall
    # buildings on flat land would otherwise dig a pit under itself.
    floor = surface.copy()
    for dr in (-2, -1, 0, 1, 2):
        for dc in (-2, -1, 0, 1, 2):
            floor = np.minimum(floor, np.roll(np.roll(surface, dr, axis=0), dc, axis=1))
    ground = np.maximum(ground, floor)
    lowered = surface - ground
    print(f"  lowered by up to {lowered.max():.1f} m, {lowered[lowered > 0.5].mean():.1f} m on average where built")
    ground = np.maximum(ground, -30)

    header = {
        "version": 1,
        "name": args.name,
        "created": datetime.date.today().isoformat(),
        "bbox": {"south": g_south, "west": g_west, "north": g_north, "east": g_east},
        "ground": {"rows": g_rows, "cols": g_cols, "scale": GROUND_SCALE},
        "buildings": {"rows": b_rows, "cols": b_cols, "scale": BUILDING_SCALE},
        "sources": [
            {
                "name": "Copernicus DEM GLO-30",
                "detail": "Ground height, 30 m grid, with the buildings' share taken off",
                "licence": "Free to use with attribution: (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA",
                "url": "https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM",
            },
            {
                "name": "GlobalBuildingAtlas",
                "detail": f"{atlas_count} building outlines, each with one height",
                "licence": "Heights CC BY-NC 4.0 (non-commercial); outlines ODbL (Microsoft, OpenStreetMap contributors) and CC BY-NC 4.0",
                "url": "https://github.com/zhu-xlab/GlobalBuildingAtlas",
            },
            {
                "name": "GHSL GHS-BUILT-H R2023A",
                "detail": "Average building height per 100 m square (2018); building heights are scaled up to match it",
                "licence": "CC BY 4.0, European Commission, Joint Research Centre",
                "url": "https://human-settlement.emergency.copernicus.eu/ghs_buH2023.php",
            },
            {
                "name": "OpenStreetMap",
                "detail": f"Height or floor count, where a building is tagged with one, and "
                          f"{added['added']} buildings the atlas does not have (fetched {datetime.date.today().isoformat()})",
                "licence": "ODbL, (c) OpenStreetMap contributors",
                "url": "https://www.openstreetmap.org/copyright",
            },
        ],
        "notes": [
            f"Buildings rated under {args.min_height:g} m were raised to {args.min_height:g} m.",
            "One height per building: no roof shapes, tanks, antennas or trees.",
            "A building added from OpenStreetMap with no height tag takes the typical height of the buildings around it.",
        ],
    }
    header_bytes = json.dumps(header).encode()
    body = (
        MAGIC
        + struct.pack("<I", len(header_bytes))
        + header_bytes
        + np.round(ground / GROUND_SCALE).astype("<i2").tobytes()
        + grid.tobytes()
    )
    pack = args.out / f"{args.name}.agtp"
    with open(pack, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", compresslevel=9, mtime=0) as f:
        f.write(body)
    print(f"5. wrote {pack} ({pack.stat().st_size / 1e6:.2f} MB, {len(body) / 1e6:.1f} MB unzipped)")

    # Outlines for the 3D view. Five decimals of a degree is about a metre.
    features = [
        {
            "type": "Feature",
            "properties": {"h": round(b["height"], 1)},
            "geometry": {
                "type": "MultiPolygon" if len(b["polygons"]) > 1 else "Polygon",
                "coordinates": (lambda polys: polys if len(polys) > 1 else polys[0])(
                    [[[[round(x, 5), round(y, 5)] for x, y in ring] for ring in poly] for poly in b["polygons"]]
                ),
            },
        }
        for b in buildings
    ]
    outlines = args.out / f"{args.name}-buildings.geojson.gz"
    with open(outlines, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", compresslevel=9, mtime=0) as f:
        f.write(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")).encode())
    print(f"   wrote {outlines} ({outlines.stat().st_size / 1e6:.2f} MB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
