"""
Puts things on the airports of a finished pack: parked aircraft, jet bridges, vehicles, masts, signs, hold
lines, approach lights, glide path lights, windsocks and fences.

    python airfield.py --pack <folder of a finished pack> --raw <folder> [--only KSFO,KSQL]

Small aircraft stand where the aerial pictures show them: their outline is looked for in every heading.
Airliners stand on the mapped stands, as many as fit side by side. Runs after build.py, city.py.

File "SKO1": length of the header, header (JSON), then packed with deflate, for all corners east, up and
south from the airport's origin at sea level (three 32 bit numbers), then their colors (sRGB and a spare byte), then the
triangles (32 bit numbers), thin parts last. The header lists the places of aircraft (class of PLACES, east,
up, south, heading in degrees, a number by chance: which aircraft it is, the simulator decides) and the glide path lights (east, up, south, heading of
the landing aircraft, angle at which red turns to white). The spare byte of a color is 255 for signs, which shine
at night by themselves.

File "SKL3" holds the lamps: their number, then packed with deflate east, up and south of all (three 32 bit numbers
each), then five bytes each: kind (order of LIGHTS), the direction in which one moves who sees the first color (1/256
of a turn, clockwise from north), the first color and the one seen from the other side (order of COLORS), and a number
that depends on the kind: the turn in a row of flashes. Which lamps a runway has comes from the FAA airport data.
"""

import argparse
import csv
import hashlib
import io
import json
import math
import struct
import time
import zipfile
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage, signal

import airports
import city
from landmarks import Shape
from tilemath import HALF, workers
from trees import places, unpack

PLACES = ("small", "twin", "business", "jet", "heavy")
# Length, span, way from the middle of the wing to the nose wheel.
SIZES = {"small": (7.6, 11.0), "twin": (10.9, 14.8), "business": (16.6, 16.0), "jet": (39.8, 35.6), "heavy": (67.3, 62.0)}
WHEEL = {"jet": 12.8, "heavy": 22.3}
STEP = 0.5
WHITE, GRAY, STEEL, DARK = (226, 226, 222), (150, 152, 152), (128, 132, 136), (40, 42, 45)
YELLOW, ORANGE, RED, BLACK = (222, 170, 30), (222, 98, 30), (176, 34, 30), (22, 22, 24)
EARTH = 6.371e6
LIGHTS = ("edge", "inset", "approach", "flash", "taxi", "taxiline", "mast", "beacon", "guard", "red")
EDGE, INSET, APPROACH, FLASH, TAXI, TAXILINE, MAST, BEACON, GUARD, WARN = range(10)
COLORS = ("none", "white", "yellow", "red", "green", "blue")
NONE, L_WHITE, L_YELLOW, L_RED, L_GREEN, L_BLUE = range(6)
# Spare byte of the color of things that shine by themselves.
SHINES = 255

# Large aircraft away from the gates, as they stood in the aerial pictures: class, place, direction.
SFO_PARKED = [
    ("heavy", -872, 958, 164), ("heavy", -898, 878, 180), ("heavy", -748, 892, 180), ("heavy", -748, 818, 180), ("heavy", -698, 855, 180), ("heavy", -698, 782, 180), ("heavy", -698, 710, 180), ("heavy", -698, 638, 180), ("heavy", -620, 848, -90), ("jet", -318, 922, -110), ("jet", -282, 902, 200), ("jet", -280, 852, 180), ("jet", -298, 678, 180), ("business", -1101, 645, 0), ("business", -1101, 575, 180), ("business", -1046, 598, 180), ("business", -1046, 570, 180),
    ("heavy", -2128, 1355, -60), ("heavy", -1965, 1290, -120), ("heavy", -1860, 1230, -120), ("heavy", -2372, 898, 30), ("heavy", -2315, 855, 40), ("heavy", -2225, 728, 0), ("heavy", -2182, 685, -90), ("jet", -2160, 1072, -65), ("jet", -2146, 1038, -90), ("jet", -2115, 1068, 235), ("jet", -2095, 1050, 205), ("jet", -2198, 1050, 0), ("jet", -2198, 1008, 0), ("jet", -2148, 985, 90), ("jet", -2105, 992, 205), ("jet", -2188, 968, 150), ("jet", -2094, 950, 180), ("jet", -2111, 735, -100), ("jet", -2085, 682, 205), ("jet", -2148, 720, 115), ("jet", -2095, 655, -20),
]
OAK_PARKED = [
    ("jet", 859, -1222, -90), ("jet", 942, -1222, -90), ("jet", 1018, -1222, -90), ("jet", 1079, -1228, -90), ("jet", 870, -1278, -90), ("jet", 904, -1252, -90), ("jet", 942, -1278, -90), ("jet", 988, -1252, -90), ("jet", 1048, -1250, -90), ("jet", 1026, -1281, -90), ("jet", 1068, -1281, -90), ("jet", 1129, -1268, -90), ("jet", 1214, -1275, -90), ("jet", 1255, -1275, -90), ("jet", 1302, -1274, -90), ("jet", 1343, -1275, -90), ("jet", 960, -1065, -90), ("jet", 1004, -1065, -90), ("jet", 1045, -1065, -90), ("jet", 928, -1072, -45), ("jet", 999, -970, 90), ("business", 1040, -970, 90), ("heavy", 798, -935, 12),
]

# What the open data does not tell. Places in the space of each airport, m.
HAND = {
    "KSFO": {"wide": ("A", "G"), "socks": [(330, -160), (1500, 170), (-1500, 175)], "parked": SFO_PARKED, "beacon": (-515.0, -603.0, 67.5)},
    "KOAK": {"parked": OAK_PARKED},
    "KSQL": {"socks": [(-5, 100)], "beacon": (78.0, -126.0, 17.2)},
    # Rows of tie-downs that were empty on the day of the picture: middle, direction, places on each side.
    "KHAF": {"socks": [(30, 113)], "rows": [(249, 356, 98, 3), (287, 367, 98, 3), (321, 374, 98, 3), (100, 396, 98, 3), (131, 405, 98, 3), (163, 412, 98, 3)]},
}

# Letters and digits on signs as strokes in a box of 4 x 6.
STROKES = {
    "0": "0006 0646 4640 4000", "1": "2620 1030 1526", "2": "0545 4543 4303 0300 0040", "3": "0646 4640 4000 1343", "4": "0603 0343 4640", "5": "4606 0603 0343 4340 4000",
    "6": "4606 0600 0040 4043 4303", "7": "0646 4610", "8": "0006 0646 4640 4000 0343", "9": "4303 0306 0646 4640 4000", "-": "0333", "A": "0026 2640 1232", "B": "0006 0636 3633 0343 4340 4000",
    "C": "4606 0600 0040", "D": "0006 0636 3644 4442 4230 3000", "E": "4606 0600 0040 0333", "F": "4606 0600 0333", "G": "4606 0600 0040 4043 4323", "H": "0006 4046 0343", "J": "4640 4000 0002",
    "K": "0006 0246 1440", "L": "0600 0040", "M": "0006 0623 2346 4640", "N": "0006 0640 4046", "P": "0006 0646 4643 4303", "Q": "0006 0646 4640 4000 2240", "R": "0006 0646 4643 4303 2340", "S": "4606 0603 0343 4340 4000",
    "T": "0646 2620", "U": "0600 0040 4046", "V": "0620 2046", "W": "0610 1023 2330 3046", "X": "0046 0640", "Y": "0623 4623 2320", "Z": "0646 4600 0040",
}


def silhouette(kind):
    """Outline from above in pieces: x ahead, y left."""
    long, span = SIZES[kind]
    if kind in ("small", "twin"):
        w = 0.8 if kind == "small" else 1.0
        return [
            [(long * 0.36, 0.45 * w), (long * 0.36, -0.45 * w), (-long * 0.62, -0.25 * w), (-long * 0.62, 0.25 * w)],
            [(0.8 * w, span / 2), (0.8 * w, -span / 2), (-0.75 * w, -span / 2), (-0.75 * w, span / 2)],
            [(-long * 0.5, span * 0.155), (-long * 0.5, -span * 0.155), (-long * 0.62, -span * 0.155), (-long * 0.62, span * 0.155)],
        ]
    d = long * 0.10
    body = [(long * 0.47, 0), (long * 0.47 - d, d / 2), (-long * 0.35, d / 2), (-long * 0.53, 0.4), (-long * 0.53, -0.4), (-long * 0.35, -d / 2), (long * 0.47 - d, -d / 2)]
    wing = [(long * 0.14, 0), (-long * 0.07, span / 2), (-long * 0.13, span / 2), (-long * 0.09, 0), (-long * 0.13, -span / 2), (-long * 0.07, -span / 2)]
    tail = [(-long * 0.42, 0), (-long * 0.50, span * 0.17), (-long * 0.55, span * 0.17), (-long * 0.53, 0), (-long * 0.55, -span * 0.17), (-long * 0.50, -span * 0.17)]
    return [body, wing, tail]


