"""
Builds the cars on the roads and in the parking lots from plain measures, no make in particular.

    python cars.py --out <folder>

cars.mesh holds each kind twice, from close by ("sedan") and simpler for some way off ("sedan-far"); see
bake.py for the format. x ahead, y left, z up from the road, in meters. The last byte of a color:
    0 plain   PAINT 1 paint of this car, by chance   GLASS 2   HEAD 3, TAIL 4 lamps
    WHEEL 5 face of a wheel: the first two bytes are the place from its middle, 1.2 m for 255; third: size
            of the rim in 1/255 m   COAT 6 paint of the color given   GRILLE 7
index.json also has for each kind half its length and width, height of the body and of the roof, and where
the cabin begins and ends (back below, front below, back above, front above), as shares of half the length.
"""

import argparse
import math
from pathlib import Path

import numpy as np

from bake import finish, pack
from ships import Model

PLAIN, PAINT, GLASS, HEAD, TAIL, WHEEL, COAT, GRILLE = range(8)
TIRE, BLACK, TRIM, CHROME, WHITE = (23, 23, 24), (16, 17, 18), (38, 39, 41), (176, 178, 180), (226, 226, 222)
AMBER, PLATE = (200, 104, 20), (214, 216, 218)


def smooth(points):
    """A soft curve through (x, value), ordered from the back to the front."""
    p = np.array(sorted(points), float)

    def at(x):
        k = int(np.clip(np.searchsorted(p[:, 0], x) - 1, 0, len(p) - 2))
        t = float(np.clip((x - p[k, 0]) / (p[k + 1, 0] - p[k, 0]), 0, 1))
        slope = [(p[min(i + 1, len(p) - 1), 1] - p[max(i - 1, 0), 1]) / (p[min(i + 1, len(p) - 1), 0] - p[max(i - 1, 0), 0]) for i in (k, k + 1)]
        w = p[k + 1, 0] - p[k, 0]
        return float((2 * t**3 - 3 * t**2 + 1) * p[k, 1] + (t**3 - 2 * t**2 + t) * w * slope[0] + (3 * t**2 - 2 * t**3) * p[k + 1, 1] + (t**3 - t**2) * w * slope[1])

    return at


class Car(Model):
    def __init__(self, fine):
        super().__init__()
        self.fine = fine
        # Color of mirrors and handles.
        self.look = ((0, 0, 0), PAINT)

    def strip(self, a, b, color, paint=0):
        """Surface between two lines with the same number of places."""
        n = len(a)
        self.add([*a, *b], [f for k in range(n - 1) for f in ((k, k + 1, n + k + 1), (k, n + k + 1, n + k))], color, paint)

    def both(self, f):
        """Does the same on the left and on the right side."""
        for s in (1, -1):
            f(s)

    def disc(self, x, y, r, wide, rim, side):
        """A wheel; its face is drawn by the shader."""
        n = 18 if self.fine else 8
        turn = [(math.cos(2 * math.pi * k / n), math.sin(2 * math.pi * k / n)) for k in range(n)]
        rings = [(r * 0.955, 0.0), (rim, -0.012)] if self.fine else [(r * 0.97, 0.0)]
        p = [(x + q * c, y + side * o, r + q * s) for q, o in rings for c, s in turn] + [(x, y - side * 0.05 * self.fine, r)]
        f = [t for g in range(len(rings) - 1) for k in range(n) for t in ((g * n + k, g * n + (k + 1) % n, g * n + n + (k + 1) % n), (g * n + k, g * n + n + (k + 1) % n, g * n + n + k))]
        last = (len(rings) - 1) * n
        f += [(last + k, last + (k + 1) % n, len(p) - 1) for k in range(n)]
        self.add(p, f, (0, 0, 0), WHEEL)
        self.colors[-len(p) :] = [(round(127.5 + (a - x) / 0.6 * 127.5), round(127.5 + (c - r) / 0.6 * 127.5), round(rim * 255), WHEEL) for a, _, c in p]
        if not self.fine:
            return
        q = [(x + r * c, y - side * o, r + r * s) for o in (0.025, wide) for c, s in turn]
        self.add(q, [t for k in range(n) for t in ((k, (k + 1) % n, n + (k + 1) % n), (k, n + (k + 1) % n, n + k))], TIRE)
        q = [(x + v * c, y - side * o, r + v * s) for v, o in ((r * 0.955, 0), (r, 0.025)) for c, s in turn]
        self.add(q, [t for k in range(n) for t in ((k, (k + 1) % n, n + (k + 1) % n), (k, n + (k + 1) % n, n + k))], TIRE)

    def slab(self, middle, size, color, paint=0, round_=0.03):
        """A box with its upper edges taken off."""
        if not self.fine:
            return self.box(middle, size, color, paint)
        (x, y, z), (a, b, c) = middle, (v / 2 for v in size)
        rings = [[(x + i * (a - e), y + j * (b - e), z + h) for i, j in ((1, 1), (-1, 1), (-1, -1), (1, -1))] for h, e in ((-c, 0), (c - round_, 0), (c, round_))]
        for u, v in zip(rings, rings[1:]):
            self.strip([*u, u[0]], [*v, v[0]], color, paint)
        self.quad(*rings[-1], color, paint)


