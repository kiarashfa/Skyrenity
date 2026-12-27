"""
Turns official runway data, airport outlines and aerial pictures into small files that the ground is painted from,
and into smooth ground heights for build.py.

    python airports.py --region bay.json --raw <folder> --out <pack folder>

Outlines come from OpenStreetMap, so the files are a derived database under the ODbL.

Airport file: "SKA1", length of the header, header (JSON), then three pictures packed with deflate.
  area:  4 bytes a cell: distance to the edge of the pavement (inside positive), the way to the nearest
         taxi line (right, up), and the share of the cell that the line covers.
  marks: 2 bytes a cell: distance to the edge of the paint (inside positive), and the share of the cell
         that is painted. One band for each runway; paint before and behind the runway is yellow.
  tone:  4 bytes a cell: color of runways and taxiways from aerial pictures, without paint and vehicles,
         and how much it replaces the picture. Aprons get their usual color, without all that stood there.
Distances instead of colors keep every edge sharp, however close one stands.
"""

import argparse
import hashlib
import json
import math
import struct
import warnings
import zlib
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

FT = 0.3048
A, E2 = 6378137.0, 6.69437999014e-3
WIDTHS = {"taxiway": 15.0, "taxilane": 9.0}


class Frame:
    """Flat space around an airport, in meters: x along the longest runway, y to its left."""

    def __init__(self, lat, lon, heading):
        self.lat, self.lon, self.heading = lat, lon, heading
        self.o = self.ecef(lat, lon)
        p, l, h = math.radians(lat), math.radians(lon), math.radians(heading)
        east = np.array([-math.sin(l), math.cos(l), 0])
        north = np.array([-math.sin(p) * math.cos(l), -math.sin(p) * math.sin(l), math.cos(p)])
        self.x = math.sin(h) * east + math.cos(h) * north
        self.y = -math.cos(h) * east + math.sin(h) * north

    @staticmethod
    def ecef(lat, lon):
        p, l = np.radians(lat), np.radians(lon)
        n = A / np.sqrt(1 - E2 * np.sin(p) ** 2)
        return np.stack([n * np.cos(p) * np.cos(l), n * np.cos(p) * np.sin(l), n * (1 - E2) * np.sin(p)], -1)

    def to(self, lat, lon):
        d = self.ecef(np.asarray(lat, float), np.asarray(lon, float)) - self.o
        return np.stack([d @ self.x, d @ self.y], -1)

    def back(self, x, y):
        """Degrees of points in this space. The curve of the earth over an airport is a few cm."""
        h = math.radians(self.heading)
        e, n = x * math.sin(h) - y * math.cos(h), x * math.cos(h) + y * math.sin(h)
        p = math.radians(self.lat)
        w = 1 - E2 * math.sin(p) ** 2
        rn, rm = A / math.sqrt(w), A * (1 - E2) / w**1.5
        lat = p + n / rm - e * e * math.tan(p) / (2 * rm * rn)
        lon = e / (rn * math.cos(p)) * (1 + n * math.tan(p) / rn)
        return np.degrees(lat), self.lon + np.degrees(lon)


# ---------------------------------------------------------------------------------------------------
# Paint. Sizes in feet, from the standards for airport markings (FAA AC 150/5340-1).


def arc(cx, cy, rx, ry, a, b, n=14):
    return [(cx + rx * math.cos(math.radians(a + (b - a) * k / n)), cy + ry * math.sin(math.radians(a + (b - a) * k / n))) for k in range(n + 1)]


# Strokes through the middle of the paint in a box 20 wide and 60 high, y up. Strokes are 5 wide.
L_, R_, B_, T_ = 2.5, 17.5, 2.5, 57.5
GLYPHS = {
    "0": [arc(10, 10, 7.5, 7.5, 180, 360) + arc(10, 50, 7.5, 7.5, 0, 180) + [(L_, 10)]],
    "1": [[(4.5, 48), (10.5, T_), (10.5, 0)]],
    "2": [arc(10, 48, 7.5, 9.5, 180, -20) + [(L_, B_), (20, B_)]],
    "3": [arc(9.5, 45, 8, 12.5, 160, -80) + arc(9.5, 16, 8, 13.5, 80, -160)],
    "4": [[(14, 0), (14, T_), (L_, 18), (20, 18)]],
    "5": [[(18, T_), (4, T_), (3.5, 33)] + arc(9.5, 19, 8, 16.5, 130, -160)],
    "6": [arc(10, 48, 7.5, 9.5, 20, 180) + [(L_, 15)], arc(10, 17.5, 7.5, 15, 0, 360, 28)],
    "7": [[(0, T_), (17.5, T_), (7, 0)]],
    "8": [arc(10, 45, 7, 12.5, 0, 360, 28), arc(10, 17, 7.5, 14.5, 0, 360, 28)],
    "9": [arc(10, 42.5, 7.5, 15, 0, 360, 28), [(R_, 45)] + arc(10, 12, 7.5, 9.5, 0, -160)],
    "L": [[(L_, 60), (L_, B_), (20, B_)]],
    "R": [[(L_, 0), (L_, T_), (10, T_)] + arc(10, 44, 7.5, 13.5, 90, -90) + [(L_, 30.5)], [(9, 30.5), (R_, 0)]],
    "C": [arc(10, 48, 7.5, 9.5, 10, 180) + arc(10, 12, 7.5, 9.5, 180, 350)],
}
BARS = {60: 4, 75: 6, 100: 8, 150: 12, 200: 16}