def triangles(p):
    """Cuts a closed outline into triangles, corner by corner."""
    p = np.asarray(p, float)
    area = np.dot(p[:, 0], np.roll(p[:, 1], -1)) - np.dot(np.roll(p[:, 0], -1), p[:, 1])
    left = list(range(len(p))) if area > 0 else list(range(len(p)))[::-1]
    out = []
    cross = lambda a, b, c: (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    while len(left) > 3:
        for k in range(len(left)):
            i, j, l = left[k - 1], left[k], left[(k + 1) % len(left)]
            a, b, c = p[i], p[j], p[l]
            if cross(a, b, c) <= 1e-9:
                continue
            if any(cross(a, b, p[q]) >= 0 and cross(b, c, p[q]) >= 0 and cross(c, a, p[q]) >= 0 for q in left if q not in (i, j, l)):
                continue
            out.append((i, j, l))
            left.pop(k)
            break
        else:
            break
    return out + [tuple(left[:3])]


def template(kind, a):
    parts = silhouette(kind)
    r = max(math.hypot(*q) for p in parts for q in p) * 0.97
    n, fine = int(r / STEP) + 2, 5
    im = Image.new("L", ((2 * n + 1) * fine,) * 2)
    pen = ImageDraw.Draw(im)
    c, s = math.cos(a), math.sin(a)
    for part in parts:
        pen.polygon([(((x * c - y * s) / STEP + n + 0.5) * fine, ((x * s + y * c) / STEP + n + 0.5) * fine) for x, y in part], fill=255)
    t = np.asarray(im, np.float32).reshape(2 * n + 1, fine, 2 * n + 1, fine).mean((1, 3)) / 255
    y, x = np.mgrid[-n : n + 1, -n : n + 1]
    return t, np.hypot(x, y) * STEP <= r


# Rows of an airport that are worked at once. The largest has 54 million cells: whole maps of numbers would not fit.
ROWS = 800
# Distances are told up to here, m.
FAR = 120.0


def strips(rows, beside):
    """Parts of a map: first and last row, and the same with some more rows on both sides."""
    for a in range(0, rows, ROWS):
        b = min(rows, a + ROWS)
        yield a, b, max(0, a - beside), min(rows, b + beside)


def distance(mask):
    """Way from each marked cell to the next one that is not marked, in m, at most FAR."""
    out = np.full(mask.shape, FAR, np.float16)
    for a, b, lo, hi in strips(len(mask), int(FAR / STEP)):
        part = mask[lo:hi]
        if not part.all():
            out[a:b] = np.minimum(ndimage.distance_transform_edt(part)[a - lo : b - lo] * STEP, FAR)
    return out


def likeness(g, kind, turns):
    """The heading in which each place agrees best with an aircraft, and how well, from -1 to 1."""
    best, which = np.zeros(g.shape, np.float32), np.zeros(g.shape, np.int8)
    beside = max(template(kind, 2 * math.pi * k / turns)[0].shape[0] for k in range(turns))
    for a, b, lo, hi in strips(len(g), beside):
        one, two = likeness_part(g[lo:hi], kind, turns)
        best[a:b], which[a:b] = one[a - lo : b - lo], two[a - lo : b - lo]
    return best, which


def likeness_part(g, kind, turns):
    best, which, spread = np.full(g.shape, -1, np.float32), np.zeros(g.shape, np.int8), None
    for k in range(turns):
        t, near = template(kind, 2 * math.pi * k / turns)
        n, t = near.sum(), np.where(near, t - t[near].mean(), 0).astype(np.float32)
        if spread is None:
            disk = near[::-1, ::-1].astype(np.float32)
            total = signal.oaconvolve(g, disk, "same")
            spread = np.sqrt(np.maximum(signal.oaconvolve(g * g, disk, "same") - total * total / n, 1))
            even = spread / math.sqrt(n) <= 8
        c = signal.oaconvolve(g, t[::-1, ::-1], "same") / (spread * math.sqrt((t**2).sum()))
        better = c > best
        best[better], which[better] = c[better], k
    best[even] = 0
    return best, which


class Field:
    """One airport with maps of its pavement and buildings, in cells of half a meter."""

    def __init__(self, entry, pack, raw, ground, lists):
        d = (pack / "airports" / entry["file"]).read_bytes()
        n = struct.unpack_from("<I", d, 4)[0]
        self.head = h = json.loads(d[8 : 8 + n])
        self.ident, self.raw, self.ground = h["ident"], raw, ground
        self.frame = airports.Frame(h["lat"], h["lon"], h["headingDeg"])
        self.runways = [{"start": np.array(r["start"]), "way": np.array(r["way"]), "length": r["length"], "width": r["width"], "ends": r["ends"]} for r in h["runways"]]
        text = (raw / "airports" / f"{self.ident}.json").read_text("utf-8")
        self.lines, self.areas = airports.shapes(text, self.frame)
        self.lines = [l for l in self.lines if l[2] != "parking_position"]
        self.map = [(e.get("tags", {}), self.frame.to([p["lat"] for p in e["geometry"]], [p["lon"] for p in e["geometry"]])) for e in json.loads(text)["elements"] if e["type"] == "way" and "geometry" in e]
        self.low = np.array(h["low"])
        self.w, self.h = (int(v * h["cell"] / STEP) for v in h["size"])
        x = self.low[0] + (np.arange(self.w) + 0.5) * STEP
        y = self.low[1] + (np.arange(self.h) + 0.5) * STEP
        self.x, self.y = np.meshgrid(x.astype(np.float32), y.astype(np.float32), copy=False)
        small = min(r["width"] for r in self.runways) < 30
        self.rolled, self.apron = self.blank(), self.blank()
        for pts, wide, kind in self.lines:
            wide = wide or ((10.0 if kind == "taxiway" else 7.0) if small else airports.WIDTHS[kind])
            self.stroke(self.rolled, pts, wide)
        for r in self.runways:
            self.stroke(self.rolled, np.array([r["start"], r["start"] + r["way"] * r["length"]]), r["width"])
        for outer in (True, False):
            for pts, is_outer in self.areas:
                if is_outer == outer:
                    self.fill(self.apron, pts, 1 if outer else 0)
        self.houses = self.buildings(pack, lists)
        self.built = self.blank()
        for pts, *_ in self.houses:
            self.fill(self.built, pts)
        # Halls that the city lacks.
        self.halls = []
        for tags, p in self.map:
            if tags.get("aeroway") == "terminal" and len(p) > 3:
                im = self.blank()
                self.fill(im, p)
                own = np.asarray(im)
                if own.sum() * STEP**2 > 1500 and np.asarray(self.built)[own].mean() < 0.4:
                    self.halls.append(p[:-1] if np.allclose(p[0], p[-1]) else p)
        for p in self.halls:
            self.fill(self.built, p)
        self.rolled, self.apron, self.built = (np.asarray(v) for v in (self.rolled, self.apron, self.built))
        inside = self.blank()
        for tags, p in self.map:
            if tags.get("aeroway") == "aerodrome":
                self.fill(inside, p)
        self.inside = np.asarray(inside)
        self.random = np.random.default_rng(sum(map(ord, self.ident)))
        self.taken = np.zeros((self.h, self.w), bool)
        self.aircraft, self.lamps, self.shape = [], [], Shape()
        # Place, direction, kind, first and second color, number.
        self.lights, self.masts_at, self.holds = [], [], []

    def blank(self):
        return Image.new("1", (self.w, self.h))

    def cells(self, pts):
        return [tuple(q) for q in ((np.asarray(pts) - self.low) / STEP - 0.5).tolist()]

    def fill(self, im, pts, value=1):
        ImageDraw.Draw(im).polygon(self.cells(pts), fill=value)

    def stroke(self, im, pts, wide):
        ImageDraw.Draw(im).line(self.cells(pts), fill=1, width=max(1, round(wide / STEP)), joint="curve")

    def look(self, mask, x, y, outside=False):
        i, j = int((x - self.low[0]) / STEP), int((y - self.low[1]) / STEP)
        return bool(mask[j, i]) if 0 <= i < self.w and 0 <= j < self.h else outside

    def height(self, pts):
        """Ground above the sea at places."""
        pts = np.atleast_2d(np.asarray(pts, float))
        lat, lon = self.frame.back(pts[:, 0], pts[:, 1])
        h = self.ground.height(np.asarray(lon) / 180 * HALF, np.arcsinh(np.tan(np.radians(lat))) / math.pi * HALF)
        return np.zeros(len(pts)) if h is None else h

    def buildings(self, pack, lists):
        """Outline, foot, height and style of every building on the map of the airport."""
        out, corners = [], self.low + np.array([[0, 0], [self.w, 0], [self.w, self.h], [0, self.h]]) * STEP
        lat, lon = self.frame.back(corners[:, 0], corners[:, 1])
        mx, my = lon / 180 * HALF, np.arcsinh(np.tan(np.radians(lat))) / math.pi * HALF
        for zoom, tiles, name in lists:
            size = 2 * HALF / 2**zoom
            for tx in range(int((mx.min() + HALF) / size), int((mx.max() + HALF) / size) + 1):
                for ty in range(int((HALF - my.max()) / size), int((HALF - my.min()) / size) + 1):
                    if (tx, ty) not in tiles:
                        continue
                    n, m, raw = unpack(pack / "city" / f"{name}{tx}_{ty}.{tiles[tx, ty]}.city", b"SKC1")
                    p, first = places(raw, raw[:n], 9 * n, n, m, 0.25)
                    south, west = HALF - (ty + 1) * size, -HALF + tx * size
                    k = math.cos(math.atan(math.sinh((south + size / 2) / HALF * math.pi)))
                    u, v = p[:, 0] / k + west, p[:, 1] / k + south
                    q = self.frame.to(np.degrees(np.arctan(np.sinh(v / HALF * math.pi))), u / HALF * 180)
                    high = (raw[n : 2 * n].astype(int) + 256 * raw[2 * n : 3 * n].astype(int)) / 10
                    foot = (raw[3 * n : 4 * n].astype(int) + 256 * raw[4 * n : 5 * n].astype(int)) / 10 - 100
                    for s, c, a, b, style in zip(first.tolist(), raw[:n].tolist(), foot.tolist(), high.tolist(), raw[8 * n : 9 * n].tolist()):
                        out.append((q[s : s + c], a, b, style & 7))
        return out

    # -----------------------------------------------------------------------------------------------
    # Aircraft.

    def covers(self, kind, x, y, a, wider=0.0):
        """Cells below an aircraft, as rows and columns."""
        c, s = math.cos(a), math.sin(a)
        pts = [np.array([(x + u * c - v * s, y + u * s + v * c) for u, v in p]) for p in silhouette(kind)]
        every = np.concatenate(pts)
        lo = np.floor((every.min(0) - wider - self.low) / STEP).astype(int) - 1
        hi = np.ceil((every.max(0) + wider - self.low) / STEP).astype(int) + 2
        im = Image.new("1", tuple((hi - lo).tolist()))
        pen = ImageDraw.Draw(im)
        for p in pts:
            q = [tuple(v) for v in ((p - self.low) / STEP - lo - 0.5).tolist()]
            pen.polygon(q, fill=1)
            if wider:
                pen.line(q + [q[0]], fill=1, width=round(2 * wider / STEP))
        j, i = np.nonzero(np.asarray(im))
        i, j = i + lo[0], j + lo[1]
        inside = (i >= 0) & (j >= 0) & (i < self.w) & (j < self.h)
        return (j[inside], i[inside]) if inside.all() else None

    def park(self, kind, x, y, a, wider, least=1.0):
        """Puts an aircraft down if nothing is in its way."""
        cells = self.covers(kind, x, y, a, wider)
        if cells is None or self.taken[cells].any() or self.built[cells].mean() > 0.004:
            return False
        if (self.apron[cells] | self.rolled[cells] | (self.inside[cells] & (least < 0.6))).mean() < least:
            return False
        self.taken[self.covers(kind, x, y, a)] = True
        self.aircraft.append([kind, x, y, a])
        return True

    def find_small(self):
        """Small aircraft in the aerial picture."""
        pictures = airports.Pictures(self.raw)
        zone = ndimage.binary_dilation(self.apron | ((distance(~self.rolled) < 90) & self.inside), iterations=2)
        rows, columns = np.flatnonzero(zone.any(1)), np.flatnonzero(zone.any(0))
        j0, j1, i0, i1 = rows[0], rows[-1] + 1, columns[0], columns[-1] + 1
        x, y = self.x[j0:j1, i0:i1], self.y[j0:j1, i0:i1]
        g, tint = np.zeros(x.shape, np.float32), np.zeros(x.shape, np.float32)
        for k in range(0, len(g), 400):
            c = pictures(*self.frame.back(x[k : k + 400].ravel().astype(float), y[k : k + 400].ravel().astype(float)))
            tint[k : k + 400] = np.ptp(c, axis=1).reshape(x[k : k + 400].shape)
            g[k : k + 400] = np.minimum(c @ (0.3, 0.45, 0.25), 235).reshape(x[k : k + 400].shape)
        # Grass is no place to park, and runways, taxiways and roofs are none either.
        tint = ndimage.median_filter(tint[::4, ::4], 9)
        tint = np.repeat(np.repeat(tint, 4, 0), 4, 1)[: g.shape[0], : g.shape[1]]
        way = distance(~self.built[j0:j1, i0:i1])
        free = zone[j0:j1, i0:i1] & ~ndimage.binary_erosion(self.rolled[j0:j1, i0:i1], iterations=3) & (way > 3) & (tint < 24)
        # Taxiways are wider than the map says, and full of marks.
        self.large = any(t.get("aeroway") == "jet_bridge" for t, _ in self.map)
        taxi = self.blank()
        for pts, _, kind in self.lines:
            if kind == "taxiway":
                self.stroke(taxi, pts, 64 if self.large else 26)
        free &= ~np.asarray(taxi)[j0:j1, i0:i1]
        for r in self.runways:
            for a, b, *_ in strips(len(free), 0):
                s, t = airports.along(r, x[a:b], y[a:b])
                free[a:b] &= ~((np.abs(t) < r["width"] / 2 + 12) & (s > -120) & (s < r["length"] + 120))
        found = []
        for kind, turns in (("small", 24), ("twin", 24), ("business", 32)):
            best, which = likeness(g, kind, turns)
            r = round(SIZES[kind][1] * 0.5 / STEP)
            j, i = np.nonzero((best == ndimage.maximum_filter(best, 2 * r + 1)) & (best > ((0.55 if self.large else 0.47) if kind == "small" else 0.62)) & free)
            for b, a in zip(j.tolist(), i.tolist()):
                found.append((float(best[b, a]) + (0.03 if kind == "small" else 0), kind, b, a, 2 * math.pi * int(which[b, a]) / turns))
        soft = ndimage.maximum_filter(ndimage.uniform_filter(g, 2), 3)
        count = 0
        for score, kind, b, a, turn in sorted(found, reverse=True):
            long, span = SIZES[kind]
            c, s = math.cos(turn), math.sin(turn)
            back = 0.06 * span if kind == "business" else 0

            def bright(u, v):
                q = (b + round((u * s + v * c) / STEP), a + round((u * c - v * s) / STEP))
                return float(soft[min(max(q[0], 0), g.shape[0] - 1), min(max(q[1], 0), g.shape[1] - 1)])

            around = np.median([bright(u * 0.33 * long, v * 0.36 * span) for u in (-0.75, 0.9) for v in (-1, -0.7, 0.7, 1)])
            ends = [bright(-back, 0.42 * span), bright(-back, -0.42 * span), bright(0.28 * long, 0), bright(-0.40 * long, 0)]
            # White stripes and roofs have no wings or no body.
            weak = min(ends) < around + 6 or sum(e > around + 13 for e in ends) < 3
            if min(ends) < around - 4 or sorted(ends)[1] < around + 7 or sum(e > around + 13 for e in ends) < 2 or (self.large and weak):
                continue
            count += self.park(kind, self.low[0] + (i0 + a + 0.5) * STEP, self.low[1] + (j0 + b + 0.5) * STEP, turn, 0.2, 0.55)
        # Rows were not full on that day: some gaps beside an aircraft get another one.
        for kind, px, py, turn in list(self.aircraft):
            if kind != "small":
                continue
            for side in (-1, 1):
                if self.random.random() < 0.35:
                    qx, qy = px - side * 12.2 * math.sin(turn), py + side * 12.2 * math.cos(turn)
                    b, a = int((qy - self.low[1]) / STEP) - j0, int((qx - self.low[0]) / STEP) - i0
                    cells = self.covers(kind, qx, qy, turn)
                    if 0 <= b < free.shape[0] and 0 <= a < free.shape[1] and free[b, a] and cells and self.rolled[cells].mean() < 0.12:
                        count += self.park(kind, qx, qy, turn, 0.6, 0.55)
        return count

    def park_large(self):
        for kind, x, y, turn in HAND.get(self.ident, {}).get("parked", ()):
            self.park(kind, x, y, math.radians(turn), 0.3, 0.3)

    def fill_rows(self):
        for x, y, turn, count in HAND.get(self.ident, {}).get("rows", ()):
            a = math.radians(turn)
            for k in range(count):
                for side in (-1, 1):
                    if self.random.random() < 0.72:
                        u, v = (k - (count - 1) / 2) * 12.0, side * 7.5
                        lean = self.random.normal() * 0.04
                        self.park("small", x + u * math.cos(a) - v * math.sin(a), y + u * math.sin(a) + v * math.cos(a), a + side * math.pi / 2 + lean, 0.3, 0.5)

    def find_stands(self):
        """Airliners on the mapped stands: those with a jet bridge first."""
        away = distance(~self.built)
        bridges = [p for t, p in self.map if t.get("aeroway") == "jet_bridge"]
        stands = []
        for tags, p in self.map:
            if tags.get("aeroway") != "parking_position" or len(p) < 2:
                continue
            i, j = ((p - self.low) / STEP).astype(int).T
            if (i < 0).any() or (j < 0).any() or (i >= self.w).any() or (j >= self.h).any():
                continue
            if away[j[0], i[0]] < away[j[-1], i[-1]]:
                p = p[::-1]
            way = p[-1] - p[:-1]
            far = np.hypot(*way.T)
            # Heading of the last straight meters.
            k = int(np.flatnonzero(far > min(8, far.max() * 0.99))[-1])
            near = min((min(np.hypot(*(b[0] - p[-1])), np.hypot(*(b[-1] - p[-1]))) for b in bridges), default=999)
            stands.append((near > 30, self.random.random(), tags.get("ref", ""), p[-1], math.atan2(way[k][1], way[k][0]), near))
        wide = HAND.get(self.ident, {}).get("wide", ())
        for apart, chance, ref, stop, a, _ in sorted(stands, key=lambda s: s[:2]):
            if chance > (0.93 if not apart else 0.6):
                continue
            large = ref[:1] in wide and chance < 0.8 if ref and wide else chance < 0.08
            for kind in ("heavy", "jet") if large else ("jet",):
                back = WHEEL[kind]
                if self.park(kind, stop[0] - back * math.cos(a), stop[1] - back * math.sin(a), a, 2.0, 0.9):
                    self.serve(kind, self.aircraft[-1])
                    break

    # -----------------------------------------------------------------------------------------------
    # Things.

    def box(self, x, y, a, size, z0, color, thin=True):
        """A box of (along, across, high) turned to a, standing on z0."""
        c, s = math.cos(a), math.sin(a)
        l, w, h = size[0] / 2, size[1] / 2, size[2]
        ring = [(x + u * c - v * s, y + u * s + v * c) for u, v in ((l, -w), (l, w), (-l, w), (-l, -w))]
        p = [(*q, z) for z in (z0, z0 + h) for q in ring]
        f = [(0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7), (4, 5, 6), (4, 6, 7)]
        self.shape.add(p, f, color, thin=thin)

    def truck(self, x, y, a, z, long, color, cab=WHITE):
        c, s = math.cos(a), math.sin(a)
        self.box(x - 0.12 * long * c, y - 0.12 * long * s, a, (long * 0.74, 2.3, 2.1), z + 0.7, color)
        self.box(x + 0.38 * long * c, y + 0.38 * long * s, a, (long * 0.24, 2.2, 1.7), z + 0.5, cab)
        self.box(x + 0.41 * long * c, y + 0.41 * long * s, a, (long * 0.20, 2.24, 0.55), z + 1.45, DARK)
        for u in (-0.36, 0.34):
            self.box(x + u * long * c, y + u * long * s, a, (0.9, 2.25, 0.8), z, BLACK)

    def serve(self, kind, craft):
        """Vehicles around an airliner."""
        _, x, y, a = craft
        c, s = math.cos(a), math.sin(a)
        long, span = SIZES[kind]
        spots = [("tug", long * 0.47 + 5, 0, 0), ("carts", long * 0.20, -span * 0.13, 0.1), ("belt", -long * 0.20, -long * 0.09, 1.57), ("fuel", -long * 0.02, -span * 0.33, 0.2), ("carts", -long * 0.30, -span * 0.20, 1.2), ("truck", long * 0.28, -span * 0.12, 1.57)]
        for what, u, v, turn in spots:
            if self.random.random() > 0.72:
                continue
            px, py, b = x + u * c - v * s, y + u * s + v * c, a + turn
            if self.look(self.built, px, py, True) or self.look(self.taken, px, py, True) or not self.look(self.apron, px, py):
                continue
            z = float(self.height([(px, py)])[0])
            if what == "tug":
                self.box(px, py, b, (4.6, 2.3, 1.1), z + 0.35, WHITE)
                self.box(px + 1.2 * math.cos(b), py + 1.2 * math.sin(b), b, (1.2, 1.9, 0.8), z + 1.45, DARK)
            elif what == "carts":
                self.box(px, py, b, (2.6, 1.4, 1.3), z + 0.3, YELLOW)
                for k in range(1, 4):
                    qx, qy = px - 3.6 * k * math.cos(b), py - 3.6 * k * math.sin(b)
                    self.box(qx, qy, b, (2.8, 1.6, 0.35), z + 0.45, STEEL)
                    self.box(qx, qy, b, (2.5, 1.4, 0.9), z + 0.8, ((60, 78, 110), (120, 60, 50), (90, 92, 90))[k - 1])
            elif what == "belt":
                self.shape.beam((px - 3 * math.cos(b), py - 3 * math.sin(b), z + 0.9), (px + 3.4 * math.cos(b), py + 3.4 * math.sin(b), z + 2.9), 0.9, 0.25, DARK)
                self.box(px, py, b, (5.0, 1.8, 0.9), z + 0.3, YELLOW)
            elif what == "fuel":
                self.truck(px, py, b, z, 9.0, (208, 210, 208))
            else:
                self.truck(px, py, b, z, 7.5, (196, 200, 204))

    def jet_bridges(self):
        s = self.shape
        for tags, p in self.map:
            if tags.get("aeroway") != "jet_bridge" or len(p) < 2:
                continue
            away = [np.hypot(*(np.concatenate([b[0] for b in self.houses]) - q).T).min() for q in (p[0], p[-1])]
            if away[0] > away[1]:
                p = p[::-1]
            z = float(self.height([p[-1]])[0])
            way = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))])
            if way[-1] < 6:
                continue
            floor = lambda v: z + 4.7 - 0.9 * v / way[-1]
            for k, (a, b) in enumerate(zip(p, p[1:])):
                if np.hypot(*(b - a)) < 0.5:
                    continue
                last = k == len(p) - 2
                q = [(*a, floor(way[k]) + 1.4), (*b, floor(way[k + 1]) + 1.4)]
                if last and way[k + 1] - way[k] > 14:
                    # Two tubes, one inside the other.
                    m = [(u + v) / 2 for u, v in zip(*q)]
                    s.beam(q[0], m, 3.5, 3.1, (196, 198, 198))
                    s.beam(m, q[1], 3.0, 2.7, (178, 181, 183))
                else:
                    s.beam(*q, 3.4, 3.0, (196, 198, 198))
                u = (np.array(q[1]) - q[0]) / np.linalg.norm(np.array(q[1]) - q[0])
                for side in (-1, 1):
                    n = np.array([-u[1], u[0], 0]) * 1.77 * side
                    if way[k + 1] - way[k] > 8:
                        e = np.array(q[0]) + n + u * 1.5 + (0, 0, 0.35), np.array(q[0]) + (np.array(q[1]) - q[0]) * (0.48 if last else 0.92) + n + (0, 0, 0.35)
                        s.add([e[0] - (0, 0, 0.55), e[1] - (0, 0, 0.55), e[1] + (0, 0, 0.55), e[0] + (0, 0, 0.55)], [(0, 1, 2), (0, 2, 3)], DARK, thin=True)
                s.tube(*a, [(z, 0.45), (floor(way[k]) - 0.1, 0.45)], 6, GRAY)
                s.tube(*a, [(floor(way[k]) - 0.2, 2.4), (floor(way[k]) + 3.1, 2.4)], 10, (206, 207, 205))
            a, b = p[-2], p[-1]
            d = (b - a) / np.hypot(*(b - a))
            angle = math.atan2(d[1], d[0])
            self.box(*b, angle, (3.6, 4.2, 3.3), floor(way[-1]) - 0.2, (186, 189, 190), thin=False)
            self.box(*(b + d * 1.9), angle, (0.5, 3.4, 2.5), floor(way[-1]) + 0.1, DARK)
            # The drive below its outer end.
            m = b - d * min(5.5, np.hypot(*(b - a)) * 0.4)
            for side in (-1.5, 1.5):
                q = m + np.array([-d[1], d[0]]) * side
                s.beam((*q, z + 0.6), (*q, floor(way[-1])), 0.4, 0.4, STEEL)
                self.box(*q, angle, (1.2, 0.5, 1.1), z, BLACK)

    def masts(self):
        """Tall lamps along the edges of the aprons."""
        inside = distance(self.apron)
        roll = distance(~self.rolled)
        wall = distance(~self.built)
        busy = distance(~self.taken)
        large = any(t.get("aeroway") == "jet_bridge" for t, _ in self.map)
        good = self.apron & (roll > (16 if large else 7)) & (busy > 5) & (((wall > 5) & (wall < 9)) | ((inside > 1) & (inside < 4) & (wall > 4)))
        j, i = np.nonzero(good)
        order = self.random.permutation(len(j))[:4000]
        placed, gap, high = [], 95 if large else 75, 24 if large else 11
        for k in order:
            q = np.array([self.low[0] + (i[k] + 0.5) * STEP, self.low[1] + (j[k] + 0.5) * STEP])
            if all(np.hypot(*(q - o)) > gap for o in placed):
                placed.append(q)
        for q, z in zip(placed, self.height(placed) if placed else []):
            self.shape.tube(*q, [(z, 0.30 if large else 0.14), (z + high, 0.14 if large else 0.08)], 6, GRAY)
            self.box(*q, self.random.random() * 3.14, (3.2 if large else 1.3, 0.6, 0.5), z + high, STEEL)
            self.masts_at.append((*q, z + high))
            self.lights.append((*q, z + high, 0, MAST, L_WHITE, L_WHITE, round(high)))

    def text(self, words, middle, right, ahead, size, color):
        """Letters from strokes on an upright face."""
        wide = size * 0.62
        x0 = -(len(words) - 1) / 2 * wide * 1.35
        for n, letter in enumerate(words):
            for stroke in STROKES.get(letter, "").split():
                a, b = ((np.array([int(stroke[k]) / 4 - 0.5, int(stroke[k + 1]) / 6 - 0.5]) * (wide, size)) for k in (0, 2))
                d = b - a
                d = d / max(np.hypot(*d), 1e-6)
                side = np.array([-d[1], d[0]]) * size * 0.075
                a, b = a - d * size * 0.07, b + d * size * 0.07
                p = [middle + right * (q[0] + x0 + n * wide * 1.35) + np.array([0, 0, q[1]]) + ahead * 0.03 for q in (a - side, b - side, b + side, a + side)]
                self.shape.add(p, [(0, 1, 2), (0, 2, 3)], color, SHINES * 0.05, thin=True)

    def sign(self, x, y, facing, words, board, color):
        """A sign that is read by someone who looks along `facing`."""
        z = float(self.height([(x, y)])[0])
        size = 0.55
        wide = len(words) * size * 0.84 + 0.5
        self.box(x, y, facing, (0.22, wide, 0.85), z + 0.35, DARK)
        c, s = math.cos(facing), math.sin(facing)
        face = [(x - 0.115 * c - v * wide / 2 * s, y - 0.115 * s + v * wide / 2 * c, z + h) for v, h in ((-1, 0.37), (1, 0.37), (1, 1.18), (-1, 1.18))]
        self.shape.add(face, [(0, 1, 2), (0, 2, 3)], board, SHINES * 0.05, thin=True)
        for v in (-0.35, 0.35):
            self.box(x - v * wide * math.sin(facing), y + v * wide * math.cos(facing), facing, (0.08, 0.08, 0.4), z, STEEL)
        ahead = -np.array([math.cos(facing), math.sin(facing), 0])
        right = np.array([math.sin(facing), -math.cos(facing), 0])
        self.text(words, np.array([x, y, z + 0.775]) + ahead * 0.11, right, ahead, size, color)

    def hold_lines(self):
        """Where taxiways come to a runway: four lines across, and red signs beside them."""
        done, names = [], {}
        for tags, p in self.map:
            if tags.get("aeroway") == "taxiway" and tags.get("ref"):
                for q in p:
                    names[tuple(np.round(q, 1))] = tags["ref"]
        for r in self.runways:
            off = 38.0 if r["width"] < 35 else 61.0 if r["width"] < 50 else 76.0
            normal = np.array([-r["way"][1], r["way"][0]])
            for pts, wide, kind in self.lines:
                if kind != "taxiway":
                    continue
                s, t = (pts - r["start"]) @ r["way"], (pts - r["start"]) @ normal
                for k in range(len(pts) - 1):
                    for side in (-1, 1):
                        a, b = side * t[k] - off, side * t[k + 1] - off
                        if a * b >= 0:
                            continue
                        f = a / (a - b)
                        q, at = pts[k] + (pts[k + 1] - pts[k]) * f, s[k] + (s[k + 1] - s[k]) * f
                        d = pts[k + 1] - pts[k]
                        d = d / np.hypot(*d) * (1 if side * (t[k + 1] - t[k]) < 0 else -1)
                        # Only ways that lead to the runway, not those beside it.
                        if not -30 < at < r["length"] + 30 or -side * (d @ normal) < 0.5 or any(np.hypot(*(q - o)) < 25 for o in done):
                            continue
                        if any(0 < (q - o["start"]) @ o["way"] < o["length"] and abs((q - o["start"]) @ np.array([-o["way"][1], o["way"][0]])) < o["width"] / 2 + 5 for o in self.runways):
                            continue
                        done.append(q)
                        self.hold(q, d, r, at, self.name_of(pts, names))

    def name_of(self, pts, names):
        for q in pts:
            if (n := names.get(tuple(np.round(q, 1)))) is not None:
                return n
        return ""

    def hold(self, q, d, r, at, name):
        side = np.array([-d[1], d[0]])
        half = [0.0, 0.0]
        for k, v in enumerate((-1, 1)):
            while half[k] < 24 and self.look(self.rolled, *(q + side * v * (half[k] + 0.5))):
                half[k] += 0.5
        if min(half) < 3 or max(half) > 23:
            return
        small = r["width"] < 35
        wide = 0.15 if small else 0.30
        grid = np.linspace(-half[0], half[1], max(2, int(sum(half) / 3)))
        for n in range(4):
            along = q - d * n * wide * 2
            if n > 1:
                spans = zip(grid, grid[1:])
            else:
                # The two lines next to the runway are broken.
                cuts = np.arange(-half[0], half[1], 1.8)
                spans = zip(cuts, np.minimum(cuts + 0.9, half[1]))
            for u, v in spans:
                p = [along + side * u, along + side * v, along + side * v - d * wide, along + side * u - d * wide]
                z = self.height(p) + 0.05
                self.shape.add([(*c, h) for c, h in zip(p, z)], [(0, 1, 2), (0, 2, 3)], (226, 176, 32), thin=True)
        a, b = (e["name"] for e in r["ends"])
        # The name whose end lies to the left comes first.
        left = side @ r["way"] < 0
        words = f"{a}-{b}" if left else f"{b}-{a}"
        if at < 90 or at > r["length"] - 90:
            words = a if at < 90 else b
        facing = math.atan2(d[1], d[0])
        if r["width"] > 40:
            # Two yellow lamps in turn on each side warn of the runway.
            for v, h in ((1, half[1]), (-1, half[0])):
                c = q + side * v * (h + 1.6)
                z = float(self.height([c])[0])
                self.box(*c, facing, (0.3, 0.7, 0.5), z + 0.25, YELLOW)
                for n in (0, 1):
                    self.lights.append((*(c - d * 0.2 + side * (n - 0.5) * 0.36), z + 0.5, facing, GUARD, L_YELLOW, NONE, n * 128))
        for v, h in ((1, half[1]), (-1, half[0])):
            c = q + side * v * (h + 3.2)
            if not self.look(self.built, *c) and (v > 0 or not small):
                self.sign(*c, facing, words, RED, WHITE)
                if name and len(name) < 4:
                    self.sign(*(c + side * v * (len(words) * 0.24 + 1.5)), facing, name.upper(), BLACK, YELLOW)

    def shine(self, q, up, angle, kind, first, second=NONE, number=0, z=None):
        """A lamp `up` above the ground, or above `z`."""
        z = float(self.height([q])[0]) if z is None else z
        self.lights.append((float(q[0]), float(q[1]), z + up, angle, kind, first, second, number))

    def runway_lights(self, facts):
        for r in self.runways:
            normal = np.array([-r["way"][1], r["way"][0]])
            code = next((f["row"] for e in r["ends"] if (f := facts.get(e["name"]))), "")
            n, angle = int(r["length"] / 60), math.atan2(r["way"][1], r["way"][0])
            shift = [e["displacedFt"] * 0.3048 for e in r["ends"]]
            for v in (-1, 1):
                s = r["length"] * np.arange(n + 1) / n
                p = r["start"] + r["way"] * s[:, None] + normal * v * (r["width"] / 2 + 1.5)
                for q, at, z in zip(p, s, self.height(p)):
                    free = not self.look(self.rolled, *q)
                    if free:
                        self.box(*q, 0, (0.22, 0.22, 0.38), z, WHITE)
                    if not code or not 5 < at < r["length"] - 5:
                        continue

                    def color(way, before, left):
                        # Red before the threshold, yellow for the last 600 m of a runway for instruments.
                        if way < before - 5:
                            return L_RED
                        return L_YELLOW if code == "HIGH" and left < min(610, r["length"] / 2) else L_WHITE

                    there, back = color(at, shift[0], r["length"] - at), color(r["length"] - at, shift[1], at)
                    self.lights.append((*q, z + (0.45 if free else 0.05), angle, EDGE, there, back, 0))
            for k, e in enumerate(r["ends"]):
                fact = facts.get(e["name"], {})
                d = r["way"] * (1 if k == 0 else -1)
                edge = r["start"] if k == 0 else r["start"] + r["way"] * r["length"]
                foot = edge + d * shift[k]
                left, a = np.array([-d[1], d[0]]), math.atan2(d[1], d[0])
                self.glide(fact, r, foot, d, left, a)
                self.approach(fact.get("lights", ""), foot, d, left, a, float(self.height([foot])[0]))
                if code:
                    self.end_lights(r, fact, edge, foot, d, left, a, shift)

    def end_lights(self, r, fact, edge, foot, d, left, a, shift):
        """Threshold, end, middle and touchdown lamps for one direction."""
        half = r["width"] / 2
        same = shift[0 if (d == r["way"]).all() else 1] < 5
        for v in (-1, 1):
            for n in range(4):
                # A shifted threshold has its green lamps beside the runway.
                off = half + 1.5 - n * 3.05 if same else half + 2.5 + n * 3.05
                self.shine(foot + left * v * off - d * (1.5 if same else 0), 0.45 if same else 0.4, a, EDGE, L_GREEN, L_RED if same else NONE)
                if not same:
                    self.shine(edge + left * v * (half + 1.5 - n * 3.05) - d * 1.5, 0.45, a, EDGE, NONE, L_RED)
            if fact.get("flash"):
                self.shine(foot + left * v * (half + 12), 0.6, a, FLASH, L_WHITE, NONE, 255)
        if fact.get("lights"):
            # A green bar across the whole width.
            for off in np.linspace(-half, half, 2 * int(half / 3.05) + 1):
                self.shine(foot - d * 2 + left * off, 0.1, a, INSET, L_GREEN)
        length = r["length"]
        if fact.get("middle") and (d == r["way"]).all():

            def color(ahead):
                # 900 m before the end every second one is red, then all of them.
                n = int(ahead / 15.24)
                return L_WHITE if n >= 59 else L_RED if n < 20 or n % 2 else L_WHITE

            s = np.arange(15.24 / 2, length, 15.24)
            p = r["start"] + r["way"] * s[:, None] + left * 0.75
            for q, at, z in zip(p, s, self.height(p)):
                self.shine(q, 0.03, a, INSET, color(length - at), color(at), z=float(z))
        if fact.get("touchdown"):
            for way in np.arange(30.48, 915, 30.48):
                for v in (-1, 1):
                    for n in range(3):
                        self.shine(foot + d * way + left * v * (11 + 1.52 * n), 0.03, a, INSET, L_WHITE)

    def taxi_lights(self, bright):
        """Blue lamps along the edges of taxiways; green ones on their middle at airports for thick fog."""
        spots = []
        runway = self.blank()
        for r in self.runways:
            self.stroke(runway, np.array([r["start"], r["start"] + r["way"] * r["length"]]), r["width"] + 6)
        runway, paved = np.asarray(runway), self.rolled | self.apron
        for pts, _, kind in self.lines:
            if kind != "taxiway":
                continue
            way = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(pts, axis=0).T))])
            if way[-1] < 8:
                continue
            fine = np.arange(0, way[-1], 2.0)
            p = np.stack([np.interp(fine, way, pts[:, k]) for k in (0, 1)], 1)
            step = np.gradient(p, axis=0)
            step /= np.maximum(np.hypot(*step.T), 1e-6)[:, None]
            turn = np.unwrap(np.arctan2(step[:, 1], step[:, 0]))
            if bright:
                for k in range(4, len(p), 8):
                    self.shine(p[k], 0.03, 0, TAXILINE, L_GREEN, L_GREEN)
            due = 0.0
            for k in range(2, len(p) - 2):
                # Closer together where the way bends.
                due += 2.0 / (45.0 if abs(turn[min(k + 6, len(p) - 1)] - turn[max(k - 6, 0)]) < 0.06 else 14.0)
                if due < 1:
                    continue
                due = 0.0
                for v in (-1, 1):
                    side, off = np.array([-step[k][1], step[k][0]]) * v, 2.0
                    while off < 21 and self.look(paved, *(p[k] + side * off)):
                        off += 0.5
                    q = p[k] + side * (off + 1.0)
                    if off < 21 and not self.look(paved, *q) and not self.look(runway, *q) and not self.look(self.built, *q):
                        spots.append(q)
        kept = []
        for q in spots:
            if all(abs(q[0] - o[0]) > 11 or abs(q[1] - o[1]) > 11 for o in kept):
                kept.append(q)
        for q, z in zip(kept, self.height(kept) if kept else []):
            self.box(*q, 0, (0.18, 0.18, 0.32), float(z), (60, 84, 150))
            self.shine(q, 0.4, 0, TAXI, L_BLUE, L_BLUE, z=float(z))

    def beacon(self):
        """The lamp that turns above every airport at night, white and green."""
        spot = HAND.get(self.ident, {}).get("beacon")
        if spot:
            self.shine(spot[:2], spot[2], 0, BEACON, L_WHITE, L_GREEN)
            return
        # Without a tower that we know it stands on a mast of its own beside the apron.
        near = distance(~(self.rolled | self.apron | self.built))
        good = (near > 6) & (near < 20) & self.inside
        apron = distance(~self.apron)
        j, i = np.nonzero(good & (apron < 60))
        if not len(j):
            return
        k = int(np.argmin(np.hypot(self.low[0] + i * STEP, self.low[1] + j * STEP)))
        x, y = self.low[0] + (i[k] + 0.5) * STEP, self.low[1] + (j[k] + 0.5) * STEP
        z = float(self.height([(x, y)])[0])
        self.shape.tube(x, y, [(z, 0.35), (z + 16, 0.2)], 6, WHITE)
        self.box(x, y, 0, (1.0, 1.0, 0.9), z + 16, ORANGE)
        self.shine((x, y), 16.8, 0, BEACON, L_WHITE, L_GREEN)

    def glide(self, fact, r, foot, d, left, a):
        code = fact.get("slope", "")
        if len(code) != 3 or code[0] not in "PV":
            return
        side, angle = (1 if code[2] == "L" else -1), fact.get("angle") or 3.0
        large = r["width"] > 40
        spots = []
        if code[0] == "P":
            steps = (0.5, 0.17, -0.17, -0.5) if code[1] == "4" else (0.25, -0.25)
            # The one next to the runway is the first to turn red.
            for n, more in enumerate(steps):
                spots.append((300 if large else 210, r["width"] / 2 + (15 if large else 10) + 9.0 * n * (1 if large else 0.7), angle + more))
        else:
            for way, more in ((120 if not large else 180, -0.25), (270 if not large else 390, 0.25)):
                for n in range(max(1, int(code[1]) // 2)):
                    spots.append((way, r["width"] / 2 + 12 + 4.5 * n, angle + more))
        for way, off, at in spots:
            q = foot + d * way + left * side * off
            z = float(self.height([q])[0])
            self.box(*q, a, (1.3, 1.0, 0.45), z + 0.45, WHITE)
            for v in (-0.35, 0.35):
                self.box(*(q + left * v), a, (0.9, 0.08, 0.45), z, ORANGE)
            self.lamps.append([*(q - d * 0.7), z + 0.67, a, at])

    def approach(self, code, foot, d, left, a, z0):
        """Bars of lamps before a runway, over water on a pier."""
        if not code:
            return
        reach = 730 if code.startswith("ALSF") or code == "MALSR" else 427
        step = 30.48 if code.startswith("ALSF") else 60.96
        s, before = self.shape, None
        for way in np.arange(step, reach + 1, step):
            q = foot - d * way
            if self.look(self.rolled, *q):
                before = None
                continue
            ground = float(self.height([q])[0])
            top = max(z0 + 0.6, ground + 0.6) + max(0, way - 300) * 0.004
            over = ground < 1.0
            wide = 4.2 if abs(way - 304.8) > 1 else 15 if step > 40 else 30
            s.beam((*(q - left * wide / 2), top), (*(q + left * wide / 2), top), 0.25, 0.25, STEEL)
            n = round(way / 30.48)
            # The outer bars of the shorter systems are only flashes that run toward the runway.
            steady = code.startswith("ALSF") or way < 430
            for v in np.linspace(-wide / 2, wide / 2, 5 if wide < 5 else 21 if wide > 20 else 11):
                self.box(*(q + left * v), a, (0.25, 0.25, 0.3), top + 0.1, WHITE)
                if steady:
                    self.shine(q + left * v, 0.3, a, APPROACH, L_WHITE, z=top)
            if code.startswith("ALSF"):
                if way < 300:
                    for v in (-1, 1):
                        for m in range(3):
                            self.shine(q + left * v * (11 + 1.5 * m), 0.3, a, APPROACH, L_RED, z=top)
                else:
                    self.shine(q, 0.7, a, FLASH, L_WHITE, NONE, (24 - n) * 8, z=top)
            elif (code == "MALSR" and way > 430) or (code == "MALSF" and way > 300):
                self.shine(q, 0.7, a, FLASH, L_WHITE, NONE, round((reach - way) / 60.96) * 16, z=top)
            for v in (-1.6, 1.6):
                s.beam((*(q + left * v), ground - (4 if over else 0.3)), (*(q + left * v), top), 0.42 if over else 0.12, 0.42 if over else 0.12, (112, 104, 92) if over else ORANGE)
            if over and before is not None:
                s.beam((*before, top - 0.35), (*q, top - 0.35), 1.6, 0.35, (120, 112, 98))
                for v in (-0.8, 0.8):
                    s.beam((*(before + left * v), top + 0.75), (*(q + left * v), top + 0.75), 0.07, 0.07, GRAY)
            before = q if over else None

    def windsocks(self):
        spots = HAND.get(self.ident, {}).get("socks")
        if not spots:
            r = max(self.runways, key=lambda r: r["length"])
            normal, spots = np.array([-r["way"][1], r["way"][0]]), []
            near = distance(~(self.rolled | self.apron | self.built))
            for way in (0.25, 0.75):
                for off in (55, -55, 70, -70, 90, -90):
                    q = r["start"] + r["way"] * r["length"] * way + normal * (off + math.copysign(r["width"] / 2, off))
                    i, j = ((q - self.low) / STEP).astype(int)
                    if 0 <= i < self.w and 0 <= j < self.h and near[j, i] > 8:
                        spots.append(tuple(q))
                        break
        for x, y in spots:
            z = float(self.height([(x, y)])[0])
            s = self.shape
            s.tube(x, y, [(z, 0.09), (z + 7.2, 0.06)], 6, WHITE)
            # The wind of the Bay comes from the west.
            t = math.radians(self.head["headingDeg"] - 100)
            c = np.array([math.cos(t), math.sin(t), -0.10])
            side, up = np.array([-math.sin(t), math.cos(t), 0]), np.array([0, 0, 1.0])
            rings = [[np.array([x, y, z + 7.0]) + c * (0.3 + 3.4 * k / 4) + (side * math.cos(b) + up * math.sin(b)) * (0.46 - 0.055 * k) for b in np.arange(8) * math.pi / 4] for k in range(5)]
            for k in range(4):
                s.rings(rings[k : k + 2], ORANGE if k % 2 == 0 else WHITE, closed=False)

    def fences(self):
        for tags, p in self.map:
            if tags.get("aeroway") != "aerodrome":
                continue
            way = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))])
            at = np.arange(0, way[-1], 6.0)
            q = np.stack([np.interp(at, way, p[:, k]) for k in (0, 1)], 1)
            z = self.height(q)
            good = [h > 0.8 and not self.look(self.built, *c) and not self.look(self.rolled, *c) for c, h in zip(q, z)]
            for k in range(len(q) - 1):
                if not good[k]:
                    continue
                self.box(*q[k], 0, (0.07, 0.07, 2.3), z[k], STEEL)
                if good[k + 1]:
                    for v in (0.1, 1.2, 2.25):
                        self.shape.beam((*q[k], z[k] + v), (*q[k + 1], z[k + 1] + v), 0.035, 0.035, GRAY)

    def more_halls(self):
        for p in self.halls:
            foot = float(self.height(p).min()) - 0.5
            high = 14.5
            self.shape.add([(*q, foot + high) for q in p], triangles(p), (188, 188, 182))
            for a, b in zip(p, np.roll(p, -1, 0)):
                for z0, z1, color in ((0, high, (46, 56, 62)), (high - 1.9, high + 0.9, (214, 216, 214)), (4.0, 5.6, (202, 204, 202)), (0, 1.2, GRAY)):
                    # Bands stand out a little on both sides: the outline may run either way.
                    n = np.array([(b - a)[1], (a - b)[0]]) / max(np.hypot(*(b - a)), 0.01) * (0 if z1 - z0 > 9 else 0.2)
                    for o in (n, -n) if n.any() else (n,):
                        c = [(*(a + o), foot + z0), (*(b + o), foot + z0), (*(b + o), foot + z1), (*(a + o), foot + z1)]
                        self.shape.add(c, [(0, 1, 2), (0, 2, 3)], color)

    def roofs(self):
        """Machines on the flat roofs of terminals."""
        beside = distance(~self.apron)
        for pts, foot, high, style in self.houses:
            x, y = pts[:, 0], pts[:, 1]
            area = 0.5 * abs(np.dot(x, np.roll(y, -1)) - np.dot(np.roll(x, -1), y))
            i, j = np.clip(((pts.mean(0) - self.low) / STEP).astype(int), 0, [self.w - 1, self.h - 1])
            if area < 2500 or high < 8 or style not in (3, 7) or beside[j, i] > 90:
                continue
            # Light bands around the glass: at the roof and above the ground floor.
            if style == 7:
                turn_ = 1 if np.dot(x, np.roll(y, -1)) - np.dot(np.roll(x, -1), y) > 0 else -1
                for p, q in zip(pts, np.roll(pts, -1, 0)):
                    d = q - p
                    n = np.hypot(*d)
                    if n < 1.5:
                        continue
                    out = np.array([d[1], -d[0]]) / n * 0.22 * turn_
                    e = d / n * 0.2
                    for z0, z1, color in ((high - 1.9, high + 0.9, (214, 216, 214)), (4.0, 5.6, (202, 204, 202)), (high * 0.5 + 1.6, high * 0.5 + 2.4, (190, 193, 193))):
                        c = [(*(p + out - e), foot + z0), (*(q + out + e), foot + z0), (*(q + out + e), foot + z1), (*(p + out - e), foot + z1)]
                        self.shape.add(c, [(0, 1, 2), (0, 2, 3)], color)
            im = self.blank()
            self.fill(im, pts)
            (a0, b0), (a1, b1) = (np.clip(((v - self.low) / STEP).astype(int) + k, 0, (self.w, self.h)) for v, k in ((pts.min(0), -2), (pts.max(0), 3)))
            b, a = np.nonzero(ndimage.distance_transform_edt(np.pad(np.asarray(im)[b0:b1, a0:a1], 1))[1:-1, 1:-1] * STEP > 7)
            b, a = b + b0, a + a0
            if not len(a):
                continue
            edge = pts - np.roll(pts, 1, 0)
            turn = math.atan2(*edge[np.argmax(np.hypot(*edge.T))][::-1])
            for k in self.random.permutation(len(a))[: min(60, int(area / 420))]:
                size = (3 + 5 * self.random.random(), 2.4 + 2 * self.random.random(), 1.4 + 1.5 * self.random.random())
                self.box(self.low[0] + a[k] * STEP, self.low[1] + b[k] * STEP, turn, size, foot + high, ((186, 188, 188), (160, 164, 166), (204, 204, 200))[k % 3])

    # -----------------------------------------------------------------------------------------------

    def place(self, p):
        """Airport space to east, up and south of the origin, with the curve of the earth."""
        h = math.radians(self.head["headingDeg"])
        x, y, z = np.asarray(p, float).T
        east, north = x * math.sin(h) - y * math.cos(h), x * math.cos(h) + y * math.sin(h)
        return np.stack([east, z - (x * x + y * y) / (2 * EARTH), -north], 1)

    def pack(self):
        s = self.shape
        thin = np.array(s.thin)
        points, colors = self.place(s.points).astype("<f4"), np.array(s.colors, np.uint8)
        faces = np.array(s.faces, "<u4")[np.argsort(thin, kind="stable")]
        z = self.height([a[1:3] for a in self.aircraft]) if self.aircraft else []
        craft = []
        for (kind, x, y, a), h in zip(self.aircraft, z):
            e = self.place([(x, y, h)])[0]
            heading = (self.head["headingDeg"] - math.degrees(a)) % 360
            craft.append([PLACES.index(kind), *(round(float(v), 2) for v in e), round(heading, 1), int(self.random.integers(0, 65536))])
        lamps = [[*(round(float(v), 2) for v in self.place([(x, y, z)])[0]), round((self.head["headingDeg"] - math.degrees(a)) % 360, 2), round(t, 2)] for x, y, z, a, t in self.lamps]
        head = json.dumps({"corners": len(points), "triangles": len(faces), "thick": int((~thin).sum()), "aircraft": craft, "lamps": lamps}, separators=(",", ":")).encode()
        c = zlib.compressobj(9, zlib.DEFLATED, -15)
        return b"SKO1" + struct.pack("<I", len(head)) + head + c.compress(points.tobytes() + colors.tobytes() + faces.tobytes()) + c.flush()

    def pack_lights(self):
        v = np.array(self.lights, float).reshape(-1, 8)
        places = self.place(v[:, :3]).astype("<f4")
        turn = np.round((self.head["headingDeg"] - np.degrees(v[:, 3])) / 360 * 256).astype(int) & 255
        looks = np.column_stack([v[:, 4], turn, v[:, 5:]]).astype(np.uint8)
        c = zlib.compressobj(9, zlib.DEFLATED, -15)
        return b"SKL3" + struct.pack("<I", len(v)) + c.compress(places.tobytes() + looks.tobytes()) + c.flush()


