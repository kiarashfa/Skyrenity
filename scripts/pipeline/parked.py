"""
Builds the aircraft that stand on the airports, twelve kinds from plain measures, no make in particular.

    python parked.py --out <folder>

parked.mesh: for all kinds together first the corners, one kind of value after the other: place in
             meters from the ground below the middle of the wing (3 numbers of 4 bytes: ahead, up,
             right), color (4 bytes; the last one says what the paint of each aircraft changes: 0
             nothing, 1 the body, 2 fin and tips, 3 the engines, 4 wings), then the triangles (4 bytes for each
             corner).
index.json:  for each kind its name, the class of place it stands on (airfield.py), how often it does,
             its size, place of the nose wheel, middle height and radius of the body, the box around
             the fin (back, front, foot, top), and its part of the triangles.
"""

import argparse
import json
import math
from pathlib import Path

import numpy as np

WHITE, GLASS, METAL, TIRE, DARK = (232, 232, 230), (22, 28, 34), (150, 152, 155), (24, 24, 25), (60, 62, 66)
BODY, TRIM, ENGINE, WING = 1, 2, 3, 4


class Model:
    """x ahead, y left, z up."""

    def __init__(self):
        self.points, self.colors, self.faces = [], [], []

    def add(self, points, faces, color, paint=0):
        n = len(self.points)
        self.points += [tuple(map(float, p)) for p in points]
        self.colors += [(*color, paint)] * len(points)
        self.faces += [tuple(n + k for k in f) for f in faces]

    def loft(self, sections, sides, color=WHITE, paint=BODY, power=2.0):
        """Round body from (x, middle height, half width, half height)."""
        points, faces = [], []
        for x, z, w, h in sections:
            for k in range(sides):
                a = 2 * math.pi * k / sides
                c, s = math.cos(a), math.sin(a)
                e = 2 / power
                points.append((x, w * math.copysign(abs(c) ** e, c), z + h * math.copysign(abs(s) ** e, s)))
        for r in range(len(sections) - 1):
            for k in range(sides):
                a, b = r * sides + k, r * sides + (k + 1) % sides
                faces += [(a, b, b + sides), (a, b + sides, a + sides)]
        for r, turn in ((0, 1), (len(sections) - 1, -1)):
            faces += [(r * sides, r * sides + (k + (turn < 0)), r * sides + (k + (turn > 0))) for k in range(1, sides - 1)]
        self.add(points, faces, color, paint)

    def wing(self, ribs, color=WHITE, paint=WING, both=True, upright=False):
        """Flat body from ribs (leading edge x, way outward, height, depth, thickness)."""
        for side in (1, -1) if both else (1,):
            points, faces = [], []
            for x, y, z, c, t in ribs:
                shape = [(0, 0), (-0.25, 0.5), (-0.7, 0.33), (-1, 0), (-0.55, -0.4), (-0.12, -0.35)]
                for u, v in shape:
                    points.append((x + u * c, v * t, z) if upright else (x + u * c, side * y, z + v * t))
            m = 6
            for r in range(len(ribs) - 1):
                for k in range(m):
                    a, b = r * m + k, r * m + (k + 1) % m
                    faces += [(a, b, b + m), (a, b + m, a + m)]
            last = (len(ribs) - 1) * m
            faces += [(last, last + k, last + k + 1) for k in range(1, m - 1)]
            self.add(points, faces, color, paint)

    def box(self, middle, size, color, paint=0):
        x, y, z = middle
        a, b, c = (v / 2 for v in size)
        p = [(x + i * a, y + j * b, z + k * c) for i in (-1, 1) for j in (-1, 1) for k in (-1, 1)]
        self.add(p, [(0, 1, 3), (0, 3, 2), (4, 6, 7), (4, 7, 5), (0, 4, 5), (0, 5, 1), (2, 3, 7), (2, 7, 6), (0, 2, 6), (0, 6, 4), (1, 5, 7), (1, 7, 3)], color, paint)

    def beamlike(self, a, b, wide, color, paint=0):
        """A strut between two places."""
        a, b = np.array(a, float), np.array(b, float)
        d = (b - a) / np.linalg.norm(b - a)
        s = np.cross(d, (0, 0, 1.0)) if abs(d[2]) < 0.95 else np.array([1.0, 0, 0])
        s = s / np.linalg.norm(s) * wide / 2
        u = np.cross(s, d)
        p = [q + o for q in (a, b) for o in (-s - u, s - u, s + u, -s + u)]
        self.add(p, [f for k in range(4) for f in ((k, (k + 1) % 4, (k + 1) % 4 + 4), (k, (k + 1) % 4 + 4, k + 4))], color, paint)

    def wheel(self, x, y, r, wide):
        n = 10
        p = [(x + r * math.cos(2 * math.pi * k / n), y + s * wide / 2, r + r * math.sin(2 * math.pi * k / n)) for s in (-1, 1) for k in range(n)]
        f = []
        for k in range(n):
            q = (k + 1) % n
            f += [(k, q, q + n), (k, q + n, k + n)]
        f += [(0, k + 1, k) for k in range(1, n - 1)] + [(n, n + k, n + k + 1) for k in range(1, n - 1)]
        self.add(p, f, TIRE)

    def ribbon(self, sections, low, high, color, paint=0, out=1.012):
        """A band along both sides of a body, between two shares of its half height."""
        for side in (1, -1):
            p, f = [], []
            for x, z, w, h in sections:
                for v in (low, high):
                    p.append((x, side * w * math.sqrt(max(0, 1 - v * v)) * out + side * 0.006, z + v * h))
            for r in range(len(sections) - 1):
                f += [(2 * r, 2 * r + 2, 2 * r + 3), (2 * r, 2 * r + 3, 2 * r + 1)]
            self.add(p, f, color, paint)


