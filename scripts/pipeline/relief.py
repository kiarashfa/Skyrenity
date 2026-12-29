"""
Makes the files of the 3D map on which a flight is planned: the picture of the whole region, its
heights, how hollow the ground is, a sharper square around each airport, and the list of airports.

    python relief.py --region bay.json --raw <folder> --pack <folder of a finished pack>
        --out public/map/bay --list src/data/map/bay.json

These files belong to the site, not to the files of the region.
"""

import argparse
import json
import math
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

import chart
from tilemath import workers

TILE = 512
# The whole region, a square around an airport, and its share of the region.
WIDE, CLOSE, SHARE = 4096, 1400, 0.09
# Samples of the heights along one side, and the height that one step stands for, m.
SAMPLES, STEP = 1536, 0.25
HOLLOW = 1024
FEET = 3.28084


def edges(land):
    """West, north, width and height of the region as shares of the world map."""
    west, east = ((land[k] / math.pi + 1) / 2 for k in ("west", "east"))
    north, south = ((1 - land[k] / math.pi) / 2 for k in ("north", "south"))
    return west, north, east - west, south - north


def on_map(land, lat, lon):
    """Place on the picture of the region, 0 to 1 from its northwest corner."""
    u = (math.radians(lon) - land["west"]) / (land["east"] - land["west"])
    v = (land["north"] - math.asinh(math.tan(math.radians(lat)))) / (land["north"] - land["south"])
    return u, v


def photograph(raw, u0, v0, u1, v1, zoom, size):
    """Aerial pictures joined to one; the edges are shares of the world map."""
    n = 2**zoom
    x0, x1, y0, y1 = u0 * n, u1 * n, v0 * n, v1 * n
    west, north = int(x0), int(y0)
    whole = np.zeros(((int(y1) - north + 1) * TILE, (int(x1) - west + 1) * TILE, 3), np.uint8)
    for x in range(west, int(x1) + 1):
        for y in range(north, int(y1) + 1):
            files = (raw / d / f"{zoom}_{x}_{y}.png" for d in ("parents", "pictures"))
            file = next((f for f in files if f.exists()), None)
            if not file:
                continue
            p = Image.open(file).convert("RGB")
            # Some pictures carry a narrow border of their neighbors.
            rim = (p.width - TILE) // 2 if TILE < p.width < TILE + 28 else 0
            p = p.crop((rim, rim, p.width - rim, p.height - rim))
            if p.width != TILE:
                p = p.resize((TILE, TILE), Image.LANCZOS)
            top, left = (y - north) * TILE, (x - west) * TILE
            whole[top : top + TILE, left : left + TILE] = np.asarray(p)
    box = tuple(v * TILE for v in (x0 - west, y0 - north, x1 - west, y1 - north))
    return np.asarray(Image.fromarray(whole).resize((size, size), Image.LANCZOS, box=box), np.float32)


def coarse(pack, land):
    high = np.maximum(chart.heights(pack / land["file"]), 0)
    return high, np.cumsum(chart.unpack(pack / land["sea"], b"SKS1", 4), 2, dtype=np.uint8)


