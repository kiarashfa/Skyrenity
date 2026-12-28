"""
Builds the piers of a region with the boats that lie at them, and lays out the ways of ships.

    python harbors.py --pack <folder of a finished pack> --raw <folder>

Piers come from OpenStreetMap through Overture Maps, so the files are a derived database under the ODbL.

A square of level 13 is one file, "SKO1" as described in airfield.py, from the middle of the square at
sea level: the mesh holds the piers, and the header also lists boats (east, south, heading in degrees,
length in m, a number by chance from 0 to 65535: which boat it is, the simulator decides).
index.json lists the squares, the ways of ships (class, speed in m/s, points in degrees) and the circles
that sailing boats follow (middle in degrees, radius in m).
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
from PIL import Image, ImageDraw
from scipy import ndimage

from airfield import triangles
from city import outlines
from landmarks import Shape
from roads import line
from tilemath import HALF, bounds, tile_size

ZOOM = 13
# Cells of the maps that are looked at along a square.
CELLS = 2048
EARTH = 6.371e6
WOOD, CONCRETE, FLOAT = (138, 122, 102), (166, 162, 152), (176, 172, 162)

FERRY = (37.7965, -122.3895)
# Class, speed in m/s, number of ships, places along the way.
WAYS = [
    ("ferry", 12, 2, [FERRY, (37.8085, -122.3965), (37.8290, -122.4370), (37.8480, -122.4660), (37.8558, -122.4762)]),
    ("ferry", 15, 2, [FERRY, (37.8130, -122.4000), (37.8330, -122.4120), (37.8650, -122.4120), (37.8900, -122.4300), (37.9200, -122.4650), (37.9300, -122.4800)]),
    ("ferry", 12, 2, [FERRY, (37.7985, -122.3800), (37.7985, -122.3400), (37.7978, -122.3270), (37.7948, -122.3150), (37.7922, -122.3030), (37.7920, -122.2970), (37.7935, -122.2850), (37.7934, -122.2790)]),
    ("ferry", 16, 1, [FERRY, (37.8280, -122.3990), (37.9000, -122.4300), (37.9550, -122.4400), (38.0180, -122.4080), (38.0550, -122.3200)]),
    ("ferry", 9, 2, [(37.8105, -122.4035), (37.8180, -122.4100), (37.8255, -122.4180)]),
    ("ferry", 11, 1, [FERRY, (37.8110, -122.4000), (37.8185, -122.4350), (37.8480, -122.4560), (37.8600, -122.4590), (37.8690, -122.4540)]),
    ("cargo", 7, 3, [(37.7750, -122.7000), (37.7930, -122.5900), (37.8170, -122.4950), (37.8260, -122.4500), (37.8230, -122.4000), (37.8030, -122.3795), (37.7930, -122.3640), (37.7935, -122.3420)]),
    ("cargo", 6.5, 2, [(37.7600, -122.6900), (37.7880, -122.5900), (37.8165, -122.4900), (37.8310, -122.4350), (37.8400, -122.4130), (37.8800, -122.4130), (37.9050, -122.4150)]),
    ("cargo", 0, 1, [(37.7560, -122.3480), (37.7600, -122.3530)]),
    ("cargo", 0, 1, [(37.7420, -122.3380), (37.7465, -122.3425)]),
    ("cargo", 0, 1, [(37.7660, -122.3330), (37.7700, -122.3385)]),
    ("cargo", 0, 1, [(37.7300, -122.3500), (37.7345, -122.3550)]),
]
# Where people sail: west, south, east, north, how many boats.
SAILING = [(-122.480, 37.812, -122.330, 37.900, 46), (-122.390, 37.700, -122.290, 37.785, 10), (-122.300, 37.560, -122.200, 37.640, 6), (-122.560, 37.780, -122.490, 37.812, 5), (-122.500, 37.470, -122.470, 37.492, 4)]

SOURCES = """# Harbors

- **Piers:** Overture Maps, release 2026-12-16, https://overturemaps.org: (c) OpenStreetMap contributors, Overture Maps Foundation. Turned into shapes, with invented boats beside them.