def between(sections, x0, x1, n):
    """Sections of a body between two places along it."""
    s = np.array(sorted(sections))
    return [(x, *(float(np.interp(x, s[:, 0], s[:, k])) for k in (1, 2, 3))) for x in np.linspace(x0, x1, n)]


def light(high):
    """A single engine aircraft, its wing on top or below."""
    m = Model()
    up = 1.25 if high else 1.0
    body = [(2.45, up, 0.12, 0.12), (2.3, up, 0.38, 0.36), (1.4, up + 0.02, 0.52, 0.48), (0.95, up + 0.1, 0.55, 0.56), (0.35, up + 0.25, 0.57, 0.72), (-0.9, up + 0.24, 0.55, 0.70), (-1.9, up + 0.18, 0.36, 0.45), (-4.3, up + 0.22, 0.10, 0.18), (-4.75, up + 0.24, 0.04, 0.12)]
    m.loft(body, 10, power=2.6)
    # Glass all around the cabin.
    m.loft([(1.0, up + 0.42, 0.44, 0.04), (0.45, up + 0.62, 0.52, 0.32), (-0.75, up + 0.62, 0.50, 0.31), (-1.45, up + 0.50, 0.36, 0.10)], 8, GLASS, 0, 3.0)
    for x in (0.42, -0.55):
        for s in (1, -1):
            m.box((x, s * 0.50, up + 0.66), (0.10, 0.10, 0.52), WHITE, BODY)
    m.loft([(0.5, up + 0.94, 0.40, 0.05), (-0.8, up + 0.93, 0.40, 0.05)], 6)
    z = up + 0.96 if high else up - 0.30
    rise = 0.10 if high else 0.48
    m.wing([(0.72, 0, z, 1.6, 0.20), (0.72, 2.4, z + rise * 0.4, 1.6, 0.19), (0.52, 5.35, z + rise, 1.12, 0.11), (0.35, 5.5, z + rise, 0.75, 0.05)])
    m.wing([(0.50, 5.0, z + rise * 0.94 + 0.005, 1.17, 0.13), (0.36, 5.52, z + rise + 0.005, 0.80, 0.07)], paint=TRIM)
    if high:
        for s in (1, -1):
            a, b = np.array((0.15, s * 0.55, up - 0.35)), np.array((0.15, s * 2.45, z + 0.02))
            m.add([a + (0.07, 0, 0), a - (0.07, 0, 0), b - (0.07, 0, 0), b + (0.07, 0, 0)], [(0, 1, 2), (0, 2, 3)], WHITE, BODY)
    m.wing([(-3.75, 0, up + 0.24, 0.95, 0.09), (-3.95, 1.65, up + 0.24, 0.62, 0.05)])
    m.wing([(-3.0, 0, up + 0.35, 1.5, 0.05), (-3.75, 0, up + 0.72, 0.98, 0.09), (-4.25, 0, up + 1.62, 0.62, 0.05)], both=False, upright=True)
    m.wing([(-4.02, 0, up + 1.12, 0.83, 0.10), (-4.25, 0, up + 1.63, 0.62, 0.07)], paint=TRIM, both=False, upright=True)
    m.loft([(2.72, up, 0.03, 0.03), (2.42, up, 0.14, 0.14)], 8, METAL, 0)
    m.box((2.52, 0, up), (0.05, 0.14, 1.88), DARK)
    for x, y, r in ((1.75, 0, 0.18), (-0.35, 1.25, 0.21), (-0.35, -1.25, 0.21)):
        m.wheel(x, y, r, 0.15)
        m.box((x, y * 0.72, (up - 0.3) / 2 + r * 0.6), (0.10, 0.10 + abs(y) * 0.55, 0.10), WHITE, BODY)
        m.box((x, y * 0.92, r + (up - 0.4 - r) / 2), (0.08, 0.08, max(0.2, up - 0.4 - r)), METAL)
    return m


