"""
Turns the taxiways of the airports into networks that traffic can find its way in.

    python ways.py --region bay.json --raw <folder> --pack <pack folder> --out src/data/ways/<region>.json

For each airport, in its own flat space (x along the longest runway, y to its left; whole decimeters):
  at:      latitude, longitude, heading of the x axis (degrees)
  runways: both ends (x, y, x, y), width, their names, how far behind each end landings begin, and
           the heights of the ends above the sea
  nodes:   x, y
  edges:   first and last node, kind, name, points between them.
           Kinds: 0 taxiway, 1 lane on an apron, 2 runway, 3 line that leads to a stand.
  holds:   node, runway: where an aircraft waits before it may go on toward that runway
  strips:  for each edge the runways whose protected strip it lies in, one bit each
  stands:  node, x, y, heading (degrees from the x axis to the left), class of place (airfield.py),
           number of its aircraft in the airport's file (-1 for none), name, number by chance that
           chooses the aircraft
Taxiways come from OpenStreetMap, so the file is a derived database under the ODbL.
"""

import argparse
import json
import math
import struct
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

import airports

TAXIWAY, LANE, RUNWAY, LEAD = range(4)
# Nose wheel ahead of the middle of a place, as in airfield.py, and how far a lead-in line may reach.
WHEEL = {"small": 1.75, "twin": 3.7, "business": 5.0, "jet": 12.8, "heavy": 22.3}
CLASSES = ["small", "twin", "business", "jet", "heavy"]


def hold_distance(width):
    """Way from the middle of a runway to its hold lines, as they are painted."""
    return 38.0 if width < 35 else 61.0 if width < 50 else 76.0