def paint(photo, high, sea, area, meters):
    """Evens out a photograph, gives hills some shade, and draws the water."""
    u0, v0, u1, v1 = area
    size = photo.shape[0]
    rows, columns = np.linspace(v0, v1, size), np.linspace(u0, u1, size)

    def at(a):
        grid = np.meshgrid(rows * a.shape[0] - 0.5, columns * a.shape[1] - 0.5, indexing="ij")
        return ndimage.map_coordinates(a.astype(np.float32), grid, order=1, mode="nearest")

    cell = (u1 - u0) * meters / size
    relief = ndimage.gaussian_filter(at(high), max(0.6, 40 / cell)) * 2.2
    south, east = np.gradient(relief, cell)
    n = np.stack([-east, south, np.ones_like(east)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    shade = 0.52 + 0.62 * np.clip(n @ np.array([-0.52, 0.52, 0.68]), 0, 1)
    ground = photo * 1.12 + 10
    gray = ground.mean(-1, keepdims=True)
    ground = (gray + (ground - gray) * 1.22) * shade[..., None]
    depth, shore = at(sea[0]) / 255, at(sea[1]) / 255
    wet = np.clip((shore - 0.02) * 40, 0, 1)[..., None]
    water = chart.mix((40, 86, 104), (13, 33, 49), np.clip(depth * 1.9, 0, 1) ** 0.75)
    water = chart.mix(water, (104, 150, 158), np.exp(-np.maximum(shore - 0.02, 0) * 16) * 0.5)
    return Image.fromarray((ground * (1 - wet) + water * wet).clip(0, 255).astype(np.uint8))


def picture(raw, pack, out, land, meters, job):
    """One picture: a name, the middle of the square on the region, and its share of it."""
    name, u, v, share, zoom, size, quality = job
    west, north, width, height = edges(land)
    area = (u - share / 2, v - share / 2, u + share / 2, v + share / 2)
    u0, v0, u1, v1 = area
    photo = photograph(raw, west + u0 * width, north + v0 * height, west + u1 * width, north + v1 * height, zoom, size)
    high, sea = coarse(pack, land)
    file = out / f"{name}.avif"
    paint(photo, high, sea, area, meters).save(file, "AVIF", quality=quality, speed=4)
    return f"{file.name}: {file.stat().st_size / 1e3:.0f} KB"


def heights(pack, out, land):
    """Heights in two channels of a picture without loss, and in the third what is land."""
    high, sea = coarse(pack, land)
    side = (SAMPLES, SAMPLES)
    shore = np.asarray(Image.fromarray(sea[1].astype(np.float32)).resize(side, Image.BICUBIC)) / 255
    dry = 1 - np.clip((shore - 0.02) * 40, 0, 1)
    level = np.asarray(Image.fromarray(high.astype(np.float32)).resize(side, Image.BOX)) * dry
    steps = np.rint(level / STEP).astype(np.int32)
    planes = np.dstack([steps >> 8, steps & 255, np.rint(dry * 255)]).astype(np.uint8)
    file = out / "heights.webp"
    Image.fromarray(planes).save(file, "WEBP", lossless=True, quality=100, method=6, exact=True)
    # Valleys get less light from the sky than ridges.
    hollow = 1 - (ndimage.gaussian_filter(level, 17) - level) / 240
    small = Image.fromarray((np.clip(hollow, 0.42, 1) * 255).astype(np.uint8)).resize((HOLLOW, HOLLOW), Image.LANCZOS)
    small.save(out / "hollow.avif", "AVIF", quality=55, speed=4)
    return f"{file.name}: {file.stat().st_size / 1e3:.0f} KB"


def runway(r):
    a, b = r["ends"]
    middle = math.radians((a["lat"] + b["lat"]) / 2)
    # Radii of the ellipsoid along the parallel and along the meridian, m.
    bend = 1 - 0.00669438 * math.sin(middle) ** 2
    east = math.radians(b["lon"] - a["lon"]) * math.cos(middle) * 6378137 / bend**0.5
    north = math.radians(b["lat"] - a["lat"]) * 6335439 / bend**1.5
    course = math.degrees(math.atan2(east, north)) % 360
    end = lambda e, turn: {
        **{k: e[k] for k in ("name", "lat", "lon", "elevationFt", "displacedFt")},
        "course": round(turn % 360, 2),
    }
    return {
        "lengthFt": round(math.hypot(east, north) * FEET / 10) * 10,
        "widthFt": r["widthFt"],
        "ends": [end(a, course), end(b, course + 180)],
    }


def airports(region):
    out = []
    for a in region["airports"]:
        ends = [e for r in a["runways"] for e in r["ends"]]
        mean = lambda k: round(sum(e[k] for e in ends) / len(ends), 6)
        runways = sorted(map(runway, a["runways"]), key=lambda r: -r["lengthFt"])
        out.append({"ident": a["ident"], "name": a["name"], "lat": mean("lat"), "lon": mean("lon"), "runways": runways})
    return out


def main():
    p = argparse.ArgumentParser()
    for k in ("region", "raw", "pack", "out", "list"):
        p.add_argument(f"--{k}", required=True)
    p.add_argument("--places", default="gate:37.785,-122.535 bay:37.72,-122.365", help="other squares: name:lat,lon")
    p.add_argument("--only", nargs="*", help="names of the pictures to make")
    a = p.parse_args()
    raw, pack, out = Path(a.raw), Path(a.pack), Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    land = json.loads((pack / "index.json").read_text("utf-8"))["land"]
    fields = airports(json.loads(Path(a.region).read_text("utf-8")))
    sizes = {k: land[k] for k in ("west", "east", "south", "north")}
    listed = Path(a.list)
    listed.parent.mkdir(parents=True, exist_ok=True)
    listed.write_text(json.dumps({**sizes, "airports": fields}, indent=2) + "\n", "utf-8")
    middle = math.atan(math.sinh((land["south"] + land["north"]) / 2))
    meters = (land["east"] - land["west"]) * 6378137 * math.cos(middle)
    spots = {f["ident"].lower(): (f["lat"], f["lon"]) for f in fields}
    for word in a.places.split():
        name, place = word.split(":")
        spots[name] = tuple(map(float, place.split(",")))
    jobs = [("land", 0.5, 0.5, 1, 11, WIDE, 55)]
    jobs += [(k, *on_map(land, *at), SHARE, 13, CLOSE, 50) for k, at in spots.items()]
    if a.only:
        jobs = [j for j in jobs if j[0] in a.only]
    else:
        print(heights(pack, out, land))
    with ProcessPoolExecutor(workers(4)) as pool:
        for line in pool.map(partial(picture, raw, pack, out, land, meters), jobs):
            print(line)


if __name__ == "__main__":
    main()
