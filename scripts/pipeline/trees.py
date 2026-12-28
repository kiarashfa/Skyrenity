"""
Finds the single trees in the tree height map of a region and packs them, one file for each map tile
of level 14.

    python trees.py --pack <folder of a finished pack> --raw <folder> [--only west,south,east,north]

Tree heights: CTrees 2020, CC BY 4.0. A tree stands where its crown is highest; its width is the share
of the crown map that is nearest to it. Trees that would stand in a building, on a road or in
the water of the pack are left out, so build.py, city.py and roads.py run first.

Tree file: "SKF1", number of trees, then packed with deflate, one kind of value after the other:
  trees in each of 16 x 16 fields (2 bytes: 256 low ones, then 256 high ones), from the northwest,
  row by row;
  place within the field: number of a cell of 64 x 64, less that of the tree before (low bytes, high
  bytes); height (1 byte): 3 m times 1.0353 to the power of the value; kind in the low three bits,
  radius of the crown in 0.25 m from 1 m above them (1 byte).
"""

import argparse
import hashlib
import json
import math
import struct
import time
import zlib
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

from build import in_turn
from tilemath import HALF, bounds, tile_of, tile_size, workers

ZOOM = 14
FIELDS, PLACES = 16, 64
SIDE = FIELDS * PLACES
# Cells of the working grid along a square, and around it, so that neighbors find the same trees.
CELLS, EDGE = 768, 24
GROWTH = 1.0353
OAK, ROUND, STREET, GUM, REDWOOD, PINE, CYPRESS, PALM = range(8)
# Half the width of roads that no trunk stands on, by kind (roads.py), m.
ROAD = (8.5, 4.5, 8, 7.5, 7, 6, 5, 3, 1.5, 3, 3, 4.8)
# The same beside the middle of a road on a bridge: crowns would grow through it.
DECK = 11.0

SOURCES = """# Trees

- **Places, heights and widths:** worked out from the tree heights of California, CTrees 2020, https://ctrees.org, CC BY 4.0.
- **Left out on roads and in buildings:** (c) OpenStreetMap contributors, Overture Maps Foundation.

The files in this folder are offered under the Open Database License 1.0: https://opendatacommons.org/licenses/odbl/1-0/
"""


def utm(lon, lat, zone):
    """Meters east and north in a zone of the UTM grid (Krueger series, good to a millimeter)."""
    n = 1 / 298.257222101 / (2 - 1 / 298.257222101)
    a = 6378137 / (1 + n) * (1 + n * n / 4 + n**4 / 64)
    alpha = (n / 2 - 2 * n**2 / 3 + 5 * n**3 / 16, 13 * n**2 / 48 - 3 * n**3 / 5, 61 * n**3 / 240)
    e = 2 * math.sqrt(n) / (1 + n)
    s, l = np.sin(np.radians(lat)), np.radians(lon - (zone * 6 - 183))
    t = np.sinh(np.arctanh(s) - e * np.arctanh(e * s))
    x, y = np.arctan2(t, np.cos(l)), np.arctanh(np.sin(l) / np.hypot(1, t))
    north = x + sum(k * np.sin(2 * j * x) * np.cosh(2 * j * y) for j, k in enumerate(alpha, 1))
    east = y + sum(k * np.cos(2 * j * x) * np.sinh(2 * j * y) for j, k in enumerate(alpha, 1))
    return 500000 + 0.9996 * a * east, 0.9996 * a * north


def files_of(raw):
    """Every tree height file with its zone, corner, step and size."""
    note = raw / "trees" / "index.json"
    names = sorted(p.name for p in (raw / "trees").glob("*.npz"))
    if note.exists():
        known = json.loads(note.read_text("utf-8"))
        if [k[0] for k in known] == names:
            return known
    out = []
    for name in names:
        with np.load(raw / "trees" / name) as d:
            out.append([name, int(d["zone"]), *map(float, d["corner"]), float(d["step"]), *d["height"].shape])
    note.write_text(json.dumps(out), "utf-8")
    return out


@lru_cache(6)
def heights_in(file):
    with np.load(file) as d:
        return d["height"]