def twin():
    m = Model()
    body = [(4.7, 1.35, 0.08, 0.08), (4.2, 1.38, 0.34, 0.32), (2.9, 1.48, 0.60, 0.58), (1.9, 1.62, 0.68, 0.76), (-1.6, 1.65, 0.68, 0.78), (-3.4, 1.72, 0.44, 0.50), (-5.9, 1.86, 0.10, 0.18)]
    m.loft(body, 12, power=2.4)
    m.loft([(2.65, 1.92, 0.44, 0.05), (2.0, 2.05, 0.60, 0.30), (1.35, 2.08, 0.64, 0.30)], 8, GLASS, 0, 2.6)
    m.ribbon(between(body, 1.1, -1.9, 5), 0.25, 0.62, GLASS)
    m.wing([(1.35, 0, 1.12, 2.3, 0.32), (1.25, 2.4, 1.28, 2.1, 0.28), (0.45, 7.4, 1.72, 1.15, 0.12)])
    for s in (1, -1):
        y = s * 2.35
        n = [(2.75, 1.38, 0.10, 0.10), (2.5, 1.38, 0.40, 0.36), (1.2, 1.40, 0.44, 0.42), (-0.7, 1.40, 0.32, 0.28), (-1.6, 1.42, 0.06, 0.08)]
        before = len(m.points)
        m.loft(n, 8)
        m.points[before:] = [(a, b + y, c) for a, b, c in m.points[before:]]
        m.box((2.72, y, 1.38), (0.05, 0.16, 2.1), DARK)
        m.wheel(-0.1, y, 0.28, 0.2)
        m.box((-0.1, y, 0.85), (0.1, 0.1, 0.7), METAL)
    m.wheel(3.7, 0, 0.22, 0.16)
    m.box((3.7, 0, 0.8), (0.08, 0.08, 0.8), METAL)
    m.wing([(-4.6, 0, 1.9, 1.35, 0.13), (-5.1, 2.5, 1.95, 0.8, 0.07)])
    m.wing([(-3.4, 0, 2.05, 2.2, 0.06), (-4.5, 0, 2.6, 1.5, 0.14), (-5.35, 0, 4.0, 0.9, 0.08)], paint=TRIM, both=False, upright=True)
    return m