class Paint:
    """A runway band drawn several times finer than it is stored. Measured in feet: s along, t left."""

    FINE = 4

    def __init__(self, length, width, cell, before, margin):
        self.k = self.FINE / (cell / FT)
        self.x0, self.y0 = before / FT, width / 2 + margin / FT
        self.shape = (round((length + 2 * self.x0) * self.k), round(2 * self.y0 * self.k))
        self.im = Image.new("L", self.shape, 0)
        self.draw = ImageDraw.Draw(self.im)
        self.flip, self.length = False, length

    def at(self, s, t):
        if self.flip:
            s, t = self.length - s, -t
        return (s + self.x0) * self.k, (self.y0 - t) * self.k

    def shape_(self, points):
        self.draw.polygon([self.at(*p) for p in points], fill=255)

    def box(self, s0, s1, t0, t1):
        self.shape_([(s0, t0), (s1, t0), (s1, t1), (s0, t1)])

    def pair(self, s0, s1, t0, t1):
        self.box(s0, s1, t0, t1)
        self.box(s0, s1, -t1, -t0)

    def stroke(self, points, wide):
        for (a, b), (c, d) in zip(points, points[1:]):
            n = math.hypot(c - a, d - b) or 1
            u, v = -(d - b) / n * wide / 2, (c - a) / n * wide / 2
            self.shape_([(a + u, b + v), (c + u, d + v), (c - u, d - v), (a - u, b - v)])
        for a, b in points[1:-1]:
            self.shape_(arc(a, b, wide / 2, wide / 2, 0, 360, 12))

    def text(self, text, s0, scale=1.0):
        """Reads upright for someone who lands: up is along the runway."""
        step = 35 * scale
        left = (len(text) * step - 15 * scale) / 2
        for n, c in enumerate(text):
            for line in GLYPHS[c]:
                self.stroke([(s0 + y, left - n * step - x * scale) for x, y in line], 5.6)