def crowns(raw, files, lon, lat):
    """Tree heights at the points of a grid."""
    out = np.zeros(lon.shape, np.float32)
    for zone in {f[1] for f in files}:
        x, y = utm(lon, lat, zone)
        for name, own, west, north, step, rows, columns in files:
            if own != zone or x.max() < west or x.min() > west + columns * step or y.min() > north or y.max() < north - rows * step:
                continue
            i, j = ((x - west) / step).astype(np.int32), ((north - y) / step).astype(np.int32)
            inside = (i >= 0) & (j >= 0) & (i < columns) & (j < rows)
            if inside.any():
                # Files overlap: the larger value, since missing ones are zero.
                out[inside] = np.maximum(out[inside], heights_in(raw / "trees" / name)[j[inside], i[inside]])
    return out


def unpack(file, magic):
    d = file.read_bytes()
    assert d[:4] == magic
    n, m = struct.unpack_from("<II", d, 4)
    return n, m, np.frombuffer(zlib.decompress(d[12:], -15), np.uint8)


def places(raw, count, at, n, m, step):
    """Corners or points of the shapes in a city or road file."""
    out = []
    first = np.concatenate([[0], np.cumsum(count.astype(np.int64))[:-1]])
    for k in range(2):
        f = sum(raw[at + (3 * k + s) * m : at + (3 * k + s + 1) * m].astype(np.int64) << 8 * s for s in range(3))
        v = np.cumsum(np.where(f & 1, -((f + 1) >> 1), f >> 1))
        before = np.concatenate([[0], v])[first]
        out.append((v - np.repeat(before, count)) * step)
    return np.stack(out, 1), first


def taken(pack, lists, x, y):
    """Where buildings and roads are, on the cells of a square."""
    im = Image.new("1", (CELLS, CELLS), 0)
    pen = ImageDraw.Draw(im)
    for dx in (0, 1):
        for dy in (0, 1):
            key = (2 * x + dx, 2 * y + dy)
            west, south, _, north = bounds(ZOOM + 1, *key)
            cell = (north - south) * math.cos(math.atan(math.sinh((north + south) / 2 / HALF * math.pi))) / (CELLS / 2)

            def spot(p):
                return np.stack([p[:, 0] / cell + dx * CELLS / 2, CELLS / 2 * (dy + 1) - p[:, 1] / cell], 1)

            if key in lists["city"]:
                n, m, raw = unpack(pack / "city" / lists["city"][key], b"SKC1")
                p, first = places(raw, raw[:n], 9 * n, n, m, 0.25)
                p = spot(p)
                for s, c in zip(first.tolist(), raw[:n].tolist()):
                    pen.polygon([tuple(q) for q in p[s : s + c].tolist()], fill=1)
            if key in lists["roads"]:
                n, m, raw = unpack(pack / "roads" / lists["roads"][key], b"SKR1")
                p, first = places(raw, raw[:n], 2 * n, n, m, 0.25)
                p = spot(p)
                for s, c, kind in zip(first.tolist(), raw[:n].tolist(), (raw[n : 2 * n] % 32).tolist()):
                    pen.line([tuple(q) for q in p[s : s + c].tolist()], fill=1, width=max(1, round(2 * ROAD[kind] / cell)))
    west, south, east, north = bounds(ZOOM, x, y)
    size = (east - west) / CELLS
    r = DECK / (size * math.cos(math.atan(math.sinh((south + north) / 2 / HALF * math.pi))))
    first, last = np.searchsorted(lists["decks"][:, 0], (west - 60, east + 60))
    near = lists["decks"][first:last]
    near = near[(near[:, 1] > south - 60) & (near[:, 1] < north + 60)]
    for u, v in zip((near[:, 0] - west) / size, (north - near[:, 1]) / size):
        pen.ellipse((u - r, v - r, u + r, v + r), fill=1)
    for tags, mx, my in lists["airports"]:
        west, south, east, north = bounds(ZOOM, x, y)
        if mx.max() < west - 300 or mx.min() > east + 300 or my.max() < south - 300 or my.min() > north + 300:
            continue
        size = (east - west) / CELLS
        meters = size * math.cos(math.atan(math.sinh((south + north) / 2 / HALF * math.pi)))
        p = [tuple(q) for q in np.stack([(mx - west) / size, (north - my) / size], 1).tolist()]
        kind = tags["aeroway"]
        if kind == "apron":
            pen.polygon(p, fill=1)
        pen.line(p, fill=1, width=round({"runway": 170, "taxiway": 60, "taxilane": 34, "apron": 12}[kind] / meters))
    return np.asarray(im)