def liner(length, span, radius, height, engines, windows, heavy=False, business=False, large=1.0, eyes=True):
    """A jet with engines below the wing, or at the tail for a small one."""
    m = Model()
    L, r, z = length, radius, height
    nose, tail = L * 0.47, -L * 0.53
    n = 2.6 * r
    body = [(nose, z - 0.35 * r, 0.05, 0.05), (nose - 0.12 * n, z - 0.30 * r, 0.36 * r, 0.34 * r), (nose - 0.4 * n, z - 0.16 * r, 0.68 * r, 0.66 * r), (nose - 0.75 * n, z - 0.03 * r, 0.91 * r, 0.92 * r), (nose - 1.15 * n, z, r, r),
            (tail + L * 0.30, z, r, r), (tail + L * 0.18, z + 0.14 * r, 0.80 * r, 0.84 * r), (tail + L * 0.08, z + 0.34 * r, 0.46 * r, 0.56 * r), (tail, z + 0.55 * r, 0.10 * r, 0.16 * r)]
    m.loft(body, 16)
    # Belly in gray, windows, doors and the eyes of the cockpit.
    m.ribbon(between(body, nose - 0.9 * n, tail + L * 0.22, 7), -0.99, -0.62, (176, 180, 184), 0, 1.004)
    if windows:
        for part in between(body, nose - 1.35 * n, tail + L * 0.21, windows + 1)[:-1]:
            x, wide = part[0], (nose - 1.35 * n - tail - L * 0.21) / windows
            m.ribbon([(x, *part[1:]), (x - wide * 0.52, *part[1:])], 0.20, 0.20 + 0.36 / r, GLASS)
        if heavy or not business:
            for x in (nose - 1.18 * n, tail + L * 0.225):
                m.ribbon(between(body, x, x - 0.9, 2), -0.28, 0.62, (196, 198, 200), 0, 1.008)
    if eyes:
        m.ribbon(between(body, nose - 0.70 * n, nose - 0.42 * n, 3), 0.44, 0.80, GLASS, 0, 1.02)
    x0, x1 = nose - 0.42 * n, nose - 0.66 * n
    a, b = between(body, x0, x0 - 0.01, 2)[0], between(body, x1, x1 - 0.01, 2)[0]
    if eyes:
        m.add([(x0 + 0.05, w, a[1] + a[3] * 0.50) for w in (-0.72 * a[2], 0.72 * a[2])] + [(x1 + 0.10, w, b[1] + b[3] * 0.90) for w in (0.52 * b[2], -0.52 * b[2])], [(0, 1, 2), (0, 2, 3)], GLASS)
    root, half = L * (0.19 if not business else 0.22), span / 2
    x, wz = L * 0.14 if not business else L * 0.02, z - 0.62 * r
    sweep = half * 0.50
    m.wing([(x, 0, wz, root * 1.25, 0.16 * root), (x - 0.30 * sweep, half * 0.30, wz + half * 0.03, root * 0.78, 0.09 * root), (x - 0.93 * sweep, half * 0.93, wz + half * 0.095, root * 0.30, 0.03 * root), (x - 1.0 * sweep, half * 0.97, wz + half * 0.10, root * 0.24, 0.022 * root)], (188, 192, 196), 0)
    # Upturned tips.
    m.wing([(x - 0.97 * sweep, half * 0.965, wz + half * 0.10, root * 0.25, 0.02 * root), (x - 1.10 * sweep, half, wz + half * 0.10 + r * (0.9 if not heavy else 0.5), root * 0.13, 0.012 * root)], paint=TRIM)
    ty, th = span * 0.175, z + 0.55 * r
    fin = [(tail + L * 0.185, 0, z + 0.75 * r, L * 0.165, 0.11 * r), (tail + L * 0.055, 0, z + r + L * (0.150 if not business else 0.17), L * 0.062, 0.06 * r)]
    m.wing(fin, paint=TRIM, both=False, upright=True)
    top = fin[1][2] - 0.1 if business else th
    m.wing([(tail + L * (0.10 if not business else 0.075), 0, top, L * 0.105, 0.10 * r), (tail + L * 0.01, ty, top + 0.35 * r, L * 0.045, 0.05 * r)], (196, 199, 202), 0)
    er = r * (0.56 if not business else 0.42) * large
    for y0 in engines:
        for s in (1, -1):
            y = s * y0
            if business:
                ex, ez = tail + L * 0.30, z + 0.35 * r
            else:
                ex, ez = x - sweep * (y0 / half) + root * 0.38, wz - er * 0.85
            at = len(m.points)
            m.loft([(ex + er * 0.1, ez, er * 0.80, er * 0.80), (ex, ez, er, er), (ex - er * 1.6, ez, er * 1.02, er * 1.02), (ex - er * 3.1, ez, er * 0.66, er * 0.66)], 12, WHITE, ENGINE)
            m.loft([(ex + er * 0.13, ez, er * 0.74, er * 0.74), (ex + er * 0.05, ez, er * 0.70, er * 0.70)], 12, (30, 31, 34), 0)
            m.loft([(ex + er * 0.1, ez, er * 0.90, er * 0.90), (ex - er * 0.12, ez, er * 1.012, er * 1.012)], 12, (200, 202, 205), 0)
            m.loft([(ex - er * 3.0, ez, er * 0.52, er * 0.52), (ex - er * 3.9, ez, er * 0.12, er * 0.12)], 8, DARK, 0)
            m.points[at:] = [(a, b + y, c) for a, b, c in m.points[at:]]
            m.box((ex - er * 1.9, y if not business else s * (r + (y0 - r) / 2), ez + (er * 1.1 if not business else 0)), (er * 2.6, 0.12 * er if not business else y0 - r, er * 0.8 if not business else 0.15 * er), WHITE, BODY)
    wr = 0.17 * r + 0.24
    axles = (0.0,) if not heavy else (-0.95, 0.75)
    for s in (1, -1):
        for d in axles:
            for w in (-0.28 * wr - 0.2, 0.28 * wr + 0.2):
                m.wheel(-L * 0.035 + d * wr * 1.6, s * r * (1.75 if not business else 1.5) + w, wr, wr * 0.6)
        m.box((-L * 0.035, s * r * (1.72 if not business else 1.45), (z - 0.6 * r + wr) / 2 + 0.1), (0.3 * wr + 0.1, 0.3 * wr + 0.1, z - 0.6 * r - wr + 0.4), METAL)
    for w in (-0.22, 0.22):
        m.wheel(nose - 1.05 * n, w * (1 + r * 0.2), wr * 0.72, wr * 0.4)
    m.box((nose - 1.05 * n, 0, (z - 0.8 * r + wr) / 2), (0.16, 0.16, z - 0.8 * r - wr * 0.3), METAL)
    return m


