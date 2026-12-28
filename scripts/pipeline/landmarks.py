"""
Builds the landmarks of the San Francisco Bay from their published dimensions.

    python landmarks.py --pack <folder of a finished pack> --raw <folder>

Everything is made of boxes, tubes and beams, in meters: x to the right, y ahead, z up, turned into
place at the end. Mesh file: "SKL2", then for each landmark (index.json says where it begins) places
as three 32 bit numbers (east, up, south from its origin), four bytes a corner (color in sRGB; the last
one is 0 for plain surfaces, or the height of a floor in 0.05 m where windows run around in bands), and
32 bit numbers for the triangles.
"""

import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np

import city
from tilemath import HALF

ORANGE = (196, 88, 60)
STEEL = (128, 132, 136)
SILVER = (150, 156, 160)
WHITE = (226, 226, 222)
CONCRETE = (168, 162, 150)
CREAM = (222, 212, 188)
QUARTZ = (232, 229, 218)
RED = (186, 46, 36)


class Shape:
    """Collects corners and triangles."""

    def __init__(self):
        self.points, self.colors, self.faces, self.thin = [], [], [], []

    def add(self, points, faces, color, floor=0.0, thin=False):
        n = len(self.points)
        self.points += [tuple(map(float, p)) for p in points]
        self.colors += [(*color, round(floor / 0.05))] * len(points)
        self.faces += [(a + n, b + n, c + n) for a, b, c in faces]
        self.thin += [thin] * len(faces)

    def rings(self, rings, color, floor=0.0, closed=True):
        """Joins rings of corners, one above the other, counterclockwise seen from above."""
        m = len(rings[0])
        faces = []
        for r in range(len(rings) - 1):
            for k in range(m):
                a, b = r * m + k, r * m + (k + 1) % m
                faces += [(a, b, b + m), (a, b + m, a + m)]
        if closed:
            top = (len(rings) - 1) * m
            faces += [(top, top + k, top + k + 1) for k in range(1, m - 1)]
        self.add([p for r in rings for p in r], faces, color, floor)

    def block(self, x, y, wide, deep, z0, z1, color, top=None, floor=0.0):
        """A box around (x, y); `top` gives another width and depth at the top."""
        def ring(w, d, z):
            return [(x - w / 2, y - d / 2, z), (x + w / 2, y - d / 2, z), (x + w / 2, y + d / 2, z), (x - w / 2, y + d / 2, z)]

        self.rings([ring(wide, deep, z0), ring(*(top or (wide, deep)), z1)], color, floor)

    def tube(self, x, y, profile, sides, color, floor=0.0, turn=0.0):
        """Round things: (height, radius) from the bottom up."""
        angles = turn + 2 * np.pi * np.arange(sides) / sides
        self.rings([[(x + r * math.cos(a), y + r * math.sin(a), z) for a in angles] for z, r in profile], color, floor)

    def beam(self, a, b, wide, high, color):
        """A straight piece from a to b with a rectangular section."""
        a, b = np.array(a, float), np.array(b, float)
        d = b - a
        d /= np.linalg.norm(d)
        side = np.cross(d, (0, 0, 1)) if abs(d[2]) < 0.99 else np.array([1.0, 0, 0])
        side /= np.linalg.norm(side)
        up = np.cross(side, d)
        s, u = side * wide / 2, up * high / 2
        points = [p + o for p in (a, b) for o in (-s - u, s - u, s + u, -s + u)]
        faces = []
        for k in range(4):
            q, r = k, (k + 1) % 4
            faces += [(q, q + 4, r + 4), (q, r + 4, r)]
        self.add(points, faces, color, thin=min(wide, high) < 0.6)

    def line(self, points, wide, color):
        for a, b in zip(points, points[1:]):
            if math.dist(a, b) > 1e-6:
                self.beam(a, b, wide, wide, color)


def hang(a, b, low, n):
    """Points of a cable between (way, height) a and b with its lowest point at height `low`."""
    (s0, z0), (s1, z1) = a, b
    # A parabola through both ends that touches `low`.
    p, q = math.sqrt(max(0, z0 - low)), math.sqrt(max(0, z1 - low))
    middle = s0 + (s1 - s0) * (p / (p + q) if p + q else 0.5)
    k = (z0 - low) / (middle - s0) ** 2 if middle > s0 else (z1 - low) / (s1 - middle) ** 2
    s = np.linspace(s0, s1, n + 1)
    return s, low + k * (s - middle) ** 2


