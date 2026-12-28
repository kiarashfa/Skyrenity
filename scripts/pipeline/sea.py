"""
What the water of the region needs, on one coarse map with the edges of the land map (land.py).

    python sea.py --pack <folder of a finished pack> --raw <folder>

adds it to a pack without building the tiles again; build.py calls the same code.

Sea file: "SKS1", columns, rows, then packed with deflate, four bytes a cell as differences along the
rows, one kind after the other: depth (square root, 255 is 100 m), distance to the shore (square root,
255 is 2 km), openness to waves of the wind, openness to the swell of the ocean.
Color file: the aerial pictures of the whole region, small. Water mirrors hills in these colors.
"""

import argparse
import hashlib
import io
import json
import math
import struct
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

from tilemath import HALF, bounds

ZOOM = 13
CELLS = 128
# Cells of one tile in this map: about 95 m each around the Bay.
PER_TILE = 40
DEEPEST = 100.0
FARTHEST = 2000.0
DIRECTIONS = 16


def mosaic(parts, box, side):
    """Joins the tiles of the region: `parts(x, y)` gives a square of `side` cells or nothing."""
    x0, x1, y0, y1 = box
    out = np.zeros(((y1 - y0) * side, (x1 - x0) * side), np.float32)
    for x in range(x0, x1):
        for y in range(y0, y1):
            a = parts(x, y)
            if a is not None:
                out[(y - y0) * side :, (x - x0) * side :][:side, :side] = a
    return out


def small(a, box, mode=Image.BOX):
    x0, x1, y0, y1 = box
    return np.asarray(Image.fromarray(a).resize(((x1 - x0) * PER_TILE, (y1 - y0) * PER_TILE), mode))


def sea_floor(raw, box):
    """Heights of land and sea floor from the downloaded blocks."""
    ready = {}

    def part(x, y):
        key = (x >> 4, y >> 4)
        if key not in ready:
            file = raw / "seafloor" / f"13_9_{key[0]}_{key[1]}.npy"
            ready[key] = np.load(file) if file.exists() else None
        a = ready[key]
        i, j = (x & 15) * CELLS + 1, (y & 15) * CELLS + 1
        return None if a is None else a[j : j + CELLS, i : i + CELLS]

    return mosaic(part, box, CELLS)


def openness(wet, cell, directions, longest):
    """Way over open water toward each direction, up to a longest one, as the mean share of it."""
    reach = [1, 2, 3, 4, 6, 8, 11, 15, 20, 27, 36, 48, 64, 85, 112, 148, 196, 260, 340, 440]
    reach = [r for r in reach if r * cell < longest * 1.35]
    pad = reach[-1]
    # Beyond the map everything goes on as at its edge.
    wide = np.pad(wet, pad, mode="edge")
    rows, columns = wet.shape
    total = np.zeros(wet.shape, np.float32)
    for a in directions:
        free, way, before = wet.copy(), np.zeros(wet.shape, np.float32), 0
        for r in reach:
            i, j = round(r * math.cos(a)), round(r * math.sin(a))
            free &= wide[pad + j : pad + j + rows, pad + i : pad + i + columns]
            way[free] += (r - before) * cell
            before = r
        total += np.minimum(way, longest) / longest
    return total / len(directions)


def color_map(raw, box):
    x0, x1, y0, y1 = box

    def one(key):
        x, y = key
        file = raw / "pictures" / f"13_{x}_{y}.png"
        file = file if file.exists() else raw / "parents" / f"13_{x}_{y}.png"
        im = Image.open(file).convert("RGB").resize((PER_TILE, PER_TILE), Image.BOX)
        return im, ((x - x0) * PER_TILE, (y - y0) * PER_TILE)

    out = Image.new("RGB", ((x1 - x0) * PER_TILE, (y1 - y0) * PER_TILE))
    with ThreadPoolExecutor(8) as pool:
        for im, at in pool.map(one, [(x, y) for x in range(x0, x1) for y in range(y0, y1)]):
            out.paste(im, at)
    buffer = io.BytesIO()
    out.save(buffer, "WEBP", quality=80, method=5)
    return buffer.getvalue()


