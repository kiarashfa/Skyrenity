"""
Turns a raw folder into a pack: one file per map tile plus an index.

    python build.py --region bay-sample.json --raw <folder> --out <folder> --quality 70

Tile file: "SKT1", length of the packed part, length of the picture, lowest height, height step,
then the packed part (deflate) and the picture (WebP). The packed part holds 131 x 131 heights as
differences (low bytes, then high bytes) and a 128 x 128 water map.
"""

import argparse
import hashlib
import io
import json
import struct
import time
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

import airports
from fetch import CELLS, ROOT_ZOOM, cover_tile, height_blocks
from tilemath import HALF, bounds, leaves, required_tiles, tile_size

SIDE = CELLS + 3
WATER_MIN_AREA = 20000
VOID_COLOR = (14, 32, 44)


# The lowest dry land here lies about 8 m below the sea.
LOWEST = -10


def clean_heights(a):
    """Removes the half-empty samples that appear where the source has no data, next to the sea."""
    sea = ndimage.maximum_filter(a, 3) - ndimage.minimum_filter(a, 3) == 0
    near = ndimage.binary_dilation(sea & (a == 0), iterations=4)
    middle = ndimage.median_filter(a, 5)
    bad = near & ((a < -3) | (np.abs(a - middle) > 25))
    a = np.where(bad, np.clip(middle, -3, 25), a)
    return np.maximum(a, LOWEST)


def find_water(a, cell):
    """Water surfaces are exactly level in the source. Small level spots on land do not count."""
    level = ndimage.maximum_filter(a, 3) - ndimage.minimum_filter(a, 3) < 0.02
    label, n = ndimage.label(level)
    if n == 0:
        return level
    size = np.bincount(label.ravel())
    size[0] = 0
    keep = size * cell * cell >= max(WATER_MIN_AREA, 30 * cell * cell)
    return ndimage.binary_dilation(keep[label])


def cover_water(raw, tile):
    """Share of water at each height sample of a tile, from land cover. Unknown means open sea."""
    c = cover_tile(tile)
    up = tile[0] - c[0]
    a = np.asarray(Image.open(raw / "cover" / "{}_{}_{}.png".format(*c)))
    wet = np.pad(((a == 80) | (a == 0)).astype(np.float32), 8, mode="edge")
    size = 512 / 2**up
    left, top = (tile[1] - (c[1] << up)) * size, (tile[2] - (c[2] << up)) * size
    at = (np.arange(SIDE) - 1) * size / CELLS - 0.5 + 8
    if size >= 512:
        wet = ndimage.uniform_filter(wet, 4)
    return ndimage.map_coordinates(wet, np.meshgrid(at + top, at + left, indexing="ij"), order=1, mode="nearest")


def settle_water(args):
    """Joins both signs of water and lays the sea flat."""
    raw, tile, h, level = args
    wet = cover_water(raw, tile) > 0.5
    # Large roofs and aprons can be level too: land cover has to know water close by.
    level = level & ndimage.binary_dilation(wet, iterations=max(2, 2 ** (tile[0] - 13)))
    low = ndimage.minimum_filter(h, 9)
    # Waves and stray values in the height data over the sea. Lakes are level already, but some
    # surveys also give the open sea one level value far below zero, which was cut off at LOWEST.
    sea = wet & ((~level & ((h < 2.5) | (low < 1))) | (h < LOWEST + 0.5))
    h = np.where(sea, 0, h).astype(np.float32)
    water = level | sea
    w = water.astype(np.float32)
    cells = (w[1:-2, 1:-2] + w[2:-1, 1:-2] + w[1:-2, 2:-1] + w[2:-1, 2:-1]) / 4
    return tile, h, cells


def load_block(args):
    raw, block = args
    bz, bx, by, z = block
    a = clean_heights(np.load(raw / "heights" / f"{z}_{bz}_{bx}_{by}.npy"))
    # Map meters are longer than meters on the ground away from the equator.
    cell = tile_size(z) / CELLS * 0.79
    return a.astype(np.float32), find_water(a, cell)


def raw_heights(region, raw):
    """A function that gives cleaned heights at any place, from the finest block that has it."""
    blocks = sorted(height_blocks(leaves(required_tiles(region["areas"], ROOT_ZOOM))), key=lambda b: -b[3])
    ready = {}

    def sample(lat, lon):
        mx = np.asarray(lon) / 180 * HALF
        my = np.arcsinh(np.tan(np.radians(lat))) / np.pi * HALF
        out = np.full(mx.shape, np.nan, np.float32)
        for b in blocks:
            bz, bx, by, z = b
            west, south, east, north = bounds(bz, bx, by)
            hit = np.isnan(out) & (mx >= west) & (mx < east) & (my > south) & (my <= north)
            if not hit.any():
                continue
            if b not in ready:
                ready[b] = clean_heights(np.load(raw / "heights" / f"{z}_{bz}_{bx}_{by}.npy")).astype(np.float32)
            step = tile_size(z) / CELLS
            at = np.stack([(north - my[hit]) / step + 1, (mx[hit] - west) / step + 1])
            out[hit] = ndimage.map_coordinates(ready[b], at, order=1, mode="nearest")
        return np.nan_to_num(out)

    return sample