def truss(shape, s0, s1, across, top, deep, step, color, wide=0.7):
    """Stiffening trusses on both sides of a deck; `top` gives its height along the way."""
    n = round((s1 - s0) / step)
    s = np.linspace(s0, s1, n + 1)
    for x in (-across, across):
        high = [(x, v, top(v)) for v in s]
        low = [(x, v, top(v) - deep) for v in s]
        shape.line(high[::4] + [high[-1]], wide, color)
        shape.line(low[::4] + [low[-1]], wide, color)
        for k in range(n):
            a, b = (low[k], high[k + 1]) if k % 2 else (high[k], low[k + 1])
            shape.beam(a, b, wide * 0.6, wide * 0.6, color)


def golden_gate(length):
    """Origin at the southern tower on the water, ahead is north."""
    s = Shape()
    deck = lambda y: 72 + 4 * (1 - ((y - length / 2) / (length / 2)) ** 2) if 0 <= y <= length else 72 - 10 * min(1, (-y if y < 0 else y - length) / 343)
    top, across = 225.0, 13.7
    for y in (0, length):
        # Legs that get slimmer in steps, with struts between them.
        for z0, z1, deep, wide in ((13, 74, 15.5, 9.6), (74, 121, 13.0, 8.4), (121, 161, 11.0, 7.5), (161, 195, 9.2, 6.8), (195, 223, 7.6, 6.0)):
            for x in (-across, across):
                s.block(x, y, wide, deep, z0, z1, ORANGE)
                # Fluted corners.
                s.block(x, y, wide * 0.55, deep + 1.0, z0, z1 - 1.5, ORANGE)
        for z0, z1, deep in ((62, 71, 9), (112, 121, 8), (152, 161, 7), (187, 195, 6), (214, 223, 5.5)):
            s.block(0, y, 2 * across - 6, deep, z0, z1, ORANGE)
        for z0, z1 in ((14, 38), (38, 62)):
            for d in (-4.5, 4.5):
                s.beam((-across + 3, y + d, z0), (across - 3, y + d, z1), 1.6, 2.2, ORANGE)
                s.beam((across - 3, y + d, z0), (-across + 3, y + d, z1), 1.6, 2.2, ORANGE)
        for x in (-across, across):
            s.block(x, y, 3.2, 5.0, 223, 227.4, ORANGE)
        s.block(0, y, 48, 27, -20, 13, CONCRETE)
    # The southern tower stands in a basin.
    s.tube(0, 0, [(-20, 40), (4.5, 40)], 28, CONCRETE)
    for x in (-across, across):
        for a, b, low, n in (((0, top), (length, top), deck(length / 2) + 3.2, 42), ((-343, 71), (0, top), 69, 14), ((length, top), (length + 343, 71), 69, 14)):
            way, z = hang(a, b, low, n)
            s.line([(x, v, h) for v, h in zip(way, z)], 1.0, ORANGE)
            for v in np.arange(a[0] + 15.2, b[0] - 1, 15.24):
                h = float(np.interp(v, way, z))
                if h > deck(v) + 1.5:
                    s.beam((x, v, deck(v)), (x, v, h), 0.28, 0.28, ORANGE)
        for v0, v1 in ((-343, -440), (length + 343, length + 430)):
            s.beam((x, v0, 71), (x, v1, 48), 1.0, 1.0, ORANGE)
    truss(s, -343, length + 343, across, lambda y: deck(y) - 0.4, 7.6, 7.62, ORANGE)
    # The four pairs of pylons, and the blocks between and behind them that hold the cables.
    for y, x, z in ((-343, across + 3, 84), (-455, across + 3, 74), (length + 345, across + 3, 84), (length + 445, 21.5, 74)):
        for side in (-x, x):
            s.block(side, y, 7, 11, 0, z, CONCRETE)
    s.block(-1, -510, 40, 100, 0, deck(-510) - 1.6, CONCRETE)
    s.block(0, length + 396, 48, 90, 0, deck(length + 396) - 1.6, CONCRETE)
    # The arch over the old fort.
    for x in (-across, across):
        a = np.linspace(-1, 1, 15)
        s.line([(x, -394.5 + 48 * v, 14 + 42 * (1 - v * v)) for v in a], 2.0, ORANGE)
        for v in a[1:-1]:
            s.beam((x, -394.5 + 48 * v, 14 + 42 * (1 - v * v)), (x, -394.5 + 48 * v, 60), 0.7, 0.7, ORANGE)
    truss(s, -446, -343, across, lambda y: 62.0, 6, 7.6, ORANGE)
    return s


