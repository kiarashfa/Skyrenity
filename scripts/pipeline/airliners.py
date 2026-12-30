"""
Airliners for the airports and the sky, built from the published measures of each type.

The skin is smooth and carries no windows, doors or colors: the shader draws those from the numbers that
go with each type (`shader_numbers`), so they stay sharp from near by. The last byte of a color says what a corner
belongs to, see plain.py; the values that only airliners have are below.
"""

import math

import numpy as np

from plain import BODY, DARK, ENGINE, METAL, TRIM, WHITE, WING, Model

# Fin, wheels with their legs and doors, blades of the fan.
FIN, GEAR, FAN = 5, 6, 7
LIP, INSIDE, BELLY, HOT = (206, 208, 210), (38, 40, 44), (176, 180, 184), (112, 104, 96)
AIRFOIL = [(0.0, 0.0), (0.03, 0.30), (0.12, 0.50), (0.38, 0.56), (0.70, 0.32), (1.0, 0.0)]
BELOW = [(0.0, 0.0), (0.03, -0.24), (0.15, -0.40), (0.42, -0.44), (0.72, -0.16), (1.0, 0.0)]


class Plane:
    """
    One type. Meters; `body` is half the width and half the height of the hull, `floor` the height of its
    middle above the ground, `wing` where the front of the wing meets the hull, as a share of the
    length from the nose.
    """

    def __init__(self, name, icao, place, often, length, span, body, floor, **more):
        self.name, self.icao, self.place, self.often = name, icao, place, often
        self.length, self.span, self.body, self.floor = length, span, body, floor
        self.nose_long, self.tail_long, self.droop = 1.55, 3.3, 0.20
        self.wing, self.root, self.tip, self.sweep = 0.335, 0.19, 0.045, 27.0
        self.dihedral, self.tips = 6.0, "blended"
        self.engines, self.fan, self.engine_long = (0.33,), 0.9, 2.5
        self.tail_engines, self.t_tail = False, False
        self.fin = (0.165, 0.055, 0.175)
        self.nose_wheel, self.main_wheels, self.wheel = 0.125, 0.52, 0.55
        self.bogies, self.legs = 1, 1
        self.rows = [(0.17, 0.80)]
        self.doors = (0.135, 0.80)
        self.exits, self.pitch, self.freight, self.hump = (), 0.53, False, None
        # Glass of the cockpit: foot, top and rear end in half heights of the hull; 0 three panes on a side,
        # 1 two, 2 two in a black mask.
        self.eyes = (0.35, 0.63, 1.75, 0)
        self.__dict__.update(more)

    # ---- The hull ----

    @property
    def nose(self):
        return self.length * 0.47

    @property
    def tail(self):
        return self.nose - self.length

    def section(self, x):
        """Middle height, half width and half height of the hull at a place along it."""
        w, h = self.body
        a = 2 * w * self.nose_long
        b = 2 * w * self.tail_long
        t = (self.nose - x) / a
        if t < 1:
            t = max(t, 0.0)
            wide = (1 - (1 - t) ** 2.3) ** 0.62
            high = (1 - (1 - t) ** 2.1) ** 0.60
            return self.floor - self.droop * h * 2 * (1 - t) ** 2.0, w * wide, h * high
        t = (x - self.tail) / b
        if t < 1:
            t = max(t, 0.0)
            s = 1 - t
            half = h * (1 - 0.90 * s**1.55)
            top = self.floor + h - 0.16 * h * s**2
            return top - half, w * (1 - 0.93 * s**1.75), half
        return self.floor, w, h

    def hull(self, m, sides=26):
        w = self.body[0]
        a, b = 2 * w * self.nose_long, 2 * w * self.tail_long
        xs = [self.nose - a * t for t in (0.0, 0.012, 0.045, 0.10, 0.18, 0.28, 0.40, 0.54, 0.70, 0.86, 1.0)]
        flat0, flat1 = xs[-1], self.tail + b
        xs += list(np.linspace(flat0, flat1, 5)[1:-1])
        xs += [self.tail + b * t for t in (1.0, 0.86, 0.72, 0.58, 0.44, 0.31, 0.19, 0.09, 0.0)]
        m.loft([(x, *self.section(x)) for x in xs], sides, WHITE, BODY)
        # Opening of the small turbine in the tail.
        z, wide, high = self.section(self.tail)
        m.loft([(self.tail + 0.02, z, wide * 0.8, high * 0.8), (self.tail - 0.35, z + 0.02, wide * 0.62, high * 0.62)], 10, HOT, 0)
        if self.hump:
            self.upper_deck(m)
        # Fairing where the wing goes through the hull.
        wx = self.nose - self.wing * self.length
        c = self.root * self.length
        h = self.body[1]
        wz = self.floor - 0.62 * h
        m.loft([(wx + c * 0.42, wz, w * 0.42, h * 0.16), (wx + c * 0.16, wz - 0.03 * h, w * 0.92, h * 0.38), (wx - c * 0.35, wz - 0.06 * h, w * 1.05, h * 0.47), (wx - c * 0.95, wz - 0.04 * h, w * 1.03, h * 0.45), (wx - c * 1.32, wz + 0.03 * h, w * 0.80, h * 0.33), (wx - c * 1.62, wz + 0.12 * h, w * 0.36, h * 0.14)], 18, BELLY, BODY, 2.5)

    def upper_deck(self, m):
        """The second deck of a jumbo, as far back as `hump` (share of the length)."""
        w, h = self.body
        n, z = self.nose, self.floor
        end = n - self.hump * self.length
        m.loft([(n - 1.0, z - 0.20 * h, 0.30 * w, 0.28 * h), (n - 2.6, z + 0.18 * h, 0.66 * w, 0.66 * h), (n - 4.6, z + 0.36 * h, 0.80 * w, 0.84 * h), (n - 7.2, z + 0.42 * h, 0.84 * w, 0.93 * h), (end + 7.5, z + 0.42 * h, 0.84 * w, 0.93 * h), (end + 4.0, z + 0.32 * h, 0.84 * w, 0.86 * h), (end, z + 0.16 * h, 0.84 * w, 0.90 * h), (end - 3.5, z, 0.84 * w, 0.93 * h)], 24, WHITE, BODY)

    # ---- Wings and tail ----

    def surface(self, m, ribs, color, paint, upright=False, both=True):
        """A wing from ribs (front x, way outward, height, depth, thickness); top and bottom have their own corners, so the edges stay sharp."""
        for side in (1, -1) if both else (1,):
            for shape in (AIRFOIL, BELOW):
                points, faces = [], []
                k = len(shape)
                for x, y, z, c, t in ribs:
                    for u, v in shape:
                        points.append((x - u * c, side * v * t, z) if upright else (x - u * c, side * y, z + v * t))
                for r in range(len(ribs) - 1):
                    for q in range(k - 1):
                        a = r * k + q
                        faces += [(a, a + 1, a + 1 + k), (a, a + 1 + k, a + k)]
                m.add(points, faces, color, paint)
            # The end of the last rib.
            x, y, z, c, t = ribs[-1]
            ring = AIRFOIL + BELOW[-2:0:-1]
            points = [(x - u * c, side * v * t, z) if upright else (x - u * c, side * y, z + v * t) for u, v in ring]
            m.add(points, [(0, q, q + 1) for q in range(1, len(ring) - 1)], color, paint)

    def wing_rib(self, share):
        """Front, way outward, height, depth and thickness of the wing at a share of its half span."""
        half = self.span / 2
        front = self.nose - self.wing * self.length
        lean = math.tan(math.radians(self.sweep))
        c0, c1 = self.root * self.length, self.tip * self.length
        kink, ck = 0.34, self.root * self.length * 0.60
        c = c0 + (ck - c0) * share / kink if share < kink else ck + (c1 - ck) * (share - kink) / (1 - kink)
        # Wings bend up a little more toward the tips.
        z = self.floor - 0.62 * self.body[1] + math.tan(math.radians(self.dihedral)) * half * share + 0.012 * half * share**2 * 2
        return front - lean * half * share, half * share, z, c, c * (0.135 - 0.045 * share)

    def wings(self, m):
        gray = (186, 190, 194)
        shares = {"raked": (0.0, 0.10, 0.34, 0.62, 0.88), "curled": (0.0, 0.10, 0.34, 0.62, 0.92)}.get(self.tips, (0.0, 0.10, 0.34, 0.66, 0.965))
        ribs = [self.wing_rib(s) for s in shares]
        self.surface(m, ribs, gray, WING)
        x, y, z, c, t = ribs[-1]
        half = self.span / 2
        if self.tips == "raked":
            rise = half * 0.018
            self.surface(m, [(x, y, z, c, t), (x - 1.0 * c, half * 0.955, z + rise, c * 0.62, t * 0.6), (x - 2.0 * c, half, z + rise * 2.2, c * 0.16, t * 0.2)], gray, WING)
        elif self.tips == "curled":
            self.surface(m, [(x, y, z, c, t), (x - 0.42 * c, half * 0.965, z + 0.55, c * 0.80, t * 0.8), (x - 0.98 * c, half * 0.99, z + 1.45, c * 0.52, t * 0.5), (x - 1.65 * c, half, z + 2.5, c * 0.20, t * 0.2)], WHITE, TRIM)
        elif self.tips in ("blended", "split"):
            high = self.span * 0.068
            self.surface(m, [(x, y, z, c, t), (x - 0.18 * c, half * 0.985, z + high * 0.12, c * 0.88, t * 0.8), (x - 0.55 * c, half * 0.997, z + high * 0.42, c * 0.66, t * 0.6), (x - 1.25 * c, half * 1.004, z + high, c * 0.28, t * 0.3)], WHITE, TRIM)
            if self.tips == "split":
                self.surface(m, [(x - 0.25 * c, half * 0.975, z, c * 0.62, t * 0.6), (x - 0.90 * c, half * 0.998, z - high * 0.42, c * 0.24, t * 0.3)], WHITE, TRIM)
        else:
            self.surface(m, [(x, y, z, c, t), (x - 0.10 * c, half, z + 0.02, c * 0.82, t * 0.5)], gray, WING)
        # Covers of the rails on which the flaps run.
        for s in (0.26, 0.46, 0.64) if self.body[0] < 2.3 else (0.22, 0.42, 0.56, 0.70):
            x, y, z, c, t = self.wing_rib(s)
            for side in (1, -1):
                at = len(m.points)
                size = 0.055 * c + 0.08
                m.loft([(x - 0.62 * c, z - 0.32 * t, 0.02, 0.02), (x - 0.76 * c, z - 0.42 * t, size * 0.55, size), (x - 1.0 * c, z - 0.36 * t, size * 0.5, size * 0.9), (x - 1.16 * c, z - 0.22 * t, 0.02, 0.03)], 6, gray, WING)
                m.points[at:] = [(a, b + side * y, h) for a, b, h in m.points[at:]]

    def tail_group(self, m):
        w, h = self.body
        c0, c1, high = (v * self.length for v in self.fin)
        z, _, half = self.section(self.tail + c0 * 0.8)
        foot = z + half * 0.72
        back = self.tail + 0.030 * self.length
        lean = c0 - c1 + 0.028 * self.length
        front = back + c0
        top = z + half + high
        thick = 0.10 * c0
        self.fin_box = (back - 0.030 * self.length, front, foot, top)
        self.surface(m, [(front, 0, foot, c0, thick), (front - lean * 0.5, 0, (foot + top) / 2, (c0 + c1) / 2, thick * 0.72), (front - lean, 0, top, c1, thick * 0.42)], WHITE, FIN, upright=True, both=True)
        # The long root in front of the fin.
        z1, _, half1 = self.section(front + c0 * 0.42)
        m.add([(front + c0 * 0.42, 0, z1 + half1 * 0.985), (front - lean * 0.20, 0.05, foot + (top - foot) * 0.21), (front - c0 * 0.20, 0.10, foot), (front - lean * 0.20, -0.05, foot + (top - foot) * 0.21), (front - c0 * 0.20, -0.10, foot)], [(0, 1, 2), (0, 4, 3)], WHITE, FIN)
        reach = self.span * (0.185 if not self.t_tail else 0.17)
        if self.t_tail:
            a, z = front - lean + 0.10 * c1, top - 0.02
            self.tail_box = [a + 0.3, c1 * 1.15, a - reach * 0.55, c1 * 0.55, reach, z]
            self.surface(m, [(a + 0.3, 0, z, c1 * 1.15, 0.12 * c1), (a - reach * 0.55, reach, z + 0.02 * reach, c1 * 0.55, 0.05 * c1)], WHITE, WING)
            m.loft([(a + 0.75, z, 0.04, 0.04), (a + 0.2, z, 0.17, 0.17), (a - c1 * 1.1, z, 0.15, 0.13), (a - c1 * 1.5, z, 0.03, 0.03)], 8, WHITE, FIN)
        else:
            a = self.tail + 0.125 * self.length
            z, wide, half = self.section(a - 0.03 * self.length)
            deep = 0.098 * self.length
            self.tail_box = [a, deep, a - reach * 0.66, deep * 0.38, reach, z + half * 0.25]
            self.surface(m, [(a, wide * 0.4, z + half * 0.25, deep, 0.10 * deep), (a - reach * 0.66, reach, z + half * 0.25 + reach * 0.105, deep * 0.38, 0.035 * deep)], (192, 196, 200), WING)

    # ---- Engines and wheels ----

    def engine(self, m, ex, ey, ez, r):
        """A turbofan; ex is the front of its inlet."""
        at, long_ = len(m.points), self.engine_long * r
        self.tube(m, [(ex, ez, r * 0.86), (ex - 0.05 * r, ez, r * 0.95), (ex - 0.22 * r, ez, r * 1.03)], 20, LIP)
        self.tube(m, [(ex - 0.22 * r, ez, r * 1.03), (ex - 0.62 * r, ez - 0.01 * r, r * 1.10), (ex - 0.55 * long_, ez, r * 1.10), (ex - 0.80 * long_, ez + 0.02 * r, r * 0.98), (ex - long_, ez + 0.03 * r, r * 0.83)], 20, WHITE, ENGINE)
        self.tube(m, [(ex, ez, r * 0.86), (ex - 0.10 * r, ez, r * 0.80), (ex - 0.55 * r, ez, r * 0.83)], 20, INSIDE)
        # The fan with its nose cone.
        x = ex - 0.50 * r
        blades = 18
        points, faces = [(x, 0, ez)], []
        for k in range(blades):
            for turn, back in ((0.0, 0.0), (0.72, 0.13)):
                a = 2 * math.pi * (k + turn) / blades
                points.append((x - back * r, 0.83 * r * math.cos(a), ez + 0.83 * r * math.sin(a)))
            faces.append((0, 2 * k + 1, 2 * k + 2))
        m.add(points, faces, (96, 99, 104), FAN)
        m.add([(x - 0.16 * r, 0.83 * r * math.cos(a), ez + 0.83 * r * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 13)[:-1]], [(0, k, k + 1) for k in range(1, 11)], (22, 23, 25), 0)
        m.loft([(x + 0.30 * r, ez, 0.01, 0.01), (x + 0.16 * r, ez, 0.12 * r, 0.12 * r), (x - 0.05 * r, ez, 0.24 * r, 0.24 * r)], 10, (58, 60, 64), 0)
        # Hot part and its cone.
        self.tube(m, [(ex - 0.96 * long_, ez + 0.03 * r, r * 0.80), (ex - 0.80 * long_, ez + 0.03 * r, r * 0.76)], 16, INSIDE)
        self.tube(m, [(ex - 0.84 * long_, ez + 0.03 * r, r * 0.62), (ex - 1.10 * long_, ez + 0.04 * r, r * 0.50), (ex - 1.24 * long_, ez + 0.05 * r, r * 0.38)], 14, HOT)
        m.loft([(ex - 1.18 * long_, ez + 0.05 * r, r * 0.30, r * 0.30), (ex - 1.44 * long_, ez + 0.05 * r, r * 0.04, r * 0.04)], 10, DARK, 0)
        m.points[at:] = [(a, b + ey, c) for a, b, c in m.points[at:]]

    def tube(self, m, rings, sides, color, paint=0):
        """A pipe without ends."""
        points = [(x, r * math.cos(2 * math.pi * k / sides), z + r * math.sin(2 * math.pi * k / sides)) for x, z, r in rings for k in range(sides)]
        faces = []
        for q in range(len(rings) - 1):
            for k in range(sides):
                a, b = q * sides + k, q * sides + (k + 1) % sides
                faces += [(a, b, b + sides), (a, b + sides, a + sides)]
        m.add(points, faces, color, paint)

    def power(self, m):
        w, h = self.body
        r = self.fan
        for share in self.engines:
            for side in (1, -1):
                if self.tail_engines:
                    x, y, z = self.tail + 0.265 * self.length, side * (w + r * 1.20), self.floor + 0.42 * h
                    self.engine(m, x, y, z, r)
                    long_ = self.engine_long * r
                    m.loft([(x - 0.35 * long_, z, 0.02, 0.05), (x - 0.42 * long_, z, 0.7 * r, 0.15 * r), (x - 0.85 * long_, z, 0.7 * r, 0.12 * r), (x - 0.98 * long_, z, 0.02, 0.03)], 8, WHITE, BODY)
                    m.points[-32:] = [(a, b + side * (w + 0.10 * r), c) for a, b, c in m.points[-32:]]
                    continue
                x, y, z, c, t = self.wing_rib(share)
                ex = x + self.engine_long * r * 0.80
                ez = max(z - 0.30 * t - r * 1.06, r * 1.10 + 0.42)
                self.engine(m, ex, side * y, ez, r)
                # The arm that holds it.
                wide = 0.13 * r
                top0, top1 = z + 0.10 * t, z - 0.20 * t
                for s in (1, -1):
                    m.add([(ex - 0.55 * r, side * y + s * 0.02, ez + 1.08 * r), (x - 0.02 * c, side * y + s * wide, top0), (x - 0.62 * c, side * y + s * 0.03, top1 - 0.25 * t), (ex - self.engine_long * r * 1.12, side * y + s * wide * 0.6, ez + 0.44 * r), (ex - self.engine_long * r * 0.72, side * y + s * wide, ez + 0.90 * r)], [(0, 1, 4), (1, 3, 4), (1, 2, 3)], WHITE, ENGINE)

    def wheels(self, m):
        w, h = self.body
        r = self.wheel
        nose = self.nose - self.nose_wheel * self.length
        main = self.nose - self.main_wheels * self.length
        self.nose_at = nose

        def leg(x, y, wheels, top, r, thick):
            for dx, dy in wheels:
                self.tire(m, x + dx, y + dy, r)
            axle = max(abs(dy) for _, dy in wheels)
            for dx in sorted({dx for dx, _ in wheels}):
                m.box((x + dx, y, r), (0.16 * r, 2 * axle, 0.16 * r), METAL, GEAR)
            if len(wheels) > 2:
                far = max(dx for dx, _ in wheels)
                m.box((x, y, r), (2 * far, 0.24 * r, 0.24 * r), METAL, GEAR)
            m.box((x, y, (r + top) / 2), (thick, thick, top - r), METAL, GEAR)

        small = r * 0.72
        z, _, half = self.section(nose)
        leg(nose, 0, [(0, 0.30 * w * 0.45), (0, -0.30 * w * 0.45)], z - half * 0.9, small, 0.14 * w * 0.6)
        for s in (1, -1):
            m.box((nose + small * 0.9, s * 0.24 * w, z - half - small * 0.18), (small * 2.6, 0.04, small * 1.1), WHITE, GEAR)
        track = 1.55 * w if w > 2.4 else 1.52 * w
        gap = r * 0.62
        axles = {1: (0.0,), 2: (r * 1.16, -r * 1.16), 3: (r * 2.3, 0.0, -r * 2.3)}[self.bogies]
        spots = [(main, s * track) for s in (1, -1)]
        if self.legs == 2:
            spots += [(main - r * 4.4, s * 0.62 * w) for s in (1, -1)]
        if self.legs == 1.5:
            spots += [(main - r * 1.2, 0.0)]
        for x, y in spots:
            leg(x, y, [(dx, dy) for dx in axles for dy in (gap, -gap)], self.floor - 0.62 * h, r, 0.32 * r + 0.06)
            if y:
                m.box((x, y + math.copysign(gap * 1.75, y), self.floor - 0.62 * h - r * 0.9), (r * 1.5, 0.05, r * 1.7), WHITE, GEAR)

    def tire(self, m, x, y, r):
        n, wide = 11, 0.40 * r
        points, faces = [], []
        for s, q in ((-1, 0.55), (-0.9, 0.93), (-0.45, 1.0), (0.45, 1.0), (0.9, 0.93), (1, 0.55)):
            points += [(x + q * r * math.cos(2 * math.pi * k / n), y + s * wide, r + q * r * math.sin(2 * math.pi * k / n)) for k in range(n)]
        for ring in range(5):
            for k in range(n):
                a, b = ring * n + k, ring * n + (k + 1) % n
                faces += [(a, b, b + n), (a, b + n, a + n)]
        m.add(points, faces, (26, 26, 27), GEAR)
        for s in (-1, 1):
            hub = [(x + 0.56 * r * math.cos(2 * math.pi * k / 6), y + s * wide * 0.92, r + 0.56 * r * math.sin(2 * math.pi * k / 6)) for k in range(6)]
            m.add(hub, [(0, k, k + 1) for k in range(1, 5)], (168, 170, 172), GEAR)

    def small_parts(self, m):
        """Aerials and the red lamps on the back and the belly."""
        for t, up in ((0.27, True), (0.50, True), (0.40, False)):
            x = self.nose - t * self.length
            if self.hump and up and t < self.hump + 0.03:
                continue
            z, _, half = self.section(x)
            s = 1 if up else -1
            m.add([(x, 0, z + s * half * 0.99), (x - 0.42, 0, z + s * half * 0.99), (x - 0.46, 0, z + s * (half + 0.36)), (x - 0.30, 0, z + s * (half + 0.36))], [(0, 1, 2), (0, 2, 3)], (214, 216, 216))

    def tail_engine(self, m):
        """The third engine of the old wide-bodies, in the root of the fin."""
        r = self.fan * 0.98
        x, z = self.tail + 0.150 * self.length, self.floor + self.body[1] * 1.0 + r * 1.35
        self.tube(m, [(x + 0.3, z, r * 0.92), (x, z, r * 1.05), (x - 0.055 * self.length, z + 0.1, r * 1.05), (x - 0.125 * self.length, z + 0.15, r * 0.74)], 18, WHITE, FIN)
        self.tube(m, [(x + 0.3, z, r * 0.92), (x + 0.1, z, r * 0.84), (x - 1.6, z, r * 0.80)], 18, INSIDE)
        m.loft([(x - 0.118 * self.length, z + 0.15, r * 0.62, r * 0.62), (x - 0.145 * self.length, z + 0.15, r * 0.30, r * 0.30)], 12, HOT, 0)
        m.box((x - 0.050 * self.length, 0, z - r * 1.35), (0.098 * self.length, 0.46, r * 1.1), WHITE, FIN)

    def build(self):
        m = Model()
        self.hull(m)
        self.wings(m)
        self.tail_group(m)
        self.power(m)
        if self.name == "md11":
            self.tail_engine(m)
        self.wheels(m)
        self.small_parts(m)
        return m

    def outline(self):
        """The aircraft from above for its shadow: hull (nose, tail, half width, height), wing and tailplane
        (front and depth at the root, front and depth at the tip, half span, height)."""
        (x0, _, z0, c0, _), (x1, _, z1, c1, _) = self.wing_rib(0.0), self.wing_rib(0.97)
        return {"hull": [self.nose, self.tail, self.body[0], self.floor], "wing": [x0, c0, x1, c1, self.span / 2, (z0 + z1) / 2], "tail": self.tail_box}

    def shader_numbers(self):
        """What the shader needs to draw windows, doors and the glass of the cockpit, m from the middle of the wing."""
        x = lambda t: round(self.nose - t * self.length, 2)
        rows = [] if self.freight else [[x(a), x(b)] for a, b in self.rows]
        return {
            "nose": round(self.nose, 2),
            "rows": rows,
            "pitch": self.pitch,
            "doors": [x(d) for d in self.doors],
            "exits": [x(d) for d in self.exits],
            "freight": x(0.235) if self.freight else None,
            "eyes": list(self.eyes),
        }