class Shell:
    """
    Lower body: rings around the car, between its lower edge, which rises over the wheels, and its shoulder.
    `top` is the height of the shoulder along the car.
    """

    WIDE = staticmethod(smooth([(0, 0.95), (0.14, 0.992), (0.35, 0.985), (0.6, 0.996), (0.76, 1.004), (0.86, 0.978), (0.93, 0.955), (1.0, 0.90)]))
    LONG = staticmethod(smooth([(0, 0.972), (0.14, 0.99), (0.35, 1.0), (0.6, 0.996), (0.8, 0.98), (0.92, 0.962), (1.0, 0.935)]))

    def __init__(self, m, long, half, top, clear, wheels, radius, corner=0.30, bow=(0.13, 0.07), square=0.0, skirt=PAINT, lamps=True, grille=0.5, front=(0.57, 0.78), back=(0.58, 0.82), color=(0, 0, 0), arch=0.07, paint=PAINT, upright=0.0):
        self.m, self.half, self.top, self.end = m, half, top, long / 2
        fine, X = m.fine, long / 2
        self.square, self.upright = square, upright
        r = radius + arch

        def low(x):
            z = clear + 0.10 * max(0.0, (abs(x) - X + 0.5) / 0.5) ** 2
            for w in wheels:
                if abs(x - w) < r:
                    z = max(z, radius + math.sqrt(r * r - (x - w) ** 2))
            return z

        self.low = low
        # Half of the outline: front from the middle, corner, side, corner, back.
        ends = [0, 0.2, 0.42, 0.62, 0.8] if fine else [0, 0.45, 0.8]
        turns = (0.3, 0.6, 0.85) if fine else (0.5,)
        flat = half - corner

        def nose(b):
            line = [(X - b * f * f, f * flat, "end") for f in (e / 0.8 for e in ends)]
            return line + [(X - b - corner * (1 - math.cos(t * math.pi / 2)), flat + corner * math.sin(t * math.pi / 2), "corner") for t in turns]

        sides = {X - bow[0] - corner, -(X - bow[1] - corner)}
        for w in wheels:
            for k in (0, 0.12, 0.3, 0.5, 0.7, 0.88, 1) if fine else (0, 0.2, 0.8, 1):
                sides.add(w - r * math.cos(k * math.pi) * 0.9999)
            # Right beside the arch the lower edge is down again.
            sides |= {w - r - 0.012, w + r + 0.012}
        inner = np.linspace(min(wheels) + r, max(wheels) - r, 5 if fine else 2)[1:-1]
        sides |= {float(v) for v in inner}
        edge = X - min(bow) - corner
        side = [(x, half * (1 - 0.035 * (x / X) ** 4), "side") for x in sorted((s for s in sides if abs(s) <= edge + 1e-6), reverse=True)]
        self.line = nose(bow[0]) + side + [(-x, y, "back" if t == "end" else "turn") for x, y, t in reversed(nose(bow[1]))]
        rows = sorted({0, 0.14, 0.35, *front, *back, 0.92, 1.0} | ({0.45} if fine else set())) if fine else sorted({0, 0.2, front[0], front[1], 1.0})
        if not fine:
            back = front
        self.rows = rows
        n = len(self.line)
        for s in (1, -1):
            for a, b in zip(rows, rows[1:]):
                p, q = [self.at(k, a, s) for k in range(n)], [self.at(k, b, s) for k in range(n)]
                mid, run = (a + b) / 2, []
                for k in range(n - 1):
                    (x, y, tag), (_, y2, tag2) = self.line[k], self.line[k + 1]
                    f = max(y, y2) / half
                    ahead, behind = x > X * 0.72, x < -X * 0.72
                    look = (color, paint)
                    if mid < 0.14 and skirt != PAINT:
                        look = (TRIM, PLAIN)
                    if tag in ("end", "corner") and ahead and lamps:
                        if front[0] <= mid <= front[1] and f > 0.56 and (tag == "corner" or f > 0.6):
                            look = ((0, 0, 0), HEAD)
                        elif grille and f < 0.62 and 0.14 < mid < front[1] * 0.98:
                            look = (BLACK, GRILLE) if mid > 0.35 or grille > 0.6 else (TRIM, PLAIN)
                        elif mid < 0.14:
                            look = (TRIM, PLAIN)
                    if tag2 in ("back", "turn") and behind and lamps:
                        if back[0] <= mid <= back[1] and f > 0.66:
                            look = ((0, 0, 0), TAIL)
                        elif mid < 0.14:
                            look = (TRIM, PLAIN)
                    if not run or run[-1][0] != look:
                        run.append([look, k, k + 1])
                    else:
                        run[-1][2] = k + 1
                for (c, kind), i, j in run:
                    m.strip(p[i : j + 1], q[i : j + 1], c, kind)
            # Dark rooms for the wheels, and the floor.
            deep = 0.36
            for w in wheels:
                ks = [k for k in range(n) if self.line[k][2] == "side" and abs(self.line[k][0] - w) <= r + 1e-6]
                rim = [self.at(k, 0, s) for k in ks]
                m.strip(rim, [(x, y - s * deep, z) for x, y, z in rim], BLACK)
                if fine:
                    m.strip([(x, y - s * deep, z) for x, y, z in rim], [(x, y - s * deep, clear) for x, y, z in rim], BLACK)
        w = half * 0.93
        m.quad((X * 0.86, w * 0.8, clear + 0.02), (X * 0.86, -w * 0.8, clear + 0.02), (-X * 0.9, -w * 0.8, clear + 0.02), (-X * 0.9, w * 0.8, clear + 0.02), BLACK)

    def at(self, k, t, s=1):
        x, y, _ = self.line[k]
        low, high = self.low(x), self.top(x)
        wide = 1 - (1 - self.WIDE(t)) * (1 - self.square)
        long = 1 - (1 - self.LONG(t)) * (1 - self.square) * (1 - self.upright * (x < 0))
        return (x * (long if abs(x) > self.end * 0.5 else 1 - (1 - long) * (abs(x) / self.end * 2) ** 2), s * y * wide, low + (high - low) * t)

    def flank(self, x, z):
        """How far out the side is at a place."""
        low, high = self.low(x), self.top(x)
        t = min(1.0, max(0.0, (z - low) / (high - low)))
        return self.half * (1 - 0.035 * (x / self.end) ** 4) * (1 - (1 - self.WIDE(t)) * (1 - self.square))

    def lid(self, a, b, crown, color=(0, 0, 0), paint=PAINT):
        """Hood or trunk between two places, a little higher in the middle."""
        ks = [k for k in range(len(self.line)) if a - 1e-6 <= self.at(k, 1)[0] <= b + 1e-6]
        cut = (1, 0.6, 0.0, -0.6, -1) if self.m.fine else (1, 0, -1)
        rows = []
        tip = max((self.at(k, 1)[0] for k in ks), key=abs)
        for k in ks:
            x, y, z = self.at(k, 1)
            # No crown at the very edge, where the row runs along the front.
            soft = min(1.0, max(0.0, (abs(tip) - abs(x)) / 0.45))
            rows.append([(x, y * c, z + crown * soft * (1 - c * c)) for c in cut])
        for u, v in zip(rows, rows[1:]):
            self.m.strip(u, v, color, paint)

    def seams(self, doors, handles, sill=0.16):
        """Gaps around the doors, and their handles."""
        m = self.m

        def one(s):
            def line(p):
                for (x0, z0), (x1, z1) in zip(p, p[1:]):
                    d = np.array((x1 - x0, z1 - z0))
                    e = np.array((-d[1], d[0])) / np.linalg.norm(d) * 0.006
                    m.quad(*((x + i * e[0], s * (self.flank(x, z) + 0.007), z + i * e[1]) for x, z, i in ((x0, z0, 1), (x1, z1, 1), (x1, z1, -1), (x0, z0, -1))), BLACK)

            for a, b in doors:
                foot = self.low((a + b) / 2) + sill * 0.7
                pillars = []
                for x in (a, b):
                    z0 = max(foot, self.low(x) + 0.05)
                    z1 = self.top(x) - 0.035
                    pillars.append([(x, z) for z in np.linspace(z0, z1, 4)])
                line(pillars[0])
                line(pillars[1])
                line([pillars[0][0], ((a + b) / 2, foot), pillars[1][0]])
            for x in handles:
                z = self.top(x) - 0.14
                m.box((x, s * (self.flank(x, z) + 0.016), z), (0.20, 0.03, 0.028), *m.look)

        m.both(one)


