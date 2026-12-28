"""
Puts up the lamps of a region: along streets, freeways and large bridges, on parking lots, and the red ones on
everything tall. Also stores the course of the main roads, on which the lights of far traffic run.

    python lamps.py --pack <folder of a finished pack> --raw <folder>

Runs after roads.py and city.py, 2 minutes. Places follow from the roads, so the files are a derived database under
the ODbL. How tall a kind of lamp is, how bright and in which color, the simulator decides.

File "SKN1", one for each map square of level 12: number of lamps, number of points of roads, then packed with deflate,
each kind of number for itself. Lamps: east and north from the southwestern corner in 1/65536 of the edge (two
bytes each, all low ones first), height of the foot above the sea in 0.1 m from -100 m (two bytes), way that the arm
points to in 1/256 of a turn, clockwise from north, kind (order of KINDS, 64 more close to water). They are shuffled:
any first part of the list stands for all of them. Points: the same place and height, then the kind of road, 128 more
at the first point of a way. They follow the traffic, about STEP apart.
"""

import argparse
import hashlib
import json
import math
import struct
import time
import zlib
from pathlib import Path

import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree

import city
from harbors import Water
from roads import PAINT, WIDTHS
from tilemath import HALF, bounds, tile_size
from trees import places, unpack

ZOOM = 12
KINDS = ("street", "avenue", "freeway", "lot", "red")
STREET, AVENUE, FREEWAY, LOT, RED = range(5)
SHORE = 64
FIRST = 128
# Way between two points of a road with traffic, m.
STEP = 48.0
# For the kinds of roads.py: kind of lamp, way between two lamps, and whether they stand on both sides in turn.
ROWS = {0: (FREEWAY, 58, False), 1: (FREEWAY, 52, False), 2: (AVENUE, 46, False), 3: (AVENUE, 36, True), 4: (AVENUE, 36, True), 5: (STREET, 34, True), 6: (STREET, 42, True)}
BUSY = (0, 1, 2, 3, 4)
# Tops of landmarks: latitude, longitude, height above the sea, m.
TOPS = (
    (37.81409, -122.47791, 227.6), (37.82550, -122.47935, 227.6), (37.75524, -122.45290, 552.5), (37.75524, -122.45290, 430.0), (37.75524, -122.45290, 340.0),
    (37.78978, -122.39692, 331.0), (37.79517, -122.40279, 265.0), (37.81527, -122.35851, 160.0), (37.87206, -122.25783, 191.0), (37.42762, -122.16699, 112.0),
    (37.79165, -122.38395, 158.0), (37.79434, -122.38126, 158.0), (37.80010, -122.37550, 158.0), (37.80275, -122.37285, 158.0),
)


def scale_at(my):
    return np.cos(np.arctan(np.sinh(np.asarray(my) / HALF * math.pi)))


def to_map(lat, lon):
    return np.asarray(lon) / 180 * HALF, np.arcsinh(np.tan(np.radians(lat))) / math.pi * HALF


def ways_of(pack, index, bridges):
    """Kind, points on the map and heights of the deck, for each piece of road."""
    zoom = index["bridgeZoom" if bridges else "zoom"]
    for x, y, tag, _ in index["bridges" if bridges else "tiles"]:
        n, m, raw = unpack(pack / "roads" / f"{'bridge_' if bridges else ''}{x}_{y}.{tag}.roads", b"SKR1")
        count, kind = raw[:n], raw[n : 2 * n]
        west, south, _, north = bounds(zoom, x, y)
        p, first = places(raw, count, 2 * n, n, m, 0.25)
        p = p / scale_at((south + north) / 2) + (west, south)
        deck = None
        if bridges:
            f = sum(raw[2 * n + (6 + s) * m : 2 * n + (7 + s) * m].astype(np.int64) << 8 * s for s in range(3))
            v = np.cumsum(np.where(f & 1, -((f + 1) >> 1), f >> 1))
            deck = (v - np.repeat(np.concatenate([[0], v])[first], count)) * 0.1
        for k, s, c in zip(kind.tolist(), first.tolist(), count.tolist()):
            yield k, p[s : s + c], None if deck is None else deck[s : s + c]


def along(q, scale):
    return np.concatenate([[0], np.cumsum(np.hypot(*np.diff(q, axis=0).T))]) * scale


