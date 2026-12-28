"""
Packs the buildings of a region, one file for each map tile of level 15, tall ones apart.

    python city.py --pack <folder of a finished pack> --raw <folder>

Outlines come from OpenStreetMap and other open maps (joined by Overture Maps), so the files are a
derived database under the ODbL.

City file: "SKC1", number of buildings, number of corners, then packed with deflate, one kind of value
after the other, buildings from tall to low:
  corners of each building (1 byte), height in 0.1 m (2), ground below it in 0.1 m from 100 m below the
  sea (2), color of the roof (3), kind (1): style in the low three bits, then two bits for the roof
  (flat, hipped, gabled), then three bits by chance;
  corners in 0.25 m from the southwestern corner of the tile, east and north: for each building the
  first one, then differences, folded so that small ones are small numbers (low bytes, high bytes).
The file "tall" holds the same for all buildings from 22 m, for squares of level 11. The file "block"
holds what stands wall to wall as one shape, for squares of level 13: that is enough from some way off.
"""

import argparse
import hashlib
import json
import math
import struct
import time
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from scipy.spatial import cKDTree

from build import in_turn
from tilemath import HALF, bounds, tile_size, workers

ZOOM = 15
TALL_ZOOM = 11
TALL_FROM = 22.0
BLOCK_ZOOM = 13
# Edge length of the grid on which neighbors are joined, m, and the smallest block, m2.
BLOCK_CELL = 3.0
BLOCK_AREA = 420
STEP = 0.25
# Buildings under a bridge end this far below its road, m.
ROOM = 1.4
CELLS = 128
# Small houses within 32 m that make a row: more than detached houses on their lots ever have.
ROW_NEIGHBORS = 13
HOUSE, ROW, FLATS, OFFICE, SHOP, SHED, CIVIC, TOWER = range(8)
TANKS = ("storage_tank", "silo", "digester")
KINDS = {
    **dict.fromkeys(("house", "detached", "semidetached_house", "farm", "bungalow", "static_caravan", "cabin"), HOUSE),
    **dict.fromkeys(("terrace",), ROW),
    **dict.fromkeys(("apartments", "dormitory", "residential", "hotel"), FLATS),
    **dict.fromkeys(("office", "hospital", "government"), OFFICE),
    **dict.fromkeys(("retail", "commercial", "supermarket", "kiosk", "shop"), SHOP),
    **dict.fromkeys(("industrial", "warehouse", "hangar", "garage", "garages", "shed", "carport", "roof", "parking", "barn", "greenhouse"), SHED),
    **dict.fromkeys(("terminal", "transportation", "train_station"), TOWER),
    **dict.fromkeys(("school", "church", "university", "college", "public", "civic", "library", "museum", "cathedral", "chapel"), CIVIC),
}


def keep(store, key, value, most):
    """Remembers a value and forgets the oldest ones: a whole region of pictures would fill the memory."""
    while len(store) >= most:
        del store[next(iter(store))]
    store[key] = value
    return value