def cabin(m, shell, front, back, roof, wide, panes, crown=0.05, lean=1.3, top=PAINT, bow=(0.16, 0.06), body=((0, 0, 0), PAINT), glass=(0.07, 0.90), rear=True):
    """
    Upper body. `front` and `back` are its places at the shoulder and at the roof, `wide` its half widths
    there, `panes` the parts of its side from front to back: where each ends (0 to 1) and its kind.
    """
    fine = m.fine
    levels = [0, glass[0], 0.35, 0.65, glass[1], 0.965, 1.0] if fine else [0, glass[0] if glass[0] > 0.1 else 0.0, glass[1], 1.0]
    levels = sorted(set(levels))
    ends = (0, 0.45, 0.87) if fine else (0, 0.87)
    cuts = [0.0] + [e for e, _ in panes]

    def ring(h):
        # The sides bend inward, more so toward the roof.
        y = wide[0] + (wide[1] - wide[0]) * h**lean - (0.045 if h == 1.0 else 0.012 if h > 0.95 else 0)
        soft = 0.03 if h == 1.0 else 0
        x0, x1 = front[0] + (front[1] - front[0]) * h ** (0.96) - soft, back[0] + (back[1] - back[0]) * h ** (0.92) + soft
        a, b = x0 - bow[0] * 1.15, x1 + bow[1] * 1.3
        line = [(x0 - bow[0] * f * f, f * y) for f in ends]
        line += [(a + (b - a) * c, y) for c in cuts]
        line += [(x1 + bow[1] * f * f, f * y) for f in reversed(ends)]
        out = []
        for x, v in line:
            z0 = shell.top(x) - 0.012
            out.append((x, v, z0 + (roof - z0) * h - (crown * 0.35 if h == 1.0 else crown * 0.55 if h > 0.95 else crown * 0.8 * h)))
        return out

    n = len(ends)
    looks = [((0, 0, 0), GLASS)] * (n - 1) + [body] + [{"glass": ((0, 0, 0), GLASS), "body": body, "post": (BLACK, PLAIN)}[k] for _, k in panes] + [body] + [((0, 0, 0), GLASS) if rear else body] * (n - 1)
    rings = [ring(h) for h in levels]
    for s in (1, -1):
        for (h0, p), (h1, q) in zip(zip(levels, rings), zip(levels[1:], rings[1:])):
            run = []
            for k, look in enumerate(looks):
                if h0 >= glass[1] - 1e-9:
                    look = body
                elif h1 <= glass[0] + 1e-9 and look[1] == GLASS:
                    look = (BLACK, PLAIN)
                if run and run[-1][0] == look:
                    run[-1][2] = k + 1
                else:
                    run.append([look, k, k + 1])
            for (c, kind), i, j in run:
                m.strip([(x, s * y, z) for x, y, z in p[i : j + 1]], [(x, s * y, z) for x, y, z in q[i : j + 1]], c, kind)
    cut = (1, 0.6, 0.0, -0.6, -1) if fine else (1, 0, -1)
    x0, x1 = rings[-1][0][0], rings[-1][-1][0]
    rows = [[(x, y * c, z + crown * 0.65 * (1 - c * c) * min(1.0, (x0 - x) / 0.3, (x - x1) / 0.3)) for c in cut] for x, y, z in rings[-1]]
    for u, v in zip(rows, rows[1:]):
        m.strip(u, v, body[0] if top == PAINT else (0, 0, 0), body[1] if top == PAINT else top)
    return ring