class Net:
    def __init__(self, runways):
        self.nodes, self.edges, self.runways = [], [], runways
        self.index = {}
        self.holds = {}
        self.pairs = set()

    def node(self, p):
        """The node at a place; places closer than 20 cm are one."""
        key = (round(p[0] * 5), round(p[1] * 5))
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                n = self.index.get((key[0] + i, key[1] + j))
                if n is not None:
                    return n
        self.nodes.append(np.array(p, float))
        self.index[key] = len(self.nodes) - 1
        return len(self.nodes) - 1

    def line(self, pts, kind, name):
        """A line whose every point becomes a node; `simplify` joins them again."""
        at = [self.node(p) for p in pts]
        for a, b in zip(at, at[1:]):
            if a != b and (min(a, b), max(a, b)) not in self.pairs:
                self.pairs.add((min(a, b), max(a, b)))
                self.edges.append([a, b, kind, name])

    def degree(self):
        d = defaultdict(list)
        for k, (a, b, *_) in enumerate(self.edges):
            d[a].append(k)
            d[b].append(k)
        return d

    def nearest(self, p, kinds, reach, but=()):
        """Closest place on an edge: way to it, number of the edge, the place."""
        rows = [k for k, e in enumerate(self.edges) if e[2] in kinds and e[0] not in but and e[1] not in but]
        if not rows:
            return reach, None, None
        u = np.array([self.nodes[self.edges[k][0]] for k in rows])
        d = np.array([self.nodes[self.edges[k][1]] for k in rows]) - u
        f = np.clip(((p - u) * d).sum(1) / np.maximum(1e-9, (d * d).sum(1)), 0, 1)
        q = u + d * f[:, None]
        far = np.hypot(*(p - q).T)
        i = int(np.argmin(far))
        return (float(far[i]), rows[i], q[i]) if far[i] < reach else (reach, None, None)

    def ray(self, p, way, reach, count):
        """First of the ways that were there at first in a direction: how far, which, where."""
        rows = [k for k in range(count) if self.edges[k][2] in (TAXIWAY, LANE)]
        u = np.array([self.nodes[self.edges[k][0]] for k in rows])
        q = np.array([self.nodes[self.edges[k][1]] for k in rows]) - u
        w = u - p
        den = q[:, 0] * way[1] - q[:, 1] * way[0]
        with np.errstate(divide="ignore", invalid="ignore"):
            t = (w[:, 1] * q[:, 0] - w[:, 0] * q[:, 1]) / den
            f = (w[:, 1] * way[0] - w[:, 0] * way[1]) / den
        t = np.where((np.abs(den) > 1e-6) & (t > 4) & (f >= 0) & (f <= 1), t, np.inf)
        i = int(np.argmin(t))
        return (float(t[i]), rows[i], u[i] + q[i] * f[i]) if t[i] < reach else (reach, None, None)

    def split(self, k, q):
        """Puts a node on an edge, or takes the end that is close."""
        a, b, kind, name = self.edges[k]
        for n in (a, b):
            if math.hypot(*(self.nodes[n] - q)) < 2.0:
                return n
        n = self.node(q)
        if n not in (a, b):
            self.edges[k] = [a, n, kind, name]
            self.edges.append([n, b, kind, name])
        return n

    def cross(self):
        """Lines that cross without a common point get one."""
        k = 0
        size = 0
        while k < len(self.edges):
            if size != len(self.edges):
                # Boxes around all edges, made anew when some were cut.
                size = len(self.edges)
                at = np.array([[self.nodes[e[0]], self.nodes[e[1]]] for e in self.edges])
                least, most = at.min(1) - 1, at.max(1) + 1
            a, b, *_ = self.edges[k]
            p, r = self.nodes[a], self.nodes[b] - self.nodes[a]
            near = (least[k + 1 :] <= most[k]).all(1) & (most[k + 1 :] >= least[k]).all(1)
            for j in np.flatnonzero(near) + k + 1:
                c, d, *_ = self.edges[j]
                if len({a, b, c, d}) < 4:
                    continue
                q, s = self.nodes[c], self.nodes[d] - self.nodes[c]
                if abs(p[0] - q[0]) > abs(r[0]) + abs(s[0]) + 1 or abs(p[1] - q[1]) > abs(r[1]) + abs(s[1]) + 1:
                    continue
                den = r[0] * s[1] - r[1] * s[0]
                if abs(den) < 1e-9:
                    continue
                t = ((q - p)[0] * s[1] - (q - p)[1] * s[0]) / den
                u = ((q - p)[0] * r[1] - (q - p)[1] * r[0]) / den
                if 0 < t < 1 and 0 < u < 1:
                    n = self.split(k, p + r * t)
                    if n not in (c, d):
                        kind, name = self.edges[j][2:]
                        self.edges[j] = [c, n, kind, name]
                        self.edges.append([n, d, kind, name])
                    a, b, *_ = self.edges[k]
                    p, r = self.nodes[a], self.nodes[b] - self.nodes[a]
            k += 1
        self.edges = [e for e in self.edges if e[0] != e[1]]

    def lay_runways(self):
        """Runways as edges between all places where a taxiway meets them."""
        for number, r in enumerate(self.runways):
            normal = np.array([-r["way"][1], r["way"][0]])
            # Ways that cross it without a common point in the map.
            for k in range(len(self.edges)):
                a, b, kind, _ = self.edges[k]
                if kind == RUNWAY:
                    continue
                u, v = self.nodes[a], self.nodes[b]
                ta, tb = (u - r["start"]) @ normal, (v - r["start"]) @ normal
                if ta * tb >= 0 or min(abs(ta), abs(tb)) < 3:
                    continue
                q = u + (v - u) * (ta / (ta - tb))
                if -5 < (q - r["start"]) @ r["way"] < r["length"] + 5:
                    self.split(k, q)
            on = {}
            d = self.degree()
            for n, p in enumerate(self.nodes):
                s, t = (p - r["start"]) @ r["way"], (p - r["start"]) @ normal
                if not -5 < s < r["length"] + 5:
                    continue
                if abs(t) < 3:
                    on[n] = s
                elif abs(t) < r["width"] / 2 + 4 and len(d[n]) == 1:
                    # A taxiway that ends at the edge of the runway goes on to its middle.
                    m = self.node(r["start"] + r["way"] * s)
                    self.edges.append([n, m, TAXIWAY, self.edges[d[n][0]][3]])
                    on[m] = s
            for s in (0.0, r["length"]):
                on[self.node(r["start"] + r["way"] * s)] = s
            row = sorted(on, key=on.get)
            pairs = {frozenset(q) for q in zip(row, row[1:])}
            self.edges = [e for e in self.edges if frozenset(e[:2]) not in pairs]
            for a, b in zip(row, row[1:]):
                self.edges.append([a, b, RUNWAY, f"{number}"])

    def lay_holds(self):
        """Nodes where the painted hold lines cross a taxiway."""
        for number, r in enumerate(self.runways):
            off = hold_distance(r["width"])
            normal = np.array([-r["way"][1], r["way"][0]])
            for k in range(len(self.edges)):
                a, b, kind, _ = self.edges[k]
                if kind not in (TAXIWAY, LANE):
                    continue
                u, v = self.nodes[a], self.nodes[b]
                for side in (-1, 1):
                    ta, tb = side * ((u - r["start"]) @ normal) - off, side * ((v - r["start"]) @ normal) - off
                    if ta * tb >= 0:
                        continue
                    q = u + (v - u) * (ta / (ta - tb))
                    if -60 < (q - r["start"]) @ r["way"] < r["length"] + 60:
                        n = self.split(k, q)
                        self.holds[(n, number)] = True
                        a, b, *_ = self.edges[k]
                        u, v = self.nodes[a], self.nodes[b]

    def strips(self):
        """
        For each edge the runways that it may only be used with. From the runway outward as far as the
        hold lines; a way without one ends where it leaves the strip.
        """
        out = [0] * len(self.edges)
        d = self.degree()
        for number, r in enumerate(self.runways):
            off = hold_distance(r["width"])
            normal = np.array([-r["way"][1], r["way"][0]])
            wide = lambda n: abs((self.nodes[n] - r["start"]) @ normal)
            todo = [n for a, b, kind, name in self.edges if kind == RUNWAY and name == f"{number}" for n in (a, b)]
            seen = set(todo)
            while todo:
                n = todo.pop()
                for k in d[n]:
                    a, b, kind, name = self.edges[k]
                    if kind == RUNWAY and name != f"{number}":
                        continue
                    m = b if a == n else a
                    # Ways beside the runway are free, whatever their distance.
                    if (n, number) in self.holds or (wide(n) > r["width"] / 2 + 8 and wide(m) > wide(n) - 1 and abs((self.nodes[m] - self.nodes[n]) @ normal) < 0.3 * math.hypot(*(self.nodes[m] - self.nodes[n]))):
                        continue
                    if wide(n) > off + 1:
                        continue
                    out[k] |= 1 << number
                    if m not in seen:
                        seen.add(m)
                        todo.append(m)
        return out

    def only_connected(self):
        """Leaves out pieces that no runway can be reached from."""
        d = self.degree()
        todo = [n for a, b, kind, _ in self.edges if kind == RUNWAY for n in (a, b)]
        seen = set(todo)
        while todo:
            n = todo.pop()
            for k in d[n]:
                m = self.edges[k][1] if self.edges[k][0] == n else self.edges[k][0]
                if m not in seen:
                    seen.add(m)
                    todo.append(m)
        self.edges = [e for e in self.edges if e[0] in seen]
        return seen