def zampa_bridge(length):
    """The western bridge over the Carquinez Strait. Origin at the southern tower on the water, ahead is north."""
    s = Shape()
    ends = (-147, length + 181)
    deck = lambda y: float(np.interp(y, [ends[0], -90, 90, 274, 454, 638, 818, ends[1]], [51, 52, 52, 55, 55, 57, 57, 60.5]))
    foot, top = 17.3, 14.6
    for y in (0, length):
        for side in (-1, 1):
            s.beam((side * foot, y, 2), (side * top, y, 124), 4.4, 7.5, CONCRETE)
            s.block(side * top, y, 3.4, 5.4, 124, 126, CONCRETE)
        for z, high in ((deck(y) - 5.5, 5.5), (116, 6.5)):
            s.beam((-foot + 1, y, z), (foot - 1, y, z), 5.0, high, CONCRETE)
        s.block(0, y, 46, 19, -20, 4, CONCRETE)
    for x in (-top, top):
        stops = [(ends[0], deck(ends[0]) + 1), (0, 126), (length, 126), (ends[1], deck(ends[1]) + 1)]
        for a, b in zip(stops, stops[1:]):
            main = a[1] == b[1]
            way, z = hang(a, b, deck((a[0] + b[0]) / 2) + 5 if main else min(a[1], b[1]) - 1, 32 if main else 9)
            s.line([(x, v, h) for v, h in zip(way, z)], 0.7, WHITE)
            for v in np.arange(a[0] + 12.4, b[0] - 5, 12.4):
                h = float(np.interp(v, way, z))
                if h > deck(v) + 1:
                    s.beam((x, v, deck(v) - 1), (x, v, h), 0.22, 0.22, WHITE)
    for x, y, z in ((0, ends[0], deck(ends[0]) - 2), (0, ends[1], deck(ends[1]) - 2)):
        s.block(x, y, 34, 16, 0, z, CONCRETE)
    # The deck is one closed box of steel.
    way = np.linspace(*ends, 45)
    for a, b in zip(way, way[1:]):
        s.beam((0, a, deck(a) - 2.6), (0, b, deck(b) - 2.6), 29.0, 3.0, SILVER)
    return s


def bay_bridge(towers, anchor, length):
    """The two suspension bridges in the west. Origin in San Francisco, ahead is Yerba Buena Island."""
    s = Shape()
    deck = lambda y: float(np.interp(y, [0, towers[0], towers[1], anchor, towers[2], towers[3], length], [50, 60, 65, 67, 66, 64, 60]))
    across = 10.0
    for y in towers:
        for x in (-across, across):
            s.block(x, y, 4.6, 9.0, 8, 158, SILVER, top=(4.0, 6.0))
        for z0, z1 in ((10, 32), (32, 54), (76, 103), (103, 130), (130, 156)):
            s.beam((-across, y, z0), (across, y, z1), 2.0, 2.0, SILVER)
            s.beam((across, y, z0), (-across, y, z1), 2.0, 2.0, SILVER)
        for z in (54, 76, 156):
            s.beam((-across, y, z), (across, y, z), 3.0, 3.0, SILVER)
        s.block(0, y, 38, 22, -20, 9, CONCRETE)
    s.block(0, anchor, 28, 58, -20, deck(anchor) - 9, CONCRETE)
    for x in (-across, across):
        s.block(x * 0.9, anchor, 6, 58, deck(anchor) - 9, deck(anchor) + 6, CONCRETE)
        stops = [(0, deck(0) + 1), (towers[0], 158), (towers[1], 158), (anchor, deck(anchor) + 5), (towers[2], 158), (towers[3], 158), (length, deck(length) + 1)]
        for a, b in zip(stops, stops[1:]):
            main = a[1] == b[1]
            low = deck((a[0] + b[0]) / 2) + 4 if main else min(a[1], b[1]) - 2
            way, z = hang(a, b, low, 26 if main else 10)
            s.line([(x, v, h) for v, h in zip(way, z)], 0.9, SILVER)
            for v in np.arange(a[0] + 9, b[0] - 5, 18.3):
                h = float(np.interp(v, way, z))
                if h > deck(v) + 1:
                    s.beam((x, v, deck(v)), (x, v, h), 0.26, 0.26, SILVER)
    truss(s, 0, length, across + 0.4, lambda y: deck(y) - 0.3, 9.5, 9.15, SILVER)
    # The lower deck.
    way = np.linspace(0, length, 40)
    s.line([(0, v, deck(v) - 7.4) for v in way], 1.0, SILVER)
    for a, b in zip(way, way[1:]):
        s.beam((0, a, deck(a) - 7.4), (0, b, deck(b) - 7.4), 18.0, 1.0, (120, 122, 122))
    return s


