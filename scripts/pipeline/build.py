"""
Turns a raw folder into a pack: one file per map tile plus an index.

    python build.py --region bay.json --raw <folder> --out <folder> --format avif --quality 55

Tile file: "SKT1", length of the packed part, length of the picture, lowest height, height step,
then the packed part (deflate) and the picture (AVIF or WebP). The packed part holds 131 x 131 heights as
differences (low bytes, then high bytes), a 128 x 128 water map and a 64 x 64 map of what grows or lies
on the ground: green plants and trees, pavement and bare ground, in eight steps, two in each byte.

Land file (land.py): the whole region coarsely, for the shadows of hills.
"""

import argparse
import hashlib
import io
import json
import math
import struct
import time
import zlib
from collections import deque
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

import airports
import land
import sea
from fetch import CELLS, INFRARED_ZOOM, ROOT_ZOOM, ancestor, cover_tile, height_blocks
from tilemath import HALF, bounds, leaves, region_areas, required_tiles, tile_size, workers

SIDE = CELLS + 3
# Cells around a tile that take part in telling sea from land.
MARGIN = 12
# Cells along the edge of the map of ground kinds.
KINDS_SIDE = 64
WATER_MIN_AREA = 20000
# Land this far from any water on all sides is no bridge, in cells of the land cover (about 7.5 m).
WIDE = 14
PIT_MAX_AREA = 100000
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


@lru_cache(64)
def cover_picture(raw, z, x, y):
    """Where a land cover tile shows water. Unknown means open sea."""
    file = raw / "cover" / f"{z}_{x}_{y}.png"
    if not file.exists():
        return None
    a = np.asarray(Image.open(file))
    return ((a == 80) | (a == 0)).astype(np.float32)


@lru_cache(64)
def cover_around(raw, z, x, y, pad=128):
    """A land cover tile with a wide margin from its neighbors, so that two tiles see the same on their edge."""
    wet = np.pad(cover_picture(raw, z, x, y), pad, mode="edge")
    for i, mine_x, theirs_x in ((-1, slice(0, pad), slice(-pad, None)), (0, slice(pad, -pad), slice(None)), (1, slice(-pad, None), slice(0, pad))):
        for j, mine_y, theirs_y in ((-1, slice(0, pad), slice(-pad, None)), (0, slice(pad, -pad), slice(None)), (1, slice(-pad, None), slice(0, pad))):
            if (i or j) and (near := cover_picture(raw, z, x + i, y + j)) is not None:
                wet[mine_y, mine_x] = near[theirs_y, theirs_x]
    return wet


@lru_cache(64)
def wide_land(raw, z, x, y):
    """Where land cover shows land that is wide in all directions, unlike bridges and piers."""
    dry = cover_around(raw, z, x, y) < 0.5
    # Opening by way of distances: much faster than with the disk itself.
    core = ndimage.distance_transform_edt(np.pad(dry, 1, mode="edge"))[1:-1, 1:-1] > WIDE
    if not core.any():
        return np.zeros(dry.shape, np.float32)
    return (ndimage.distance_transform_edt(~core) <= WIDE).astype(np.float32)


def sample_cover(raw, tile, picture):
    """Values of a land cover picture at each height sample of a tile and its margin."""
    z, x, y = cover_tile(tile)
    up, pad = tile[0] - z, 128
    a = picture(raw, z, x, y)
    size = 512 / 2**up
    left, top = (tile[1] - (x << up)) * size, (tile[2] - (y << up)) * size
    at = (np.arange(SIDE + 2 * MARGIN) - 1 - MARGIN) * size / CELLS - 0.5 + pad
    if size >= 512:
        a = ndimage.uniform_filter(a, 4)
    return ndimage.map_coordinates(a, np.meshgrid(at + top, at + left, indexing="ij"), order=1, mode="nearest")


@lru_cache(16)
def sea_floor(raw, x, y):
    file = raw / "seafloor" / f"13_9_{x}_{y}.npy"
    return np.load(file, mmap_mode="r") if file.exists() else None


