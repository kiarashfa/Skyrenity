"""
One coarse map of the whole region: heights, from which the simulator works out the shadows that hills
cast, and how much of the sky each place sees.

Land file: "SKL1", columns, rows, then packed with deflate: heights in steps of a meter from 100 m below
the sea, as differences (low bytes, then high bytes), and the share of open sky (one byte each, as
differences along the rows).
"""

import hashlib
import math
import struct
import zlib

import numpy as np
from PIL import Image

from tilemath import HALF, bounds

ZOOM = 13
CELLS = 128
# Cells along the edge of one tile in this map: about 48 m each around the Bay.
PER_TILE = 80
DIRECTIONS = 16


def open_sky(height, cell):
    """Share of the light from an even sky that reaches level ground between the hills around it."""
    rows, columns = height.shape
    total = np.zeros_like(height)
    reach = [1, 2, 3, 5, 7, 10, 14, 20, 28, 40, 56, 80, 112]
    for k in range(DIRECTIONS):
        a = 2 * math.pi * k / DIRECTIONS
        steepest = np.zeros_like(height)
        for r in reach:
            i, j = round(r * math.cos(a)), round(r * math.sin(a))
            here = np.s_[max(0, -j) : rows - max(0, j), max(0, -i) : columns - max(0, i)]
            there = np.s_[max(0, j) : rows - max(0, -j), max(0, i) : columns - max(0, -i)]
            rise = (height[there] - height[here]) / (cell * math.hypot(i, j))
            np.maximum(steepest[here], rise, out=steepest[here])
        total += 1 / (1 + steepest**2)
    return total / DIRECTIONS


def write(height, tiles, out):
    """Makes the file from the finished heights of the tiles. Returns its entry for the index."""
    have = {t for t in tiles if t[0] == ZOOM}
    xs, ys = [t[1] for t in have], [t[2] for t in have]
    x0, x1, y0, y1 = min(xs), max(xs) + 1, min(ys), max(ys) + 1
    big = np.zeros(((y1 - y0) * CELLS, (x1 - x0) * CELLS), np.float32)
    for z, x, y in have:
        big[(y - y0) * CELLS :, (x - x0) * CELLS :][:CELLS, :CELLS] = height[z, x, y][1 : CELLS + 1, 1 : CELLS + 1]
    size = ((x1 - x0) * PER_TILE, (y1 - y0) * PER_TILE)
    small = np.asarray(Image.fromarray(big).resize(size, Image.BOX))
    west, _, east, north = *bounds(ZOOM, x0, y0)[:2], bounds(ZOOM, x1 - 1, y0)[2], bounds(ZOOM, x0, y0)[3]
    south = bounds(ZOOM, x0, y1 - 1)[1]
    middle = math.atan(math.sinh((north + south) / 2 / HALF * math.pi))
    sky = open_sky(small, (east - west) / size[0] * math.cos(middle))
    q = np.round(np.clip(small + 100, 0, 65000)).astype(np.int64)
    r = q.copy()
    r[:, 1:] -= q[:, :-1]
    r[1:, :] -= q[:-1, :]
    r[1:, 1:] += q[:-1, :-1]
    f = np.where(r >= 0, 2 * r, -2 * r - 1).astype(np.uint16)
    data = (f & 255).astype(np.uint8).tobytes() + (f >> 8).astype(np.uint8).tobytes()
    # Six bits are plenty for a soft change of light.
    data += np.diff((np.round(sky * 63) * 4).astype(np.uint8), axis=1, prepend=0).astype(np.uint8).tobytes()
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    data = b"SKL1" + struct.pack("<II", *size) + c.compress(data) + c.flush()
    for old in out.glob("ground/land.*.map"):
        old.unlink()
    name = f"ground/land.{hashlib.sha256(data).hexdigest()[:10]}.map"
    (out / name).write_bytes(data)
    print(f"land: {size[0]} x {size[1]} cells, {len(data) / 1e6:.1f} MB", flush=True)
    # Edges in radians on the map, as the simulator counts them: east and north grow.
    return {"file": name, "bytes": len(data), "west": west / HALF * math.pi, "east": east / HALF * math.pi, "south": south / HALF * math.pi, "north": north / HALF * math.pi}