def new_span():
    """The white tower of the eastern part. Origin at its foot, ahead is Oakland."""
    s = Shape()
    for x in (-3.6, 3.6):
        for y in (-3.6, 3.6):
            s.block(x, y, 5.6, 5.6, 0, 160, WHITE, top=(3.4, 3.4))
    for z in range(20, 158, 9):
        s.block(0, 0, 5, 5, z, z + 3.5, WHITE)
    s.block(0, 0, 36, 28, -15, 5, CONCRETE)
    for x in (-34, 34):
        for end, z1, low, n in ((385, 41, 39, 20), (-180, 50, 48, 12)):
            way, z = hang((0, 158), (abs(end), z1), low, n)
            points = [(x * min(1, (v / abs(end)) ** 0.6), math.copysign(v, end), h) for v, h in zip(way, z)]
            s.line(points, 0.9, WHITE)
            for p in points[1:-1]:
                s.beam((x, p[1], 45), p, 0.26, 0.26, WHITE)
    return s


def transamerica():
    s = Shape()
    h, w = 260.0, 52.0
    size = lambda z: w * (1 - z / h) + 0.4
    # Slanted feet, floors with windows, the closed top.
    for k in range(6):
        for turn in range(4):
            c, n = [(1, 0), (0, 1), (-1, 0), (0, -1)][turn]
            u = (k - 2.5) * 8.4
            foot = (c * w / 2 - n * u, n * w / 2 + c * u, 0)
            head = (c * size(14) / 2 - n * (u * 0.93), n * size(14) / 2 + c * (u * 0.93), 14)
            s.beam(foot, head, 1.6, 1.6, QUARTZ)
    s.block(0, 0, 40, 40, 0, 14, (70, 72, 74))
    s.block(0, 0, size(14), size(14), 14, 212, QUARTZ, top=(size(212), size(212)), floor=3.9)
    s.block(0, 0, size(212), size(212), 212, 260, (214, 212, 204), top=(0.4, 0.4))
    # The wings hold elevators and stairs.
    for x in (-1, 1):
        s.rings([[(x * size(118) / 2 - 3, -3.6, 118), (x * size(118) / 2 + 3, -3.6, 118), (x * size(118) / 2 + 3, 3.6, 118), (x * size(118) / 2 - 3, 3.6, 118)],
                 [(x * size(118) / 2 - 3, -3.6, 215), (x * size(118) / 2 + 1, -3.6, 215), (x * size(118) / 2 + 1, 3.6, 215), (x * size(118) / 2 - 3, 3.6, 215)]], QUARTZ)
    return s


def salesforce():
    s = Shape()

    def ring(half, z, soft):
        out = []
        for a in 2 * np.pi * (np.arange(32) + 0.5) / 32:
            c, n = math.cos(a), math.sin(a)
            r = half / (abs(c) ** soft + abs(n) ** soft) ** (1 / soft)
            out.append((r * c, r * n, z))
        return out

    profile = [(0, 24.5), (110, 24.5), (170, 23.6), (220, 22.0), (260, 20.0), (290, 17.8)]
    s.rings([ring(r, z, 5) for z, r in profile], (176, 190, 200), floor=4.4)
    s.rings([ring(r, z, 5) for z, r in ((290, 17.8), (310, 16.0), (326, 14.0))], (205, 210, 212), closed=False)
    s.rings([ring(r, z, 5) for z, r in ((290, 17.2), (300, 16.6))], (120, 126, 130))
    return s


def coit():
    s = Shape()
    s.block(0, 0, 20, 20, 0, 9, CREAM)
    s.block(0, 0, 13, 13, 9, 12, CREAM)
    s.tube(0, 0, [(12, 5.9), (50, 5.5)], 32, CREAM)
    for k in range(16):
        a = 2 * math.pi * k / 16
        s.block(5.6 * math.cos(a), 5.6 * math.sin(a), 0.7, 0.7, 12, 50, (206, 196, 172))
    s.tube(0, 0, [(50, 5.7), (51, 5.9), (57.5, 5.9), (58, 5.2), (64, 5.0)], 24, CREAM)
    for k in range(8):
        a = 2 * math.pi * (k + 0.5) / 8
        s.block(5.6 * math.cos(a), 5.6 * math.sin(a), 1.6, 1.6, 51.5, 56.5, (60, 56, 50))
    return s