def simplify(net, strips, keep):
    """Joins chains of short pieces into edges with points between; returns numbers for the kept nodes."""
    d = net.degree()
    stay = set(keep)
    for n, es in d.items():
        kinds = {(net.edges[k][2], net.edges[k][3], strips[k]) for k in es}
        if len(es) != 2 or len(kinds) != 1:
            stay.add(n)
    done, out = set(), []
    for n in sorted(stay):
        for k in d.get(n, ()):
            if k in done:
                continue
            chain, at, e = [n], n, k
            while True:
                done.add(e)
                a, b, *_ = net.edges[e]
                at = b if a == at else a
                chain.append(at)
                if at in stay:
                    break
                e = next(q for q in d[at] if q != e)
            pts = [net.nodes[q] for q in chain]
            out.append((chain[0], chain[-1], net.edges[k][2], net.edges[k][3], strips[k], thin(pts)[1:-1]))
    number = {n: i for i, n in enumerate(sorted(stay))}
    return number, out


def thin(pts, off=0.25):
    """Leaves out points that lie on the line of the others."""
    if len(pts) < 3:
        return pts
    a, b = pts[0], pts[-1]
    d = b - a
    far = math.hypot(*d)
    away = [abs(d[0] * (p - a)[1] - d[1] * (p - a)[0]) / far if far > 0.01 else math.hypot(*(p - a)) for p in pts]
    k = int(np.argmax(away))
    if away[k] < off:
        return [a, b]
    return thin(pts[: k + 1], off)[:-1] + thin(pts[k:], off)