def walk(q, h, way, s):
    """Places at the ways `s`, their directions, and heights of the deck."""
    at = np.stack([np.interp(s, way, q[:, k]) for k in (0, 1)], 1)
    k = np.clip(np.searchsorted(way, s, "right") - 1, 0, len(q) - 2)
    d = q[k + 1] - q[k]
    d = d / np.maximum(np.hypot(*d.T), 1e-9)[:, None]
    return at, d, np.full(len(s), np.nan) if h is None else np.interp(s, way, h)


def thin_out(p, order, apart):
    """Keeps places, the first in `order` before others, that are at least `apart` from each other."""
    tree, keep = cKDTree(p), np.ones(len(p), bool)
    near = tree.query_pairs(apart, output_type="ndarray")
    rank = np.empty(len(p), np.int64)
    rank[order] = np.arange(len(p))
    # The better one of each pair, in the order of the better ones.
    good, bad = np.where((rank[near[:, 0]] < rank[near[:, 1]])[:, None], near, near[:, ::-1]).T
    turn = np.argsort(rank[good])
    for g, b in zip(good[turn].tolist(), bad[turn].tolist()):
        if keep[g]:
            keep[b] = False
    return keep


def towns(raw):
    """How many buildings stand around a place."""
    import pyarrow.parquet as pq

    b = pq.read_table(raw / "shapes" / "buildings.parquet", columns=["bbox"])["bbox"].combine_chunks()
    x, y = to_map(np.asarray(b.field("ymin"), np.float64), np.asarray(b.field("xmin"), np.float64))
    cell, low = 320.0, np.floor(np.array([x.min(), y.min()]) / 320.0).astype(int) - 2
    i, j = np.floor(x / cell).astype(int) - low[0], np.floor(y / cell).astype(int) - low[1]
    count = np.zeros((i.max() + 4, j.max() + 4), np.float32)
    np.add.at(count, (i, j), 1)
    around = ndimage.uniform_filter(count, 3, mode="constant") * 9

    def at(q):
        k = np.clip(np.floor(q / cell).astype(int) - low, 0, np.array(around.shape) - 1)
        return around[k[:, 0], k[:, 1]]

    return at


def roofs(pack):
    """Two corners of every roof that is 60 m or more above the ground."""
    town = json.loads((pack / "city" / "index.json").read_text("utf-8"))
    out = []
    for x, y, tag, _ in town["tall"]:
        n, m, raw = unpack(pack / "city" / f"tall_{x}_{y}.{tag}.city", b"SKC1")
        west, south, _, north = bounds(town["tallZoom"], x, y)
        p, first = places(raw, raw[:n], 9 * n, n, m, 0.25)
        p = p / scale_at((south + north) / 2) + (west, south)
        high = (raw[n : 2 * n].astype(int) + 256 * raw[2 * n : 3 * n].astype(int)) / 10
        foot = (raw[3 * n : 4 * n].astype(int) + 256 * raw[4 * n : 5 * n].astype(int)) / 10 - 100
        for s, c, h, f in zip(first.tolist(), raw[:n].tolist(), high.tolist(), foot.tolist()):
            if h >= 60:
                q = p[s : s + c]
                a = int(np.argmax(q[:, 0] + q[:, 1]))
                b = int(np.argmax(np.hypot(*(q - q[a]).T)))
                out += [(*(q[k] * 0.94 + q.mean(0) * 0.06), f + h + 1.5) for k in (a, b)]
    return np.array(out)