def fields(raw):
    """Pavement and outlines of the airports in map meters."""
    out, outlines = [], []
    for file in sorted((raw / "airports").glob("*.json")):
        for e in json.loads(file.read_text("utf-8"))["elements"]:
            kind = e.get("tags", {}).get("aeroway")
            if kind not in ("runway", "taxiway", "taxilane", "apron", "aerodrome") or "geometry" not in e:
                continue
            lat, lon = (np.array([q[k] for q in e["geometry"]]) for k in ("lat", "lon"))
            shape = (e["tags"], lon / 180 * HALF, np.arcsinh(np.tan(np.radians(lat))) / math.pi * HALF)
            (outlines if kind == "aerodrome" else out).append(shape)
    return out, outlines


def on_airport(outlines, x, y):
    """Cells of a square inside the fence of an airport."""
    west, _, east, north = bounds(ZOOM, x, y)
    size = (east - west) / CELLS
    im = Image.new("1", (CELLS, CELLS), 0)
    for _, mx, my in outlines:
        ImageDraw.Draw(im).polygon([tuple(q) for q in np.stack([(mx - west) / size, (north - my) / size], 1).tolist()], fill=1)
    return np.asarray(im)


def beside_runways(lists, x, y):
    """Cells of a square within 200 m of a runway."""
    west, south, east, north = bounds(ZOOM, x, y)
    size = (east - west) / CELLS
    wide = 400 / (size * math.cos(math.atan(math.sinh((south + north) / 2 / HALF * math.pi))))
    im = Image.new("1", (CELLS, CELLS), 0)
    for tags, mx, my in lists["airports"]:
        if tags["aeroway"] == "runway":
            ImageDraw.Draw(im).line([tuple(q) for q in np.stack([(mx - west) / size, (north - my) / size], 1).tolist()], fill=1, width=round(wide))
    return np.asarray(im)