def wheels(m, shell, places, r, rim, wide=0.23, inset=0.075):
    for x in places:
        for s in (1, -1):
            m.disc(x, s * (shell.half - inset), r, wide, rim, s)


def fittings(m, shell, mirror, plates=(0.42, 0.62), exhaust=True):
    """Mirrors, plates, exhaust."""
    X = shell.end
    if mirror:
        x, z = mirror
        y = shell.flank(x, shell.top(x)) + 0.02

        def one(s):
            if m.fine:
                m.loft([(0, 0, 0.02, 0.02), (0.02, 0, 0.095, 0.065), (-0.06, 0, 0.105, 0.075), (-0.10, 0, 0.10, 0.07)], 8, *m.look, 3.0)
                m.points[-32:] = [(x + a, s * (y + 0.10) + b, z + c) for a, b, c in m.points[-32:]]
                m.beamlike((x - 0.02, s * (y - 0.04), z - 0.08), (x - 0.03, s * (y + 0.05), z - 0.04), 0.04, BLACK)
            else:
                m.box((x - 0.04, s * (y + 0.09), z), (0.12, 0.2, 0.13), *m.look)

        m.both(one)
    if m.fine:
        for x, z, s in ((X + 0.012, plates[0], 1), (-X - 0.012, plates[1], -1)):
            m.quad((x, 0.155, z - 0.075), (x, -0.155, z - 0.075), (x, -0.155, z + 0.075), (x, 0.155, z + 0.075), PLATE)
        if exhaust:
            m.tube((-X * 0.95, -shell.half * 0.6, shell.low(0) + 0.06), (-X * 0.985 - 0.02, -shell.half * 0.6, shell.low(0) + 0.06), 0.04, 0.04, 8, CHROME)


def wipers(m, x, z, half):
    if m.fine:
        for y in (0.45, -0.12):
            m.beamlike((x + 0.02, y * half, z + 0.02), (x - 0.13, (y - 0.5) * half, z + 0.10), 0.018, BLACK)


def sedan(fine, sign=False, color=None):
    m = Car(fine)
    top = smooth([(-2.35, 0.93), (-2.1, 0.99), (-1.4, 1.0), (-0.6, 0.955), (0.4, 0.92), (1.0, 0.90), (1.6, 0.83), (2.1, 0.735), (2.35, 0.66)])
    look = m.look = ((0, 0, 0), PAINT) if color is None else (color, COAT)
    s = Shell(m, 4.72, 0.915, top, 0.19, (1.42, -1.40), 0.335, color=look[0], paint=look[1])
    s.lid(-2.4, -1.0, 0.03, *look)
    s.lid(0.7, 2.4, 0.06, *look)
    cabin(m, s, (1.17, 0.36), (-1.72, -0.98), 1.445, (0.80, 0.60), [(0.04, "body"), (0.44, "glass"), (0.485, "post"), (0.80, "glass"), (1.0, "body")], body=look)
    wheels(m, s, (1.42, -1.40), 0.335, 0.225)
    fittings(m, s, (0.70, 0.99))
    wipers(m, 1.06, 0.93, 0.8)
    if fine:
        s.seams([(0.86, -0.16), (-0.17, -1.12)], (0.0, -0.98))
    if sign:
        m.slab((-0.1, 0, 1.53), (0.26, 0.62, 0.15), WHITE)
    return m


def hatch(fine):
    m = Car(fine)
    top = smooth([(-2.08, 1.02), (-1.7, 1.03), (-0.9, 0.99), (0.4, 0.94), (0.95, 0.92), (1.5, 0.86), (1.85, 0.76), (2.08, 0.68)])
    s = Shell(m, 4.16, 0.885, top, 0.19, (1.30, -1.28), 0.32, bow=(0.15, 0.09), back=(0.60, 0.92), upright=0.75)
    s.lid(-2.1, -1.4, 0.02)
    s.lid(0.7, 2.1, 0.06)
    cabin(m, s, (1.18, 0.42), (-1.93, -1.55), 1.50, (0.79, 0.60), [(0.04, "body"), (0.42, "glass"), (0.46, "post"), (0.76, "glass"), (1.0, "body")])
    wheels(m, s, (1.30, -1.28), 0.32, 0.215)
    fittings(m, s, (0.72, 1.01), (0.42, 0.78))
    wipers(m, 1.08, 0.95, 0.78)
    if fine:
        s.seams([(0.88, -0.14), (-0.15, -0.98)], (0.02, -0.84))
        m.slab((-1.66, 0, 1.48), (0.22, 1.0, 0.035), (0, 0, 0), PAINT)
    return m


def coupe(fine):
    m = Car(fine)
    top = smooth([(-2.2, 0.90), (-1.95, 0.97), (-1.35, 0.96), (-0.6, 0.88), (0.3, 0.84), (0.9, 0.83), (1.4, 0.80), (1.95, 0.67), (2.22, 0.56)])
    s = Shell(m, 4.44, 0.945, top, 0.14, (1.36, -1.30), 0.34, corner=0.36, bow=(0.20, 0.09), front=(0.60, 0.80), back=(0.62, 0.82), grille=0.7)
    s.lid(-2.3, -0.9, 0.02)
    s.lid(0.4, 2.3, 0.05)
    cabin(m, s, (0.92, 0.08), (-1.78, -0.72), 1.275, (0.78, 0.53), [(0.05, "body"), (0.60, "glass"), (0.64, "post"), (0.80, "glass"), (1.0, "body")], bow=(0.2, 0.08))
    wheels(m, s, (1.36, -1.30), 0.34, 0.25, 0.27)
    fittings(m, s, (0.52, 0.93), (0.36, 0.55))
    if fine:
        s.seams([(0.74, -0.62)], (-0.44,))
        m.slab((-2.02, 0, 1.03), (0.2, 1.42, 0.03), (0, 0, 0), PAINT)
        for y in (0.7, -0.7):
            m.box((-2.02, y, 0.99), (0.10, 0.04, 0.08), BLACK)
    return m