def blocked(p, q, stands):
    """Whether another small aircraft stands on the way from a stand to a lane."""
    d = q - p
    far = math.hypot(*d)
    for o, _, kind, *_ in stands:
        w = o - p
        along = float(w @ d) / far
        if along < 4 or along > far + 3:
            continue
        if abs(w[0] * d[1] - w[1] * d[0]) / far < (9.5 if kind == "small" else 14):
            return True
    return False


def runway_row(r, fact):
    a, b = fact["ends"]
    if [e["name"] for e in r["ends"]] != [a["name"], b["name"]]:
        raise ValueError(f"{a['name']} is not where it should be")
    end = np.array(r["start"]) + np.array(r["way"]) * r["length"]
    dm = lambda v: round(float(v) * 10)
    return [*(dm(v) for v in (*r["start"], *end)), dm(r["width"]), a["name"], b["name"], *(dm(e["displacedFt"] * airports.FT) for e in (a, b)), *(dm(e["elevationFt"] * airports.FT) for e in (a, b))]


def airport(entry, raw, pack, facts):
    d = (pack / "airports" / entry["file"]).read_bytes()
    h = json.loads(d[8 : 8 + struct.unpack_from("<I", d, 4)[0]])
    d = (pack / "airports" / entry["things"]).read_bytes()
    things = json.loads(d[8 : 8 + struct.unpack_from("<I", d, 4)[0]])
    frame = airports.Frame(h["lat"], h["lon"], h["headingDeg"])
    runways = [{"start": np.array(r["start"]), "way": np.array(r["way"]), "length": r["length"], "width": r["width"]} for r in h["runways"]]
    corners = np.array([r["start"] + r["way"] * s for r in runways for s in (0, r["length"])])
    low, high = corners.min(0) - 700, corners.max(0) + 700
    net, leads = Net(runways), []
    for e in json.loads((raw / "airports" / f"{entry['ident']}.json").read_text("utf-8"))["elements"]:
        tags = e.get("tags", {})
        kind = tags.get("aeroway")
        if e["type"] != "way" or "geometry" not in e or kind not in ("taxiway", "taxilane", "parking_position"):
            continue
        pts = frame.to([p["lat"] for p in e["geometry"]], [p["lon"] for p in e["geometry"]])
        if tags.get("area") == "yes" or not ((pts > low) & (pts < high)).all():
            continue
        if kind == "parking_position":
            leads.append((pts, tags.get("ref", "")))
        else:
            net.line(pts, TAXIWAY if kind == "taxiway" else LANE, (tags.get("ref") or "").upper()[:3])
    net.cross()
    # Ends that stop just short of another way.
    for n, es in list(net.degree().items()):
        if len(es) == 1:
            far, k, q = net.nearest(net.nodes[n], (TAXIWAY, LANE), 14.0, but=(n,))
            if k is not None and far > 0.2:
                m = net.split(k, q)
                net.edges.append([n, m, LANE, ""])
    net.lay_runways()
    net.lay_holds()

    # Places of aircraft in the file: east, up, south to x and y.
    a = math.radians(h["headingDeg"])
    stands, used = [], set()
    craft = []
    for k, (kind, e, _, s, heading, _) in enumerate(things["aircraft"]):
        x, y = e * math.sin(a) - s * math.cos(a), -e * math.cos(a) - s * math.sin(a)
        craft.append((np.array((x, y)), math.radians(h["headingDeg"] - heading), CLASSES[kind], k))
    for p, turn, kind, k in craft:
        ahead = np.array((math.cos(turn), math.sin(turn)))
        stop = p + ahead * WHEEL[kind]
        # The mapped line that ends below its nose wheel.
        best = min(((min(math.hypot(*(l[0] - stop)), math.hypot(*(l[-1] - stop))), i) for i, (l, _) in enumerate(leads) if i not in used), default=(99, -1))
        name = ""
        if best[0] < 4:
            used.add(best[1])
            name = leads[best[1]][1]
        stands.append((p, turn, kind, k, name))
    big = len(leads) > 0
    for i, (l, name) in enumerate(leads):
        if i in used or len(l) < 2:
            continue
        # A free stand. Its open end is the one that is closer to a taxiway.
        ends = [net.nearest(q, (TAXIWAY, LANE), 400)[0] for q in (l[0], l[-1])]
        if ends[0] > ends[1]:
            l = l[::-1]
        way = l[-1] - l[-2]
        turn = math.atan2(way[1], way[0])
        p = l[-1] - np.array((math.cos(turn), math.sin(turn))) * WHEEL["jet"]
        # Another aircraft already stands in the way.
        if any(math.hypot(*(p - q)) < 34 for q, _, kind, *_ in stands if kind in ("jet", "heavy")) or any(math.hypot(*(p - q)) < 24 for q, *_ in stands):
            continue
        stands.append((p, turn, "jet", -1, name))

    out = []
    lost = 0
    before = len(net.edges)
    for p, turn, kind, k, name in stands:
        large = kind in ("jet", "heavy")
        if not large and big and kind == "small":
            continue
        ahead = np.array((math.cos(turn), math.sin(turn)))
        reach = 190 if large else 70
        # Straight back from the stand to the first way behind it. A small aircraft may also roll out ahead,
        # whichever side is open and shorter.
        hit = (reach, None, None)
        for way in (ahead,) if large else (ahead, -ahead):
            far, j, q = net.ray(p, -way, reach, before)
            if j is not None and far < hit[0] and (large or not blocked(p, q, stands)):
                hit = (far, j, q)
        if hit[1] is None and large:
            hit = net.nearest(p, (TAXIWAY, LANE), reach * 0.7)
        if hit[1] is None:
            lost += 1
            continue
        m = net.split(hit[1], hit[2])
        n = net.node(p)
        if n != m:
            net.edges.append([n, m, LEAD, name])
            out.append((n, p, turn, CLASSES.index(kind), k, name))
    seen = net.only_connected()
    out = [s for s in out if s[0] in seen]
    strips = net.strips()
    keep = [s[0] for s in out] + [n for n, _ in net.holds]
    number, edges = simplify(net, strips, keep)
    place = {i: n for n, i in number.items()}
    dm = lambda p: [round(float(v) * 10) for v in p]
    return {
        "ident": entry["ident"],
        "at": [h["lat"], h["lon"], h["headingDeg"]],
        "runways": [runway_row(r, f) for r, f in zip(h["runways"], facts["runways"], strict=True)],
        "nodes": [dm(net.nodes[place[i]]) for i in range(len(place))],
        "edges": [[number[a], number[b], kind, name, [v for p in pts for v in dm(p)]] for a, b, kind, name, _, pts in edges],
        "strips": [s for *_, s, _ in edges],
        "holds": sorted([number[n], r] for n, r in net.holds if n in number),
        "stands": [[number[n], *dm(p), round(math.degrees(turn) % 360, 1), kind, k, name, things["aircraft"][k][5] if k >= 0 else 0] for n, p, turn, kind, k, name in out],
    }, lost


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--region", required=True)
    p.add_argument("--raw", required=True)
    p.add_argument("--pack", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--only")
    a = p.parse_args()
    raw, pack = Path(a.raw), Path(a.pack)
    entries = json.loads((pack / "airports" / "index.json").read_text("utf-8"))
    entries = [e for e in entries if not a.only or e["ident"] in a.only.split(",")]
    facts = {f["ident"]: f for f in json.loads((Path(__file__).parent / a.region).read_text("utf-8"))["airports"]}
    with ProcessPoolExecutor(4) as pool:
        done = list(pool.map(airport, entries, [raw] * len(entries), [pack] * len(entries), [facts[e["ident"]] for e in entries]))
    rows = [r for r, _ in done]
    if a.only and Path(a.out).exists():
        # The other airports stay as they are.
        fresh = {r["ident"]: r for r in rows}
        rows = [fresh.get(r["ident"], r) for r in json.loads(Path(a.out).read_text("utf-8"))]
    for r, lost in done:
        print(f"{r['ident']}: {len(r['nodes'])} nodes, {len(r['edges'])} edges, {len(r['holds'])} holds, {len(r['stands'])} stands ({lost} without a way)")
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("[\n" + ",\n".join(json.dumps(r, separators=(",", ":")) for r in rows) + "\n]\n", "utf-8", newline="\n")
    print(f"{out.stat().st_size / 1e3:.0f} kB")


if __name__ == "__main__":
    main()