AIRLINERS = [
    Plane("b738", "B738", "jet", 40, 39.5, 35.8, (1.88, 2.0), 3.25, nose_long=1.45, droop=0.17, wing=0.325, fan=0.86, engine_long=2.55, tips="split", fin=(0.150, 0.045, 0.175), main_wheels=0.495, nose_wheel=0.10, exits=(0.455, 0.480), doors=(0.115, 0.795), rows=[(0.145, 0.775)], wheel=0.55),
    Plane("a320", "A320", "jet", 40, 37.6, 35.8, (1.98, 2.07), 3.55, nose_long=1.30, droop=0.13, wing=0.325, fan=0.98, engine_long=2.35, tips="blended", fin=(0.160, 0.055, 0.160), main_wheels=0.485, nose_wheel=0.135, exits=(0.432, 0.460), doors=(0.133, 0.795), rows=[(0.165, 0.775)], wheel=0.58, eyes=(0.34, 0.63, 1.85, 0)),
    Plane("a321", "A321", "jet", 24, 44.5, 35.8, (1.98, 2.07), 3.55, nose_long=1.30, droop=0.13, wing=0.345, root=0.162, tip=0.038, fan=0.98, engine_long=2.35, tips="blended", fin=(0.137, 0.046, 0.136), main_wheels=0.495, nose_wheel=0.114, exits=(), doors=(0.113, 0.350, 0.585, 0.825), rows=[(0.140, 0.805)], wheel=0.60, eyes=(0.34, 0.63, 1.85, 0)),
    Plane("e175", "E75L", "jet", 30, 31.7, 28.65, (1.50, 1.68), 2.75, nose_long=1.75, droop=0.17, wing=0.350, root=0.180, fan=0.70, engine_long=2.6, tips="blended", fin=(0.175, 0.060, 0.175), main_wheels=0.505, nose_wheel=0.115, doors=(0.130, 0.785), rows=[(0.160, 0.765)], wheel=0.46, eyes=(0.32, 0.64, 1.80, 1)),
    Plane("crj9", "CRJ9", "jet", 18, 36.4, 24.9, (1.345, 1.345), 2.25, nose_long=1.75, droop=0.20, wing=0.445, root=0.155, tip=0.036, fan=0.66, engine_long=3.0, tips="blended", tail_engines=True, t_tail=True, fin=(0.128, 0.078, 0.125), main_wheels=0.590, nose_wheel=0.080, exits=(0.480,), doors=(0.105,), rows=[(0.135, 0.720)], pitch=0.79, wheel=0.44, eyes=(0.33, 0.66, 1.95, 1)),
    Plane("b763", "B763", "heavy", 22, 54.9, 47.6, (2.51, 2.70), 4.75, nose_long=1.30, droop=0.15, wing=0.330, root=0.180, sweep=33, fan=1.30, engine_long=2.6, tips="none", fin=(0.155, 0.055, 0.165), main_wheels=0.515, nose_wheel=0.095, bogies=2, doors=(0.095, 0.800), exits=(0.435,), rows=[(0.120, 0.780)], wheel=0.58),
    Plane("b789", "B789", "heavy", 34, 62.8, 60.1, (2.88, 2.97), 5.35, nose_long=1.45, droop=0.17, wing=0.330, root=0.185, sweep=34, dihedral=7.0, fan=1.62, engine_long=2.45, tips="raked", fin=(0.140, 0.050, 0.155), main_wheels=0.515, nose_wheel=0.095, bogies=2, doors=(0.092, 0.285, 0.545, 0.800), rows=[(0.112, 0.775)], pitch=0.61, wheel=0.66, eyes=(0.38, 0.66, 1.70, 1)),
    Plane("b77w", "B77W", "heavy", 28, 73.9, 64.8, (3.10, 3.10), 5.75, nose_long=1.30, droop=0.16, wing=0.340, root=0.178, tip=0.036, sweep=33, fan=1.86, engine_long=2.35, tips="raked", fin=(0.133, 0.050, 0.142), main_wheels=0.525, nose_wheel=0.080, bogies=3, doors=(0.075, 0.235, 0.420, 0.605, 0.825), rows=[(0.092, 0.805)], wheel=0.66),
    Plane("a359", "A359", "heavy", 26, 66.8, 64.75, (2.98, 3.05), 5.45, nose_long=1.25, droop=0.12, wing=0.330, root=0.182, tip=0.036, sweep=34, dihedral=6.5, fan=1.66, engine_long=2.45, tips="curled", fin=(0.140, 0.052, 0.150), main_wheels=0.520, nose_wheel=0.080, bogies=2, doors=(0.090, 0.290, 0.555, 0.805), rows=[(0.110, 0.780)], wheel=0.70, eyes=(0.36, 0.64, 1.70, 2)),
    Plane("b748", "B748", "heavy", 14, 76.3, 68.4, (3.25, 3.35), 5.90, nose_long=1.25, droop=0.18, wing=0.315, root=0.190, tip=0.036, sweep=39, fan=1.50, engine_long=2.5, tips="raked", engines=(0.36, 0.62), fin=(0.150, 0.052, 0.145), main_wheels=0.500, nose_wheel=0.105, bogies=2, legs=2, freight=True, doors=(0.085, 0.830), hump=0.30, wheel=0.62, eyes=(0.86, 1.13, 2.30, 0)),
    Plane("md11", "MD11", "heavy", 12, 58.6, 51.7, (3.01, 3.01), 5.55, nose_long=1.35, droop=0.17, wing=0.350, root=0.185, sweep=36, fan=1.42, engine_long=2.4, tips="blended", engines=(0.32,), fin=(0.140, 0.055, 0.175), main_wheels=0.560, nose_wheel=0.120, bogies=2, legs=1.5, freight=True, doors=(0.110,), wheel=0.62),
]