def prepare_airport(args):
    region, raw, airport = args
    return airports.prepare(airport, raw, raw_heights(region, raw))


def lay_airports(tile, h, water, fields):
    """Puts the smoothed ground of airports into the heights of a tile, and takes water off it."""
    z, x, y = tile
    if z < 12:
        return
    west, _, _, north = bounds(z, x, y)
    step = tile_size(z) / CELLS
    i = np.arange(SIDE) - 1
    lon = (west + i * step) / HALF * 180
    lat = np.degrees(np.arctan(np.sinh((north - i * step) / HALF * np.pi)))
    lat, lon = np.meshgrid(lat, lon, indexing="ij")
    for a in fields:
        g = a["grid"]
        p = (a["frame"].to(lat, lon) - g.low) / g.cell - 0.5
        at = [p[..., 1], p[..., 0]]
        k = ndimage.map_coordinates(a["count"], at, order=1, cval=0)
        if not k.any():
            continue
        h += (ndimage.map_coordinates(a["level"], at, order=1, mode="nearest") - h) * k
        middle = (k[1:-2, 1:-2] + k[2:-1, 2:-1]) / 2
        water[middle > 0.5] = 0


def srgb_to_linear(a):
    a = a.astype(np.float32) / 255
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(a):
    a = np.where(a <= 0.0031308, a * 12.92, 1.055 * np.power(np.maximum(a, 1e-9), 1 / 2.4) - 0.055)
    return (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)


def picture_file(raw, tile, leaf):
    return raw / ("pictures" if leaf else "parents") / "{}_{}_{}.png".format(*tile)


def make_parent(args):
    """A coarser picture is the average of its four children, in linear light."""
    raw, tile, child_is_leaf = args
    out = picture_file(raw, tile, False)
    if out.exists():
        return
    z, x, y = tile
    big = np.zeros((1024, 1024, 3), np.float32)
    for k, leaf in enumerate(child_is_leaf):
        i, j = k & 1, k >> 1
        im = Image.open(picture_file(raw, (z + 1, 2 * x + i, 2 * y + j), leaf)).convert("RGB")
        big[512 * j : 512 * j + 512, 512 * i : 512 * i + 512] = srgb_to_linear(np.asarray(im))
    small = big.reshape(512, 2, 512, 2, 3).mean((1, 3))
    Image.fromarray(linear_to_srgb(small)).save(out, compress_level=1)


def pack_heights(h, water):
    low, high = float(h.min()), float(h.max())
    # Steps start at a multiple of themselves, so that neighbors round to the same values.
    step = 0.02 if high - low < 1300 else 0.1
    low = np.floor(low / step) * step
    q = np.round((h - low) / step).astype(np.int64)
    r = q.copy()
    r[:, 1:] -= q[:, :-1]
    r[1:, :] -= q[:-1, :]
    r[1:, 1:] += q[:-1, :-1]
    r = ((r + 32768) % 65536) - 32768
    f = np.where(r >= 0, 2 * r, -2 * r - 1).astype(np.uint16)
    data = (f & 255).astype(np.uint8).tobytes() + (f >> 8).astype(np.uint8).tobytes()
    data += (water * 255).astype(np.uint8).tobytes()
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    return low, step, c.compress(data) + c.flush()


def encode(args):
    raw, out, tile, leaf, heights, water, quality = args
    low, step, packed = pack_heights(heights, water)
    a = np.asarray(Image.open(picture_file(raw, tile, leaf)).convert("RGB")).copy()
    a[a.sum(2) < 12] = VOID_COLOR
    if water.all():
        a[:] = a.reshape(-1, 3).mean(0).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(a).save(buf, "WEBP", quality=quality, method=4)
    picture = buf.getvalue()
    data = b"SKT1" + struct.pack("<IIff", len(packed), len(picture), low, step) + packed + picture
    tag = hashlib.sha256(data).hexdigest()[:10]
    z, x, y = tile
    folder = out / str(z) / str(x)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{y}.{tag}.tile").write_bytes(data)
    inner = heights[1:-1, 1:-1]
    return [z, x, y, tag, len(data), round(float(inner.min()), 1), round(float(inner.max()), 1)], len(picture)