def electric(fine):
    m = Car(fine)
    top = smooth([(-2.38, 0.94), (-2.15, 1.02), (-1.5, 1.01), (-0.6, 0.95), (0.5, 0.92), (1.1, 0.90), (1.65, 0.83), (2.1, 0.73), (2.38, 0.62)])
    s = Shell(m, 4.76, 0.925, top, 0.16, (1.47, -1.42), 0.345, corner=0.36, bow=(0.18, 0.08), grille=0, front=(0.62, 0.80), back=(0.64, 0.80))
    s.lid(-2.45, -1.2, 0.02)
    s.lid(0.8, 2.45, 0.05)
    cabin(m, s, (1.38, 0.42), (-1.98, -0.82), 1.435, (0.80, 0.58), [(0.04, "body"), (0.44, "glass"), (0.475, "post"), (0.80, "glass"), (1.0, "body")], top=GLASS, crown=0.06, bow=(0.2, 0.07))
    wheels(m, s, (1.47, -1.42), 0.345, 0.245)
    fittings(m, s, (0.80, 1.0), (0.36, 0.66), False)
    if fine:
        s.seams([(0.98, -0.10), (-0.11, -1.10)], (0.06, -0.96))
    return m


def crossover(fine):
    m = Car(fine)
    top = smooth([(-2.32, 1.08), (-1.9, 1.13), (-0.9, 1.09), (0.4, 1.05), (1.0, 1.03), (1.6, 0.98), (2.05, 0.90), (2.32, 0.80)])
    s = Shell(m, 4.64, 0.93, top, 0.23, (1.40, -1.36), 0.36, skirt=PLAIN, bow=(0.14, 0.08), grille=0.7, back=(0.60, 0.90), arch=0.085, upright=0.75)
    s.lid(-2.4, -1.6, 0.02)
    s.lid(0.7, 2.4, 0.06)
    cabin(m, s, (1.14, 0.48), (-2.18, -1.72), 1.69, (0.82, 0.64), [(0.035, "body"), (0.38, "glass"), (0.415, "post"), (0.70, "glass"), (0.735, "post"), (0.90, "glass"), (1.0, "body")])
    wheels(m, s, (1.40, -1.36), 0.36, 0.235, 0.24)
    fittings(m, s, (0.74, 1.13), (0.48, 0.84))
    wipers(m, 1.04, 1.07, 0.8)
    if fine:
        s.seams([(0.90, -0.14), (-0.15, -1.02)], (0.02, -0.88))
        for y in (0.60, -0.60):
            m.beamlike((0.25, y, 1.72), (-1.5, y, 1.72), 0.035, BLACK)
            for x in (0.25, -0.6, -1.5):
                m.box((x, y, 1.69), (0.08, 0.035, 0.07), BLACK)
        m.slab((-1.84, 0, 1.665), (0.24, 1.08, 0.035), (0, 0, 0), PAINT)
    return m


def suv(fine):
    m = Car(fine)
    top = smooth([(-2.6, 1.20), (-2.2, 1.23), (-0.9, 1.21), (0.4, 1.19), (1.1, 1.17), (1.8, 1.14), (2.3, 1.08), (2.6, 0.98)])
    s = Shell(m, 5.2, 1.01, top, 0.27, (1.60, -1.42), 0.40, corner=0.24, bow=(0.10, 0.05), square=0.35, grille=0.8, front=(0.55, 0.84), back=(0.45, 0.92), arch=0.09, upright=0.75)
    s.lid(-2.7, -2.0, 0.01)
    s.lid(0.9, 2.7, 0.05)
    cabin(m, s, (1.22, 0.68), (-2.46, -2.27), 1.90, (0.90, 0.74), [(0.03, "body"), (0.32, "glass"), (0.35, "post"), (0.61, "glass"), (0.65, "post"), (0.93, "glass"), (1.0, "body")], bow=(0.12, 0.04))
    wheels(m, s, (1.60, -1.42), 0.40, 0.26, 0.27)
    fittings(m, s, (0.88, 1.31), (0.55, 0.95))
    wipers(m, 1.12, 1.22, 0.85)
    if fine:
        s.seams([(1.02, -0.06), (-0.07, -0.98)], (0.10, -0.84))
        for y in (0.70, -0.70):
            m.beamlike((0.45, y, 1.935), (-2.0, y, 1.935), 0.04, CHROME)
            for x in (0.45, -0.8, -2.0):
                m.box((x, y, 1.90), (0.08, 0.04, 0.07), BLACK)
        m.both(lambda q: m.box((0.1, q * 1.02, 0.36), (1.9, 0.12, 0.05), BLACK))
    return m