def deep_water(raw, tile):
    """Where the map of the sea floor shows water of some depth, at each height sample and its margin."""
    z, x, y = tile
    side = SIDE + 2 * MARGIN
    if z < 13:
        return np.zeros((side, side), bool)
    up = 2 ** (z - 13)
    bx, by = (x // up) >> 4, (y // up) >> 4
    floor = sea_floor(raw, bx, by)
    if floor is None:
        return np.zeros((side, side), bool)
    at = np.arange(side) - 1 - MARGIN
    column = (x / up - (bx << 4)) * CELLS + at / up + 1
    row = (y / up - (by << 4)) * CELLS + at / up + 1
    # Only the part that is needed: the blocks are large.
    c0, r0 = max(0, int(column[0]) - 1), max(0, int(row[0]) - 1)
    part = np.asarray(floor[r0 : int(row[-1]) + 3, c0 : int(column[-1]) + 3])
    grid = np.meshgrid(row - r0, column - c0, indexing="ij")
    return ndimage.map_coordinates(part, grid, order=1, mode="nearest") < -2.5


def settle_water(args):
    """Joins both signs of water and lays the sea flat."""
    raw, tile, h, level = args
    wet = sample_cover(raw, tile, cover_around) > 0.5
    # Large roofs and aprons can be level too: land cover has to know water close by.
    level = level & ndimage.binary_dilation(wet, iterations=max(2, 2 ** (tile[0] - 13)))
    low = ndimage.minimum_filter(h, 9)
    # Waves and stray values in the height data over the sea. Lakes are level already, but some
    # surveys also give the open sea one level value far below zero, which was cut off at LOWEST.
    # Bridges hide that value from the land cover, so it always counts as sea.
    # The map of the sea floor also sees through them: low ground over deep water is no ground. It also
    # holds the land itself, though, and farmland behind levees can lie deeper than that: it is wide.
    deep = deep_water(raw, tile) & (h < 1.5) & ~level
    if deep.any():
        deep &= sample_cover(raw, tile, wide_land) < 0.5
    sea = (wet & ~level & ((h < 2.5) | (low < 1))) | (h < LOWEST + 0.5) | deep
    h = np.where(sea, 0, h).astype(np.float32)
    # Small pits right beside the water are errors of the source. Dry land below the sea, behind
    # its levees, is wide or does not touch the water.
    pit, n = ndimage.label((h < -0.3) & ~wet & ~level)
    if n:
        cell = tile_size(tile[0]) / CELLS * 0.79
        size = np.bincount(pit.ravel())
        wide = size * cell * cell > PIT_MAX_AREA
        beside = np.zeros(n + 1, bool)
        beside[np.unique(pit[ndimage.binary_dilation(wet | sea, iterations=2)])] = True
        beside[0] = False
        h[(beside & ~wide)[pit]] = 0
    water = level | sea
    inside = slice(MARGIN, -MARGIN)
    h, w = h[inside, inside], water[inside, inside].astype(np.float32)
    cells = (w[1:-2, 1:-2] + w[2:-1, 1:-2] + w[1:-2, 2:-1] + w[2:-1, 2:-1]) / 4
    return tile, h, cells


def read_block(raw, block):
    """Downloaded heights: the exact ones, or the rough ones that stand in for them."""
    bz, bx, by, z = block
    exact = raw / "heights" / f"{z}_{bz}_{bx}_{by}.npy"
    return np.load(exact if exact.exists() else exact.with_suffix(".rough.npy"))


def load_block(args):
    raw, block = args
    bz, bx, by, z = block
    a = clean_heights(read_block(raw, block))
    # Map meters are longer than meters on the ground away from the equator.
    cell = tile_size(z) / CELLS * 0.79
    return a.astype(np.float32), find_water(a, cell)


def raw_heights(region, raw):
    """A function that gives cleaned heights at any place, from the finest block that has it."""
    blocks = sorted(height_blocks(leaves(required_tiles(region_areas(region), ROOT_ZOOM))), key=lambda b: -b[3])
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
                ready[b] = clean_heights(read_block(raw, b)).astype(np.float32)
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
    lat_middle, lon_middle = lat[SIDE // 2], lon[SIDE // 2]
    lat, lon = np.meshgrid(lat, lon, indexing="ij")
    for a in fields:
        g = a["grid"]
        # Most tiles are far from any airport: three times its size is a safe first sieve.
        reach = 1.5 * g.cell * math.hypot(g.w, g.h) + 1.5 * tile_size(z)
        if math.dist(a["frame"].to(lat_middle, lon_middle), (0, 0)) > reach:
            continue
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


def smooth(low, high, v):
    t = np.clip((v - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


# Yards, walks and lots reach this far from a building, m.
YARDS = 38.0


@lru_cache(1)
def building_boxes(raw):
    """Boxes of all buildings on the map in meters, sorted by the column of level 13 of their middle."""
    import pyarrow.parquet as pq

    file = raw / "shapes" / "buildings.parquet"
    if not file.exists():
        return np.zeros((0, 4), np.float32), np.zeros(0, np.int64)
    b = pq.read_table(file, columns=["bbox"])["bbox"].combine_chunks()
    lon = lambda name: np.asarray(b.field(name), np.float64) / 180 * HALF
    lat = lambda name: np.arcsinh(np.tan(np.radians(np.asarray(b.field(name), np.float64)))) / np.pi * HALF
    boxes = np.stack([lon("xmin"), lat("ymin"), lon("xmax"), lat("ymax")], 1)
    column = np.floor(((boxes[:, 0] + boxes[:, 2]) / 2 + HALF) / tile_size(13)).astype(np.int64)
    order = np.argsort(column, kind="stable")
    return boxes[order], column[order]


def beside_buildings(raw, tile, n):
    """Which cells of a tile, n on each side, lie close to a building."""
    boxes, column = building_boxes(raw)
    west, south, east, north = bounds(*tile)
    cell = (east - west) / n
    meter = math.cosh((south + north) / 2 / HALF * math.pi)
    pad = int(YARDS * meter / cell) + 2
    first, last = ((v + HALF) // tile_size(13) for v in (west - tile_size(13) / 2, east + tile_size(13) / 2))
    near = boxes[slice(*np.searchsorted(column, [first, last + 1]))]
    out = pad * cell
    near = near[(near[:, 0] < east + out) & (near[:, 2] > west - out) & (near[:, 1] < north + out) & (near[:, 3] > south - out)]
    free = np.ones((n + 2 * pad, n + 2 * pad), bool)
    for x0, y0, x1, y1 in near:
        i, j = (max(0, int((v - west) / cell) + pad) for v in (x0, x1))
        k, l = (max(0, int((north - v) / cell) + pad) for v in (y1, y0))
        free[k : l + 1, i : j + 1] = False
    if free.all():
        return np.zeros((n, n), np.float32)
    away = ndimage.distance_transform_edt(free)[pad:-pad, pad:-pad] * cell / meter
    return 1 - smooth(YARDS * 0.6, YARDS, away)


def ground_kinds(args):
    """
    Shares of green plants, trees, pavement and bare ground in each cell of a tile. Living plants are
    bright in near infrared. What is gray and not alive is pavement or a roof; the rest is dry grass.
    """
    raw, tile = args
    z, x, y = tile
    picture, infrared = picture_file(raw, tile, True), raw / "infrared" / "{}_{}_{}.png".format(*ancestor(tile, INFRARED_ZOOM))
    if z < 13 or not picture.exists() or not infrared.exists():
        return tile, np.zeros((KINDS_SIDE, KINDS_SIDE, 4), np.float32)
    n = 2 * KINDS_SIDE
    rgb = np.asarray(Image.open(picture).convert("RGB").resize((n, n), Image.BOX)).astype(np.float32)

    def part(file, of):
        up = z - of[0]
        size, im = 512 / 2**up, Image.open(file)
        left, top = (x - (of[1] << up)) * size, (y - (of[2] << up)) * size
        return im, (left, top, left + size, top + size)

    im, box = part(infrared, ancestor(tile, INFRARED_ZOOM))
    near = np.asarray(im.convert("L").resize((n, n), Image.BILINEAR, box)).astype(np.float32)
    im, box = part(raw / "cover" / "{}_{}_{}.png".format(*cover_tile(tile)), cover_tile(tile))
    cover = np.asarray(im)
    share = lambda kind: np.asarray(Image.fromarray((cover == kind).astype(np.float32)).resize((n, n), Image.BILINEAR, box))
    trees, built, bare = share(10), share(50), share(60)
    plants = (near - rgb[..., 0]) / (near + rgb[..., 0] + 1)
    most = rgb.max(-1)
    gray = 1 - smooth(0.11, 0.2, (most - rgb.min(-1)) / (most + 1))
    dead = 1 - smooth(-0.1, 0.03, plants)
    green = smooth(0.0, 0.2, plants)
    # Inside of towns, dark spots without plants are shadows of buildings: pavement lies in them too.
    # Elsewhere they are shadows of trees, and only light gray ground is a road.
    town = smooth(0.5, 0.9, ndimage.uniform_filter(built, 13, mode="nearest"))
    light = rgb.mean(-1)
    shaded = (1 - smooth(50, 85, light)) * (1 - smooth(0.08, 0.2, plants)) * (1 - trees)
    pavement = town * np.maximum(gray * dead, shaded) + (1 - town) * 0.8 * gray * dead * smooth(75, 105, light)
    # Bare spots between houses are yards, walks and streets, not dry meadows.
    beside = beside_buildings(raw, tile, n)
    pavement = np.maximum(pavement, town * beside * 0.85 * (1 - np.maximum(green, trees)))
    # Single gray spots in open land are dust and shade: pavement there is wide, and roads are drawn anyway.
    meters = tile_size(z) * 0.79 / n
    wide = ndimage.uniform_filter(gray * dead * smooth(75, 105, light), max(3, int(36 / meters)), mode="nearest")
    pavement *= np.maximum(beside, smooth(0.45, 0.75, wide))
    kinds = np.stack([green * (1 - town * shaded), trees * smooth(-0.03, 0.15, plants), pavement * (1 - bare), np.maximum(bare, 0.35 * dead * (1 - gray) * built)], -1)
    kinds[near == 0] = 0
    return tile, kinds.reshape(KINDS_SIDE, 2, KINDS_SIDE, 2, 4).mean((1, 3))


def pack_heights(h, water, kinds):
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
    data += (water.astype(np.float32) * 255).astype(np.uint8).tobytes()
    # Traces do not matter, and clean ends pack far better.
    k = kinds.astype(np.float32)
    k = np.round(np.where(k < 0.16, 0, np.where(k > 0.84, 1, k)) * 7).astype(np.uint8)
    data += np.moveaxis(k[..., :2] * 16 + k[..., 2:], -1, 0).tobytes()
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    return low, step, c.compress(data) + c.flush()


def encoded_picture(source, water, form, quality, speed):
    """
    A picture ready for the network. The slow part of a build, so finished ones are kept beside the
    raw data and used again as long as their source has not changed.
    """
    kept = source.parent.parent / "encoded" / f"{form}-{quality}-{speed}" / f"{source.stem}.{form}"
    sea = water.all()
    if not sea and kept.exists() and kept.stat().st_mtime > source.stat().st_mtime:
        return kept.read_bytes()
    a = np.asarray(Image.open(source).convert("RGB")).copy()
    a[a.sum(2) < 12] = VOID_COLOR
    if sea:
        a[:] = a.reshape(-1, 3).mean(0).astype(np.uint8)
    # One thread each: the tiles already keep all cores busy.
    how = {"speed": speed, "max_threads": 1} if form == "avif" else {"method": 4}
    buf = io.BytesIO()
    Image.fromarray(a).save(buf, form.upper(), quality=quality, **how)
    if not sea:
        kept.parent.mkdir(parents=True, exist_ok=True)
        part = kept.with_suffix(".part")
        part.write_bytes(buf.getvalue())
        part.replace(kept)
    return buf.getvalue()


def encode(args):
    raw, out, tile, leaf, heights, water, kinds, form, quality, speed = args
    low, step, packed = pack_heights(heights, water, kinds)
    picture = encoded_picture(picture_file(raw, tile, leaf), water, form, quality, speed)
    data = b"SKT1" + struct.pack("<IIff", len(packed), len(picture), low, step) + packed + picture
    tag = hashlib.sha256(data).hexdigest()[:10]
    z, x, y = tile
    folder = out / "ground" / str(z) / str(x)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{y}.{tag}.tile").write_bytes(data)
    inner = heights[1:-1, 1:-1]
    return [z, x, y, tag, len(data), round(float(inner.min()), 1), round(float(inner.max()), 1)], len(picture)


def in_turn(pool, function, work, ahead):
    """Results in order, with only so many parts handed out at a time: `work` may be larger than memory."""
    waiting = deque()
    for part in work:
        waiting.append(pool.submit(function, part))
        if len(waiting) >= ahead:
            yield waiting.popleft().result()
    while waiting:
        yield waiting.popleft().result()


def cut_tiles(pool, raw, leaf):
    """Raw heights and level surfaces of each tile, cut out of the downloaded blocks."""
    blocks, inside = height_blocks(leaf), {}
    for z, x, y in sorted(leaf):
        up = min(4, z - ROOT_ZOOM)
        inside.setdefault((z - up, x >> up, y >> up, z), []).append((z, x, y))
    for b, (a, w) in zip(blocks, in_turn(pool, load_block, ((raw, b) for b in blocks), 10)):
        bz, bx, by, z = b
        a, w = np.pad(a, MARGIN, mode="edge"), np.pad(w, MARGIN, mode="edge")
        for t in inside[b]:
            i, j = (t[1] - (bx << (z - bz))) * CELLS, (t[2] - (by << (z - bz))) * CELLS
            cut = slice(j, j + SIDE + 2 * MARGIN), slice(i, i + SIDE + 2 * MARGIN)
            yield raw, t, a[cut].copy(), w[cut].copy()


def level_sea(height, water, leaf):
    """
    Some surveys lay arms of the sea a meter or two too low. Water that hangs together with the ocean
    and lies a little below it is raised to it. Ponds behind levees do not hang together with it.
    """
    part = 32
    zoom = 13
    fine = [t for t in leaf if t[0] >= zoom]
    x0, y0 = min(t[1] >> (t[0] - zoom) for t in fine), min(t[2] >> (t[0] - zoom) for t in fine)
    x1, y1 = max(t[1] >> (t[0] - zoom) for t in fine) + 1, max(t[2] >> (t[0] - zoom) for t in fine) + 1
    wet = np.zeros(((y1 - y0) * part, (x1 - x0) * part), bool)

    def place(t):
        """Where a tile lies in the coarse picture, and how many of its cells make one there."""
        side = max(1, part >> (t[0] - zoom))
        i = ((t[1] * part) >> (t[0] - zoom)) - x0 * part
        j = ((t[2] * part) >> (t[0] - zoom)) - y0 * part
        return np.s_[j : j + side, i : i + side], CELLS // side

    low = {}
    for t in fine:
        h = height[t][1:-2, 1:-2]
        at, n = place(t)
        near = (water[t] > 0.5) & (h > -2.6) & (h < 0.6)
        wet[at] |= near.reshape(near.shape[0] // n, n, near.shape[1] // n, n).mean((1, 3)) > 0.5
        if (near & (h < -0.05)).any():
            low[t] = at, n
    label, _ = ndimage.label(wet)
    # The ocean fills the southwestern corner.
    ocean = ndimage.binary_dilation(label == label[-1, 0], iterations=1) if label[-1, 0] else wet & False
    raised = 0
    for t, (at, n) in low.items():
        near = np.kron(ocean[at], np.ones((n, n), bool))
        wide = np.pad(near & (water[t] > 0.5), ((1, 2), (1, 2)), mode="edge")
        # A sample is a corner of up to four cells.
        wide = ndimage.maximum_filter(wide, 2)
        h = height[t]
        change = wide & (h < 0) & (h > -2.6)
        h[change] = 0
        raised += bool(change.any())
    print(f"sea leveled in {raised} tiles", flush=True)


def join_edges(height):
    """Tiles next to each other share a row of samples and see one row of the other: both have to be the same."""
    for along in (0, 1):
        for (z, x, y), a in height.items():
            b = height.get((z, x + 1, y) if along == 0 else (z, x, y + 1))
            if b is None:
                continue
            a, b = (a.T, b.T) if along == 0 else (a, b)
            a[-2:] = b[1:3]
            b[0] = a[-3]


def follow_finer(height, made):
    """Where a tile without children touches one made from children, it takes over the samples they share."""
    part = {-1: (slice(-2, None), slice(1, 3)), 0: (slice(1, -1), slice(1, -1)), 1: (slice(0, 2), slice(-3, -1))}
    for z, x, y in made:
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                near = (z, x + i, y + j)
                if (i or j) and near in height and near not in made:
                    height[near][part[j][0], part[i][0]] = height[z, x, y][part[j][1], part[i][1]]


def build_heights(tiles, raw, pool, fields):
    leaf = leaves(tiles)
    height, water = {}, {}
    # Blocks and tiles need separate workers: a waiting tile must never hold up the block it comes from.
    with ProcessPoolExecutor(workers(4)) as loaders:
        for t, h, w in in_turn(pool, settle_water, cut_tiles(loaders, raw, leaf), 64):
            lay_airports(t, h, w, fields)
            height[t], water[t] = h.copy(), w.astype(np.float16)
    level_sea(height, water, leaf)
    join_edges(height)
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
            height[t], water[t] = h, w.reshape(CELLS, 2, CELLS, 2).mean((1, 3)).astype(np.float16)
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
        follow_finer(height, {t for t in tiles if t[0] == z and t not in leaf})
    return height, water, leaf


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--region", required=True)
    p.add_argument("--raw", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--format", choices=("avif", "webp"), default="avif")
    p.add_argument("--speed", type=int, default=4, help="AVIF: 4 for publishing, 6 is five times faster and a little worse")
    p.add_argument("--quality", type=int, nargs="+", default=[55])
    a = p.parse_args()
    region = json.loads(Path(a.region).read_text("utf-8"))
    raw, start = Path(a.raw), time.time()
    tiles = required_tiles(region_areas(region), ROOT_ZOOM)
    (raw / "parents").mkdir(exist_ok=True)
    with ProcessPoolExecutor(workers(8)) as pool:
        fields = list(pool.map(prepare_airport, [(region, raw, a) for a in region.get("airports", [])]))
        print(f"airports {time.time() - start:.0f} s", flush=True)
        height, water, leaf = build_heights(tiles, raw, pool, fields)
        print(f"heights {time.time() - start:.0f} s", flush=True)
        kinds = {t: k.astype(np.float16) for t, k in pool.map(ground_kinds, [(raw, t) for t in sorted(leaf)], chunksize=16)}
        for z in range(max(t[0] for t in tiles) - 1, ROOT_ZOOM - 1, -1):
            for t in [t for t in tiles if t[0] == z and t not in leaf]:
                rows = [np.concatenate([kinds[z + 1, 2 * t[1] + i, 2 * t[2] + j] for i in (0, 1)], 1) for j in (0, 1)]
                big = np.concatenate(rows).astype(np.float32)
                kinds[t] = big.reshape(KINDS_SIDE, 2, KINDS_SIDE, 2, 4).mean((1, 3)).astype(np.float16)
        print(f"kinds of ground {time.time() - start:.0f} s", flush=True)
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
            work = ((raw, out, t, t in leaf, height[t], water[t], kinds[t], a.format, quality, a.speed) for t in sorted(tiles))
            result = list(in_turn(pool, encode, work, 64))
            index = {
                "format": 1,
                "name": region["name"],
                "title": region["title"],
                "credits": region["credits"],
                "rootZoom": ROOT_ZOOM,
                "tiles": [r[0] for r in result],
            }
            index["land"] = land.write(height, tiles, out) | sea.write(height, water, tiles, raw, out)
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