def write(height, water, tiles, raw, out):
    """Makes both files from the finished heights and water maps. Returns their entries for the index."""
    have = {t for t in tiles if t[0] == ZOOM}
    xs, ys = [t[1] for t in have], [t[2] for t in have]
    box = (min(xs), max(xs) + 1, min(ys), max(ys) + 1)
    level = mosaic(lambda x, y: height[ZOOM, x, y][1 : CELLS + 1, 1 : CELLS + 1], box, CELLS)
    wet = mosaic(lambda x, y: np.asarray(water[ZOOM, x, y], np.float32), box, CELLS) > 0.5
    west, south, east, north = *bounds(ZOOM, box[0], box[3] - 1)[:2], *bounds(ZOOM, box[1] - 1, box[2])[2:]
    cell = (east - west) / wet.shape[1] * math.cos(math.atan(math.sinh((north + south) / 2 / HALF * math.pi)))

    shore = ndimage.distance_transform_edt(wet).astype(np.float32) * cell
    depth = level - sea_floor(raw, box)
    # Lakes are not in the sea floor data: they get deeper away from their shore. Tidal flats are.
    depth = np.where(level < 1, np.maximum(depth, 0.3), np.minimum(0.4 + shore * 0.03, 12))
    # At the very edge it always starts shallow.
    depth = np.where(wet, np.minimum(depth, 0.3 + shore * 0.25), 0).astype(np.float32)
    depth = ndimage.gaussian_filter(depth, 1.0)

    coarse = small(wet.astype(np.float32), box) > 0.5
    step = cell * CELLS / PER_TILE
    wind = openness(coarse, step, [2 * math.pi * k / DIRECTIONS for k in range(DIRECTIONS)], 18000)
    # Swell comes from the open ocean between southwest and northwest. Rows run south.
    swell = openness(coarse, step, [math.radians(180 + d) for d in (-35, -15, 5, 25, 45, 60)], 38000)
    swell = np.clip((swell - 0.5) / 0.35, 0, 1)
    fields = [
        np.sqrt(np.clip(small(depth, box) / DEEPEST, 0, 1)),
        np.sqrt(np.clip(small(shore, box) / FARTHEST, 0, 1)),
        np.sqrt(np.clip(ndimage.gaussian_filter(wind, 1.5), 0, 1)),
        ndimage.gaussian_filter(swell, 2.5),
    ]
    planes = [np.diff(np.round(f * 255).astype(np.uint8), axis=1, prepend=0).astype(np.uint8).tobytes() for f in fields]
    rows, columns = coarse.shape
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    data = b"SKS1" + struct.pack("<II", columns, rows) + c.compress(b"".join(planes)) + c.flush()
    picture = color_map(raw, box)
    entry = {}
    for kind, content, end in (("sea", data, "map"), ("color", picture, "webp")):
        for old in out.glob(f"ground/{kind}.*.{end}"):
            old.unlink()
        entry[kind] = f"ground/{kind}.{hashlib.sha256(content).hexdigest()[:10]}.{end}"
        (out / entry[kind]).write_bytes(content)
    print(f"sea: {columns} x {rows} cells, {len(data) / 1e6:.1f} MB, colors {len(picture) / 1e6:.1f} MB", flush=True)
    return entry


def read_tiles(pack, index):
    """Heights and water of the middle level from the files of a finished pack."""
    height, water = {}, {}

    def one(t):
        z, x, y, tag = t[:4]
        d = (pack / "ground" / str(z) / str(x) / f"{y}.{tag}.tile").read_bytes()
        n, _, low, step = struct.unpack("<IIff", d[4:20])
        raw = np.frombuffer(zlib.decompress(d[20 : 20 + n], -15), np.uint8)
        side = CELLS + 3
        f = raw[: side * side].astype(np.int64) + 256 * raw[side * side : 2 * side * side].astype(np.int64)
        q = np.where(f & 1, -((f + 1) >> 1), f >> 1).reshape(side, side).cumsum(0).cumsum(1) % 65536
        return (z, x, y), (low + q * step).astype(np.float32), raw[2 * side * side :][: CELLS * CELLS].reshape(CELLS, CELLS) / 255

    with ThreadPoolExecutor(8) as pool:
        for key, h, w in pool.map(one, [t for t in index["tiles"] if t[0] == ZOOM]):
            height[key], water[key] = h, w
    return height, water


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--pack", required=True)
    p.add_argument("--raw", required=True)
    a = p.parse_args()
    pack = Path(a.pack)
    index = json.loads((pack / "index.json").read_text("utf-8"))
    height, water = read_tiles(pack, index)
    index["land"] |= write(height, water, set(height), Path(a.raw), pack)
    (pack / "index.json").write_text(json.dumps(index, separators=(",", ":")), "utf-8")


if __name__ == "__main__":
    main()
