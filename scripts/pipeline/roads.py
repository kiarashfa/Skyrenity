"""
Packs the roads and railways of a region, one file for each map tile of level 15, and all bridges.

    python roads.py --pack <folder of a finished pack> --raw <folder>

Ways come from OpenStreetMap through Overture Maps, so the files are a derived database under the ODbL.

Road file: "SKR1", number of ways, number of points, then packed with deflate: points of each way
(1 byte), kind (1 byte, order of KINDS), then the points in 0.25 m from the southwestern corner of the
tile, east and north: the first of each way, then differences, folded so that small ones are small
numbers (low bytes, middle bytes, high bytes).
Bridge file: the same for squares of level 12, with a third kind of numbers after them: height of the
deck above the sea in 0.1 m, folded differences as well, and after those the ground below, likewise.
Tunnels are left out.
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
from scipy import sparse
from scipy.sparse.linalg import spsolve

import city
from tilemath import HALF, bounds, tile_size

ZOOM = 15
BRIDGE_ZOOM = 12
STEP = 0.25
# Width of the pavement in meters. Large roads are drawn once for each direction.
KINDS = ("motorway", "ramp", "trunk", "primary", "secondary", "tertiary", "residential", "service", "track", "rail", "aisle")
WIDTHS = (15.5, 7.0, 14.0, 13.0, 12.0, 10.5, 9.0, 5.0, 3.0, 3.2, 6.6)
CLASSES = {
    "motorway": 0, "trunk": 2, "primary": 3, "secondary": 4, "tertiary": 5, "residential": 6, "unclassified": 6,
    "living_street": 6, "service": 7, "unknown": 7, "track": 8,
}
# Decks of the large bridges, m above the sea, at places along them: latitude, longitude, height.
KNOWN = (
    # Golden Gate Bridge: abutments, towers, middle.
    (37.8083, -122.4769, 62), (37.8142, -122.4778, 72), (37.8199, -122.4786, 76), (37.8256, -122.4794, 72), (37.8300, -122.4799, 62),
    # Bay Bridge, western part: anchorage, towers, middle pier, towers, island.
    (37.7888, -122.3875, 50), (37.7916, -122.3839, 62), (37.7985, -122.3770, 66), (37.8042, -122.3713, 64), (37.8073, -122.3681, 60),
    # Eastern part: island, tower, down to Oakland.
    (37.8128, -122.3622, 52), (37.8160, -122.3585, 48), (37.8190, -122.3480, 30), (37.8222, -122.3300, 8),
    # Richmond and San Rafael.
    (37.9409, -122.4694, 24), (37.9393, -122.4636, 38), (37.9352, -122.4470, 58), (37.9345, -122.4350, 30), (37.9337, -122.4230, 52), (37.9328, -122.4101, 18),
    # San Mateo and Hayward: high in the west, low over the flats.
    (37.5742, -122.2617, 12), (37.5822, -122.2529, 41), (37.5903, -122.2440, 14), (37.5932, -122.2352, 7), (37.6038, -122.1999, 6), (37.6142, -122.1646, 6),
    # Dumbarton.
    (37.5001, -122.1270, 9), (37.5067, -122.1170, 29), (37.5130, -122.1090, 9),
    # Carquinez, Benicia, Antioch.
    (38.0600, -122.2255, 47), (38.0455, -122.1230, 45), (38.0240, -121.7510, 43),
)
KNOWN_REACH = 90.0


def line(shape):
    if struct.unpack_from("<I", shape, 1)[0] != 2:
        return None
    n = struct.unpack_from("<I", shape, 5)[0]
    return np.frombuffer(shape, "<f8", 2 * n, 9).reshape(n, 2)


def to_map(p):
    return np.stack([p[:, 0] / 180 * HALF, np.arcsinh(np.tan(np.radians(p[:, 1]))) / math.pi * HALF], 1)


def scale_at(my):
    """Meters on the ground for one map meter."""
    return math.cos(math.atan(math.sinh(my / HALF * math.pi)))


def pieces(p, rules, wanted):
    """Cuts a way where a flag begins and ends. Gives (points, has the flag)."""
    spans = [r["between"] for r in rules or [] if wanted in r["values"]]
    if not spans:
        return [(p, False)]
    if any(s is None for s in spans):
        return [(p, True)]
    way = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))])
    way /= way[-1] or 1
    cuts = sorted({0.0, 1.0, *(float(v) for s in spans for v in s)})
    out = []
    for a, b in zip(cuts, cuts[1:]):
        if b - a < 1e-6:
            continue
        inner = p[(way > a + 1e-9) & (way < b - 1e-9)]
        ends = [np.array([np.interp(t, way, p[:, k]) for k in (0, 1)]) for t in (a, b)]
        middle = (a + b) / 2
        out.append((np.concatenate([ends[:1], inner, ends[1:]]), any(s[0] <= middle <= s[1] for s in spans)))
    return out


def read_ways(raw):
    """All ways that are drawn: kind, points on the map, whether they are bridges, level."""
    import pyarrow.parquet as pq

    t = pq.read_table(raw / "shapes" / "ways.parquet", columns=["subtype", "class", "subclass", "road_flags", "rail_flags", "level_rules", "geometry"])
    for sub, name, detail, flags, rail, levels, shape in zip(*(t[c].to_pylist() for c in t.column_names)):
        if sub == "rail":
            kind = 9 if name in ("standard_gauge", "light_rail", "unknown") else None
            flags = rail
        else:
            kind = 10 if detail == "parking_aisle" else CLASSES.get(name)
        if kind is None:
            continue
        every = {v for r in flags or [] for v in r["values"]}
        if every & {"is_tunnel", "is_covered", "is_indoor", "is_abandoned", "is_under_construction", "is_disused"}:
            continue
        if "is_link" in every and kind in (0, 2, 3):
            kind = 1
        p = line(shape)
        if p is None or len(p) < 2:
            continue
        level = max([r["value"] for r in levels or []] or [0])
        for part, bridge in pieces(to_map(p), flags, "is_bridge"):
            # Places to park are not drawn on decks.
            yield 7 if bridge and kind == 10 else kind, part, bridge, level


def thin(p, slack):
    """Leaves out points of a line that change it by less than `slack` (Douglas and Peucker)."""
    keep = np.zeros(len(p), bool)
    keep[[0, -1]] = True
    todo = [(0, len(p) - 1)]
    while todo:
        a, b = todo.pop()
        if b - a < 2:
            continue
        d, q = p[b] - p[a], p[a + 1 : b] - p[a]
        n = math.hypot(*d)
        off = np.abs(q[:, 0] * d[1] - q[:, 1] * d[0]) / n if n > 1e-6 else np.hypot(q[:, 0], q[:, 1])
        k = int(np.argmax(off))
        if off[k] > slack:
            keep[a + 1 + k] = True
            todo += [(a, a + 1 + k), (a + 1 + k, b)]
    return p[keep]


def pack(ways, south_west, scale, heights=None):
    """`ways` holds (kind, points on the map)."""
    count = np.array([len(p) for _, p, *_ in ways], np.uint8)
    kind = np.array([k for k, *_ in ways], np.uint8)
    q = np.round((np.concatenate([p for _, p, *_ in ways]) - south_west) * scale / STEP).astype(np.int64)
    first = np.concatenate([[0], np.cumsum(count, dtype=np.int64)[:-1]])

    def folded(v):
        d = np.diff(v, prepend=0)
        d[first] = v[first]
        d = np.where(d >= 0, 2 * d, -2 * d - 1)
        return b"".join(((d >> s) & 255).astype(np.uint8).tobytes() for s in (0, 8, 16))

    parts = [count.tobytes(), kind.tobytes(), folded(q[:, 0]), folded(q[:, 1])]
    if heights is not None:
        parts += [folded(np.round(h * 10).astype(np.int64)) for h in heights]
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    return b"SKR1" + struct.pack("<II", len(ways), len(q)) + c.compress(b"".join(parts)) + c.flush()


def split_long(p, longest):
    """Adds points, so that no step is longer than this, in map meters."""
    out = [p[:1]]
    for a, b in zip(p, p[1:]):
        n = max(1, math.ceil(math.hypot(*(b - a)) / longest))
        out.append(a + (b - a) * (np.arange(1, n + 1) / n)[:, None])
    return np.concatenate(out)


def lift(bridges, height):
    """
    Heights of the decks. Where a bridge meets the road it lies on the ground; known decks have their
    height; everything between follows evenly, and high enough over what it crosses.
    """
    keys, points, links = {}, [], []

    def node(q):
        k = (round(q[0] * 2), round(q[1] * 2))
        if k not in keys:
            keys[k] = len(points)
            points.append(q)
        return keys[k]

    chains = [[node(q) for q in p] for _, p, _, _ in bridges]
    points = np.array(points)
    ground = height(points[:, 0], points[:, 1])
    level = np.zeros(len(points))
    for (_, _, _, l), chain in zip(bridges, chains):
        for n in chain:
            level[n] = max(level[n], l)
        links += list(zip(chain, chain[1:]))
    links = np.array(links)
    scale = scale_at(float(points[:, 1].mean()))
    long = np.hypot(*(points[links[:, 0]] - points[links[:, 1]]).T) * scale + 0.1
    degree = np.bincount(links.ravel(), minlength=len(points))
    fixed = np.where(degree == 1, ground + 0.15, np.nan)
    for lat, lon, h in KNOWN:
        at = to_map(np.array([[lon, lat]]))[0]
        near = np.hypot(*(points - at).T) * scale < KNOWN_REACH
        fixed[near] = h
    free = np.isnan(fixed)
    deck = np.where(free, ground + 5, fixed)
    # A bridge has room below it: over the ground by its level, over open water some more.
    least = ground + np.where(ground < 0.3, 6.5, 5.2) * np.maximum(1, np.minimum(level, 3))
    weight = 1 / long
    total = np.bincount(links[:, 0], weight, len(points)) + np.bincount(links[:, 1], weight, len(points))
    n = len(points)
    rows = np.concatenate([links[:, 0], links[:, 1]])
    columns = np.concatenate([links[:, 1], links[:, 0]])
    ties = sparse.csr_matrix((np.concatenate([weight, weight]), (rows, columns)), (n, n))
    hold = sparse.diags(free.astype(float))
    low = np.zeros(n, bool)
    for _ in range(12):
        # The room is wanted softly: near its ends no bridge can have it.
        pull = np.where(low & free, 0.02 * total, 0) + 1e-9
        left = hold @ (sparse.diags(total + pull) - ties) + sparse.diags((~free).astype(float))
        right = np.where(free, pull * least, np.where(free, 0, fixed))
        deck = spsolve(left.tocsc(), right)
        now = deck < least
        if (now == low).all():
            break
        low = now
    # No steeper than 7%.
    for _ in range(300):
        d = deck[links[:, 1]] - deck[links[:, 0]]
        over = np.clip(np.abs(d) - 0.07 * long, 0, None) * np.sign(d) / 2
        if np.abs(over).max() < 0.02:
            break
        move = np.zeros(len(points))
        np.add.at(move, links[:, 0], over / degree[links[:, 0]])
        np.add.at(move, links[:, 1], -over / degree[links[:, 1]])
        deck = np.where(free, deck + move, deck)
    deck = np.maximum(deck, ground + 0.1)
    for name, lat, lon in (("Golden Gate, middle", 37.8199, -122.4786), ("Bay Bridge, east", 37.8205, -122.3400), ("Richmond", 37.9343, -122.4300), ("San Mateo, high part", 37.5822, -122.2529)):
        at = to_map(np.array([[lon, lat]]))[0]
        k = int(np.argmin(np.hypot(*(points - at).T)))
        print(f"  {name}: deck {deck[k]:.0f} m, ground {ground[k]:.0f} m")
    print(f"  decks over the ground: middle {np.median(deck - ground):.1f} m, highest {np.max(deck - ground):.0f} m")
    return [(deck[c], ground[c]) for c in chains]


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--pack", required=True)
    p.add_argument("--raw", required=True)
    a = p.parse_args()
    start, folder, raw = time.time(), Path(a.pack), Path(a.raw)
    index = json.loads((folder / "index.json").read_text("utf-8"))
    have = {tuple(t[1:3]) for t in index["tiles"] if t[0] == 13}
    out = folder / "roads"
    out.mkdir(exist_ok=True)
    for old in out.glob("*.roads"):
        old.unlink()
    size = tile_size(ZOOM)
    tiles, bridges, n = {}, [], 0
    for kind, q, bridge, level in read_ways(raw):
        n += 1
        if bridge:
            bridges.append((kind, split_long(q, 30), None, level))
            continue
        q = split_long(thin(q, 0.5), 300)
        if len(q) < 2:
            continue
        middle = (q[:-1] + q[1:]) / 2
        at = np.stack([np.floor((middle[:, 0] + HALF) / size), np.floor((HALF - middle[:, 1]) / size)], 1).astype(int)
        # Runs of steps in one tile stay together.
        cuts = np.concatenate([[0], np.flatnonzero((np.diff(at, axis=0) != 0).any(1)) + 1, [len(at)]])
        for s, e in zip(cuts, cuts[1:]):
            key = tuple(at[s].tolist())
            for f in range(s, e, 250):
                tiles.setdefault(key, []).append((kind, q[f : min(e, f + 250) + 1]))
    print(f"{n} ways, {len(bridges)} bridges, {time.time() - start:.0f} s", flush=True)

    def save(name, data):
        tag = hashlib.sha256(data).hexdigest()[:10]
        (out / f"{name}.{tag}.roads").write_bytes(data)
        return tag, len(data)

    entries = []
    keys = sorted(k for k in tiles if (k[0] >> 2, k[1] >> 2) in have)
    jobs = []
    for key in keys:
        west, south, _, north = bounds(ZOOM, *key)
        # Small roads first: later ones are drawn over them.
        jobs.append((sorted(tiles[key], key=lambda w: -w[0]), np.array([west, south]), scale_at((south + north) / 2)))
    with ProcessPoolExecutor(8) as pool:
        for key, data in zip(keys, pool.map(pack_job, jobs, chunksize=32)):
            entries.append([*key, *save(f"{key[0]}_{key[1]}", data)])
    print(f"tiles {time.time() - start:.0f} s", flush=True)

    ground = city.Ground(folder, raw, index)
    size = tile_size(13)
    bridges = [b for b in bridges if all((int((x + HALF) // size), int((HALF - y) // size)) in have for x, y in (b[1][0], b[1][-1]))]
    heights = lift(bridges, ground.height)
    squares = {}
    size = tile_size(BRIDGE_ZOOM)
    for (kind, q, _, _), h in zip(bridges, heights):
        x, y = q.mean(0)
        squares.setdefault((int((x + HALF) // size), int((HALF - y) // size)), []).append((kind, q, h))
    decks = []
    for key, ways in sorted(squares.items()):
        west, south, _, north = bounds(BRIDGE_ZOOM, *key)
        ways = [(k, q[f : f + 251], (h[0][f : f + 251], h[1][f : f + 251])) for k, q, h in ways for f in range(0, len(q) - 1, 250)]
        h = [np.concatenate([w[2][k] for w in ways]) for k in (0, 1)]
        decks.append([*key, *save(f"bridge_{key[0]}_{key[1]}", pack(ways, np.array([west, south]), scale_at((south + north) / 2), h))])
    (out / "index.json").write_text(json.dumps({"zoom": ZOOM, "bridgeZoom": BRIDGE_ZOOM, "tiles": entries, "bridges": decks}, separators=(",", ":")), "utf-8")
    (out / "SOURCES.md").write_text(city.SOURCES.replace("# Buildings", "# Roads").replace("Outlines, heights and kinds", "Course and kinds of roads, railways and bridges").replace("missing heights estimated", "heights of bridges worked out").replace("- **Colors of roofs:** USDA National Agriculture Imagery Program, U.S. public domain.\n", ""), "utf-8")
    index["roads"] = "roads/index.json"
    (folder / "index.json").write_text(json.dumps(index, separators=(",", ":")), "utf-8")
    print(f"roads: {len(entries)} tiles, {len(decks)} squares with bridges, {sum(e[3] for e in entries + decks) / 1e6:.1f} MB, {time.time() - start:.0f} s")


def pack_job(job):
    return pack(*job)


if __name__ == "__main__":
    main()