def facts_of(raw):
    """Lamps of each runway end (FAA airport data)."""
    out = {}
    archive = zipfile.ZipFile(max((raw / "runways").glob("*.zip")))
    rows = {(r["SITE_NO"], r["RWY_ID"]): r["RWY_LGT_CODE"] for r in csv.DictReader(io.TextIOWrapper(archive.open("APT_RWY.csv"), "latin1"))}
    for e in csv.DictReader(io.TextIOWrapper(archive.open("APT_RWY_END.csv"), "latin1")):
        angle = e["VISUAL_GLIDE_PATH_ANGLE"]
        out.setdefault("K" + e["ARPT_ID"], {})[e["RWY_END_ID"].lstrip("0")] = {"slope": e["VGSI_CODE"], "angle": float(angle) if angle else None, "lights": e["APCH_LGT_SYSTEM_CODE"], "row": rows.get((e["SITE_NO"], e["RWY_ID"]), ""), "flash": e["RWY_END_LGTS_FLAG"] == "Y", "middle": e["CNTRLN_LGTS_AVBL_FLAG"] == "Y", "touchdown": e["TDZ_LGT_AVBL_FLAG"] == "Y"}
    return out


state = None


def begin(pack, raw):
    global state
    index = json.loads((pack / "index.json").read_text("utf-8"))
    town = json.loads((pack / "city" / "index.json").read_text("utf-8"))
    lists = [(town["zoom"], {(t[0], t[1]): t[2] for t in town["tiles"]}, ""), (town["tallZoom"], {(t[0], t[1]): t[2] for t in town["tall"]}, "tall_")]
    state = pack, raw, city.Ground(pack, raw, index), lists, facts_of(raw)