def pickup(fine):
    m = Car(fine)
    top = smooth([(-2.9, 1.27), (-2.4, 1.28), (-0.9, 1.26), (0.4, 1.22), (1.2, 1.20), (1.9, 1.17), (2.5, 1.11), (2.9, 1.02)])
    s = Shell(m, 5.8, 1.01, top, 0.32, (1.85, -1.75), 0.41, corner=0.20, bow=(0.10, 0.03), square=0.4, grille=0.9, front=(0.55, 0.84), back=(0.50, 0.90), arch=0.09)
    s.lid(1.1, 3.0, 0.05)
    cabin(m, s, (1.42, 0.86), (-0.98, -0.88), 1.90, (0.90, 0.74), [(0.04, "body"), (0.47, "glass"), (0.52, "post"), (0.90, "glass"), (1.0, "body")], bow=(0.12, 0.02))
    # The bed: rails, walls, floor.
    x0, x1, y0, z0 = -1.06, -2.72, 0.80, 0.80
    for q in (1, -1):
        m.quad((x0, q * 0.91, 1.265), (x1, q * 0.905, 1.275), (x1, q * y0, 1.275), (x0, q * y0, 1.265), BLACK)
        m.quad((x0, q * y0, 1.265), (x1, q * y0, 1.275), (x1, q * y0, z0), (x0, q * y0, z0), TRIM)
    m.quad((x0, y0, z0), (x0, -y0, z0), (x1, -y0, z0), (x1, y0, z0), TRIM)
    m.quad((x0, y0, 1.265), (x0, -y0, 1.265), (x0, -y0, z0), (x0, y0, z0), TRIM)
    m.quad((x1, y0, 1.275), (x1, -y0, 1.275), (x1, -y0, z0), (x1, y0, z0), TRIM)
    m.quad((x1, 0.90, 1.275), (x1, -0.90, 1.275), (-2.80, -0.88, 1.268), (-2.80, 0.88, 1.268), (0, 0, 0), PAINT)
    m.quad((x0, 0.91, 1.262), (x0, -0.91, 1.262), (-0.80, -0.91, 1.262), (-0.80, 0.91, 1.262), (0, 0, 0), PAINT)
    wheels(m, s, (1.85, -1.75), 0.41, 0.25, 0.28)
    fittings(m, s, (1.08, 1.36), (0.60, 0.70))
    wipers(m, 1.32, 1.25, 0.85)
    if fine:
        s.seams([(1.20, 0.12), (0.11, -0.86)], (0.28, -0.72))
        m.box((-2.88, 0, 0.62), (0.16, 1.8, 0.17), CHROME)
        m.both(lambda q: m.box((0.1, q * 1.02, 0.42), (2.1, 0.12, 0.05), BLACK))
        m.box((-2.93, 0, 1.10), (0.02, 0.30, 0.05), BLACK)
    return m


def minivan(fine):
    m = Car(fine)
    top = smooth([(-2.55, 1.08), (-2.1, 1.09), (-0.9, 1.05), (0.4, 1.01), (1.2, 1.0), (1.75, 0.95), (2.25, 0.84), (2.55, 0.73)])
    s = Shell(m, 5.1, 0.985, top, 0.20, (1.58, -1.45), 0.35, bow=(0.16, 0.07), back=(0.62, 0.92), upright=0.75)
    s.lid(-2.6, -2.0, 0.01)
    s.lid(1.0, 2.6, 0.06)
    cabin(m, s, (1.62, 0.82), (-2.39, -2.14), 1.76, (0.87, 0.69), [(0.03, "body"), (0.10, "glass"), (0.125, "body"), (0.38, "glass"), (0.41, "post"), (0.67, "glass"), (0.70, "post"), (0.93, "glass"), (1.0, "body")], bow=(0.18, 0.05))
    wheels(m, s, (1.58, -1.45), 0.35, 0.23)
    fittings(m, s, (1.02, 1.09), (0.44, 0.82))
    wipers(m, 1.5, 1.02, 0.85)
    if fine:
        s.seams([(1.08, 0.02), (0.01, -1.02)], (0.20, -0.14))
    return m


def van(fine):
    m = Car(fine)
    top = smooth([(-2.85, 1.35), (0.4, 1.33), (1.3, 1.30), (1.9, 1.22), (2.45, 1.08), (2.85, 0.90)])
    s = Shell(m, 5.7, 1.01, top, 0.26, (1.95, -1.70), 0.36, corner=0.18, bow=(0.16, 0.03), square=0.5, grille=0.8, front=(0.55, 0.86), back=(0.35, 0.92), skirt=PLAIN, arch=0.08, upright=0.75)
    s.lid(1.4, 3.0, 0.05)
    body = ((0, 0, 0), PAINT)
    cabin(m, s, (2.12, 1.28), (-2.74, -2.68), 2.52, (0.95, 0.86), [(0.03, "body"), (0.23, "glass"), (0.26, "body"), (1.0, "body")], body=body, glass=(0.05, 0.62), bow=(0.18, 0.02), crown=0.04, lean=1.8, rear=False)
    wheels(m, s, (1.95, -1.70), 0.36, 0.215, 0.24)
    fittings(m, s, (1.42, 1.50), (0.55, 0.85))
    wipers(m, 2.0, 1.27, 0.9)
    if fine:
        s.seams([(1.50, 0.52), (0.40, -0.92)], (0.66, 0.26))
        m.both(lambda q: m.box((-1.0, q * 0.925, 1.75), (3.0, 0.012, 0.02), BLACK))
        for y in (0.42, -0.42):
            m.quad((-2.752, y + 0.27, 1.72), (-2.752, y - 0.27, 1.72), (-2.722, y - 0.26, 2.2), (-2.722, y + 0.26, 2.2), (0, 0, 0), GLASS)
        m.box((-2.765, 0, 1.5), (0.02, 0.02, 1.7), BLACK)
        m.box((-2.90, 0, 0.42), (0.14, 1.9, 0.12), BLACK)
    return m


def moved(m, x):
    m.points = [(a + x, b, c) for a, b, c in m.points]
    return m


def merge(m, other):
    n = len(m.points)
    m.points += other.points
    m.colors += other.colors
    m.faces += [tuple(k + n for k in f) for f in other.faces]