def jumbo():
    """Four engines and a second deck."""
    m = liner(70.0, 64.0, 3.25, 5.7, (11.6, 20.4), 46, heavy=True, large=0.80, eyes=False)
    r, z, nose = 3.25, 5.7, 70 * 0.47
    deck = [(nose - 1.6, z + 0.10 * r, 0.40 * r, 0.40 * r), (nose - 3.0, z + 0.42 * r, 0.62 * r, 0.62 * r), (nose - 5.2, z + 0.70 * r, 0.74 * r, 0.78 * r), (nose - 8.0, z + 0.82 * r, 0.74 * r, 0.80 * r), (nose - 20, z + 0.82 * r, 0.74 * r, 0.80 * r), (nose - 30, z + 0.50 * r, 0.52 * r, 0.48 * r)]
    m.loft(deck, 14)
    for part in between(deck, nose - 8.0, nose - 20.5, 15)[:-1]:
        m.ribbon([part, (part[0] - 0.45, *part[1:])], 0.12, 0.30, GLASS)
    m.ribbon(between(deck, nose - 3.0, nose - 5.0, 3), 0.42, 0.74, GLASS, 0, 1.03)
    a, b = between(deck, nose - 2.9, nose - 2.91, 2)[0], between(deck, nose - 4.4, nose - 4.41, 2)[0]
    m.add([(a[0] + 0.1, w * a[2], a[1] + 0.62 * a[3]) for w in (-0.62, 0.62)] + [(b[0] + 0.2, w * b[2], b[1] + 0.90 * b[3]) for w in (0.45, -0.45)], [(0, 1, 2), (0, 2, 3)], GLASS)
    return m


def trijet():
    """A freighter with a third engine in the fin."""
    m = liner(59.0, 51.0, 3.0, 5.4, (8.4,), 0, heavy=True, large=0.95)
    r, z, tail = 3.0, 5.4, -59 * 0.53
    x, up = tail + 8.6, z + 1.95 * r
    m.loft([(x + 3.0, up, 1.24, 1.24), (x + 2.8, up, 1.42, 1.42), (x - 2.0, up + 0.1, 1.38, 1.38), (x - 7.2, up + 0.2, 0.92, 0.92)], 12, WHITE, ENGINE)
    m.loft([(x + 3.03, up, 1.22, 1.22), (x + 2.9, up, 1.16, 1.16)], 12, (30, 31, 34), 0)
    m.loft([(x - 7.1, up + 0.2, 0.74, 0.74), (x - 8.2, up + 0.2, 0.2, 0.2)], 8, DARK, 0)
    # The large door for freight.
    body = [(8.0, z, r, r), (15.0, z, r, r)]
    m.ribbon(between(body, 14.0, 10.6, 2), 0.05, 0.86, (186, 188, 190), 0, 1.006)
    return m