def paint_end(p, end, runway, usable):
    """Everything that belongs to one end. `usable` is the length between both thresholds."""
    start, width = end["displacedFt"], runway["widthFt"]
    half = width / 2
    if room := end["overrunFt"]:
        # Not for rolling either: chevrons point at the runway.
        first, step = (50, 100) if room >= 180 else (4, 50)
        reach = min(half - 5, 40)
        for apex in range(first, int(room - reach * 0.4), step):
            for side in (-1, 1):
                p.shape_([(-apex, 0), (-apex - 4.2, 0), (-apex - 4.2 - reach, side * reach), (-apex - reach, side * reach)])
    if end["bar"] and not start:
        p.box(0, 10, -half, half)
    precision = end["markings"] == "precision"
    if start:
        # Not for landing yet: arrows lead to a white bar across the runway.
        p.box(start - 10, start, -half, half)
        heads = 4 if width >= 150 else 3
        for n in range(heads):
            t = (n - (heads - 1) / 2) * width / heads
            for side in (-1, 1):
                p.shape_([(start - 52, t + side * 7.5), (start - 52, t + side * 3.5), (start - 24, t), (start - 13, t)])
        s = start - 80
        while s > 20:
            p.box(max(2, s - 120), s - 9, -1.5, 1.5)
            for side in (-1, 1):
                p.shape_([(s - 45, side * 7.5), (s - 45, side * 3.5), (s - 12, 0), (s, 0)])
            s -= 200
    count = BARS[min(BARS, key=lambda w: abs(w - width))]
    wide = 5.75
    # Runways without instrument approaches have no stripes, and their number stands close to the end.
    plain = end["markings"] == "basic"
    for n in range(0 if plain else count // 2):
        t = wide + n * 2 * wide
        p.pair(start + 20, start + 170, t, t + wide)
    digits, letter = end["name"].rstrip("LRC"), end["name"][len(end["name"].rstrip("LRC")) :]
    scale = min(1.0, (width - 15) / 60)
    s = start + (20 if plain else 210)
    if letter:
        p.text(letter, s, scale)
        s += 80
    p.text(digits, s, scale)
    s += 60
    inner = 36 if width >= 150 else 18
    broad = 30 if width >= 150 else 10
    if runway["aimingPoints"]:
        p.pair(start + 1020, start + 1170, inner, inner + broad)
    if precision:
        for at, bars in ((500, 3), (1500, 2), (2000, 2), (2500, 1), (3000, 1)):
            if at < usable / 2 - 900:
                for b in range(bars):
                    p.pair(start + at, start + at + 75, inner + b * 11, inner + b * 11 + 6)
    return s + 40


def paint_runway(runway, length, cell, before, margin):
    width = runway["widthFt"]
    p = Paint(length, width, cell, before, margin)
    a, b = runway["ends"]
    usable = length - a["displacedFt"] - b["displacedFt"]
    from_a = paint_end(p, a, runway, usable)
    p.flip = True
    from_b = paint_end(p, b, runway, usable)
    p.flip = False
    precision = "precision" in (a["markings"], b["markings"])
    broad = 3 if precision else 1.5
    # Dashes of 120 ft with gaps of 80 ft, stretched so that both ends come out alike.
    room = length - from_a - from_b
    n = max(1, round((room + 80) / 200))
    step = (room + 80) / n
    for k in range(n):
        p.box(from_a + k * step, from_a + k * step + step * 0.6, -broad / 2, broad / 2)
    if runway["edgeLines"]:
        p.pair(0, length, width / 2 - 3, width / 2)
    return p


def store_marks(p, cell):
    mask = np.asarray(p.im) > 127
    f = Paint.FINE
    h, w = mask.shape[0] // f * f, mask.shape[1] // f * f
    mask = mask[:h, :w]
    if w > 6000 * f // 4:
        # Long runways in pieces: far away paint does not matter, and small pieces are quicker.
        edge, step, parts = 8 * f, 1024 * f, []
        for x in range(0, w, step):
            low, high = max(0, x - edge), min(w, x + step + edge)
            d, s = store_mask(mask[:, low:high], cell)
            cut = slice((x - low) // f, (x - low) // f + (min(w, x + step) - x) // f)
            parts.append((d[:, cut], s[:, cut]))
        return tuple(np.concatenate(v, 1) for v in zip(*parts))
    return store_mask(mask, cell)


def store_mask(mask, cell):
    f = Paint.FINE
    h, w = mask.shape
    if not mask.any():
        return np.ones((h // f, w // f), np.uint8), np.zeros((h // f, w // f), np.uint8)
    fine = cell / f
    inside = ndimage.distance_transform_edt(mask) - 0.5
    outside = ndimage.distance_transform_edt(~mask) - 0.5
    d = np.where(mask, inside, -outside).astype(np.float32) * fine
    # The value in the middle of a stored cell, from the four fine cells around it.
    m = f // 2
    middle = (d[m - 1 :: f, m - 1 :: f] + d[m::f, m - 1 :: f] + d[m - 1 :: f, m::f] + d[m::f, m::f]) / 4
    share = mask.reshape(h // f, f, w // f, f).mean((1, 3))
    return signed(middle, 4 * cell), (share * 255 + 0.5).astype(np.uint8)


def signed(v, reach):
    return np.clip(np.round(v / reach * 127 + 128), 1, 255).astype(np.uint8)


# ---------------------------------------------------------------------------------------------------
# Pavement and taxi lines.


def shapes(data, frame):
    """Center lines with widths, and closed outlines (outer rings positive, holes negative)."""
    lines, areas = [], []
    for e in json.loads(data)["elements"]:
        tags = e.get("tags", {})
        kind = tags.get("aeroway")
        if e["type"] == "way" and "geometry" in e:
            pts = frame.to([p["lat"] for p in e["geometry"]], [p["lon"] for p in e["geometry"]])
            closed = len(pts) > 3 and np.allclose(pts[0], pts[-1])
            if kind in WIDTHS and not (closed and tags.get("area") == "yes"):
                try:
                    wide = float(str(tags.get("width", "")).split()[0].replace("m", ""))
                except (ValueError, IndexError):
                    wide = None
                lines.append((pts, wide, kind))
            elif kind == "parking_position":
                lines.append((pts, 0.0, kind))
            elif closed and (kind == "apron" or (kind in ("taxiway", "taxilane", "runway") and tags.get("area") == "yes")):
                areas.append((pts, True))
        elif e["type"] == "relation" and kind == "apron":
            for m in e.get("members", []):
                if "geometry" in m and len(m["geometry"]) > 3:
                    pts = frame.to([p["lat"] for p in m["geometry"]], [p["lon"] for p in m["geometry"]])
                    if np.allclose(pts[0], pts[-1]):
                        areas.append((pts, m.get("role") != "inner"))
    return lines, areas


class Grid:
    """Cells of an airport; positions are their middles. Row 0 has the smallest y."""

    def __init__(self, low, high, cell):
        self.low, self.cell = low, cell
        self.w, self.h = (int(math.ceil(v / 4) * 4) for v in (high - low) / cell)

    def window(self, a, b, reach):
        x0, y0 = np.floor((np.minimum(a, b) - reach - self.low) / self.cell).astype(int)
        x1, y1 = np.ceil((np.maximum(a, b) + reach - self.low) / self.cell).astype(int) + 1
        x0, y0, x1, y1 = max(0, x0), max(0, y0), min(self.w, x1), min(self.h, y1)
        if x0 >= x1 or y0 >= y1:
            return None
        x = self.low[0] + (np.arange(x0, x1) + 0.5) * self.cell
        y = self.low[1] + (np.arange(y0, y1) + 0.5) * self.cell
        return (slice(y0, y1), slice(x0, x1)), x[None, :], y[:, None]

    def all(self):
        x = self.low[0] + (np.arange(self.w) + 0.5) * self.cell
        y = self.low[1] + (np.arange(self.h) + 0.5) * self.cell
        return np.meshgrid(x, y)


def way_to(a, b, x, y):
    """Vector from each point to the nearest point of a segment."""
    d = b - a
    n = float(d @ d)
    t = np.clip(((x - a[0]) * d[0] + (y - a[1]) * d[1]) / n, 0, 1) if n > 1e-9 else 0.0
    return a[0] + t * d[0] - x, a[1] + t * d[1] - y


def segments(pts):
    return [(a, b) for a, b in zip(pts, pts[1:]) if np.hypot(*(b - a)) > 0.01]


def pave(grid, lines, areas, runways, reach):
    """Distance to the edge of all pavement together, inside positive."""
    out = np.full((grid.h, grid.w), -reach, np.float32)
    for pts, wide, kind in lines:
        # Stands are only a line on an apron.
        if kind == "parking_position":
            continue
        half = (wide or WIDTHS[kind]) / 2
        for a, b in segments(pts):
            if win := grid.window(a, b, half + reach):
                cut, x, y = win
                out[cut] = np.maximum(out[cut], half - np.hypot(*way_to(a, b, x, y)))
    if areas:
        big = np.zeros((grid.h, grid.w), bool)
        edge = np.full((grid.h, grid.w), reach, np.float32)
        for outer in (True, False):
            for pts, is_outer in areas:
                if is_outer != outer:
                    continue
                im = Image.new("1", (grid.w, grid.h))
                ImageDraw.Draw(im).polygon([tuple(p) for p in (pts - grid.low) / grid.cell - 0.5], fill=1)
                big = big | np.asarray(im) if outer else big & ~np.asarray(im)
                for a, b in segments(pts):
                    if win := grid.window(a, b, reach):
                        cut, x, y = win
                        edge[cut] = np.minimum(edge[cut], np.hypot(*way_to(a, b, x, y)))
        out = np.maximum(out, np.where(big, edge, -edge))
    x, y = grid.all()
    for r in runways:
        s, t = along(r, x, y)
        over = [e["overrunFt"] * FT for e in r["data"]["ends"]]
        inside = np.minimum(np.minimum(s + over[0], r["length"] + over[1] - s), r["width"] / 2 - np.abs(t))
        out = np.maximum(out, np.clip(inside, -reach, None))
    return np.clip(out, -reach, reach)


def more_apron(grid, frame, paved, text, picture, reach):
    """
    Distance to the edge of pavement that no map outlines: gray ground around the aprons, up to the walls
    of buildings and the fence.
    """
    x, y = grid.all()
    seen = picture(*frame.back(x.ravel(), y.ravel())).reshape(grid.h, grid.w, 3)
    tint = ndimage.median_filter(np.ptp(seen, axis=-1), 5)
    inside, walls = Image.new("1", (grid.w, grid.h)), Image.new("1", (grid.w, grid.h))
    for e in json.loads(text)["elements"]:
        tags = e.get("tags", {})
        if e["type"] != "way" or len(e.get("geometry", [])) < 4:
            continue
        kind = tags.get("aeroway")
        if kind in ("aerodrome", "hangar") or "building" in tags:
            p = (frame.to([q["lat"] for q in e["geometry"]], [q["lon"] for q in e["geometry"]]) - grid.low) / grid.cell - 0.5
            ImageDraw.Draw(inside if kind == "aerodrome" else walls).polygon([tuple(q) for q in p.tolist()], fill=1)
    # Water is even and a little green; grass has more color than concrete ever has.
    gray = (tint < 21) & (seen.sum(-1) > 30) & np.asarray(inside) & ~np.asarray(walls)
    gray = ndimage.binary_opening(gray, iterations=2) | (paved > 0)
    grown = ndimage.binary_dilation(paved > 0, iterations=max(1, round(75 / grid.cell)), mask=gray)
    grown = ndimage.binary_closing(np.pad(grown, 4), iterations=3)[4:-4, 4:-4] & ~np.asarray(walls)
    # Holes smaller than 400 m2 are shadows and vehicles.
    label, n = ndimage.label(~grown)
    size = np.bincount(label.ravel(), minlength=n + 1) * grid.cell**2
    grown |= (size[label] < 400) & (label > 0) & ~np.asarray(walls)
    away = (ndimage.distance_transform_edt(grown) - ndimage.distance_transform_edt(~grown)) * grid.cell
    return np.clip(away, -reach, reach).astype(np.float32)


def along(r, x, y):
    """Meters along a runway from its first end, and to the left of its middle."""
    (ax, ay), (dx, dy) = r["start"], r["way"]
    return (x - ax) * dx + (y - ay) * dy, (y - ay) * dx - (x - ax) * dy


def taxi_lines(grid, lines, runways, reach, wide):
    right = np.full((grid.h, grid.w), reach, np.float32)
    up = right.copy()
    best = np.full((grid.h, grid.w), 1e9, np.float32)
    for pts, _, _ in lines:
        for a, b in segments(pts):
            if win := grid.window(a, b, reach):
                cut, x, y = win
                dx, dy = way_to(a, b, x, y)
                d = np.hypot(dx, dy)
                near = d < best[cut]
                for full, part in ((best, d), (right, dx + 0 * d), (up, dy + 0 * d)):
                    full[cut] = np.where(near, part, full[cut])
    x, y = grid.all()
    for r in runways:
        s, t = along(r, x, y)
        on = (s > -5) & (s < r["length"] + 5) & (np.abs(t) < r["width"] / 2 + grid.cell)
        best[on] = 1e9
    # A line of this width covers so much of a cell it runs through.
    share = np.clip((grid.cell / 2 + wide / 2 - best) / grid.cell, 0, 1) * min(1, wide / grid.cell)
    far = best > reach
    right[far], up[far] = reach, reach
    return right, up, share


# ---------------------------------------------------------------------------------------------------
# Heights.


def runway_tone(r, bands, a, picture):
    """
    Color of a runway in nine lanes and steps of 8 m. Paint, and what lies between close stripes, is
    left out; the gaps are filled along the runway, never from its shoulders.
    """
    lanes, step, sub = 9, 8.0, 0.5
    n = max(3, int(r["length"] / step))
    s = (np.arange(int(n * step / sub)) + 0.5) * sub
    t = (np.arange(lanes * 6) + 0.5) / (lanes * 6) * 2 - 1
    s, t = np.meshgrid(s, t * r["width"] * 0.43)
    q = [(r["width"] / 2 + a["margin"] - t) / a["paintCell"] - 0.5, (s + a["before"]) / a["paintCell"] - 0.5]
    free = ndimage.map_coordinates(bands[0], q, order=0, cval=1) < 2
    (ax, ay), (dx, dy) = r["start"], r["way"]
    lat, lon = a["frame"].back(ax + s * dx - t * dy, ay + s * dy + t * dx)
    color = np.full(s.shape + (3,), np.nan, np.float32)
    color[free] = picture(lat[free], lon[free])
    m = int(step / sub)
    blocks = color[:, : n * m].reshape(lanes, 6, n, m, 3).transpose(0, 2, 1, 3, 4).reshape(lanes, n, -1, 3)
    with np.errstate(all="ignore"), warnings.catch_warnings():
        warnings.simplefilter("ignore")
        tone = np.nanmedian(blocks, axis=2)
    where = np.arange(n)
    for lane in range(lanes):
        for k in range(3):
            good = np.isfinite(tone[lane, :, k])
            if good.any():
                tone[lane, :, k] = np.interp(where, where[good], tone[lane, good, k])
    tone = np.where(np.isfinite(tone), tone, np.nanmedian(tone, (0, 1)))
    tone = ndimage.median_filter(tone, (1, 7, 1), mode="nearest")
    return ndimage.gaussian_filter(tone, (0.7, 1.5, 0), mode="nearest")


def pavement_tone(a, picture):
    """
    Color of the pavement in coarse cells. The middle value of many pixels leaves out paint, aircraft
    and cars; cells without pavement take the color of the nearest ones.
    """
    grid, step = a["grid"], 0.6
    cell = max(3.0, max(grid.w, grid.h) * grid.cell / 510)
    w, h = (int(math.ceil(v * grid.cell / cell)) for v in (grid.w, grid.h))
    n = max(3, int(cell / step))
    at = lambda k, count: (np.arange(count * n) + 0.5) * cell / n + grid.low[k]
    x, y = np.meshgrid(at(0, w), at(1, h))
    p = [(y - grid.low[1]) / grid.cell - 0.5, (x - grid.low[0]) / grid.cell - 0.5]
    on = ndimage.map_coordinates(a["rolled"], p, order=1, mode="nearest") > 0.8
    for r, (d, _) in zip(a["runways"], a["bands"]):
        # Paint and what lies between close stripes does not count.
        s, side = along(r, x, y)
        q = [(r["width"] / 2 + a["margin"] - side) / a["paintCell"] - 0.5, (s + a["before"]) / a["paintCell"] - 0.5]
        on &= ndimage.map_coordinates(d, q, order=0, cval=1) < 2
    color = np.zeros(x.shape + (3,), np.float32)
    color[on] = picture(*a["frame"].back(x[on], y[on]))
    # Without pictures of a place there is nothing to count.
    on &= color.sum(-1) > 20
    color[~on] = np.nan
    blocks = color.reshape(h, n, w, n, 3).transpose(0, 2, 1, 3, 4).reshape(h, w, n * n, 3)
    counted = on.reshape(h, n, w, n).mean((1, 3)) > 0.15
    tone = np.zeros((h, w, 3), np.float32)
    tone[counted] = np.nanmedian(blocks[counted], axis=1)
    near = ndimage.distance_transform_edt(~counted, return_indices=True, return_distances=False)
    tone = tone[tuple(near)]
    # Aprons are full of aircraft, shadows and paint: only colors near the usual one of the apron count.
    apron = (ndimage.map_coordinates(a["paved"], p, order=1, mode="nearest") > 0.8) & ~on
    seen = np.zeros(x.shape + (3,), np.float32)
    seen[apron] = picture(*a["frame"].back(x[apron], y[apron]))
    light = seen @ np.array([0.3, 0.5, 0.2], np.float32)
    apron &= light > 20
    if apron.any():
        usual = float(np.median(light[apron]))
        apron &= np.abs(light - usual) < 0.16 * usual
        # Few colors: roofs and grass are none.
        apron &= np.ptp(seen, axis=-1) < 34
        share = lambda v: v.reshape(h, n, w, n).sum((1, 3)).astype(np.float32)
        wide = max(1.0, 14 / cell)
        weight = ndimage.gaussian_filter(share(apron), wide) + 1e-3
        smooth = np.stack([ndimage.gaussian_filter(share(np.where(apron, seen[..., k], 0)), wide) for k in range(3)], -1) / weight[..., None]
        all_ = np.array([np.median(seen[apron][:, k]) for k in range(3)])
        sure = np.clip(weight / (0.10 * n * n), 0, 1)[..., None]
        smooth = smooth * sure + all_ * (1 - sure)
        cx, cy = np.meshgrid((np.arange(w) + 0.5) * cell / grid.cell - 0.5, (np.arange(h) + 0.5) * cell / grid.cell - 0.5)
        roll = np.clip(1 + ndimage.map_coordinates(a["rolled"], [cy, cx], order=1, mode="nearest") / cell, 0, 1)[..., None]
        tone = tone * roll + smooth * (1 - roll)
    # Small leftovers of paint and shadows go as well.
    tone = np.stack([ndimage.median_filter(tone[..., k], 5) for k in range(3)], -1)
    mx, my = np.meshgrid(grid.low[0] + (np.arange(w) + 0.5) * cell, grid.low[1] + (np.arange(h) + 0.5) * cell)
    for r, bands in zip(a["runways"], a["bands"]):
        own = runway_tone(r, bands, a, picture)
        s, side = along(r, mx, my)
        # A little beyond the edges, so that no other color bleeds in.
        on = (s > -90) & (s < r["length"] + 90) & (np.abs(side) < r["width"] / 2 + cell * 1.5)
        q = [(side[on] / (r["width"] * 0.43) + 1) / 2 * 9 - 0.5, s[on] / 8 - 0.5]
        tone[on] = np.stack([ndimage.map_coordinates(own[..., k], q, order=1, mode="nearest") for k in range(3)], -1)
    # Cells in the middle of each block of the fine grid say how much the color counts.
    cx, cy = np.meshgrid((np.arange(w) + 0.5) * cell / grid.cell - 0.5, (np.arange(h) + 0.5) * cell / grid.cell - 0.5)
    paved = ndimage.map_coordinates(a["paved"], [cy, cx], order=1, mode="nearest")
    k = np.clip(1 + paved / cell, 0, 1)
    return cell, np.clip(np.round(np.concatenate([tone, k[..., None] * 255], -1)), 0, 255).astype(np.uint8)


def smooth_ground(ground, paved, grid, runways):
    """
    Even pavement from laser heights. Runways follow their own long profile and fall to both sides by
    1% so that rain runs off; other pavement is averaged over some meters. Returns heights and how
    much they count: all on pavement, fading out over 18 m beside it.
    """
    on = paved > 0
    sigma = 7 / grid.cell
    w = ndimage.gaussian_filter(on.astype(np.float32), sigma)
    level = ndimage.gaussian_filter(np.where(on, ground, 0), sigma) / np.maximum(w, 1e-4)
    level = np.where(w > 1e-3, level, ground)
    x, y = grid.all()
    total, count = np.zeros_like(level), np.zeros_like(level)
    for r in runways:
        s, t = along(r, x, y)
        core = (np.abs(t) < r["width"] * 0.35) & (s > 0) & (s < r["length"])
        n = int(r["length"] // 5) + 1
        slot = np.clip((s[core] / 5).astype(int), 0, n - 1)
        seen = np.bincount(slot, minlength=n)
        profile = np.bincount(slot, ground[core], n) / np.maximum(1, seen)
        # The last step can be too short to hold a cell. It continues its neighbor instead of falling to zero.
        profile = np.interp(np.arange(n), np.flatnonzero(seen), profile[seen > 0])
        profile = ndimage.gaussian_filter1d(profile, 12, mode="nearest")
        # Surveyed heights of both ends: the laser may have seen an older surface, or only its slab.
        miss = [np.clip(e["elevationFt"] * FT - h, -1.5, 1.5) for e, h in zip(r["data"]["ends"], (profile[0], profile[-1]))]
        profile = profile + np.interp(np.arange(n), (0, n - 1), miss)
        r["profile"] = profile
        fall = 0.01 * (np.abs(t) - r["width"] / 4)
        own = np.interp(s, (np.arange(n) + 0.5) * 5, profile) - fall
        beside = np.maximum(np.abs(t) - r["width"] / 2, np.maximum(-s, s - r["length"]))
        k = np.clip(1 - beside / 12, 0, 1) ** 2 + 1e-9
        k = np.where(beside < 12, k, 0)
        total += own * k
        count += k
    level = np.where(count > 0, (total + level * np.maximum(0, 1 - count)) / np.maximum(1, count), level)
    beside = ndimage.distance_transform_edt(~on) * grid.cell
    k = np.clip(1 - beside / 18, 0, 1)
    return level.astype(np.float32), (k * k * (3 - 2 * k)).astype(np.float32)


def prepare(airport, raw, sample):
    """Everything about one airport. `sample(lat, lon)` gives raw ground heights."""
    ends = [(r["ends"], r) for r in airport["runways"]]
    longest = max(ends, key=lambda e: math.dist((e[0][0]["lat"], e[0][0]["lon"]), (e[0][1]["lat"], e[0][1]["lon"])))[0]
    lat, lon = (sum(e[k] for es, _ in ends for e in es) / (2 * len(ends)) for k in ("lat", "lon"))
    flat = Frame(lat, lon, 90)
    a, b = (flat.to(e["lat"], e["lon"]) for e in longest)
    # With heading 90 the axes point east and north.
    frame = Frame(lat, lon, math.degrees(math.atan2(b[0] - a[0], b[1] - a[1])) % 360)
    runways = []
    for (p, q), r in ends:
        a, b = frame.to(p["lat"], p["lon"]), frame.to(q["lat"], q["lon"])
        length = float(np.hypot(*(b - a)))
        runways.append({"data": r, "start": a, "way": (b - a) / length, "length": length, "width": r["widthFt"] * FT})
    lines, areas = shapes((raw / "airports" / f"{airport['ident']}.json").read_text("utf-8"), frame)
    # Lines that belong to a neighbor field are left out: everything has to hang on these runways.
    corners = np.array([r["start"] + r["way"] * s for r in runways for s in (0, r["length"])])
    low, high = corners.min(0) - 700, corners.max(0) + 700
    keep = lambda pts: bool(((pts > low) & (pts < high)).all())
    lines, areas = [l for l in lines if keep(l[0])], [s for s in areas if keep(s[0])]
    pts = np.concatenate([corners] + [l[0] for l in lines] + [s[0] for s in areas])
    low, high = pts.min(0) - 60, pts.max(0) + 60
    cell = max(0.5, math.ceil(max(high - low) / 2044 * 20) / 20)
    grid = Grid(low, high, cell)
    small = max(r["data"]["widthFt"] for r in runways) < 100
    for n, (line, wide, kind) in enumerate(lines):
        if wide is None and small:
            lines[n] = (line, 10.0 if kind == "taxiway" else 7.0, kind)
    paved = pave(grid, lines, areas, runways, 8 * cell)
    text = (raw / "airports" / f"{airport['ident']}.json").read_text("utf-8")
    paved = np.maximum(paved, more_apron(grid, frame, paved, text, Pictures(raw), 8 * cell))
    x, y = grid.all()
    glat, glon = frame.back(x, y)
    ground = sample(glat, glon)
    level, count = smooth_ground(ground, pave(grid, lines, areas, runways, 30), grid, runways)
    ready = {"airport": airport, "frame": frame, "grid": grid, "runways": runways, "lines": lines, "paved": paved, "level": level, "count": count}
    ready["rolled"] = pave(grid, lines, [], runways, 8 * cell)
    longest = max(r["length"] for r in runways)
    before = max(e["overrunFt"] for r in runways for e in r["data"]["ends"]) * FT + 2
    ready["before"], ready["margin"] = before, 2.0
    ready["paintCell"] = max(0.25, math.ceil((longest + 2 * before) / 8160 * 100) / 100)
    ready["bands"] = [store_marks(paint_runway(r["data"], r["length"] / FT, ready["paintCell"], before, 2.0), ready["paintCell"]) for r in runways]
    ready["toneCell"], ready["tone"] = pavement_tone(ready, Pictures(raw))
    return ready


class Pictures:
    """Colors at places in degrees, from the finest downloaded aerial picture."""

    def __init__(self, raw):
        self.raw, self.ready = raw / "pictures", {}

    def tile(self, z, x, y):
        key = (z, x, y)
        if key not in self.ready:
            file = self.raw / f"{z}_{x}_{y}.png"
            self.ready[key] = np.asarray(Image.open(file).convert("RGB")) if file.exists() else None
        return self.ready[key]

    def __call__(self, lat, lon):
        out = np.zeros((len(lat), 3), np.float32)
        todo = np.ones(len(lat), bool)
        u, v = (lon + 180) / 360, (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2
        for z in (17, 16, 15, 14):
            x, y = (u * 2**z * 512).astype(int), (v * 2**z * 512).astype(int)
            for tx, ty in {*zip((x[todo] // 512).tolist(), (y[todo] // 512).tolist())}:
                im = self.tile(z, tx, ty)
                if im is not None:
                    hit = todo & (x // 512 == tx) & (y // 512 == ty)
                    out[hit] = im[y[hit] % 512, x[hit] % 512]
                    todo &= ~hit
            if not todo.any():
                break
        return out


def write(a, out):
    grid, frame, runways = a["grid"], a["frame"], a["runways"]
    cell = grid.cell
    wide = 0.15 if cell < 0.8 else 0.3
    right, up, share = taxi_lines(grid, a["lines"], runways, 4 * cell, wide)
    area = np.stack([signed(a["paved"], 8 * cell), signed(right, 4 * cell), signed(up, 4 * cell), (share * 255 + 0.5).astype(np.uint8)], -1)

    before, margin, paint_cell, bands = a["before"], a["margin"], a["paintCell"], a["bands"]
    high = [b[0].shape[0] for b in bands]
    marks = np.zeros((sum(high), max(b[0].shape[1] for b in bands), 2), np.uint8)
    marks[..., 0] = 1
    header_runways, row = [], 0
    for r, (d, s), h in zip(runways, bands, high):
        marks[row : row + h, : d.shape[1], 0], marks[row : row + h, : d.shape[1], 1] = d, s
        header_runways.append({
            "ends": [{k: e[k] for k in ("name", "lat", "lon", "displacedFt")} for e in r["data"]["ends"]],
            "start": [round(float(v), 3) for v in r["start"]],
            "way": [round(float(v), 7) for v in r["way"]],
            "length": round(r["length"], 3),
            "width": round(r["width"], 3),
            "band": [row, h],
        })
        row += h
    header = {
        "ident": a["airport"]["ident"],
        "name": a["airport"]["name"],
        "lat": round(frame.lat, 8),
        "lon": round(frame.lon, 8),
        "headingDeg": round(frame.heading, 6),
        "low": [round(float(v), 3) for v in grid.low],
        "cell": cell,
        "size": [grid.w, grid.h],
        "lineWidth": wide,
        "marks": {"cell": paint_cell, "before": round(before, 3), "margin": margin, "size": [marks.shape[1], marks.shape[0]]},
        "tone": {"cell": round(a["toneCell"], 4), "size": [a["tone"].shape[1], a["tone"].shape[0]]},
        "runways": header_runways,
    }
    text = json.dumps(header, separators=(",", ":")).encode()
    packer = zlib.compressobj(9, zlib.DEFLATED, -15)
    # Each byte as the difference to its left neighbor, one kind after the other: packs far better.
    planes = [np.diff(p, axis=1, prepend=0).astype(np.uint8).tobytes() for img in (area, marks, a["tone"]) for p in np.moveaxis(img, -1, 0)]
    data = b"SKA1" + struct.pack("<I", len(text)) + text + packer.compress(b"".join(planes)) + packer.flush()
    tag = hashlib.sha256(data).hexdigest()[:10]
    name = f"{header['ident'].lower()}.{tag}.airport"
    (out / name).write_bytes(data)
    return {"ident": header["ident"], "name": header["name"], "lat": header["lat"], "lon": header["lon"], "file": name, "bytes": len(data)}


SOURCES = """# Airports

- **Runways** (position, size, thresholds, kind of markings): FAA airport data effective 24 December 2026, U.S. public domain. The paint is drawn from the FAA standards for airport markings.
- **Parked small aircraft:** places worked out from USDA aerial pictures, U.S. public domain. Approach and glide path lights: FAA airport data.
- **Taxiways, aprons, stands and jet bridges:** (c) OpenStreetMap contributors, https://www.openstreetmap.org/copyright. Turned into distance maps.

The files in this folder are a database derived from OpenStreetMap and are offered under the Open Database License 1.0: https://opendatacommons.org/licenses/odbl/1-0/
"""


def write_all(fields, out):
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.airport"):
        old.unlink()
    index = [write(a, out) for a in fields]
    (out / "index.json").write_text(json.dumps(index, separators=(",", ":")), "utf-8")
    (out / "SOURCES.md").write_text(SOURCES, "utf-8")
    for a, i in zip(fields, index):
        g = a["grid"]
        print(f"{i['ident']}: {g.w} x {g.h} cells of {g.cell} m, {i['bytes'] / 1e3:.0f} KB", flush=True)
        for r in a["runways"]:
            for e, h in zip(r["data"]["ends"], (r["profile"][0], r["profile"][-1])):
                print(f"  {e['name']:>3}: ground {h / FT:6.1f} ft, official {e['elevationFt']:6.1f} ft")


def main():
    from build import raw_heights

    p = argparse.ArgumentParser()
    p.add_argument("--region", required=True)
    p.add_argument("--raw", required=True)
    p.add_argument("--out", required=True)
    a = p.parse_args()
    region, raw = json.loads(Path(a.region).read_text("utf-8")), Path(a.raw)
    sample = raw_heights(region, raw)
    write_all([prepare(f, raw, sample) for f in region.get("airports", [])], Path(a.out) / "airports")


if __name__ == "__main__":
    main()