def cargo_box(m, x0, x1, half, z0, z1, ribs, color=WHITE):
    """Body of a truck: walls with posts, rails, doors behind."""
    m.box(((x0 + x1) / 2, 0, (z0 + z1) / 2), (x0 - x1, 2 * half, z1 - z0), color, COAT)
    if not m.fine:
        return
    for s in (1, -1):
        for x in np.linspace(x0 - 0.05, x1 + 0.05, ribs):
            m.box((x, s * (half + 0.012), (z0 + z1) / 2), (0.05, 0.024, z1 - z0), (206, 207, 206), COAT)
        for z in (z0 + 0.06, z1 - 0.05):
            m.box(((x0 + x1) / 2, s * (half + 0.018), z), (x0 - x1 + 0.02, 0.036, 0.10), CHROME)
        for x in np.linspace(x0 - 0.6, x1 + 0.6, 6):
            m.box((x, s * (half + 0.04), z0 + 0.06), (0.26, 0.01, 0.05), (170, 24, 20))
        m.box((x1 - 0.015, s * half * 0.5, (z0 + z1) / 2), (0.03, half * 0.96, z1 - z0 - 0.16), (212, 213, 212), COAT)
        for y in (0.25, 0.75):
            m.tube((x1 - 0.05, s * half * y, z0 + 0.1), (x1 - 0.05, s * half * y, z1 - 0.1), 0.018, 0.018, 6, CHROME)
        m.box((x1 - 0.03, s * (half - 0.12), z0 - 0.08), (0.05, 0.22, 0.12), (0, 0, 0), TAIL)
    m.box((x1 - 0.05, 0, z0 - 0.45), (0.10, 2 * half * 0.9, 0.10), (150, 40, 34))


def box_truck(fine):
    m = Car(fine)
    c = Car(fine)
    c.look = (WHITE, COAT)
    top = smooth([(-1.3, 1.45), (0.2, 1.42), (0.7, 1.32), (1.0, 1.22), (1.3, 1.05)])
    s = Shell(c, 2.6, 1.05, top, 0.42, (0.30,), 0.42, corner=0.16, bow=(0.14, 0.02), square=0.5, grille=0.9, front=(0.45, 0.72), color=WHITE, paint=COAT, skirt=PLAIN, arch=0.10)
    s.lid(0.2, 1.4, 0.04, WHITE, COAT)
    cabin(c, s, (0.86, 0.30), (-1.22, -1.2), 2.30, (0.98, 0.86), [(0.06, "body"), (0.62, "glass"), (1.0, "body")], body=(WHITE, COAT), bow=(0.14, 0.02), rear=False)
    fittings(c, s, (0.36, 1.62), (0.62, 0.8), False)
    if fine:
        s.seams([(0.42 - 0.6, -0.95)], (-0.8,))
    merge(m, moved(c, 2.45))
    cargo_box(m, 1.12, -3.75, 1.22, 1.05, 3.25, 9)
    m.box((-1.1, 0, 0.86), (5.3, 0.9, 0.24), BLACK)
    for x in (2.75, -2.35):
        for s in (1, -1):
            m.disc(x, s * 1.05, 0.42, 0.26 if x > 0 else 0.52, 0.24, s)
    if fine:
        m.both(lambda q: m.box((-2.35, q * 0.98, 0.93), (1.05, 0.55, 0.03), BLACK))
        # Cooling unit on the front of the box.
        m.slab((1.40, 0, 2.86), (0.56, 1.7, 0.62), (206, 208, 208), COAT)
    return m


def bus(fine):
    m = Car(fine)
    white, band = (222, 222, 216), (196, 62, 30)
    s = Shell(m, 12.2, 1.29, lambda x: 1.22, 0.30, (3.55, -2.75), 0.49, corner=0.16, bow=(0.10, 0.04), square=0.75, grille=0, front=(0.34, 0.56), back=(0.55, 0.85), color=white, paint=COAT, arch=0.09, skirt=PLAIN)
    posts = []
    edge = [0.012, 0.085] + list(np.linspace(0.19, 0.92, 9))
    kinds = ["body", "glass"] + ["glass"] * 9
    for e, k in zip(edge, kinds):
        posts += [(e - 0.006 if posts else e, k), (e, "post")] if posts else [(e, k)]
    posts.append((1.0, "body"))
    cabin(m, s, (6.02, 5.9), (-6.0, -5.96), 3.12, (1.275, 1.24), posts, body=(white, COAT), glass=(0.04, 0.62), bow=(0.10, 0.03), crown=0.10, lean=2.5)
    wheels(m, s, (3.55, -2.75), 0.49, 0.29, 0.30, 0.03)
    for q in (1, -1):
        m.quad((5.6, q * 1.296, 0.98), (-5.8, q * 1.296, 0.98), (-5.8, q * 1.296, 1.17), (5.6, q * 1.296, 1.17), band, COAT)
    m.slab((-3.6, 0, 3.24), (2.6, 1.7, 0.28), white, COAT)
    m.slab((1.6, 0, 3.22), (1.7, 1.5, 0.22), white, COAT)
    if fine:
        # Sign for the destination, doors, mirrors, rack for bicycles.
        m.box((5.98, 0, 2.86), (0.06, 1.7, 0.24), BLACK)
        for k in range(9):
            m.box((6.015, 0.62 - 0.155 * k, 2.86), (0.01, 0.10, 0.13), AMBER)
        for x in (4.85, -0.4):
            for d in (0.32, -0.32):
                m.quad((x + d + 0.29, -1.30, 0.42), (x + d - 0.29, -1.30, 0.42), (x + d - 0.29, -1.292, 2.45), (x + d + 0.29, -1.292, 2.45), (0, 0, 0), GLASS)
            m.box((x, -1.30, 1.4), (0.03, 0.02, 2.0), BLACK)
        for q in (1, -1):
            m.beamlike((6.0, q * 1.1, 2.6), (6.35, q * 1.38, 2.45), 0.04, BLACK)
            m.box((6.36, q * 1.40, 2.2), (0.10, 0.20, 0.42), BLACK)
        m.beamlike((6.15, 0.8, 0.75), (6.15, -0.8, 0.75), 0.05, CHROME)
        m.beamlike((6.45, 0.8, 0.95), (6.45, -0.8, 0.95), 0.05, CHROME)
    return m