def commuter():
    """Two propellers on a high wing, the stabilizer on top of the fin."""
    m = Model()
    r, z = 1.38, 2.05
    body = [(12.0, z - 0.35, 0.06, 0.06), (11.2, z - 0.25, 0.62, 0.58), (9.8, z - 0.08, 1.15, 1.14), (8.4, z, r, r), (-6.0, z, r, r), (-10.0, z + 0.45, 0.86, 0.92), (-14.6, z + 1.05, 0.14, 0.26)]
    m.loft(body, 14)
    m.ribbon(between(body, 10.75, 9.9, 3), 0.42, 0.82, GLASS, 0, 1.03)
    for part in between(body, 7.4, -7.4, 21)[:-1]:
        m.ribbon([part, (part[0] - 0.40, *part[1:])], 0.16, 0.44, GLASS)
    for x in (8.0, -8.0):
        m.ribbon(between(body, x, x - 0.75, 2), -0.45, 0.60, (196, 198, 200), 0, 1.01)
    top = z + r + 0.12
    m.loft([(2.6, top - 0.18, 0.7, 0.06), (1.4, top - 0.05, 1.1, 0.30), (-1.8, top - 0.05, 1.1, 0.30), (-3.4, top - 0.2, 0.6, 0.06)], 8)
    m.wing([(1.25, 0, top + 0.1, 2.6, 0.42), (1.25, 5.0, top + 0.1, 2.6, 0.40), (0.85, 13.5, top + 0.32, 1.45, 0.16)], (196, 199, 202), 0)
    for s in (1, -1):
        y, at = s * 4.05, len(m.points)
        m.loft([(4.3, top - 0.35, 0.18, 0.18), (3.9, top - 0.35, 0.48, 0.48), (2.4, top - 0.42, 0.56, 0.66), (-0.8, top - 0.36, 0.52, 0.52), (-2.4, top - 0.16, 0.12, 0.16)], 10, WHITE, ENGINE)
        m.points[at:] = [(a, b + y, c) for a, b, c in m.points[at:]]
        for k in range(3):
            a = k * math.pi / 3 + 0.2
            c, d = math.cos(a) * 1.95, math.sin(a) * 1.95
            e, f = -math.sin(a) * 0.13, math.cos(a) * 0.13
            q = top - 0.35
            m.add([(4.12, y + c + e, q + d + f), (4.12, y + c - e, q + d - f), (4.06, y - c - e, q - d - f), (4.06, y - c + e, q - d + f)], [(0, 1, 2), (0, 2, 3)], DARK)
        m.loft([(0.9, z - r * 0.72, 0.08, 0.1), (0.4, z - r * 0.72, 0.5, 0.36), (-2.0, z - r * 0.72, 0.5, 0.36), (-2.7, z - r * 0.72, 0.08, 0.1)], 8) if s > 0 else None
        for v in (1.75, 2.15):
            m.wheel(-0.7, s * v, 0.42, 0.26)
        m.box((-0.7, s * 1.5, 0.75), (0.22, 0.9, 0.22), METAL)
    for v in (-0.17, 0.17):
        m.wheel(10.0, v, 0.26, 0.17)
    m.box((10.0, 0, 0.65), (0.12, 0.12, 0.8), METAL)
    m.wing([(-7.6, 0, z + 1.1, 5.2, 0.16), (-10.2, 0, z + 2.1, 3.8, 0.24), (-12.2, 0, z + 5.3, 2.5, 0.20)], paint=TRIM, both=False, upright=True)
    m.wing([(-12.3, 0, z + 5.35, 1.9, 0.22), (-12.9, 3.7, z + 5.35, 1.1, 0.10)], (196, 199, 202), 0)
    return m