def sutro():
    s = Shape()
    levels = [(0, 26.5), (56, 19.0), (116.5, 12.2), (169.8, 10.4), (232.2, 17.0)]
    corner = lambda k, r, z: (r * math.cos(k * 2 * math.pi / 3 + math.pi / 2), r * math.sin(k * 2 * math.pi / 3 + math.pi / 2), z)
    for k in range(3):
        for (z0, r0), (z1, r1) in zip(levels, levels[1:]):
            n = 4
            for q in range(n):
                f0, f1 = q / n, (q + 1) / n
                color = RED if (q + (1 if z0 in (56, 169.8) else 0)) % 2 == 0 else WHITE
                s.beam(corner(k, r0 + (r1 - r0) * f0, z0 + (z1 - z0) * f0), corner(k, r0 + (r1 - r0) * f1, z0 + (z1 - z0) * f1), 3.2 - z0 * 0.006, 3.2 - z0 * 0.006, color)
        for n, (z, r) in enumerate(levels[1:]):
            s.beam(corner(k, r, z), corner(k + 1, r, z), 1.6, 4.0, RED if n % 2 else WHITE)
            s.beam(corner(k, r, z - 5), corner(k + 1, r, z - 5), 1.2, 1.2, WHITE)
        for (z0, r0), (z1, r1) in zip(levels, levels[1:]):
            s.beam(corner(k, r0, z0), corner(k + 1, r1, z1 - 4), 0.7, 0.7, WHITE)
            s.beam(corner(k + 1, r0, z0), corner(k, r1, z1 - 4), 0.7, 0.7, WHITE)
        x, y, _ = corner(k, 17.0, 0)
        s.block(x, y, 2.4, 2.4, 232, 262, WHITE, top=(2.0, 2.0))
        s.block(x, y, 1.4, 1.4, 262, 298 - 4 * k, RED, top=(0.8, 0.8))
    return s


def ferry_tower():
    s = Shape()
    stone = (196, 192, 180)
    for z0, z1, w in ((10, 43.5, 11.6), (43.5, 50.5, 10.4), (50.5, 54.2, 8.2), (54.2, 60.5, 6.3)):
        s.block(0, 0, w, w, z0, z1, stone)
        s.block(0, 0, w + 1.0, w + 1.0, z1 - 0.7, z1, stone)
    s.tube(0, 0, [(60.5, 2.6), (66, 2.4), (67, 2.8), (70, 1.2), (71, 0.3), (75, 0.15)], 12, stone)
    for x, y, w, d in ((0, 5.9, 7, 0.3), (0, -5.9, 7, 0.3), (5.9, 0, 0.3, 7), (-5.9, 0, 0.3, 7)):
        s.block(x, y, w, d, 33.5, 40.5, (240, 238, 230))
        s.block(x * 1.02, y * 1.02, 0.5 if w > 1 else 0.35, 0.35 if w > 1 else 0.5, 36.8, 40, (30, 30, 30))
    return s


def fine_arts():
    s = Shape()
    clay, dome = (196, 158, 118), (172, 104, 70)
    for k in range(8):
        a = math.pi / 8 + k * math.pi / 4
        s.block(17.5 * math.cos(a), 17.5 * math.sin(a), 6.5, 6.5, 0, 33, clay)
    s.tube(0, 0, [(25, 21), (35, 21), (35, 18.5), (40, 18.5), (40, 17.0)], 8, clay, turn=math.pi / 8)
    s.tube(0, 0, [(40, 16.6)] + [(40 + 10 * math.sin(t), 16.6 * math.cos(t)) for t in np.linspace(0.1, 1.45, 8)], 24, dome)
    return s


def campanile():
    s = Shape()
    stone = (198, 194, 182)
    s.block(0, 0, 11, 11, 0, 61, stone, top=(10.2, 10.2))
    s.block(0, 0, 12, 12, 61, 63, stone)
    for x in (-3.6, 3.6):
        for y in (-3.6, 3.6):
            s.block(x, y, 2.6, 2.6, 63, 73, stone)
    s.block(0, 0, 11, 11, 73, 76, stone)
    s.block(0, 0, 9.6, 9.6, 76, 91.5, (176, 172, 162), top=(1.4, 1.4))
    s.tube(0, 0, [(91.5, 0.6), (93.6, 0.1)], 6, (190, 160, 90))
    return s


def hoover():
    s = Shape()
    stone = (214, 200, 172)
    s.block(0, 0, 18.4, 18.4, 0, 65, stone, floor=4.6)
    s.block(0, 0, 12.8, 12.8, 65, 75, stone)
    s.tube(0, 0, [(75, 6.6), (81.5, 6.4)], 12, stone)
    s.tube(0, 0, [(81.5, 6.9), (84, 5.4), (86, 3.0), (87, 0.4)], 12, (176, 84, 52))
    return s


def hangar():
    """The airship hangar at Moffett Field."""
    s = Shape()
    arch = [(47 * math.cos(t), 60.3 * math.sin(t) ** 0.8) for t in np.linspace(0, math.pi, 19)]
    ends = [(-172, 0.42), (-160, 0.74), (-146, 0.93), (-130, 1.0), (130, 1.0), (146, 0.93), (160, 0.74), (172, 0.42)]
    points, faces, m = [], [], len(arch)
    for y, k in ends:
        points += [(x * (0.35 + 0.65 * k), y, z * (0.55 + 0.45 * k)) for x, z in arch]
    for r in range(len(ends) - 1):
        for k in range(m - 1):
            a, b = r * m + k, r * m + k + 1
            faces += [(a, b + m, b), (a, a + m, b + m)]
    for r, turn in ((0, 1), (len(ends) - 1, -1)):
        for k in range(1, m - 1):
            a, b, c = r * m, r * m + k, r * m + k + 1
            faces.append((a, b, c) if turn > 0 else (a, c, b))
    s.add(points, faces, (196, 200, 202))
    return s