def furnish(entry):
    """All things of one airport, packed, and a line that tells what they are."""
    pack, raw, ground, lists, facts = state
    start = time.time()
    f = Field(entry, pack, raw, ground, lists)
    f.park_large()
    f.find_stands()
    liners = len(f.aircraft)
    f.fill_rows()
    f.find_small()
    f.jet_bridges()
    f.hold_lines()
    own = facts.get(entry["ident"], {})
    f.runway_lights(own)
    f.masts()
    f.taxi_lights(any(e["lights"].startswith("ALSF") for e in own.values()))
    f.windsocks()
    f.fences()
    f.roofs()
    f.more_halls()
    f.beacon()
    data = f.pack()
    return entry["ident"], data, f.pack_lights(), f"{liners} airliners, {len(f.aircraft) - liners} small aircraft, {len(f.shape.faces)} triangles, {len(f.lamps)} glide path lights, {len(f.lights)} lamps, {len(data) / 1e3:.0f} KB, {time.time() - start:.0f} s"


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--pack", required=True)
    p.add_argument("--raw", required=True)
    p.add_argument("--only")
    a = p.parse_args()
    pack, raw = Path(a.pack), Path(a.raw)
    entries = json.loads((pack / "airports" / "index.json").read_text("utf-8"))
    wanted = [e for e in entries if not a.only or e["ident"] in a.only.split(",")]
    # The large ones take longest and go first.
    wanted.sort(key=lambda e: -(pack / "airports" / e["file"]).stat().st_size)
    # A large airport needs gigabytes, which only a new process gives back for certain.
    with ProcessPoolExecutor(workers(min(6, len(wanted))), initializer=begin, initargs=(pack, raw), max_tasks_per_child=1) as pool:
        for ident, things, lamps, told in pool.map(furnish, wanted):
            for kind, data in (("things", things), ("lamps", lamps)):
                for old in (pack / "airports").glob(f"{ident.lower()}.*.{kind}"):
                    old.unlink()
                name = f"{ident.lower()}.{hashlib.sha256(data).hexdigest()[:10]}.{kind}"
                (pack / "airports" / name).write_bytes(data)
                next(e for e in entries if e["ident"] == ident).update({kind: name, f"{kind}Bytes": len(data)})
            print(f"{ident}: {told}", flush=True)
    (pack / "airports" / "index.json").write_text(json.dumps(entries, separators=(",", ":")), "utf-8")


if __name__ == "__main__":
    main()