def wet(pack, tags, x, y):
    """Where the pack shows water: boats in a harbor look like trees on the height map."""
    for z in range(ZOOM, 12, -1):
        k = 2 ** (ZOOM - z)
        key = (z, x // k, y // k)
        if key not in tags:
            continue
        d = (pack / "ground" / str(z) / str(key[1]) / f"{key[2]}.{tags[key]}.tile").read_bytes()
        raw = np.frombuffer(zlib.decompress(d[20 : 20 + struct.unpack_from("<I", d, 4)[0]], -15), np.uint8)
        s = 128 // k
        water = raw[2 * 131 * 131 :][: 128 * 128].reshape(128, 128)[y % k * s :, x % k * s :][:s, :s]
        n = CELLS // s
        return np.repeat(np.repeat(water > 100, n, 0), n, 1)
    return np.zeros((CELLS, CELLS), bool)


def towns(raw, x, y):
    """Share of built ground in 32 x 32 cells of a square, from the land cover map."""
    k = 2 ** (ZOOM - 10)
    file = raw / "cover" / f"10_{x // k}_{y // k}.png"
    if not file.exists():
        return np.zeros((CELLS, CELLS), np.float32)
    a = np.asarray(Image.open(file))
    s = a.shape[0] // k
    i, j = x % k * s, y % k * s
    part = np.pad((a == 50).astype(np.float32), 2 * s, mode="edge")[j : j + 5 * s, i : i + 5 * s]
    soft = ndimage.gaussian_filter(part, s / 14)[2 * s : 3 * s, 2 * s : 3 * s]
    return ndimage.zoom(soft, CELLS / s, order=1)


state = None


def begin(pack, raw):
    global state
    lists = {}
    for name in ("city", "roads"):
        index = json.loads((pack / name / "index.json").read_text("utf-8"))
        lists[name] = {(t[0], t[1]): f"{t[0]}_{t[1]}.{t[2]}.{name}" for t in index["tiles"]}
    lists["tiles"] = {tuple(t[:3]): t[3] for t in json.loads((pack / "index.json").read_text("utf-8"))["tiles"] if t[0] in (13, 14)}
    lists["airports"], lists["outlines"] = fields(raw)
    decks = np.load(raw / "decks.npy") if (raw / "decks.npy").exists() else np.zeros((0, 3))
    lists["decks"] = decks[np.argsort(decks[:, 0])]
    state = pack, raw, lists, files_of(raw)


def find(key):
    """All trees of a square: place in 1/1024 of its side, height, radius, kind."""
    pack, raw, lists, files = state
    x, y = key
    west, south, east, north = bounds(ZOOM, x, y)
    middle = (north + south) / 2
    cell = (east - west) / CELLS
    meters = cell * math.cos(math.atan(math.sinh(middle / HALF * math.pi)))
    k = np.arange(-EDGE, CELLS + EDGE) + 0.5
    lon = (west + k * cell) / HALF * 180
    lat = np.degrees(np.arctan(np.sinh((north - k * cell) / HALF * math.pi)))
    h = crowns(raw, files, *np.meshgrid(lon, lat))
    if h.max() < 3:
        return key, None
    smooth = ndimage.gaussian_filter(h, 0.55)
    # A higher tree has a wider crown: no second one stands within its reach.
    reach = np.clip(np.round((1.7 + 0.115 * h) / meters), 1, 6)
    top = np.zeros(h.shape, bool)
    for r in range(1, 7):
        disk = np.hypot(*np.mgrid[-r : r + 1, -r : r + 1]) <= r + 0.3
        top |= (reach == r) & (smooth == ndimage.maximum_filter(smooth, footprint=disk))
    top &= h >= 3
    # Level crowns give several cells of one height: only one of each group counts.
    label, n = ndimage.label(top, np.ones((3, 3)))
    if not n:
        return key, None
    first = np.unique(label.ravel(), return_index=True)[1][1:]
    j, i = np.unravel_index(first, h.shape)
    seed = np.ones(h.shape, bool)
    seed[j, i] = False
    number = np.full(h.shape, -1, np.int64)
    number[j, i] = np.arange(n)
    way, near = ndimage.distance_transform_edt(seed, return_indices=True)
    crown = (h > 2) & (way * meters < 9)
    size = np.bincount(number[near[0][crown], near[1][crown]], minlength=n) * meters**2
    radius = np.clip(np.sqrt(size / math.pi) * 1.08, 1.2, 8.7)

    high = h[j, i]
    cover = ndimage.gaussian_filter((h > 2).astype(np.float32), 30 / meters)
    mean = ndimage.gaussian_filter(np.where(h > 2, h, 0), 30 / meters) / np.maximum(cover, 0.02)
    inside = (i >= EDGE) & (j >= EDGE) & (i < CELLS + EDGE) & (j < CELLS + EDGE)
    i, j, high, radius = i[inside] - EDGE, j[inside] - EDGE, high[inside], radius[inside]
    cover, mean = cover[j + EDGE, i + EDGE], mean[j + EDGE, i + EDGE]
    town = towns(raw, x, y)[j, i]
    free = ~(taken(pack, lists, x, y) | wet(pack, lists["tiles"], x, y))[j, i]
    # Low ones on an airport are signs, vehicles and tails of aircraft.
    free &= ~(on_airport(lists["outlines"], x, y)[j, i] & ((high < 7) | beside_runways(lists, x, y)[j, i]))

    random = np.random.default_rng(x * 65536 + y)
    chance, patch = random.random(len(i)), ndimage.zoom(random.random((9, 9)), CELLS / 8, order=1)[j, i]
    sea = (west + i * cell) / HALF * 180 < -122.2
    kind = np.full(len(i), OAK)
    kind[(chance > 0.6) & (radius < 0.45 * high)] = ROUND
    kind[(high > 15) & (chance > 0.35)] = ROUND
    # Woods of high trees are redwood and fir; high trees in the open are mostly gum trees.
    deep = np.clip((mean - 15) / 9, 0, 1) * np.clip((cover - 0.4) / 0.35, 0, 1)
    kind[(high > 17) & (cover < 0.75) & (patch > 0.42)] = GUM
    kind[(high > 8) & (patch < 0.3) & (chance < 0.7) & sea] = CYPRESS
    kind[(high > 8) & (patch > 0.68) & (chance < 0.6) & (radius < 0.4 * high)] = PINE
    kind[(high > 9) & (chance < deep * 0.92)] = REDWOOD
    built = town > 0.45
    kind[built] = STREET
    for least, most, what in ((0, 0.22, ROUND), (0.22, 0.32, OAK), (0.32, 0.40, PINE), (0.40, 0.46, CYPRESS)):
        kind[built & (chance >= least) & (chance < most)] = what
    kind[built & (high > 16) & (chance > 0.46)] = np.where(patch > 0.5, GUM, REDWOOD)[built & (high > 16) & (chance > 0.46)]
    kind[built & (radius < 2.4) & (high > 7) & (chance > 0.72)] = PALM
    kind = np.where((kind == OAK) & (high > 14), ROUND, kind)
    return key, (i[free], j[free], high[free], radius[free], kind[free], int(len(i)), random)


def pack_square(key):
    key, found = find(key)
    if found is None or len(found[0]) == 0:
        return key, None, 0, 0
    i, j, high, radius, kind, before, random = found
    u = np.minimum(((i + random.random(len(i))) / CELLS * SIDE).astype(np.int64), SIDE - 1)
    v = np.minimum(((j + random.random(len(j))) / CELLS * SIDE).astype(np.int64), SIDE - 1)
    field = v // PLACES * FIELDS + u // PLACES
    place = v % PLACES * PLACES + u % PLACES
    order = np.lexsort((place, field))
    field, place = field[order], place[order]
    count = np.bincount(field, minlength=FIELDS * FIELDS)
    d = np.diff(place, prepend=0)
    first = np.concatenate([[0], np.cumsum(count)[:-1]])[count > 0]
    d[first] = place[first]
    size = np.clip(np.round(np.log(high[order] / 3) / math.log(GROWTH) / 2) * 2, 0, 255)
    wide = np.clip(np.round((radius[order] - 1) / 0.5) * 2, 0, 31)
    parts = [count & 255, count >> 8, d & 255, d >> 8, size, kind[order] | wide.astype(np.int64) << 3]
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    body = c.compress(b"".join(p.astype(np.uint8).tobytes() for p in parts)) + c.flush()
    return key, b"SKF1" + struct.pack("<I", len(i)) + body, len(i), before


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--pack", required=True)
    p.add_argument("--raw", required=True)
    p.add_argument("--only", help="west,south,east,north in degrees; all other squares stay as they are")
    p.add_argument("--airports", action="store_true", help="only the squares around the airports")
    a = p.parse_args()
    start, pack, raw = time.time(), Path(a.pack), Path(a.raw)
    index = json.loads((pack / "index.json").read_text("utf-8"))
    keys = [(2 * t[1] + i, 2 * t[2] + j) for t in index["tiles"] if t[0] == 13 for j in (0, 1) for i in (0, 1)]
    if a.only:
        w, s, e, n = map(float, a.only.split(","))
        (x0, y0), (x1, y1) = tile_of(w, n, ZOOM), tile_of(e, s, ZOOM)
        keys = [k for k in keys if x0 <= k[0] <= x1 and y0 <= k[1] <= y1]
    if a.airports:
        near = set()
        for _, mx, my in fields(raw)[1]:
            (x0, y0), (x1, y1) = (tuple(int(v) for v in ((u + HALF) / tile_size(ZOOM), (HALF - v_) / tile_size(ZOOM))) for u, v_ in ((mx.min(), my.max()), (mx.max(), my.min())))
            near |= {(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)}
        keys = [k for k in keys if k in near]
    files_of(raw)
    out = pack / "trees"
    out.mkdir(exist_ok=True)
    entries, total, before = [], 0, 0
    if a.only or a.airports:
        entries = [t for t in json.loads((out / "index.json").read_text("utf-8"))["tiles"] if (t[0], t[1]) not in set(keys)]
    with ProcessPoolExecutor(workers(8), initializer=begin, initargs=(pack, raw)) as pool:
        for n, (key, data, count, found) in enumerate(in_turn(pool, pack_square, sorted(keys), 64)):
            if data:
                tag = hashlib.sha256(data).hexdigest()[:10]
                (out / f"{key[0]}_{key[1]}.{tag}.trees").write_bytes(data)
                entries.append([*key, tag, len(data)])
                total, before = total + count, before + found
            if n % 1000 == 999:
                print(f"{n + 1} of {len(keys)} squares, {total} trees, {time.time() - start:.0f} s", flush=True)
    kept = {f"{x}_{y}.{tag}.trees" for x, y, tag, _ in entries}
    for old in out.glob("*.trees"):
        if old.name not in kept:
            old.unlink()
    (out / "index.json").write_text(json.dumps({"zoom": ZOOM, "tiles": sorted(entries)}, separators=(",", ":")), "utf-8")
    (out / "SOURCES.md").write_text(SOURCES, "utf-8")
    index = json.loads((pack / "index.json").read_text("utf-8"))
    index["trees"] = "trees/index.json"
    (pack / "index.json").write_text(json.dumps(index, separators=(",", ":")), "utf-8")
    print(f"trees: {total} of {before} in {len(entries)} files, {sum(e[3] for e in entries) / 1e6:.1f} MB, {time.time() - start:.0f} s")


if __name__ == "__main__":
    main()