def semi(fine):
    """Tractor with a long hood and a trailer of sixteen meters."""
    m = Car(fine)
    c = Car(fine)
    top = smooth([(-1.9, 1.75), (-0.2, 1.72), (0.4, 1.66), (1.2, 1.56), (1.9, 1.38)])
    s = Shell(c, 3.8, 1.10, top, 0.48, (1.05,), 0.51, corner=0.22, bow=(0.12, 0.02), square=0.45, grille=1.0, front=(0.44, 0.66), arch=0.12)
    s.lid(-0.1, 2.0, 0.10)
    cabin(c, s, (0.12, -0.18), (-1.85, -1.85), 2.72, (0.98, 0.92), [(0.06, "body"), (0.40, "glass"), (1.0, "body")], bow=(0.12, 0.02), rear=False)
    # Roof that leads the wind over the trailer.
    c.add([(-0.45, 0.8, 2.70), (-0.45, -0.8, 2.70), (-1.85, -1.0, 2.70), (-1.85, 1.0, 2.70), (-1.70, 0.92, 3.75), (-1.70, -0.92, 3.75), (-1.86, -0.95, 3.75), (-1.86, 0.95, 3.75)], [(0, 1, 5), (0, 5, 4), (0, 4, 7), (0, 7, 3), (1, 2, 6), (1, 6, 5), (4, 5, 6), (4, 6, 7), (2, 3, 7), (2, 7, 6)], (0, 0, 0), PAINT)
    fittings(c, s, (0.05, 2.02), (0.72, 0.8), False)
    if fine:
        s.seams([(-0.12, -0.98)], (-0.82,), 0.5)
        c.box((1.94, 0, 0.62), (0.12, 2.1, 0.32), CHROME)
    merge(m, moved(c, 6.6))
    m.box((3.6, 0, 0.92), (4.6, 0.85, 0.22), BLACK)
    for q in (1, -1):
        m.tube((5.0, q * 0.92, 0.72), (3.75, q * 0.92, 0.72), 0.32, 0.32, 12 if fine else 6, CHROME)
        m.tube((4.55, q * 0.95, 1.0), (4.55, q * 0.95, 3.7), 0.075, 0.075, 8 if fine else 4, CHROME)
        for x in (3.05, 1.80, -6.35, -7.60):
            m.disc(x, q * 1.22, 0.51, 0.55, 0.29, q)
        m.disc(7.65, q * 1.08, 0.51, 0.28, 0.29, q)
        if fine:
            m.box((2.4, q * 0.95, 1.06), (2.5, 0.60, 0.03), BLACK)
            m.box((-0.6, q * 0.75, 0.70), (0.12, 0.12, 0.8), CHROME)
            m.box((-3.1, q * 1.22, 0.72), (5.0, 0.03, 0.62), (206, 207, 206), COAT)
            for x in (1.18, -8.25):
                m.box((x, q * 0.95, 0.42), (0.02, 0.6, 0.55), BLACK)
    cargo_box(m, 3.95 - 0.3, -8.45, 1.28, 1.18, 4.05, 16)
    m.box((-7.0, 0, 1.0), (2.6, 1.0, 0.3), BLACK)
    return m


KINDS = {
    "sedan": sedan, "hatch": hatch, "crossover": crossover, "suv": suv, "pickup": pickup, "minivan": minivan, "coupe": coupe, "electric": electric,
    "taxi": lambda fine: sedan(fine, True, (226, 158, 22)), "van": van, "truck": box_truck, "bus": bus, "semi": semi,
}
# Height of the body, and where the cabin begins and ends, for the simplest shape and for shadows.
PLAN = {
    "sedan": (0.96, -0.72, 0.48, -0.42, 0.15), "hatch": (0.99, -0.95, 0.54, -0.74, 0.20), "crossover": (1.08, -0.93, 0.47, -0.74, 0.20), "suv": (1.20, -0.95, 0.46, -0.88, 0.26),
    "pickup": (1.24, -0.34, 0.48, -0.30, 0.29), "minivan": (1.05, -0.96, 0.62, -0.85, 0.32), "coupe": (0.90, -0.79, 0.40, -0.32, 0.03), "electric": (0.98, -0.82, 0.56, -0.34, 0.17),
    "taxi": (0.96, -0.72, 0.48, -0.42, 0.15), "van": (1.32, -0.97, 0.72, -0.95, 0.44), "truck": (1.35, -0.99, 0.30, -0.99, 0.30), "bus": (1.22, -0.98, 0.98, -0.97, 0.96), "semi": (1.60, -0.99, 0.43, -0.99, 0.43),
}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    a = p.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    parts, more = [], []
    for name, build in KINDS.items():
        for fine in (True, False):
            m = build(fine)
            q = np.array(m.points)
            # The middle of the length is the middle of the car.
            shift = (q[:, 0].max() + q[:, 0].min()) / 2 if name in ("truck", "semi") else 0.0
            m.points = [(x - shift, y, z) for x, y, z in m.points]
            half = float(np.abs(q[:, 0] - shift).max())
            size = [half, {"bus": 1.29, "semi": 1.28, "truck": 1.22}.get(name) or float(np.quantile(np.abs(q[:, 1]), 0.9)), PLAN[name][0], float(np.quantile(q[:, 2], 0.999))]
            parts.append((name if fine else f"{name}-far", finish(m, 4.6, (), True)))
            more.append({"size": [round(v, 3) for v in size], "cabin": PLAN[name][1:]})
    pack(out, "cars.mesh", parts, more)


if __name__ == "__main__":
    main()
