"""A small kit for plain models: bodies from sections, wings from ribs, boxes and wheels."""

import math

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