def lighthouse():
    s = Shape()
    s.tube(0, 0, [(0, 2.6), (22, 1.9)], 8, WHITE)
    s.tube(0, 0, [(22, 2.8), (22.6, 2.8)], 12, (60, 60, 60))
    s.tube(0, 0, [(22.6, 1.6), (25, 1.6), (26.5, 0.2)], 10, (90, 96, 96))
    return s


def meters(a, b):
    """East and north from a to b (latitude, longitude), and the heading as an angle from the east."""
    lat = math.radians((a[0] + b[0]) / 2)
    e, n = (b[1] - a[1]) * 111320 * math.cos(lat), (b[0] - a[0]) * 111132.95 - (b[0] - a[0]) * 559.8 * math.cos(2 * lat)
    return math.hypot(e, n), math.degrees(math.atan2(n, e))


SOUTH, NORTH = (37.81402, -122.47790), (37.82550, -122.47924)
STRAIT_SOUTH, STRAIT_NORTH = (38.05775, -122.22614), (38.06430, -122.22659)
CITY_END, ISLAND = (37.78890, -122.38780), (37.80730, -122.36820)
ON_WATER = 0.0


def airport_tower():
    """The control tower of San Francisco airport, shaped like a torch."""
    s, pale, glass = Shape(), (214, 217, 220), (44, 62, 72)
    s.tube(0, 0, [(0, 6.4), (8, 5.6), (30, 4.7), (42, 5.0), (50, 6.4), (55.5, 8.3)], 20, pale)
    # A band of glass runs up its side.
    for z0, z1, r0, r1 in ((9, 30, 5.62, 4.78), (30, 42, 4.78, 5.08), (42, 50, 5.08, 6.48), (50, 55, 6.48, 8.2)):
        a = np.radians([60, 84, 108])
        for u, v in zip(a, a[1:]):
            s.add([((r + 0.06) * math.cos(b), (r + 0.06) * math.sin(b), z) for r, z, b in ((r0, z0, u), (r0, z0, v), (r1, z1, v), (r1, z1, u))], [(0, 1, 2), (0, 2, 3)], glass)
    s.tube(0, 0, [(55.5, 8.9), (56.6, 8.9)], 20, (176, 181, 185))
    s.tube(0, 0, [(56.6, 7.5), (60.8, 8.6)], 20, glass)
    for k in range(10):
        a = 2 * math.pi * k / 10
        s.beam((7.55 * math.cos(a), 7.55 * math.sin(a), 56.6), (8.68 * math.cos(a), 8.68 * math.sin(a), 60.8), 0.22, 0.22, pale)
    s.tube(0, 0, [(60.8, 9.2), (61.9, 9.0), (63.2, 4.0)], 20, pale)
    s.beam((0, 0, 63), (0, 0, 67.4), 0.25, 0.25, STEEL)
    return s


def airport_hall():
    """Roof of the international hall: a wing over the whole building, with three lenses of glass."""
    s, pale = Shape(), (198, 201, 202)
    long, high = 126.0, 38.6
    across = np.linspace(-43, 40, 22)
    rise = lambda x: high + 6.2 * math.cos((x + 1.5) / 41.5 * math.pi / 2) ** 1.2 if abs(x + 1.5) < 41.5 else high
    for a, b in zip(across, across[1:]):
        p = [(a, -long, rise(a)), (b, -long, rise(b)), (b, long, rise(b)), (a, long, rise(a))]
        s.add(p, [(0, 1, 2), (0, 2, 3)], pale)
        q = [(x, y, z - 1.4) for x, y, z in p]
        s.add(q, [(0, 2, 1), (0, 3, 2)], (150, 154, 157))
        for y in (-long, long):
            s.add([(a, y, rise(a)), (b, y, rise(b)), (b, y, rise(b) - 1.4), (a, y, rise(a) - 1.4)], [(0, 1, 2), (0, 2, 3)], pale)
    for x in (across[0], across[-1]):
        s.add([(x, -long, high), (x, long, high), (x, long, high - 1.4), (x, -long, high - 1.4)], [(0, 1, 2), (0, 2, 3)], pale)
    for x in np.arange(-34, 38, 8.6):
        s.beam((x, -long, rise(x) + 0.25), (x, long, rise(x) + 0.25), 0.7, 0.6, (168, 172, 174))
    for x in (-13, 0, 13):
        t = np.linspace(-1, 1, 15)
        ring = [(x + 5.2 * (1 - v * v), 32 * v) for v in t] + [(x - 5.2 * (1 - v * v), 32 * v) for v in t[::-1][1:-1]]
        p = [(u, v, rise(u) + 0.5 + 1.6 * (1 - (v / 32) ** 2)) for u, v in ring]
        s.add([(x, 0, rise(x) + 2.6)] + p, [(0, 1 + k, 1 + (k + 1) % len(p)) for k in range(len(p))], (112, 150, 146))
    # Slanted masts carry the eaves.
    for y in np.linspace(-long + 8, long - 8, 11):
        for x, foot in ((-42, -34), (39, 33)):
            s.beam((foot, y, high - 13), (x, y, high - 1.4), 0.6, 0.6, (206, 208, 208))
    return s