def build_heights(tiles, raw, pool, fields):
    leaf = leaves(tiles)
    blocks = height_blocks(leaf)
    grids = dict(zip(blocks, pool.map(load_block, [(raw, b) for b in blocks])))
    height, water, work = {}, {}, []
    for b in blocks:
        bz, bx, by, z = b
        a, w = grids.pop(b)
        for t in leaf:
            if t[0] == z and (t[1] >> (z - bz), t[2] >> (z - bz)) == (bx, by):
                i, j = (t[1] - (bx << (z - bz))) * CELLS, (t[2] - (by << (z - bz))) * CELLS
                cut = slice(j, j + SIDE), slice(i, i + SIDE)
                work.append((raw, t, a[cut].copy(), w[cut].copy()))
    for t, h, w in pool.map(settle_water, work, chunksize=16):
        lay_airports(t, h, w, fields)
        height[t], water[t] = h, w
    for z in range(max(t[0] for t in tiles) - 1, ROOT_ZOOM - 1, -1):
        for t in [t for t in tiles if t[0] == z and t not in leaf]:
            h, w = np.zeros((SIDE, SIDE), np.float32), np.zeros((2 * CELLS, 2 * CELLS), np.float32)
            for i in (0, 1):
                for j in (0, 1):
                    c = (z + 1, 2 * t[1] + i, 2 * t[2] + j)
                    half = CELLS // 2
                    h[1 + j * half : 2 + j * half + half, 1 + i * half : 2 + i * half + half] = height[c][1:-1:2, 1:-1:2]
                    w[j * CELLS : (j + 1) * CELLS, i * CELLS : (i + 1) * CELLS] = water[c]
            h[0], h[-1] = 2 * h[1] - h[2], 2 * h[-2] - h[-3]
            h[:, 0], h[:, -1] = 2 * h[:, 1] - h[:, 2], 2 * h[:, -2] - h[:, -3]
            height[t], water[t] = h, w.reshape(CELLS, 2, CELLS, 2).mean((1, 3))
        # The outer row of a coarser tile comes from its neighbor where there is one.
        for t in [t for t in tiles if t[0] == z and t not in leaf]:
            for dx, dy, mine, theirs in (
                (-1, 0, (slice(None), 0), (slice(None), -3)),
                (1, 0, (slice(None), -1), (slice(None), 2)),
                (0, -1, (0, slice(None)), (-3, slice(None))),
                (0, 1, (-1, slice(None)), (2, slice(None))),
            ):
                n = height.get((z, t[1] + dx, t[2] + dy))
                if n is not None:
                    height[t][mine] = n[theirs]
    return height, water, leaf


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--region", required=True)
    p.add_argument("--raw", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--quality", type=int, nargs="+", default=[70])
    a = p.parse_args()
    region = json.loads(Path(a.region).read_text("utf-8"))
    raw, start = Path(a.raw), time.time()
    tiles = required_tiles(region["areas"], ROOT_ZOOM)
    (raw / "parents").mkdir(exist_ok=True)
    with ProcessPoolExecutor(8) as pool:
        fields = list(pool.map(prepare_airport, [(region, raw, a) for a in region.get("airports", [])]))
        print(f"airports {time.time() - start:.0f} s", flush=True)
        height, water, leaf = build_heights(tiles, raw, pool, fields)
        print(f"heights {time.time() - start:.0f} s", flush=True)
        for z in range(max(t[0] for t in tiles) - 1, ROOT_ZOOM - 1, -1):
            work = [
                (raw, t, [(z + 1, 2 * t[1] + i, 2 * t[2] + j) in leaf for j in (0, 1) for i in (0, 1)])
                for t in tiles
                if t[0] == z and t not in leaf
            ]
            list(pool.map(make_parent, work, chunksize=4))
        print(f"coarser pictures {time.time() - start:.0f} s", flush=True)
        for quality in a.quality:
            name = region["name"] if len(a.quality) == 1 else f"{region['name']}-{quality}"
            out = Path(a.out) / name
            out.mkdir(parents=True, exist_ok=True)
            work = [(raw, out, t, t in leaf, height[t], water[t], quality) for t in sorted(tiles)]
            result = list(pool.map(encode, work, chunksize=8))
            index = {
                "format": 1,
                "name": region["name"],
                "title": region["title"],
                "credits": region["credits"],
                "rootZoom": ROOT_ZOOM,
                "tiles": [r[0] for r in result],
            }
            if fields:
                index["airports"] = "airports/index.json"
                airports.write_all(fields, out / "airports")
            (out / "index.json").write_text(json.dumps(index, separators=(",", ":")), "utf-8")
            total, pictures = sum(r[0][4] for r in result), sum(r[1] for r in result)
            bits = pictures * 8 / (len(result) * 512 * 512)
            print(
                f"{name}: {len(result)} tiles, {total / 1e6:.1f} MB, pictures {pictures / 1e6:.1f} MB"
                f" ({bits:.2f} bits per pixel), {time.time() - start:.0f} s",
                flush=True,
            )


if __name__ == "__main__":
    main()