class Ground:
    """Heights from the finest tile of a finished pack, and colors from the finest raw picture."""

    def __init__(self, pack, raw, index):
        self.pack, self.raw = pack, raw
        self.tags = {tuple(t[:3]): t[3] for t in index["tiles"] if t[0] >= 13}
        self.heights, self.pictures = {}, {}

    def height_tile(self, key):
        if key not in self.heights:
            z, x, y = key
            d = (self.pack / "ground" / str(z) / str(x) / f"{y}.{self.tags[key]}.tile").read_bytes()
            n, _, low, step = struct.unpack("<IIff", d[4:20])
            raw = np.frombuffer(zlib.decompress(d[20 : 20 + n], -15), np.uint8)
            side = CELLS + 3
            f = raw[: side * side].astype(np.int64) + 256 * raw[side * side : 2 * side * side].astype(np.int64)
            q = np.where(f & 1, -((f + 1) >> 1), f >> 1).reshape(side, side).cumsum(0).cumsum(1) % 65536
            return keep(self.heights, key, (low + q * step).astype(np.float32), 600)
        return self.heights[key]

    def picture(self, key):
        if key not in self.pictures:
            file = self.raw / "pictures" / "{}_{}_{}.png".format(*key)
            file = file if file.exists() else self.raw / "parents" / "{}_{}_{}.png".format(*key)
            return keep(self.pictures, key, np.asarray(Image.open(file).convert("RGB")) if file.exists() else None, 160)
        return self.pictures[key]

    def at(self, mx, my, finest, get):
        """Calls `get(key, u, v)` for the points of each finest tile; u and v run from 0 to 1."""
        out, todo = None, np.ones(len(mx), bool)
        for z in range(finest, 12, -1):
            size = tile_size(z)
            x, y = np.floor((mx + HALF) / size).astype(int), np.floor((HALF - my) / size).astype(int)
            for tx, ty in {*zip(x[todo].tolist(), y[todo].tolist())}:
                if (z, tx, ty) not in self.tags:
                    continue
                hit = todo & (x == tx) & (y == ty)
                value = get((z, tx, ty), (mx[hit] + HALF) / size - tx, (HALF - my[hit]) / size - ty)
                if value is None:
                    continue
                if out is None:
                    out = np.zeros((len(mx),) + value.shape[1:], np.float32)
                out[hit] = value
                todo &= ~hit
            if not todo.any():
                break
        return out

    def height(self, mx, my):
        def get(key, u, v):
            h = self.height_tile(key)
            # The simulator draws triangles between every second height: things stand on those.
            x, y = u * CELLS / 2, v * CELLS / 2
            i, j = (np.clip(w.astype(int), 0, CELLS // 2 - 1) for w in (x, y))
            f, g = x - i, y - j
            a, b, c, d = (h[2 * (j + q) + 1, 2 * (i + p) + 1] for q in (0, 1) for p in (0, 1))
            return np.where(f + g <= 1, a + (b - a) * f + (c - a) * g, d + (c - d) * (1 - f) + (b - d) * (1 - g))

        return self.at(mx, my, 17, get)

    def color(self, mx, my):
        def get(key, u, v):
            p = self.picture(key)
            return None if p is None else p[np.minimum((v * 512).astype(int), 511), np.minimum((u * 512).astype(int), 511)].astype(np.float32)

        return self.at(mx, my, 16, get)


def outlines(shape):
    """Outer rings of a polygon or of several, from their binary form."""
    kind = struct.unpack_from("<I", shape, 1)[0]
    at, count = 5, 1
    if kind == 6:
        count = struct.unpack_from("<I", shape, 5)[0]
        at = 9
    elif kind != 3:
        return
    for _ in range(count):
        if kind == 6:
            at += 5
        rings = struct.unpack_from("<I", shape, at)[0]
        at += 4
        for ring in range(rings):
            n = struct.unpack_from("<I", shape, at)[0]
            if ring == 0:
                yield np.frombuffer(shape, "<f8", 2 * n, at + 4).reshape(n, 2)
            at += 4 + 16 * n


def simplify(p, slack):
    """Leaves out corners that change the outline by less than `slack` meters (Douglas and Peucker)."""
    keep = np.zeros(len(p), bool)
    far = int(np.argmax(((p - p[0]) ** 2).sum(1)))
    keep[[0, far]] = True
    todo = [(0, far), (far, len(p))]
    while todo:
        a, b = todo.pop()
        if b - a < 2:
            continue
        s, e = p[a], p[b % len(p)]
        d = e - s
        n = math.hypot(*d)
        q = p[a + 1 : b] - s
        off = np.abs(q[:, 0] * d[1] - q[:, 1] * d[0]) / n if n > 1e-6 else np.hypot(q[:, 0], q[:, 1])
        k = int(np.argmax(off))
        if off[k] > slack:
            keep[a + 1 + k] = True
            todo += [(a, a + 1 + k), (a + 1 + k, b)]
    return p[keep]


def area_of(p):
    x, y = p[:, 0], p[:, 1]
    return 0.5 * float(np.dot(x, np.roll(y, -1)) - np.dot(np.roll(x, -1), y))


def rim(filled):
    """The longest outline of a filled shape on a grid, counterclockwise with the rows going up."""
    f = np.pad(filled, 1)
    after = {}
    # Every edge between inside and outside, with the inside on its left.
    for dy, dx, a, b in ((-1, 0, (0, 0), (1, 0)), (1, 0, (1, 1), (0, 1)), (0, -1, (0, 1), (0, 0)), (0, 1, (1, 0), (1, 1))):
        y, x = np.nonzero(f & ~np.roll(f, (-dy, -dx), (0, 1)))
        for i, j in zip(x.tolist(), y.tolist()):
            after.setdefault((i + a[0], j + a[1]), []).append((i + b[0], j + b[1]))
    best = []
    while after:
        start = next(iter(after))
        loop, at = [], start
        while at in after:
            loop.append(at)
            following = after[at].pop()
            if not after[at]:
                del after[at]
            at = following
        if len(loop) > len(best):
            best = loop
    return np.array(best, float) - 1


def make_blocks(buildings, side):
    """Joins buildings that touch into shapes with one height each."""
    n = int(math.ceil(side / BLOCK_CELL)) + 2
    number = Image.new("I", (n, n), 0)
    draw = ImageDraw.Draw(number)
    for k, b in enumerate(buildings):
        draw.polygon([tuple(q) for q in (b[4] / BLOCK_CELL + 0.5).tolist()], fill=k + 1)
    number = np.asarray(number)
    filled = ndimage.binary_closing(np.pad(number > 0, 2), iterations=1)[2:-2, 2:-2]
    label, count = ndimage.label(filled)
    if not count:
        return []
    top = np.array([0.0] + [b[0] + b[1] for b in buildings])
    base = np.array([0.0] + [b[1] for b in buildings])
    color = np.array([[0.0, 0, 0]] + [b[2] for b in buildings])
    kind = np.array([0] + [b[3] for b in buildings])
    out = []
    for k, place in enumerate(ndimage.find_objects(label), 1):
        mine = label[place] == k
        if mine.sum() * BLOCK_CELL**2 < BLOCK_AREA:
            continue
        who = number[place][mine]
        who = who[who > 0]
        if len(who) == 0:
            continue
        p = rim(mine) + (place[1].start, place[0].start)
        p = simplify((p - 0.5) * BLOCK_CELL, 4.5)
        if len(p) < 3 or area_of(p) < BLOCK_AREA * 0.6:
            continue
        low = float(np.quantile(base[who], 0.1))
        styles = np.bincount(kind[who] & 7, minlength=8)
        chosen = int(who[len(who) // 2])
        # No pitched roofs: from afar their middle height counts.
        look = int(styles.argmax()) | (int(kind[chosen]) >> 5) << 5
        out.append((max(3.0, float(np.median(top[who])) - low - 0.4), low, color[who].mean(0), look, p[:200]))
    return out


SOURCES = """# Buildings

- **Outlines, heights and kinds:** Overture Maps, release 2026-12-16, https://overturemaps.org: (c) OpenStreetMap contributors, Overture Maps Foundation, Microsoft, Esri community maps. Simplified, missing heights estimated, packed.
- **Colors of roofs:** USDA National Agriculture Imagery Program, U.S. public domain.

The files in this folder are a database derived from OpenStreetMap and are offered under the Open Database License 1.0: https://opendatacommons.org/licenses/odbl/1-0/
"""

ground, PLACES, HALLS, DECKS, LANES = None, [], [], np.zeros((0, 3)), np.zeros((0, 2))


def begin(pack, raw):
    global ground, PLACES, HALLS, DECKS, LANES
    from landmarks import REPLACED

    PLACES = [(lon / 180 * HALF, math.asinh(math.tan(math.radians(lat))) / math.pi * HALF, reach, least) for (lat, lon), reach, least in REPLACED]
    HALLS = halls(raw)
    if (raw / "decks.npy").exists():
        DECKS = np.load(raw / "decks.npy")
    if (raw / "lanes.npy").exists():
        LANES = np.load(raw / "lanes.npy")
    ground = Ground(pack, raw, json.loads((pack / "index.json").read_text("utf-8")))


def halls(raw):
    """Outlines of airport terminals in map meters."""
    out = []
    for file in sorted((raw / "airports").glob("*.json")):
        for e in json.loads(file.read_text("utf-8"))["elements"]:
            if e.get("tags", {}).get("aeroway") != "terminal":
                continue
            rings = [e["geometry"]] if "geometry" in e else [m["geometry"] for m in e.get("members", []) if m.get("role") == "outer" and "geometry" in m]
            for g in rings:
                lat, lon = np.array([q["lat"] for q in g]), np.array([q["lon"] for q in g])
                out.append(np.stack([lon / 180 * HALF, np.arcsinh(np.tan(np.radians(lat))) / math.pi * HALF], 1))
    return out


def in_hall(q):
    """Whether a place in map meters lies in a terminal."""
    for p in HALLS:
        if len(p) > 3 and (p.min(0) < q).all() and (p.max(0) > q).all():
            a, b = p, np.roll(p, -1, 0)
            side = (a[:, 1] > q[1]) != (b[:, 1] > q[1])
            x = a[side, 0] + (q[1] - a[side, 1]) / (b[side, 1] - a[side, 1]) * (b[side, 0] - a[side, 0])
            if (x > q[0]).sum() % 2:
                return True
    return False


def is_round(p):
    """Tanks and silos: every corner is as far from the middle as the others."""
    if len(p) < 8:
        return False
    far = np.hypot(*(p - (p.min(0) + p.max(0)) / 2).T)
    return bool(np.ptp(far) < 0.09 * far.mean())


def within(p, places):
    """Those of some places (east, north, more) that lie inside an outline in map meters."""
    near = places[((places[:, :2] > p.min(0)) & (places[:, :2] < p.max(0))).all(1)]
    if not len(near):
        return near
    odd = np.zeros(len(near), bool)
    for a, b in zip(p, np.roll(p, -1, 0)):
        cross = (a[1] > near[:, 1]) != (b[1] > near[:, 1])
        if cross.any():
            odd ^= cross & (a[0] + (near[:, 1] - a[1]) / ((b[1] - a[1]) or 1) * (b[0] - a[0]) > near[:, 0])
    return near[odd]


def under_deck(p, decks):
    """The lowest height of a road on a bridge over an outline in map meters, or infinity."""
    return within(p, decks)[:, 2].min(initial=np.inf)


def replaced(at, height, scale):
    """Whether a landmark (landmarks.py) stands here in the place of this building."""
    for x, y, reach, least in PLACES:
        if height >= least and math.hypot(at[0] - x, at[1] - y) * scale < reach:
            return True
    return False


def read_part(job):
    """All buildings of one tile, ready to be written."""
    (x, y), rows = job
    west, south, east, north = bounds(ZOOM, x, y)
    scale = math.cos(math.atan(math.sinh((north + south) / 2 / HALF * math.pi)))
    out, points, owner = [], [], []
    for shape, height, floors, low, kind, group, roof in rows:
        for ring in outlines(shape):
            m = np.stack([ring[:-1, 0] / 180 * HALF, np.arcsinh(np.tan(np.radians(ring[:-1, 1]))) / math.pi * HALF], 1)
            if len(m) < 3:
                continue
            p = (m - (west, south)) * scale
            # Large buildings may keep larger notches to themselves: nobody sees them from the air.
            p = simplify(p, 1.1 if len(p) < 40 else 2.0)[:120]
            size = area_of(p) if len(p) > 2 else 0
            if abs(size) < 12:
                continue
            if size < 0:
                p, size = p[::-1], -size
            out.append([p, height, floors, low or 0.0, kind, group, roof, size])
    if not out:
        return (x, y), [], None, []
    middle = np.array([b[0].mean(0) for b in out])
    size = np.array([b[7] for b in out])

    # Heights: known ones, or from floors, or from the neighbors.
    height = np.array([b[1] if b[1] and b[1] > 1.5 else (b[2] * 3.3 + 1 if b[2] else np.nan) for b in out], float)
    known = np.isfinite(height)
    if known.sum() >= 3 and not known.all():
        near = cKDTree(middle[known]).query(middle[~known], k=min(7, int(known.sum())))[1]
        guess = np.median(height[known][near], 1)
        height[~known] = np.clip(guess * np.clip((size[~known] / 160) ** 0.12, 0.6, 1.3), 2.6, 14)
    height = np.where(np.isfinite(height), height, np.clip(3.2 + size**0.5 * 0.12, 2.8, 8))
    height = np.clip(height, 2.4, 400)

    # Colors of the roofs: middle value of some places well inside.
    spots, whose = [], []
    for n, b in enumerate(out):
        c = middle[n]
        inside = np.concatenate([[c], c + (b[0][:: max(1, len(b[0]) // 6)] - c) * 0.55])
        spots.append(inside)
        whose += [n] * len(inside)
    whose = np.array(whose)
    m = np.concatenate(spots) / scale + (west, south)
    seen = ground.color(m[:, 0], m[:, 1])
    color = np.full((len(out), 3), 120.0)
    if seen is not None:
        order = np.lexsort((seen.sum(1), whose))
        first = np.searchsorted(whose[order], np.arange(len(out)))
        count = np.bincount(whose, minlength=len(out))
        # Shadows of neighbors and trees are dark: a little above the middle is right more often.
        color = seen[order][first + (count * 0.6).astype(int)]

    # The lowest ground at the corners, so that no wall hangs in the air.
    corners = np.concatenate([b[0] for b in out]) / scale + (west, south)
    owner = np.repeat(np.arange(len(out)), [len(b[0]) for b in out])
    level = ground.height(corners[:, 0], corners[:, 1])
    level = np.zeros(len(corners)) if level is None else level
    lowest = np.full(len(out), np.inf)
    np.minimum.at(lowest, owner, level)
    average = np.bincount(owner, level) / np.bincount(owner)

    # Narrow houses side by side stand in rows, as in San Francisco.
    small = (size < 330) & (height < 16)
    beside = np.zeros(len(out), int)
    if small.sum() > 8:
        t = cKDTree(middle[small])
        beside[small] = [len(v) - 1 for v in t.query_ball_point(middle[small], 32)]
    # Large houses far from homes are offices, not flats.
    homes = np.full(len(out), 99)
    is_home = (size < 330) & (height < 10)
    if (~is_home).any():
        homes[~is_home] = [len(v) for v in cKDTree(middle[is_home]).query_ball_point(middle[~is_home], 110)] if is_home.any() else 0
    spread = 400 / scale
    decks = DECKS[((DECKS[:, :2] > (west - spread, south - spread)) & (DECKS[:, :2] < (east + spread, north + spread))).all(1)]
    lanes = LANES[((LANES > (west - spread, south - spread)) & (LANES < (east + spread, north + spread))).all(1)]
    chance = np.random.default_rng(x * 65536 + y).integers(0, 8, len(out))
    done = []
    for n, b in enumerate(out):
        p, tall, area = b[0], float(height[n]), size[n]
        style = TOWER if HALLS and in_hall(middle[n] / scale + (west, south)) else KINDS.get(b[4])
        if style is None:
            style = {"residential": None, "commercial": SHOP, "education": CIVIC, "civic": CIVIC, "religious": CIVIC, "industrial": SHED, "agricultural": SHED, "outbuilding": SHED, "medical": OFFICE}.get(b[5])
        if b[4] in TANKS or (style is None and is_round(p)):
            style = SHED
        if style is None or (style == HOUSE and beside[n] >= ROW_NEIGHBORS):
            if beside[n] >= ROW_NEIGHBORS and tall > 5:
                style = ROW
            elif area < 480 and tall < 10:
                style = HOUSE
            elif area > 2600 and tall < 15:
                style = SHED
            elif tall > 26:
                style = OFFICE
            elif area > 700 and tall < 8:
                style = SHOP
            else:
                style = OFFICE if homes[n] < 9 and area > 260 else FLATS
        if style == SHOP and tall > 8.5:
            style = OFFICE
        if style in (OFFICE, SHOP, FLATS) and tall > 60:
            style = TOWER if chance[n] < 5 else OFFICE
        kind = b[6]
        if kind in ("flat",):
            roof = 0
        elif kind in ("gabled", "gambrel", "saltbox", "skillion"):
            roof = 2
        elif kind in ("hipped", "pyramidal", "half_hipped", "dome", "round", "mansard", "onion"):
            roof = 1
        elif style == HOUSE and area > 45:
            roof = 2 if chance[n] < 3 else 1
        elif style == ROW and chance[n] < 2:
            roof = 2
        else:
            roof = 0
        base = lowest[n] + b[3] if b[3] > 0 else lowest[n] - 0.6
        top = average[n] + tall
        if len(decks):
            top = min(top, under_deck(p / scale + (west, south), decks) - ROOM)
            if top < base + 2:
                done.append(None)
                continue
        if len(lanes) and len(within(p / scale + (west, south), lanes)) > 1:
            # A freeway or main road runs through: only a roof stands there, as over a toll plaza.
            base = average[n] + max(tall - 1.6, 5.4)
            top = base + 1.6
        done.append((max(2.0, top - base), base, color[n], style | roof << 3 | int(chance[n]) << 5, p))
    done = [d for d, c in zip(done, middle) if d and not replaced(c / scale + (west, south), d[0], scale)]
    done.sort(key=lambda d: -d[0])
    low = [d for d in done if d[0] < TALL_FROM]
    high = [d for d in done if d[0] >= TALL_FROM]
    return (x, y), high, pack_city(low), make_blocks(low, (east - west) * scale)


def pack_city(buildings):
    if not buildings:
        return None
    count = np.array([len(b[4]) for b in buildings], np.uint8)
    height = np.round(np.array([b[0] for b in buildings]) * 10).astype("<u2")
    base = np.round(np.clip(np.array([b[1] for b in buildings]) + 100, 0, 6500) * 10).astype("<u2")
    color = (np.clip(np.stack([b[2] for b in buildings]), 0, 255).astype(np.uint8) >> 2) << 2
    kind = np.array([b[3] for b in buildings], np.uint8)
    corners = np.round(np.concatenate([b[4] for b in buildings]) / STEP).astype(np.int64)
    first = np.concatenate([[0], np.cumsum(count, dtype=np.int64)[:-1]])
    d = np.diff(corners, axis=0, prepend=0)
    d[first] = corners[first]
    d = np.where(d >= 0, 2 * d, -2 * d - 1)
    parts = [count.tobytes(), np.stack([height & 255, height >> 8]).astype(np.uint8).tobytes(), np.stack([base & 255, base >> 8]).astype(np.uint8).tobytes()]
    parts += [color[:, k].tobytes() for k in range(3)] + [kind.tobytes()]
    for k in (0, 1):
        # Three bytes hold the first corners of the large squares as well.
        parts += [((d[:, k] >> s) & 255).astype(np.uint8).tobytes() for s in (0, 8, 16)]
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    body = c.compress(b"".join(parts)) + c.flush()
    return b"SKC1" + struct.pack("<II", len(buildings), len(corners)) + body


def load_rows(raw):
    """Buildings by tile: shape, height, floors, lowest point, class, group and kind of the roof."""
    import pyarrow as pa
    import pyarrow.compute as pc
    import pyarrow.parquet as pq

    columns = ["geometry", "height", "num_floors", "min_height", "class", "subtype", "roof_shape", "bbox", "is_underground"]
    whole = pq.read_table(raw / "shapes" / "buildings.parquet", columns=columns + ["has_parts"])
    # Where a building is described part by part, the parts are the better picture of it.
    whole = whole.filter(pc.invert(whole["has_parts"].fill_null(False))).drop_columns("has_parts")
    parts = pq.read_table(raw / "shapes" / "parts.parquet", columns=[c for c in columns if c not in ("class", "subtype")] + ["building_id"])
    owner = pq.read_table(raw / "shapes" / "buildings.parquet", columns=["id", "class", "subtype", "has_parts"])
    owner = owner.filter(owner["has_parts"].fill_null(False))
    known = dict(zip(owner["id"].to_pylist(), zip(owner["class"].to_pylist(), owner["subtype"].to_pylist())))
    ids = parts["building_id"].to_pylist()
    parts = parts.filter(pa.array([i in known for i in ids])).drop_columns("building_id")
    for k, name in enumerate(("class", "subtype")):
        parts = parts.append_column(name, pa.array([known[i][k] for i in ids if i in known], whole.schema.field(name).type))
    parts = parts.select(columns)
    t = pa.concat_tables([whole, parts.cast(whole.schema)])
    t = t.filter(pc.invert(t["is_underground"].fill_null(False)))
    # Towers and anchors of bridges are no houses: landmarks.py builds the large ones.
    t = t.filter(pc.not_equal(t["class"].fill_null(""), "bridge_structure"))
    b = t["bbox"].combine_chunks()
    lon = (np.asarray(b.field("xmin")) + np.asarray(b.field("xmax"))) / 2
    lat = (np.asarray(b.field("ymin")) + np.asarray(b.field("ymax"))) / 2
    n = 2**ZOOM
    x = np.floor((lon + 180) / 360 * n).astype(np.int64)
    y = np.floor((1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * n).astype(np.int64)
    key = x * n + y
    order = np.argsort(key, kind="stable")
    t, key = t.take(pa.array(order)).combine_chunks(), key[order]
    cuts = np.flatnonzero(np.diff(key, prepend=-1))
    for a, e in zip(cuts, np.append(cuts[1:], len(key))):
        part = t.slice(a, e - a)
        yield (int(key[a] // n), int(key[a] % n)), list(zip(*(part[c].to_pylist() for c in columns[:7])))


def move(corners, tile, square_):
    """Corners in meters from one tile, seen from the larger one that holds it."""
    a, b = bounds(*tile), bounds(*square_)
    mine, theirs = (math.cos(math.atan(math.sinh((v[1] + v[3]) / 2 / HALF * math.pi))) for v in (a, b))
    return (corners / mine + a[:2] - np.array(b[:2])) * theirs


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--pack", required=True)
    p.add_argument("--raw", required=True)
    a = p.parse_args()
    start, pack = time.time(), Path(a.pack)
    index = json.loads((pack / "index.json").read_text("utf-8"))
    have = {tuple(t[1:3]) for t in index["tiles"] if t[0] == 13}
    out = pack / "city"
    out.mkdir(exist_ok=True)
    for old in out.glob("*.city"):
        old.unlink()
    entries, tall, blocks, total = [], {}, {}, 0

    def save(name, data):
        tag = hashlib.sha256(data).hexdigest()[:10]
        (out / f"{name}.{tag}.city").write_bytes(data)
        return tag, len(data)

    with ProcessPoolExecutor(workers(8), initializer=begin, initargs=(pack, Path(a.raw))) as pool:
        jobs = (j for j in load_rows(Path(a.raw)) if (j[0][0] >> ZOOM - 13, j[0][1] >> ZOOM - 13) in have)
        for n, ((x, y), high, data, joined) in enumerate(in_turn(pool, read_part, jobs, 96)):
            if data:
                entries.append([x, y, *save(f"{x}_{y}", data)])
                total += struct.unpack_from("<I", data, 4)[0]
            for found, zoom, into in ((high, TALL_ZOOM, tall), (joined, BLOCK_ZOOM, blocks)):
                key = (x >> (ZOOM - zoom), y >> (ZOOM - zoom))
                for b in found:
                    into.setdefault(key, []).append((*b[:4], move(b[4], (ZOOM, x, y), (zoom, *key))))
            if n % 2000 == 1999:
                print(f"{n + 1} tiles, {total} buildings, {time.time() - start:.0f} s", flush=True)
    squares = {}
    for name, found in (("tall", tall), ("block", blocks)):
        squares[name] = []
        for (x, y), those in sorted(found.items()):
            those.sort(key=lambda b: -b[0])
            squares[name].append([x, y, *save(f"{name}_{x}_{y}", pack_city(those))])
    (out / "index.json").write_text(json.dumps({"zoom": ZOOM, "tallZoom": TALL_ZOOM, "blockZoom": BLOCK_ZOOM, "tiles": entries, "tall": squares["tall"], "blocks": squares["block"]}, separators=(",", ":")), "utf-8")
    (out / "SOURCES.md").write_text(SOURCES, "utf-8")
    index["city"] = "city/index.json"
    (pack / "index.json").write_text(json.dumps(index, separators=(",", ":")), "utf-8")
    size = sum(e[3] for e in entries + squares["tall"] + squares["block"])
    print(f"city: {total} buildings in {len(entries)} tiles, {sum(map(len, tall.values()))} tall ones, {sum(map(len, blocks.values()))} blocks, {size / 1e6:.1f} MB, {time.time() - start:.0f} s")


if __name__ == "__main__":
    main()