def small_tower():
    """The control tower of San Carlos."""
    s, wall, glass = Shape(), (196, 190, 176), (40, 58, 66)
    s.block(0, 0, 7.0, 7.0, 0, 8.0, wall)
    s.block(0, 0, 8.6, 8.6, 8.0, 8.8, (120, 126, 128))
    s.tube(0, 0, [(8.8, 4.0), (11.6, 4.7)], 8, glass, turn=math.pi / 8)
    s.tube(0, 0, [(11.6, 5.2), (12.3, 5.2)], 8, (92, 108, 116), turn=math.pi / 8)
    s.beam((1.5, 0, 12.3), (1.5, 0, 16.5), 0.12, 0.12, STEEL)
    return s


def portal(wide, deck):
    """The mouth of a tunnel. Origin on the road at its end, ahead is into the hill; `deck` is the height of a road above the ground."""
    s, side = Shape(), wide / 2 + 1.0
    z = deck
    for x in (-side, side):
        s.block(x, 2.5, 2.0, 7.0, -6.0, z + 6.4, CONCRETE)
        # Walls that hold the slope back.
        s.beam((x, -1.0, z / 2 - 1.0), (x * 1.25, -9.0, z / 2 - 2.0), 0.8, max(5.0, z + 5.0), CONCRETE)
    s.block(0, 2.5, 2 * side + 2.0, 7.4, z + 5.4, z + 8.6, CONCRETE)
    s.block(0, 2.5, 2 * side + 3.0, 8.0, z + 8.6, z + 9.2, (150, 145, 136))
    s.block(0, 4.6, 2 * side, 1.0, -6.0, z + 5.6, (16, 17, 19))
    return s


def tunnels(raw):
    """Mouths of all longer tunnels of larger roads: place, direction into the hill, shape."""
    import roads

    decks = np.load(raw / "decks.npy") if (raw / "decks.npy").exists() else np.zeros((0, 3))
    for kind, p, _, _ in roads.read_ways(raw, tunnels=True):
        scale = roads.scale_at(p[0, 1])
        if kind > 5 or np.hypot(*np.diff(p, axis=0).T).sum() * scale < 100:
            continue
        for q in (p, p[::-1]):
            on = q[np.argmax(np.hypot(*(q - q[0]).T) * scale > 12)] - q[0]
            lat, lon = math.degrees(math.atan(math.sinh(q[0, 1] / HALF * math.pi))), q[0, 0] / HALF * 180
            near = decks[np.hypot(*(decks[:, :2] - q[0]).T) * scale < 14]
            yield (lat, lon), math.degrees(math.atan2(on[1], on[0])), roads.WIDTHS[kind], near


def all_landmarks():
    """Name, place, direction of "ahead" from the east in degrees, height of the foot (None: the ground), shape."""
    length, way = meters(SOUTH, NORTH)
    yield "golden-gate-bridge", SOUTH, way, ON_WATER, golden_gate(length)
    length, way = meters(STRAIT_SOUTH, STRAIT_NORTH)
    yield "zampa-bridge", STRAIT_SOUTH, way, ON_WATER, zampa_bridge(length)
    length, way = meters(CITY_END, ISLAND)
    yield "bay-bridge", CITY_END, way, ON_WATER, bay_bridge((270, 974, 1730, 2434), 1353, length)
    yield "bay-bridge-east", (37.81527, -122.35851), 35.8, ON_WATER, new_span()
    yield "transamerica-pyramid", (37.79517, -122.40279), 90 + 9.2, None, transamerica()
    yield "salesforce-tower", (37.78978, -122.39692), 90 + 45, None, salesforce()
    yield "coit-tower", (37.80238, -122.40583), 90, None, coit()
    yield "sutro-tower", (37.75524, -122.45290), 90 + 30, None, sutro()
    yield "ferry-building", (37.79544, -122.39360), 90 + 35, None, ferry_tower()
    yield "palace-of-fine-arts", (37.80292, -122.44840), 90 + 11.5, None, fine_arts()
    yield "campanile", (37.87206, -122.25783), 90 + 15.2, None, campanile()
    yield "hoover-tower", (37.42762, -122.16699), 90 + 75.4, None, hoover()
    yield "hangar-one", (37.41295, -122.05397), 90 + 22.1, None, hangar()
    yield "alcatraz-light", (37.82617, -122.42217), 90, None, lighthouse()
    yield "sfo-tower", (37.615899, -122.383805), 90, None, airport_tower()
    yield "sfo-hall", (37.615508, -122.389429), -75, None, airport_hall()
    yield "sql-tower", (37.510579, -122.249999), 90 - 48, None, small_tower()