The files in this folder are a database derived from OpenStreetMap and are offered under the Open Database License 1.0: https://opendatacommons.org/licenses/odbl/1-0/
"""


class Water:
    """Where the pack shows water."""

    def __init__(self, pack, index):
        self.pack, self.tags, self.ready = pack, {tuple(t[:3]): t[3] for t in index["tiles"] if t[0] >= 13}, {}

    def tile(self, key):
        if key not in self.ready:
            z, x, y = key
            d = (self.pack / "ground" / str(z) / str(x) / f"{y}.{self.tags[key]}.tile").read_bytes()
            raw = np.frombuffer(zlib.decompress(d[20 : 20 + struct.unpack_from("<I", d, 4)[0]], -15), np.uint8)
            self.ready[key] = raw[2 * 131 * 131 :][: 128 * 128].reshape(128, 128) > 100
        return self.ready[key]

    def at(self, mx, my):
        out, todo = np.zeros(len(mx), bool), np.ones(len(mx), bool)
        for z in range(17, 12, -1):
            size = tile_size(z)
            u, v = (mx + HALF) / size, (HALF - my) / size
            for tx, ty in {*zip(np.floor(u[todo]).astype(int).tolist(), np.floor(v[todo]).astype(int).tolist())}:
                if (z, tx, ty) in self.tags:
                    hit = todo & (np.floor(u) == tx) & (np.floor(v) == ty)
                    out[hit] = self.tile((z, tx, ty))[((v[hit] - ty) * 128).astype(int), ((u[hit] - tx) * 128).astype(int)]
                    todo &= ~hit
        return out


def to_map(lat, lon):
    return np.asarray(lon) / 180 * HALF, np.arcsinh(np.tan(np.radians(lat))) / math.pi * HALF


def piers(raw):
    """Lines and outlines of piers in map meters."""
    import pyarrow.parquet as pq

    t = pq.read_table(raw / "shapes" / "structures.parquet", columns=["class", "names", "geometry"], filters=[("class", "=", "pier")])
    for names, shape in zip(t["names"].to_pylist(), t["geometry"].to_pylist()):
        name = (names or {}).get("primary") or ""
        p = line(shape)
        if p is not None:
            yield "line", name, np.stack(to_map(p[:, 1], p[:, 0]), 1)
        else:
            for ring in outlines(shape):
                yield "area", name, np.stack(to_map(ring[:-1, 1], ring[:-1, 0]), 1)


class Harbor:
    """One square with its piers, in meters from its middle: x east, y north."""

    def __init__(self, key, water):
        west, south, east, north = bounds(ZOOM, *key)
        self.key, self.middle = key, np.array([(west + east) / 2, (south + north) / 2])
        self.scale = math.cos(math.atan(math.sinh(self.middle[1] / HALF * math.pi)))
        self.side = (east - west) * self.scale
        self.cell = self.side / CELLS
        self.water, self.shape, self.boats = water, Shape(), []
        self.busy = Image.new("1", (CELLS, CELLS))
        self.pen = ImageDraw.Draw(self.busy)
        self.random = np.random.default_rng(key[0] * 65536 + key[1])
        self.wet = None

    def local(self, p):
        return (p - self.middle) * self.scale

    def cells(self, p):
        p = np.atleast_2d(p)
        return [tuple(q) for q in np.stack([(p[:, 0] + self.side / 2) / self.cell, (self.side / 2 - p[:, 1]) / self.cell], 1).tolist()]

    def look(self):
        """The water of the square at half the resolution of the other map."""
        n = CELLS // 2
        k = (np.arange(n) + 0.5) / n - 0.5
        x, y = np.meshgrid(k * self.side, -k * self.side)
        m = np.stack([x.ravel(), y.ravel()], 1) / self.scale + self.middle
        wet = self.water.at(m[:, 0], m[:, 1]).reshape(n, n)
        self.wet = np.repeat(np.repeat(wet, 2, 0), 2, 1)
        return wet.any()

    def in_water(self, p):
        i, j = np.array(self.cells(p)).astype(int).T
        inside = (i >= 0) & (j >= 0) & (i < CELLS) & (j < CELLS)
        out = np.zeros(len(i), bool)
        out[inside] = self.wet[j[inside], i[inside]]
        return out

    def deck(self, a, b, wide, top, color, thick=0.35):
        self.shape.beam((*a, top - thick / 2), (*b, top - thick / 2), wide, thick, color)

    def pier(self, p, name, crowded):
        """A pier along a line: a float in a marina, or a high one on piles."""
        long = float(np.hypot(*np.diff(p, axis=0).T).sum())
        high = not crowded and long > 60
        wide, top = (5.0, 3.6) if high else (1.3 if long < 20 else 2.4, 0.62)
        for a, b in zip(p, p[1:]):
            if np.hypot(*(b - a)) < 0.5:
                continue
            self.deck(a, b, wide, top, WOOD if high else FLOAT)
            self.pen.line(self.cells(np.array([a, b])), fill=1, width=max(1, round(wide / self.cell)))
            d = (b - a) / np.hypot(*(b - a))
            n = np.array([-d[1], d[0]])
            for s in np.arange(4, np.hypot(*(b - a)), 9.0 if high else 14.0):
                for side in (-1, 1):
                    q = a + d * s + n * side * wide * (0.42 if high else 0.56)
                    self.shape.beam((*q, -3), (*q, top - 0.2 if high else 2.6), 0.35, 0.35, (92, 80, 66))
        return high

    def area(self, p, name):
        """A pier with an outline: a deck on piles, high enough for buildings when it is large."""
        size = 0.5 * abs(np.dot(p[:, 0], np.roll(p[:, 1], -1)) - np.dot(np.roll(p[:, 0], -1), p[:, 1]))
        if size < 8:
            return
        top = 3.3 if size > 500 else 0.62
        color = CONCRETE if size > 500 else FLOAT
        self.shape.add([(*q, top) for q in p], triangles(p), color)
        for a, b in zip(p, np.roll(p, -1, 0)):
            self.shape.add([(*a, top), (*b, top), (*b, top - 0.9), (*a, top - 0.9)], [(0, 1, 2), (0, 2, 3)], tuple(int(v * 0.8) for v in color))
            if size > 500:
                d = b - a
                for s in np.arange(3, np.hypot(*d), 7.0):
                    q = a + d / np.hypot(*d) * s
                    self.shape.beam((*q, -4), (*q, top - 0.5), 0.5, 0.5, (96, 88, 78))
        self.pen.polygon(self.cells(p), fill=1)

    def berth(self, x, y, a, long):
        """Puts a boat down if water and room are there."""
        c, s = math.cos(a), math.sin(a)
        half, wide = long / 2, long * 0.17
        ring = np.array([(x + u * c - v * s, y + u * s + v * c) for u, v in ((half, 0), (half * 0.4, wide), (-half, wide), (-half, -wide), (half * 0.4, -wide))])
        if not self.in_water(np.concatenate([ring, [[x, y]]])).all():
            return
        q = np.array(self.cells(ring))
        lo, hi = np.floor(q.min(0)).astype(int), np.ceil(q.max(0)).astype(int) + 1
        im = Image.new("1", tuple((hi - lo).tolist()))
        ImageDraw.Draw(im).polygon([tuple(v) for v in (q - lo).tolist()], fill=1)
        mine = np.asarray(im)
        there = np.asarray(self.busy.crop((*lo.tolist(), *hi.tolist())))
        if (mine & there).any():
            return
        self.pen.polygon([tuple(v) for v in q.tolist()], fill=1)
        heading = (90 - math.degrees(a)) % 360
        self.boats.append([round(x, 1), round(-y, 1), round(heading), round(long, 1), int(self.random.integers(0, 65536))])

    def moor(self, p):
        """Boats along a float: beside a short one, across a long one."""
        long = float(np.hypot(*np.diff(p, axis=0).T).sum())
        r = self.random
        for a, b in zip(p, p[1:]):
            n = float(np.hypot(*(b - a)))
            if n < 5:
                continue
            d = (b - a) / n
            side = np.array([-d[1], d[0]])
            angle = math.atan2(d[1], d[0])
            if long < 26:
                for s in (-1, 1):
                    if r.random() < 0.78:
                        size = min(n * 1.02, 7 + 7 * r.random())
                        q = (a + b) / 2 + side * s * (1.0 + size * 0.17)
                        self.berth(*q, angle + (math.pi if r.random() < 0.5 else 0), size)
                continue
            for s in (-1, 1):
                size = 8 + 5 * r.random()
                at = 3.0
                while at < n - 2:
                    own = size * (0.85 + 0.3 * r.random())
                    if r.random() < 0.74:
                        q = a + d * at + side * s * (1.9 + own / 2)
                        self.berth(*q, angle + s * math.pi / 2 + (math.pi if r.random() < 0.3 else 0), own)
                    at += own * 0.34 + 1.0

    def pack(self):
        s = self.shape
        p = np.array(s.points)
        x, y, z = p.T
        places = np.stack([x, z - (x * x + y * y) / (2 * EARTH), -y], 1).astype("<f4")
        thin = np.array(s.thin)
        faces = np.array(s.faces, "<u4")[np.argsort(thin, kind="stable")]
        head = json.dumps({"corners": len(places), "triangles": len(faces), "thick": int((~thin).sum()), "aircraft": [], "lamps": [], "boats": self.boats}, separators=(",", ":")).encode()
        c = zlib.compressobj(9, zlib.DEFLATED, -15)
        return b"SKO1" + struct.pack("<I", len(head)) + head + c.compress(places.tobytes() + np.array(s.colors, np.uint8).tobytes() + faces.tobytes()) + c.flush()


def check_ways(water):
    """Every way has to stay on the water."""
    for kind, _, _, points in WAYS:
        lat, lon = np.array(points).T
        at = np.linspace(0, len(points) - 1, 60 * (len(points) - 1) + 1)
        a, b = np.interp(at, range(len(points)), lat), np.interp(at, range(len(points)), lon)
        dry = ~water.at(*to_map(a, b))
        if dry.any():
            k = np.flatnonzero(dry)
            print(f"  {kind} to {points[-1]}: {len(k)} of {len(at)} places on land, first {a[k[0]]:.4f}, {b[k[0]]:.4f}, last {a[k[-1]]:.4f}, {b[k[-1]]:.4f}")


def circles(water):
    random, out = np.random.default_rng(5), []
    for west, south, east, north, count in SAILING:
        found = 0
        for _ in range(count * 60):
            if found == count:
                break
            lat, lon, r = south + (north - south) * random.random(), west + (east - west) * random.random(), 180 + 420 * random.random()
            a = np.arange(40) / 40 * 2 * math.pi
            for reach in (r, r * 0.5):
                if not water.at(*to_map(lat + (reach + 130) * np.sin(a) / 111100, lon + (reach + 130) * np.cos(a) / 111100 / math.cos(math.radians(lat)))).all():
                    break
            else:
                out.append([round(lat, 5), round(lon, 5), round(r)])
                found += 1
    return out


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--pack", required=True)
    p.add_argument("--raw", required=True)
    a = p.parse_args()
    start, pack, raw = time.time(), Path(a.pack), Path(a.raw)
    index = json.loads((pack / "index.json").read_text("utf-8"))
    have, water = {tuple(t[1:3]) for t in index["tiles"] if t[0] == ZOOM}, Water(pack, index)
    check_ways(water)
    size, squares = tile_size(ZOOM), {}
    for kind, name, points in piers(raw):
        x, y = points.mean(0)
        key = (int((x + HALF) // size), int((HALF - y) // size))
        if key in have:
            squares.setdefault(key, []).append((kind, name, points))
    out = pack / "harbors"
    out.mkdir(exist_ok=True)
    for old in out.glob("*.things"):
        old.unlink()
    entries, total, boats, count = [], 0, 0, 0
    for key, those in sorted(squares.items()):
        h = Harbor(key, water)
        if not h.look():
            continue
        lines = [(name, h.local(q)) for kind, name, q in those if kind == "line"]
        # Only piers that stand over water.
        lines = [(name, q) for name, q in lines if h.in_water((q[:-1] + q[1:]) / 2).mean() > 0.5]
        areas = [(name, h.local(q)) for kind, name, q in those if kind == "area"]
        areas = [(name, q) for name, q in areas if h.in_water(q).mean() > 0.4]
        if not lines and not areas:
            continue
        middle = np.array([q.mean(0) for _, q in lines] + [q.mean(0) for _, q in areas])
        for name, q in areas:
            h.area(q, name)
        floats = []
        for name, q in lines:
            crowded = (np.hypot(*(middle - q.mean(0)).T) < 160).sum() > 4
            if not h.pier(q, name, crowded):
                floats.append((crowded, q))
        for crowded, q in sorted(floats, key=lambda f: len(f[1])):
            if crowded:
                h.moor(q)
        if not h.shape.points:
            continue
        data = h.pack()
        tag = hashlib.sha256(data).hexdigest()[:10]
        (out / f"{key[0]}_{key[1]}.{tag}.things").write_bytes(data)
        entries.append([*key, tag, len(data)])
        total, boats, count = total + len(data), boats + len(h.boats), count + len(lines) + len(areas)
    ways = [{"class": k, "speed": v, "ships": n, "points": [round(c, 5) for q in points for c in q]} for k, v, n, points in WAYS]
    (out / "index.json").write_text(json.dumps({"zoom": ZOOM, "tiles": entries, "ways": ways, "circles": circles(water)}, separators=(",", ":")), "utf-8")
    (out / "SOURCES.md").write_text(SOURCES, "utf-8")
    index = json.loads((pack / "index.json").read_text("utf-8"))
    index["harbors"] = "harbors/index.json"
    (pack / "index.json").write_text(json.dumps(index, separators=(",", ":")), "utf-8")
    print(f"harbors: {count} piers, {boats} boats in {len(entries)} squares, {total / 1e6:.1f} MB, {time.time() - start:.0f} s")


if __name__ == "__main__":
    main()
