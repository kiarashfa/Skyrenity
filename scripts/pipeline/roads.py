"""
Packs the roads and railways of a region, one file for each map tile of level 15, and all bridges.

    python roads.py --pack <folder of a finished pack> --raw <folder>

Ways come from OpenStreetMap through Overture Maps, so the files are a derived database under the ODbL.

Road file: "SKR1", number of ways, number of points, then packed with deflate: points of each way
(1 byte), kind (1 byte, order of KINDS, 32 more where it is only painted), then the points in 0.25 m from the southwestern corner of the
tile, east and north: the first of each way, then differences, folded so that small ones are small
numbers (low bytes, middle bytes, high bytes).
Bridge file: the same for squares of level 12, with five more kinds of numbers after them, folded
differences as well. Heights above the sea in 0.1 m: middle of the deck, ground below it, left and right edge.
Then 1 where the left edge lies in another deck, 2 for the right one: no rail stands there.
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
from scipy import ndimage, sparse
from scipy.sparse import csgraph
from scipy.sparse.linalg import spsolve
from scipy.spatial import cKDTree

import city
from tilemath import HALF, bounds, tile_size, workers

ZOOM = 15
BRIDGE_ZOOM = 12
STEP = 0.25
# Width of the pavement in meters. Large roads are drawn once for each direction.
KINDS = ("motorway", "ramp", "trunk", "primary", "secondary", "tertiary", "residential", "service", "track", "rail", "aisle", "country")
WIDTHS = (15.5, 7.0, 14.0, 13.0, 12.0, 10.5, 9.0, 5.0, 3.0, 3.2, 6.6, 8.0)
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
    (38.0600, -122.2250, 47), (38.05775, -122.2261, 52), (38.0610, -122.2264, 55), (38.0643, -122.2266, 57), (38.0455, -122.1230, 45), (38.0240, -121.7510, 43),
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


def anchors(raw):
    """Outlines of the massive parts of bridges, in map meters."""
    import pyarrow.parquet as pq

    t = pq.read_table(raw / "shapes" / "buildings.parquet", columns=["geometry"], filters=[("class", "=", "bridge_structure")])
    return [to_map(p) for shape in t["geometry"].to_pylist() for p in city.outlines(shape)]


def inside(q, outline):
    a, b = outline, np.roll(outline, -1, 0)
    cross = (a[:, 1] > q[1]) != (b[:, 1] > q[1])
    a, b = a[cross], b[cross]
    return (a[:, 0] + (q[1] - a[:, 1]) / (b[:, 1] - a[:, 1]) * (b[:, 0] - a[:, 0]) > q[0]).sum() % 2 == 1


def over_anchors(parts, outlines):
    """A road that crosses the anchor of its bridge is still on the bridge, though the maps end the bridge there."""
    if not any(b for _, b in parts):
        return parts
    return [(p, b or any(inside((p[0] + p[-1]) / 2, o) for o in outlines)) for p, b in parts]


def cut(p, flags, marks):
    """Parts of a way: for those in the open their own pieces (points, on a bridge), for those below ground the points."""
    if not marks:
        return [(pieces(p, flags, "is_bridge"), False)]
    way = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))])
    out = []
    at = 0.0
    for part, below in pieces(p, marks, "hidden"):
        long = float(np.hypot(*np.diff(part, axis=0).T).sum())
        a, b = at / (way[-1] or 1), (at + long) / (way[-1] or 1)
        at += long
        if below:
            out.append((part, True))
            continue
        # Bridges are told along the whole way: here along this part of it.
        own = []
        for r in flags or []:
            if "is_bridge" in r["values"]:
                s, e = r["between"] or (0.0, 1.0)
                s, e = max(s, a), min(e, b)
                if e - s > 1e-6:
                    own.append({"values": ["is_bridge"], "between": [(s - a) / (b - a), (e - a) / (b - a)]})
        out.append((pieces(part, own, "is_bridge"), False))
    return out


def read_ways(raw, tunnels=False):
    """All ways that are drawn: kind, points on the map, whether they are bridges, level. Or all tunnels."""
    import pyarrow.parquet as pq

    solid = anchors(raw)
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
        if every & {"is_indoor", "is_abandoned", "is_under_construction", "is_disused"}:
            continue
        if "is_link" in every and kind < 6:
            # Ramps of freeways are of concrete; turning lanes in towns look like the streets they join.
            kind = 1 if kind == 0 else 6
        p = line(shape)
        if p is None or len(p) < 2:
            continue
        level = max([r["value"] for r in levels or []] or [0])
        # Only what lies in the tunnel is left out, not the whole road.
        hidden = [r for r in flags or [] if {"is_tunnel", "is_covered"} & set(r["values"])]
        marks = [{**r, "values": ["hidden"]} for r in hidden]
        for open_, below in cut(to_map(p), flags, marks):
            if below:
                if tunnels:
                    yield kind, open_, False, level
                continue
            if tunnels:
                continue
            for part, bridge in over_anchors(open_, solid):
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


def node(q):
    """Places closer than this to each other are the same one."""
    return (round(q[0] * 2), round(q[1] * 2))


def loose_ends(ways):
    """
    Ends of bridges, as (way, 0 or -1), where no other bridge takes the road on: there it has to meet the ground.
    `ways` holds [kind, points, bridge, ...]. Two bridges that end side by side at one place do not carry each other.
    """
    at = {}
    for n, w in enumerate(ways):
        if w[2]:
            for k in {node(q) for q in w[1]}:
                at.setdefault(k, []).append(n)

    def inward(p, e):
        far = p[1:] - p[0] if e == 0 else p[:-1][::-1] - p[-1]
        d = far[min(len(far) - 1, int(np.argmax(np.hypot(*far.T) > 6)))]
        return d / (np.hypot(*d) or 1)

    out = set()
    for n, w in enumerate(ways):
        if not w[2]:
            continue
        for e in (0, -1):
            here, mine = node(w[1][e]), inward(w[1], e)
            carried = False
            for m in at[here]:
                if m == n:
                    continue
                p = ways[m][1]
                tips = [f for f in (0, -1) if node(p[f]) == here]
                # Another bridge passes through, or goes on from here.
                if not tips or any(float(mine @ inward(p, f)) < -0.3 for f in tips):
                    carried = True
                    break
            if not carried:
                out.add((n, e))
    return out


# Farthest that a deck is drawn out beyond its mapped end, m, and the steepest that a road may go on from there.
LONGEST_REACH = 72.0
BEHIND_CUT = 7.0
FIRM_GRADE = 0.07


def reach_firm_ground(ways, height):
    """
    Where a road passes below, the ground is cut out, often wider than the bridge on the map is long. Its deck
    then has to go on to where the road behind it lies on level ground, not down into the cut.
    `ways` holds [kind, points, bridge, level]; pieces of roads on the ground move over to their bridges.
    """
    key, ends = node, {}
    free = loose_ends(ways)
    loose = {key(ways[n][1][e]) for n, e in free}
    for n, w in enumerate(ways):
        if not w[2]:
            for k in (0, -1):
                if key(w[1][k]) in loose:
                    ends.setdefault(key(w[1][k]), []).append((n, k))
    jobs = []
    for b, w in enumerate(ways):
        if not w[2] or w[0] == 8:
            continue
        for k in (0, -1):
            if (b, k) not in free:
                continue
            p = w[1] if k == -1 else w[1][::-1]
            along = p[-1] - p[-2]
            along = along / (np.hypot(*along) or 1)
            best = None
            for n, j in ends.get(key(p[-1]), []):
                q = ways[n][1] if j == 0 else ways[n][1][::-1]
                on = q[1] - q[0]
                straight = float(on @ along / (np.hypot(*on) or 1))
                if straight > 0.85 and (best is None or straight > best[0]):
                    best = (straight, n, j)
            if best:
                jobs.append((b, k, *best[1:]))
    step = 3.0
    rows = []
    for b, k, n, j in jobs:
        q = ways[n][1] if j == 0 else ways[n][1][::-1]
        scale = scale_at(q[0, 1])
        way = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(q, axis=0).T))]) * scale
        s = np.arange(0, min(LONGEST_REACH + 24, way[-1]) + 0.01, step)
        rows.append((s, way, q, np.stack([np.interp(s, way, q[:, i]) for i in (0, 1)], 1)))
    places = np.concatenate([r[3] for r in rows])
    heights = np.split(height(places[:, 0], places[:, 1]), np.cumsum([len(r[0]) for r in rows])[:-1])
    wanted, tips, heads = [], [], []
    for (b, k, n, j), (s, way, q, _), g in zip(jobs, rows, heights):
        firm = None
        if len(s) > 3:
            # From here on the road climbs no steeper than roads do.
            firm = next((i for i in range(len(s) - 1) if (g[i + 1 :] - g[i] <= FIRM_GRADE * (s[i + 1 :] - s[i]) + 0.35).all()), None)
        # The ground drawn from far off is smoother than this: a little more than the cut itself.
        wanted.append(LONGEST_REACH if firm is None else min(LONGEST_REACH, s[firm] + BEHIND_CUT))
        tips.append(q[0])
        d = q[min(len(q) - 1, int(np.argmax(way > 8)) or 1)] - q[0]
        heads.append(d / (np.hypot(*d) or 1))
    moved = sum(w > BEHIND_CUT for w in wanted)
    # Lanes side by side come down together, or one would dive beside the other.
    tips, heads, reach = np.array(tips), np.array(heads), np.array(wanted)
    scales = np.array([scale_at(q[1]) for q in tips])
    beside = cKDTree(tips).query_ball_point(tips, 60)
    for n, those in enumerate(beside):
        for m in those:
            if m == n or heads[n] @ heads[m] < 0.9:
                continue
            d = (tips[m] - tips[n]) * scales[n]
            ahead, aside = d @ heads[n], abs(d[0] * heads[n][1] - d[1] * heads[n][0])
            if aside < 24 and abs(ahead) < 45:
                reach[n] = max(reach[n], min(LONGEST_REACH, ahead + wanted[m]))
    cuts, longest = {}, 0.0
    for (b, k, n, j), (s, way, q, _), to in zip(jobs, rows, reach):
        if (n, j) in cuts or len(s) < 4:
            continue
        # As far as the piece of road goes.
        to = min(float(to), way[-1] - 3 - cuts.get((n, -1 - j), 0))
        if to < 3:
            continue
        cuts[n, j] = to
        more = np.concatenate([q[(way > 0.01) & (way < to - 0.01)], [[np.interp(to, way, q[:, i]) for i in (0, 1)]]])
        ways[b][1] = np.concatenate([ways[b][1], more]) if k == -1 else np.concatenate([more[::-1], ways[b][1]])
        longest = max(longest, to)
    for n in {n for n, _ in cuts}:
        p = ways[n][1]
        way = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))]) * scale_at(p[0, 1])
        a, e = cuts.get((n, 0), 0), way[-1] - cuts.get((n, -1), 0)
        tips = [np.array([[np.interp(v, way, p[:, i]) for i in (0, 1)]]) for v in (a, e)]
        ways[n][1] = np.concatenate([tips[0], p[(way > a + 0.01) & (way < e - 0.01)], tips[1]])
    print(f"  {moved} of {len(jobs)} ends of bridges lay in a cut, {len(cuts)} decks go on, up to {longest:.0f} m", flush=True)
    return ways


# Room between a road and one that crosses above it, from surface to surface, m.
CLEARANCE = 6.2


def crossings(bridges, ways):
    """Steps of bridges that lead over a road or railway on the ground: bridge, step, place."""
    low = [w[1] for w in ways if not w[2] and w[0] not in (8, 10)]
    a = np.concatenate([p[:-1] for p in low])
    b = np.concatenate([p[1:] for p in low])
    # Long straight steps are cut, so that the search around their middles finds them.
    parts = np.maximum(1, np.ceil(np.hypot(*(b - a).T) / 40)).astype(int)
    which = np.repeat(np.arange(len(a)), parts)
    k = np.arange(len(which)) - np.repeat(np.concatenate([[0], np.cumsum(parts)[:-1]]), parts)
    step = (b - a)[which] / parts[which, None]
    a = a[which] + step * k[:, None]
    c = np.concatenate([q[:-1] for _, q, _, _ in bridges])
    d = np.concatenate([q[1:] for _, q, _, _ in bridges])
    owner = np.concatenate([np.full(len(q) - 1, n) for n, (_, q, _, _) in enumerate(bridges)])
    number = np.concatenate([np.arange(len(q) - 1) for _, q, _, _ in bridges])
    near = cKDTree(a + step / 2).query_ball_point((c + d) / 2, 48)
    i = np.repeat(np.arange(len(c)), [len(n) for n in near])
    j = np.concatenate([np.array(n, int) for n in near if len(n)])
    r, s, o = (d - c)[i], step[j], a[j] - c[i]
    turn = r[:, 0] * s[:, 1] - r[:, 1] * s[:, 0]
    with np.errstate(divide="ignore", invalid="ignore"):
        t = (o[:, 0] * s[:, 1] - o[:, 1] * s[:, 0]) / turn
        u = (o[:, 0] * r[:, 1] - o[:, 1] * r[:, 0]) / turn
    hit = (np.abs(turn) > 1e-6) & (t > 0) & (t < 1) & (u >= 0) & (u < 1)
    i, t = i[hit], t[hit]
    return owner[i], number[i], c[i] + (d - c)[i] * t[:, None]


def side_by_side(bridges):
    """Pairs of points of decks that lie beside or in each other on the same level: such decks have one surface."""
    p = np.concatenate([q for _, q, _, _ in bridges])
    way = np.concatenate([np.full(len(q), n) for n, (_, q, _, _) in enumerate(bridges)])
    half = np.concatenate([np.full(len(q), WIDTHS[k] / 2 + 0.9) for k, q, _, _ in bridges])
    level = np.concatenate([np.full(len(q), max(1, v)) for _, q, _, v in bridges])
    rail = np.concatenate([np.full(len(q), k == 9) for k, q, _, _ in bridges])
    d = np.concatenate([np.gradient(q, axis=0) for _, q, _, _ in bridges])
    d /= np.maximum(np.hypot(*d.T), 1e-9)[:, None]
    scale = np.concatenate([np.full(len(q), scale_at(q[0, 1])) for _, q, _, _ in bridges])
    a, b = cKDTree(p).query_pairs(24, output_type="ndarray").T
    far = np.hypot(*(p[a] - p[b]).T) * scale[a]
    good = (way[a] != way[b]) & (far < half[a] + half[b] - 0.8) & (np.abs((d[a] * d[b]).sum(1)) > 0.85) & (level[a] == level[b]) & (rail[a] == rail[b])
    return a[good], b[good], np.maximum(far[good], 0.5)


def lift(bridges, height, over=None):
    """
    Heights of the decks. Where a bridge meets the road it lies on the ground; known decks have their
    height; everything between follows evenly, and high enough over what it crosses.
    """
    keys, points, links = {}, [], []

    def number(q):
        k = node(q)
        if k not in keys:
            keys[k] = len(points)
            points.append(q)
        return keys[k]

    chains = [[number(q) for q in p] for _, p, _, _ in bridges]
    free_ends = [chains[n][e] for n, e in loose_ends([(k, q, True) for k, q, _, _ in bridges])]
    points = np.array(points)
    ground = height(points[:, 0], points[:, 1])
    level = np.zeros(len(points))
    for (_, _, _, l), chain in zip(bridges, chains):
        for n in chain:
            level[n] = max(level[n], l)
        links += [(a, b) for a, b in zip(chain, chain[1:]) if a != b]
    links = np.array(links)
    scale = scale_at(float(points[:, 1].mean()))
    long = np.hypot(*(points[links[:, 0]] - points[links[:, 1]]).T) * scale + 0.1
    # Bridges that hang together, how long they are, and which of them lead over a road.
    count, whole = csgraph.connected_components(sparse.csr_matrix((np.ones(len(links)), links.T), (len(points),) * 2), directed=False)
    size = np.bincount(whole[links[:, 0]], long, count)
    crossing = np.zeros(count, bool)
    if over is not None:
        crossing[whole[[chains[n][k] for n, k in zip(over[0], over[1])]]] = True
    small = ((size < 140) & ~crossing)[whole]
    every = np.array([n for c in chains for n in c])
    a, b, far = side_by_side(bridges)
    pairs = np.stack([every[a], every[b]], 1)
    apart = pairs[:, 0] != pairs[:, 1]
    links, long = np.concatenate([links, pairs[apart]]), np.concatenate([long, far[apart]])
    degree = np.bincount(links.ravel(), minlength=len(points))
    fixed = np.full(len(points), np.nan)
    fixed[free_ends] = ground[free_ends] + 0.15
    for lat, lon, h in KNOWN:
        at = to_map(np.array([[lon, lat]]))[0]
        near = np.hypot(*(points - at).T) * scale < KNOWN_REACH
        # Ends lie on the ground all the same.
        near[free_ends] = False
        fixed[near] = h
    free = np.isnan(fixed)
    deck = np.where(free, ground + 5, fixed)
    # A bridge has room below it: over the ground by its level, over open water some more.
    least = ground + np.where(ground < 0.3, 6.5, 5.2) * np.maximum(1, np.minimum(level, 3))
    # A creek or a ditch needs little of it.
    least = np.where(small, ground + np.where(ground < 0.3, 2.6, 1.2), least)
    # Over another road the room is needed for sure.
    firm = np.zeros(len(points), bool)
    if over is not None:
        for n, k, g in zip(over[0], over[1], height(over[2][:, 0], over[2][:, 1])):
            for m in chains[n][k : k + 2]:
                if free[m]:
                    firm[m] = True
                    least[m] = max(least[m], g + CLEARANCE)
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
        pull = np.where(low & free, np.where(firm, 20, 0.02) * total, 0) + 1e-9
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


# The last part of a deck, on which it turns into the slope of the ground, m.
JOINT = 26.0
# Most that an edge lies above or below the middle there, m: roads never lean more, whatever the slope beside them does.
LEAN = 0.9
# Added to the kind of a road that is only painted on the ground: it lies under the low part of a deck.
PAINT = 32


def meet_the_ground(bridges, heights, height):
    """
    Ground is seldom level across a road, and a deck is. On its last meters each edge of a deck comes down to
    the ground on its own side. Gives the bridges with more points there, and for each: deck, ground, left and
    right edge.
    """
    loose = loose_ends([(k, q, True) for k, q, _, _ in bridges])
    out, shares, sides = [], [], []
    for n, ((kind, q, name, level), (deck, _)) in enumerate(zip(bridges, heights)):
        scale = scale_at(q[0, 1])
        way = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(q, axis=0).T))]) * scale
        steps, share = [way], lambda s: np.zeros(len(s))
        free = [(n, k) in loose for k in (0, -1)]
        joint = min(JOINT, 0.45 * way[-1])
        more = np.array([0.12, 0.24, 0.4, 0.6, 0.8, 1.0]) * joint
        if free[0]:
            steps.append(more)
        if free[1]:
            steps.append(way[-1] - more)
        s = np.unique(np.round(np.concatenate(steps), 2))
        s = s[(s >= 0) & (s <= way[-1])]
        # Points that lie almost on each other would twist the deck.
        s = s[np.concatenate([[True], np.diff(s) > 0.8])]
        s = s if len(s) > 1 else way[[0, -1]].copy()
        s[-1] = way[-1]
        p = np.stack([np.interp(s, way, q[:, k]) for k in (0, 1)], 1)
        near = np.zeros((2, len(s)))
        for e, far in enumerate((s, way[-1] - s)):
            if free[e]:
                t = np.clip(1 - far / joint, 0, 1)
                near[e] = t * t * (3 - 2 * t)
        ahead = np.gradient(p, axis=0)
        ahead /= np.maximum(np.hypot(*ahead.T), 1e-9)[:, None]
        left = np.stack([-ahead[:, 1], ahead[:, 0]], 1) * (WIDTHS[kind] / 2 + 0.9) / scale
        out.append((kind, p, name, level))
        shares.append((np.interp(s, way, deck), near))
        sides.append(np.stack([p, p + left, p - left]))
    every = np.concatenate([s.reshape(-1, 2) for s in sides])
    ground = np.split(height(every[:, 0], every[:, 1]), np.cumsum([s.shape[0] * s.shape[1] for s in sides])[:-1])
    done = []
    for (deck, near), g in zip(shares, ground):
        middle, *edges = g.reshape(3, -1)
        deck = np.where(near.any(0), np.maximum(deck, middle + 0.12), deck)
        # The lean of the ground at the very end, less and less of it from there: a ditch beside the bridge changes nothing.
        lean = [[np.clip(e[k] + 0.12 - deck[k], -LEAN, LEAN) for k in (0, -1)] for e in edges]
        done.append((deck, middle, *(deck + a * near[0] + b * near[1] for a, b in lean)))
    return out, done


def painted(bridges, heights):
    """The low parts of decks as roads on the ground: no grass grows there, and no gap beside a deck shows earth."""
    for (kind, q, _, _), (deck, ground, *_) in zip(bridges, heights):
        low = deck - ground < 1.6
        for run in np.split(np.arange(len(q)), np.flatnonzero(np.diff(low.astype(int))) + 1):
            if low[run[0]] and len(run) > 1:
                yield kind | PAINT, q[run]


def open_sides(bridges, heights):
    """For each point of a deck: 1 where its left edge lies in another deck, 2 for the right one. No rail stands there."""
    dense = []
    for n, ((kind, q, _, _), (deck, *_)) in enumerate(zip(bridges, heights)):
        scale = scale_at(q[0, 1])
        way = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(q, axis=0).T))]) * scale
        s = np.arange(0, way[-1] + 1, 2.0)
        dense.append(np.stack([np.interp(s, way, v) for v in (q[:, 0], q[:, 1], deck)] + [np.full(len(s), WIDTHS[kind] / 2 + 0.9), np.full(len(s), n)], 1))
    dense = np.concatenate(dense)
    tree = cKDTree(dense[:, :2])
    out = []
    for n, ((kind, q, _, _), (_, _, *edges)) in enumerate(zip(bridges, heights)):
        scale = scale_at(q[0, 1])
        ahead = np.gradient(q, axis=0)
        ahead /= np.maximum(np.hypot(*ahead.T), 1e-9)[:, None]
        left = np.stack([-ahead[:, 1], ahead[:, 0]], 1) * (WIDTHS[kind] / 2 + 0.9) / scale
        flag = np.zeros(len(q), np.int64)
        for bit, places, edge in ((1, q + left, edges[0]), (2, q - left, edges[1])):
            for i, those in enumerate(tree.query_ball_point(places, 9.0 / scale)):
                if those:
                    d = dense[those]
                    far = np.hypot(*(d[:, :2] - places[i]).T) * scale
                    if ((d[:, 4] != n) & (far < d[:, 3] - 0.15) & (np.abs(d[:, 2] - edge[i]) < 1.8)).any():
                        flag[i] |= bit
        out.append(flag)
    return out


def in_the_country(ways, raw):
    """Roads far from any houses have one lane each way, a line between them and nobody who parks."""
    import pyarrow.parquet as pq

    b = pq.read_table(raw / "shapes" / "buildings.parquet", columns=["bbox"])["bbox"].combine_chunks()
    at = to_map(np.stack([np.asarray(b.field("xmin"), np.float64), np.asarray(b.field("ymin"), np.float64)], 1))
    cell = 320.0
    low = np.floor(at.min(0) / cell).astype(int) - 2
    square = np.floor(at / cell).astype(int) - low
    count = np.zeros(square.max(0) + 4, np.int32)
    np.add.at(count, (square[:, 0], square[:, 1]), 1)
    around = ndimage.uniform_filter(count.astype(np.float32), 3, mode="constant") * 9
    changed = 0
    for w in ways:
        if w[0] in (3, 4, 5, 6):
            i, j = np.clip(np.floor(w[1] / cell).astype(int) - low, 0, np.array(around.shape) - 1).T
            if np.median(around[i, j]) < 40:
                w[0] = 11
                changed += 1
    print(f"  {changed} pieces of road lie in the open country", flush=True)


def leads_somewhere(ways):
    """Small bridges with an end that no other drawn way touches belong to paths that are not drawn: they go."""
    code = lambda p: np.round(p[:, 0] * 2).astype(np.int64) * (1 << 32) + np.round(p[:, 1] * 2).astype(np.int64)
    small = [n for n, w in enumerate(ways) if w[2] and w[0] in (7, 8)]
    ends = np.concatenate([code(ways[n][1][[0, -1]]) for n in small])
    every = np.concatenate([code(w[1]) for w in ways])
    every.sort()
    # Its own point is one of them.
    met = (np.searchsorted(every, ends, "right") - np.searchsorted(every, ends, "left")).reshape(-1, 2)
    gone = {n for n, m in zip(small, met) if (m < 2).any()}
    print(f"  {len(gone)} of {len(small)} small bridges lead nowhere", flush=True)
    return [w for n, w in enumerate(ways) if n not in gone]


def keep_decks(bridges, heights, raw):
    """Places every 4 m along the decks of the larger roads (east, north, height), for city.py."""
    out = []
    for (kind, q, _, _), (deck, _) in zip(bridges, heights):
        if kind in (7, 8, 10):
            continue
        way = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(q, axis=0).T))]) * scale_at(q[0, 1])
        s = np.arange(2, way[-1] - 1, 4)
        out.append(np.stack([np.interp(s, way, v) for v in (q[:, 0], q[:, 1], deck)], 1))
    np.save(raw / "decks.npy", np.concatenate(out))


def keep_lanes(ways, raw):
    """Places every 5 m along freeways and main roads on the ground, for city.py."""
    out = []
    for kind, q, bridge, _ in ways:
        if kind > 4 or bridge:
            continue
        way = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(q, axis=0).T))]) * scale_at(q[0, 1])
        s = np.arange(2.5, way[-1], 5)
        out.append(np.stack([np.interp(s, way, v) for v in (q[:, 0], q[:, 1])], 1))
    np.save(raw / "lanes.npy", np.concatenate(out))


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
    ways = [list(w) for w in read_ways(raw)]
    square = tile_size(13)
    here = lambda q: (int((q[0] + HALF) // square), int((HALF - q[1]) // square)) in have
    ground = city.Ground(folder, raw, index)
    ways = leads_somewhere(ways)
    in_the_country(ways, raw)
    reach_firm_ground([w for w in ways if here(w[1][0]) and here(w[1][-1])], ground.height)
    print(f"ways {time.time() - start:.0f} s", flush=True)
    tiles, bridges, n = {}, [], 0

    def lay(kind, q):
        """Puts a road on the ground into the tiles that it runs through."""
        fine = tile_size(ZOOM)
        middle = (q[:-1] + q[1:]) / 2
        at = np.stack([np.floor((middle[:, 0] + HALF) / fine), np.floor((HALF - middle[:, 1]) / fine)], 1).astype(int)
        # Runs of steps in one tile stay together.
        cuts = np.concatenate([[0], np.flatnonzero((np.diff(at, axis=0) != 0).any(1)) + 1, [len(at)]])
        for s, e in zip(cuts, cuts[1:]):
            key = tuple(at[s].tolist())
            for f in range(s, e, 250):
                tiles.setdefault(key, []).append((kind, q[f : min(e, f + 250) + 1]))

    for kind, q, bridge, level in ways:
        n += 1
        if bridge:
            bridges.append((kind, split_long(q, 12), None, level))
            continue
        q = split_long(thin(q, 0.5), 300)
        if len(q) < 2:
            continue
        lay(kind, q)
    print(f"{n} ways, {len(bridges)} bridges, {time.time() - start:.0f} s", flush=True)
    size = tile_size(13)
    bridges = [b for b in bridges if all((int((x + HALF) // size), int((HALF - y) // size)) in have for x, y in (b[1][0], b[1][-1]))]
    over = crossings(bridges, ways)
    print(f"  bridges cross roads at {len(over[0])} places", flush=True)
    heights = lift(bridges, ground.height, over)
    keep_decks(bridges, heights, raw)
    keep_lanes(ways, raw)
    bridges, heights = meet_the_ground(bridges, heights, ground.height)
    heights = [(*h, f / 10) for h, f in zip(heights, open_sides(bridges, heights))]
    for kind, q in painted(bridges, heights):
        lay(kind, split_long(q, 300))

    def save(name, data):
        tag = hashlib.sha256(data).hexdigest()[:10]
        (out / f"{name}.{tag}.roads").write_bytes(data)
        return tag, len(data)

    entries = []
    keys = sorted(k for k in tiles if (k[0] >> 2, k[1] >> 2) in have)
    jobs = []
    for key in keys:
        west, south, _, north = bounds(ZOOM, *key)
        # Small roads first: later ones are drawn over them. Ramps end below the streets that they meet.
        jobs.append((sorted(tiles[key], key=lambda w: -(5.5 if w[0] % PAINT == 1 else w[0] % PAINT)), np.array([west, south]), scale_at((south + north) / 2)))
    with ProcessPoolExecutor(workers(8)) as pool:
        for key, data in zip(keys, pool.map(pack_job, jobs, chunksize=32)):
            entries.append([*key, *save(f"{key[0]}_{key[1]}", data)])
    print(f"tiles {time.time() - start:.0f} s", flush=True)

    squares = {}
    size = tile_size(BRIDGE_ZOOM)
    for (kind, q, _, _), h in zip(bridges, heights):
        x, y = q.mean(0)
        squares.setdefault((int((x + HALF) // size), int((HALF - y) // size)), []).append((kind, q, h))
    decks = []
    for key, ways in sorted(squares.items()):
        west, south, _, north = bounds(BRIDGE_ZOOM, *key)
        ways = [(k, q[f : f + 251], tuple(v[f : f + 251] for v in h)) for k, q, h in ways for f in range(0, len(q) - 1, 250)]
        h = [np.concatenate([w[2][k] for w in ways]) for k in range(5)]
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