# Boxes of the open data that these take the place of: place, radius and least height in meters.
REPLACED = [
    (SOUTH, 70, 0), (NORTH, 90, 0), ((37.79075, -122.38582), 45, 100), ((37.79559, -122.38064), 45, 100), ((37.79819, -122.37785), 60, 30),
    ((37.80079, -122.37508), 45, 100), ((37.80562, -122.36990), 45, 100), ((37.81527, -122.35851), 45, 100), ((37.79517, -122.40279), 30, 55),
    ((37.78978, -122.39692), 45, 150), ((37.80238, -122.40583), 14, 0), ((37.75524, -122.45290), 25, 60), ((37.79544, -122.39360), 9, 40),
    ((37.80292, -122.44840), 28, 0), ((37.87206, -122.25783), 8, 0), ((37.42762, -122.16699), 9, 60), ((37.41295, -122.05397), 60, 50),
    ((37.615899, -122.383805), 14, 40), ((37.510579, -122.249999), 9, 0),
]


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--pack", required=True)
    p.add_argument("--raw", required=True)
    a = p.parse_args()
    folder = Path(a.pack)
    index = json.loads((folder / "index.json").read_text("utf-8"))
    ground = city.Ground(folder, Path(a.raw), index)
    data, entries = b"SKL2", []
    every = list(all_landmarks())
    for (lat, lon), way, wide, near in tunnels(Path(a.raw)):
        m = np.array([[lon / 180 * HALF, math.asinh(math.tan(math.radians(lat))) / math.pi * HALF]])
        level = float(ground.height(m[:, 0], m[:, 1])[0])
        # A road on a bridge can lead into the hill well above the ground.
        deck = max(0.0, float(near[:, 2].max()) - level) if len(near) else 0.0
        every.append(("tunnel", (lat, lon), way, None, portal(wide, deck if deck > 2.5 else 0.0)))
    for name, (lat, lon), way, foot, shape in every:
        points = np.array(shape.points)
        t = math.radians(way)
        east = points[:, 1] * math.cos(t) + points[:, 0] * math.sin(t)
        north = points[:, 1] * math.sin(t) - points[:, 0] * math.cos(t)
        if foot is None:
            m = np.array([[lon / 180 * HALF, math.asinh(math.tan(math.radians(lat))) / math.pi * HALF]])
            foot = float(ground.height(m[:, 0], m[:, 1])[0]) - 0.5
        place = np.stack([east, points[:, 2] + foot, -north], 1).astype("<f4")
        # Thin parts come last: from afar they are left out.
        thin = np.array(shape.thin)
        color, faces = np.array(shape.colors, np.uint8), np.array(shape.faces, "<u4")[np.argsort(thin, kind="stable")]
        entries.append({"name": name, "lat": lat, "lon": lon, "at": len(data), "corners": len(place), "triangles": len(faces), "thick": int((~thin).sum()), "radius": round(float(np.hypot(east, north).max()), 1), "low": round(float(place[:, 1].min()), 1), "high": round(float(place[:, 1].max()), 1)})
        data += place.tobytes() + color.tobytes() + faces.tobytes()
        print(f"{name}: {len(faces)} triangles, foot at {foot:.0f} m, top at {place[:, 1].max():.0f} m")
    (folder / "landmarks").mkdir(exist_ok=True)
    for old in folder.glob("landmarks/*.mesh"):
        old.unlink()
    file = f"landmarks/landmarks.{hashlib.sha256(data).hexdigest()[:10]}.mesh"
    (folder / file).write_bytes(data)
    index["landmarks"] = {"file": file, "bytes": len(data), "list": entries}
    (folder / "index.json").write_text(json.dumps(index, separators=(",", ":")), "utf-8")
    print(f"landmarks: {len(data) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