def two(v):
    v = np.clip(np.round(v), 0, 65535).astype(np.uint32)
    return (v & 255).astype(np.uint8).tobytes() + (v >> 8).astype(np.uint8).tobytes()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--pack", required=True)
    p.add_argument("--raw", required=True)
    a = p.parse_args()
    start, pack, raw = time.time(), Path(a.pack), Path(a.raw)
    index = json.loads((pack / "index.json").read_text("utf-8"))
    roads = json.loads((pack / "roads" / "index.json").read_text("utf-8"))
    ground, water = city.Ground(pack, raw, index), Water(pack, index)
    houses = towns(raw)
    print(f"buildings {time.time() - start:.0f} s", flush=True)

    ways = [(k, q, None) for k, q, _ in ways_of(pack, roads, False)]
    decks = list(ways_of(pack, roads, True))
    # Freeways are dark except where ramps join them.
    ramps = np.concatenate([q for k, q, _ in ways + decks if k % PAINT == 1])
    ramp_tree = cKDTree(ramps)
    lamps, points, body, half = [], [], [], []
    for n, (kind, q, h) in enumerate(ways + decks):
        kind %= PAINT
        scale = float(scale_at(q[0, 1]))
        way = along(q, scale)
        if way[-1] < 3 or kind in (8, 9):
            continue
        if h is None and kind != 10:
            s = np.arange(0, way[-1] + 4, 4.0)
            at, _, _ = walk(q, h, way, np.minimum(s, way[-1]))
            body.append(at), half.append(np.full(len(at), WIDTHS[kind] / 2))
        if kind == 10:
            s = np.arange(6, way[-1], 9.0)
            at, d, z = walk(q, h, way, s)
            lamps.append(np.column_stack([at, z, np.arctan2(d[:, 0], d[:, 1]), np.full(len(s), LOT), np.zeros(len(s))]))
        elif kind in ROWS:
            lamp, gap, turns = ROWS[kind]
            large = h is not None and way[-1] > 400
            if h is not None and not large and kind > 1:
                gap *= 1.2
            count = max(1, round(way[-1] / gap)) if way[-1] > gap * 0.4 else 0
            s = (np.arange(count) + 0.5) * way[-1] / max(count, 1)
            at, d, z = walk(q, h, way, s)
            side = np.where(np.arange(count) % 2 == 0, 1.0, -1.0) if turns else np.ones(count)
            right = np.stack([d[:, 1], -d[:, 0]], 1)
            off = WIDTHS[kind] / 2 + (0.4 if h is not None else 0.9)
            at = at + right * (side * off / scale)[:, None]
            arm = np.arctan2(-right[:, 0] * side, -right[:, 1] * side)
            good = np.ones(count, bool)
            if kind == 0 and not large and count:
                good = ramp_tree.query(at)[0] * scale < 130
            lamps.append(np.column_stack([at, z, arm, np.full(count, lamp), np.full(count, 10 - kind)])[good])
        if kind in BUSY and way[-1] > STEP * 0.6:
            count = max(1, round(way[-1] / STEP))
            at, _, z = walk(q, h, way, np.linspace(0, way[-1], count + 1))
            mark = np.full(count + 1, kind)
            mark[0] += FIRST
            points.append(np.column_stack([at, z, mark]))
    lamps, points, body, half = (np.concatenate(v) for v in (lamps, points, body, half))
    scale = float(scale_at(lamps[:, 1].mean()))
    print(f"{len(lamps)} places for lamps, {len(points)} points of roads, {time.time() - start:.0f} s", flush=True)

    # Streets in the open country are dark, and so are the last houses.
    on_deck = ~np.isnan(lamps[:, 2])
    around = houses(lamps[:, :2])
    need = np.select([lamps[:, 4] == STREET, lamps[:, 4] == AVENUE], [70, 45], 8)
    random = np.random.default_rng(4)
    lamps = lamps[on_deck | (around > need * random.uniform(0.6, 1.4, len(lamps)))]
    # Not on the pavement of another road.
    tree = cKDTree(body)
    way, near = tree.query(lamps[:, :2], k=6)
    clear = (way * scale >= half[near] - 0.3).all(1) | ~np.isnan(lamps[:, 2])
    lamps = lamps[clear]
    lot = lamps[:, 4] == LOT
    order = np.argsort(-lamps[:, 5] + random.random(len(lamps)) * 0.5)
    keep = np.zeros(len(lamps), bool)
    for those, apart in ((~lot, 19.0), (lot, 27.0)):
        n = np.flatnonzero(those)
        rank = np.argsort(np.argsort(order.argsort()[n]))
        keep[n] = thin_out(lamps[n, :2], np.argsort(rank), apart / scale)
    lamps = lamps[keep]
    print(f"{len(lamps)} lamps stay, {time.time() - start:.0f} s", flush=True)

    x, y = to_map(*np.array(TOPS)[:, :2].T)
    high = np.concatenate([np.column_stack([x, y, np.array(TOPS)[:, 2]]), roofs(pack)])
    lamps = np.concatenate([lamps, np.column_stack([high, np.zeros(len(high)), np.full(len(high), RED), np.zeros(len(high))])])

    size, out = tile_size(ZOOM), pack / "lamps"
    out.mkdir(exist_ok=True)
    for old in out.glob("*.lamps"):
        old.unlink()
    tile = lambda q: np.stack([np.floor((q[:, 0] + HALF) / size), np.floor((HALF - q[:, 1]) / size)], 1).astype(int)

    def on_ground(q, z):
        """Heights: of the deck where there is one, else of the ground."""
        low = np.isnan(z)
        if low.any():
            h = ground.height(q[low, 0], q[low, 1])
            z = z.copy()
            z[low] = 0 if h is None else h
        return z

    own, course = tile(lamps), tile(points)
    # A way stays in the file of its first point.
    head = np.maximum.accumulate(np.where(points[:, 3] >= FIRST, np.arange(len(points)), 0))
    course = course[head]
    entries, kinds = [], np.zeros(len(KINDS), int)
    for key in sorted({*map(tuple, own.tolist()), *map(tuple, course.tolist())}):
        west, south, east, north = bounds(ZOOM, *key)
        l, r = lamps[(own == key).all(1)], points[(course == key).all(1)]
        l = l[random.permutation(len(l))]
        lz, rz = on_ground(l[:, :2], l[:, 2]), on_ground(r[:, :2], r[:, 2])
        shore = np.zeros(len(l), bool)
        # Houses hide most lamps behind the first row from the water, so the farther back, the fewer of them count.
        for reach, share in ((40, 1), (110, 0.7), (240, 0.25), (420, 0.12), (650, 0.06), (950, 0.04)):
            some = random.random(len(l)) < share
            for turn in np.arange(8) * math.pi / 4 + reach:
                shore |= some & water.at(l[:, 0] + math.cos(turn) * reach / scale, l[:, 1] + math.sin(turn) * reach / scale)
        kind = l[:, 4].astype(int)
        kinds += np.bincount(kind, minlength=len(KINDS))
        unit = lambda v, low: (v - low) / size * 65536
        # Roads run on a little beyond their square: half an edge on every side has room in the numbers.
        wide = lambda v, low: ((v - low) / size + 0.5) * 32768
        parts = [
            two(unit(l[:, 0], west)), two(unit(l[:, 1], south)), two((lz + 100) * 10),
            (np.round(l[:, 3] / (2 * math.pi) * 256).astype(int) & 255).astype(np.uint8).tobytes(), (kind + SHORE * shore).astype(np.uint8).tobytes(),
            two(wide(r[:, 0], west)), two(wide(r[:, 1], south)), two((rz + 100) * 10), r[:, 3].astype(np.uint8).tobytes(),
        ]
        c = zlib.compressobj(9, zlib.DEFLATED, -15)
        data = b"SKN1" + struct.pack("<II", len(l), len(r)) + c.compress(b"".join(parts)) + c.flush()
        tag = hashlib.sha256(data).hexdigest()[:10]
        (out / f"{key[0]}_{key[1]}.{tag}.lamps").write_bytes(data)
        entries.append([*key, tag, len(data)])
    (out / "index.json").write_text(json.dumps({"zoom": ZOOM, "tiles": entries}, separators=(",", ":")), "utf-8")
    (out / "SOURCES.md").write_text(SOURCES, "utf-8")
    index["lamps"] = "lamps/index.json"
    (pack / "index.json").write_text(json.dumps(index, separators=(",", ":")), "utf-8")
    print(f"lamps: {len(entries)} squares, {', '.join(f'{n} {k}' for n, k in zip(kinds, KINDS))}, {len(points)} points of roads, {sum(e[3] for e in entries) / 1e6:.1f} MB, {time.time() - start:.0f} s")


SOURCES = """# Lamps

- **Places of lamps and course of main roads:** worked out from the roads and buildings of this pack, (c) OpenStreetMap contributors, Overture Maps Foundation, Microsoft, Esri, https://www.openstreetmap.org/copyright. They are not surveyed: real lamps stand elsewhere.

The files in this folder are a database derived from OpenStreetMap and are offered under the Open Database License 1.0: https://opendatacommons.org/licenses/odbl/1-0/
"""


if __name__ == "__main__":
    main()