def utility():
    """One turboprop, a high wing with struts, a cabin for ten."""
    m = Model()
    z = 1.75
    body = [(4.6, z - 0.05, 0.14, 0.14), (4.35, z - 0.05, 0.40, 0.42), (2.9, z, 0.56, 0.62), (2.2, z + 0.12, 0.76, 0.80), (1.4, z + 0.22, 0.82, 0.95), (-2.4, z + 0.22, 0.82, 0.95), (-4.4, z + 0.42, 0.50, 0.62), (-7.1, z + 0.72, 0.10, 0.22)]
    m.loft(body, 12, power=2.7)
    m.loft([(2.35, z + 0.66, 0.60, 0.05), (1.75, z + 0.92, 0.74, 0.28), (1.1, z + 1.0, 0.76, 0.20)], 8, GLASS, 0, 3.0)
    for part in between(body, 1.1, -2.6, 6)[:-1]:
        m.ribbon([part, (part[0] - 0.46, *part[1:])], 0.30, 0.66, GLASS, 0, 1.02)
    top = z + 1.18
    m.wing([(0.85, 0, top, 2.0, 0.26), (0.85, 2.6, top + 0.12, 2.0, 0.24), (0.35, 7.7, top + 0.38, 1.15, 0.12)])
    m.wing([(0.36, 7.45, top + 0.375, 1.2, 0.14), (0.22, 7.95, top + 0.39, 0.8, 0.06)], paint=TRIM)
    m.wing([(-5.9, 0, z + 0.9, 1.35, 0.13), (-6.15, 3.1, z + 0.9, 0.9, 0.07)])
    m.wing([(-4.2, 0, z + 0.8, 2.6, 0.07), (-5.4, 0, z + 1.35, 1.8, 0.14), (-6.6, 0, z + 3.1, 1.0, 0.08)], paint=TRIM, both=False, upright=True)
    m.loft([(4.95, z - 0.05, 0.03, 0.03), (4.5, z - 0.05, 0.20, 0.20)], 8, METAL, 0)
    for size in ((0.05, 0.17, 2.65), (0.05, 2.65, 0.17)):
        m.box((4.62, 0, z - 0.05), size, DARK)
    # Exhaust on the right, freight pod below.
    m.beamlike((3.4, -0.62, z - 0.25), (2.7, -0.78, z - 0.42), 0.17, DARK)
    m.loft([(2.4, z - 0.86, 0.1, 0.06), (1.7, z - 0.92, 0.50, 0.24), (-1.8, z - 0.92, 0.50, 0.24), (-2.6, z - 0.80, 0.1, 0.06)], 8)
    for s in (1, -1):
        m.beamlike((0.2, s * 0.8, z - 0.55), (0.2, s * 3.6, top + 0.10), 0.09, WHITE, BODY)
        m.beamlike((-0.2, s * 0.65, z - 0.65), (-0.25, s * 1.75, 0.42), 0.10, WHITE, BODY)
        m.wheel(-0.25, s * 1.85, 0.36, 0.26)
    m.wheel(3.3, 0, 0.30, 0.22)
    m.box((3.3, 0, 0.85), (0.1, 0.1, 0.9), METAL)
    return m


def taildragger():
    """An old two-seater that sits on its tail."""
    m = Model()
    z = 1.30
    body = [(2.1, z, 0.10, 0.10), (1.95, z, 0.36, 0.34), (1.2, z + 0.02, 0.40, 0.42), (0.7, z + 0.12, 0.40, 0.56), (-0.9, z + 0.12, 0.38, 0.55), (-2.2, z + 0.02, 0.24, 0.32), (-4.4, z - 0.02, 0.05, 0.12)]
    m.loft(body, 8, power=3.2)
    m.ribbon(between(body, 0.62, -0.75, 4), 0.30, 0.86, GLASS, 0, 1.03)
    m.add([(0.98, -0.34, z + 0.42), (0.98, 0.34, z + 0.42), (0.62, 0.36, z + 0.72), (0.62, -0.36, z + 0.72)], [(0, 1, 2), (0, 2, 3)], GLASS)
    top = z + 0.72
    m.wing([(0.85, 0, top, 1.6, 0.16), (0.85, 4.8, top + 0.12, 1.6, 0.15), (0.62, 5.3, top + 0.13, 1.1, 0.06)])
    for s in (1, -1):
        for x in (0.45, -0.35):
            m.beamlike((0.1, s * 0.36, z - 0.38), (x, s * 2.6, top + 0.03), 0.045, WHITE, BODY)
        m.beamlike((0.95, s * 0.30, z - 0.36), (0.95, s * 0.84, 0.34), 0.06, METAL)
        m.wheel(0.95, s * 0.90, 0.31, 0.17)
    m.wing([(-3.45, 0, z + 0.03, 1.15, 0.05), (-3.75, 1.35, z + 0.03, 0.75, 0.04)])
    m.wing([(-3.3, 0, z + 0.05, 1.25, 0.05), (-3.6, 0, z + 0.62, 1.05, 0.05), (-3.95, 0, z + 0.98, 0.55, 0.04)], paint=TRIM, both=False, upright=True)
    m.box((2.14, 0, z), (0.05, 0.13, 1.8), (96, 70, 44))
    # Its tail rests on the ground.
    a = math.atan2(z - 0.30, 5.2)
    pivot = (0.95, 0.31)
    m.points = [(pivot[0] + (x - pivot[0]) * math.cos(a) - (u - pivot[1]) * math.sin(a), y, pivot[1] + (u - pivot[1]) * math.cos(a) + (x - pivot[0]) * math.sin(a)) for x, y, u in m.points]
    m.wheel(-4.05, 0, 0.09, 0.05)
    m.beamlike((-4.05, 0, 0.12), (-4.2, 0, 0.36), 0.05, METAL)
    return m


def all_kinds():
    """Name, class of place, how often, nose wheel, middle height and radius of the body, model."""
    yield "high", "small", 42, 1.75, 1.3, 0.55, light(True)
    yield "low", "small", 34, 1.75, 1.1, 0.55, light(False)
    yield "taildragger", "small", 12, 1.75, 1.3, 0.45, taildragger()
    yield "twin", "twin", 58, 3.7, 1.65, 0.75, twin()
    yield "utility", "twin", 42, 3.3, 1.95, 0.9, utility()
    yield "business", "business", 100, 5.0, 1.75, 0.95, liner(16.0, 16.0, 0.95, 1.75, (1.75,), 7, business=True)
    yield "jet", "jet", 58, 12.8, 3.55, 1.95, liner(38.5, 35.6, 1.95, 3.55, (5.7,), 30)
    yield "regional", "jet", 28, 13.2, 2.55, 1.36, liner(35.5, 25.0, 1.36, 2.55, (2.35,), 24, business=True, large=1.12)
    yield "commuter", "jet", 14, 10.0, 2.05, 1.38, commuter()
    yield "heavy", "heavy", 46, 22.3, 5.6, 3.0, liner(65.0, 62.0, 3.0, 5.6, (9.9,), 44, heavy=True)
    yield "jumbo", "heavy", 28, 24.0, 5.7, 3.25, jumbo()
    yield "trijet", "heavy", 26, 19.5, 5.4, 3.0, trijet()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    a = p.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    places, colors, faces, kinds, corners, count = [], [], [], [], 0, 0
    for name, where, often, wheel, middle, radius, m in all_kinds():
        q, c = np.array(m.points), np.array(m.colors, np.uint8)
        places.append(np.stack([q[:, 0], q[:, 2], -q[:, 1]], 1))
        colors.append(c)
        faces.append(np.array(m.faces) + corners)
        fin = q[(c[:, 3] == TRIM) & (np.abs(q[:, 1]) < 0.6)]
        kinds.append({"name": name, "class": where, "often": often, "length": round(float(np.ptp(q[:, 0])), 1), "span": round(float(np.ptp(q[:, 1])), 1), "height": round(float(q[:, 2].max()), 1), "wheel": wheel, "body": [middle, radius], "fin": [round(float(v), 2) for v in (fin[:, 0].min(), fin[:, 0].max(), fin[:, 2].min(), fin[:, 2].max())], "from": count, "triangles": len(m.faces)})
        corners, count = corners + len(q), count + len(m.faces)
        print(kinds[-1])
    data = np.concatenate(places).astype("<f4").tobytes() + np.concatenate(colors).tobytes() + np.concatenate(faces).astype("<u4").tobytes()
    (out / "parked.mesh").write_bytes(data)
    (out / "index.json").write_text(json.dumps({"corners": corners, "kinds": kinds}), "utf-8")
    print(f"parked.mesh {len(data) / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
