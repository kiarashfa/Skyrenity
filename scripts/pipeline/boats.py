"""
Builds the boats and ships that lie in the harbors and sail on the water, from plain measures.

    python boats.py --out <folder>

boats.mesh: for all kinds together first the corners, one kind of value after the other: place in meters
            from the water below the middle (ahead, up, right; 3 numbers of 4 bytes), color (4 bytes; the
            last one tells what the shader draws there, see ships.py), direction of the surface and how
            open the sky is above it (4 bytes, 127 is one), then the triangles (4 bytes for each corner).
index.json: for each kind its name, length and half width at the water, its part of the triangles, and
            blocks (from, to) that stand for it where it casts shadows: on itself, and on the water; and
            how high the red of the bottom shows above the water.
"""

import argparse
import json
import math
from pathlib import Path

import numpy as np

import ships
from bake import finish, pack
from parked import DARK, GLASS, METAL
from ships import CANVAS, HULL, PANES, PLATE, RAIL, dome
from ships import Model as Ship

SAIL = 10
WHITE, DECK, TEAK = (232, 232, 228), (214, 210, 198), (150, 116, 78)


def hull(m, ribs, deck=DECK, below=None, paint=HULL, color=WHITE):
    """Ribs from bow to stern: place, half width at the deck, height of the deck, half width at the water, depth."""
    points = []
    for x, wide, high, low, deep in ribs:
        points += [(x, wide, high), (x, low, 0.0), (x, low * 0.55, -deep), (x, -low * 0.55, -deep), (x, -low, 0.0), (x, -wide, high)]
    faces, bottom = [], []
    for r in range(len(ribs) - 1):
        for k in range(5):
            a, b = 6 * r + k, 6 * r + k + 1
            (faces if k in (0, 4) else bottom).extend([(a, b, b + 6), (a, b + 6, a + 6)])
    last = 6 * (len(ribs) - 1)
    faces += [(last, last + 1, last + 4), (last, last + 4, last + 5)]
    m.add(points, faces, color, paint)
    m.add(points, bottom, below or color, 0 if below else paint)
    top = [(6 * r, 6 * r + 5, 6 * r + 11, 6 * r + 6) for r in range(len(ribs) - 1)]
    m.add(points, [f for a, b, c, d in top for f in ((a, b, c), (a, c, d))], deck)


def sail(under):
    """Ten meters long; under sail or with its canvas packed away."""
    m = Ship()
    hull(m, [(5.0, 0.05, 1.25, 0.02, 0.1), (3.2, 0.85, 1.12, 0.55, 0.4), (0.5, 1.55, 1.0, 1.25, 0.6), (-2.5, 1.45, 0.95, 1.15, 0.5), (-4.9, 1.05, 1.0, 0.75, 0.15)])
    m.box((0.7, 0, 1.3), (3.6, 1.7, 0.55), WHITE)
    m.box((0.7, 0, 1.34), (3.0, 1.74, 0.22), GLASS)
    m.box((-3.0, 0, 1.0), (2.2, 1.3, 0.08), TEAK)
    m.box((1.1, 0, 7.3), (0.12, 0.12, 12.6), METAL)
    for a, b in (((4.9, 0, 1.3), (1.1, 0, 13.4)), ((-4.8, 0, 1.1), (1.1, 0, 13.4)), ((1.1, 1.5, 1.0), (1.1, 0.05, 11.5)), ((1.1, -1.5, 1.0), (1.1, -0.05, 11.5))):
        m.beamlike(a, b, 0.035, METAL)
    if under:
        # Both sails belly out to one side.
        for foot, head, bulge in (([(1.0, 0, 2.0), (-1.2, 0.55, 1.95), (-3.6, 0.9, 1.95)], (1.05, 0.1, 13.0), 0.5), ([(4.7, 0, 1.5), (2.4, 0.75, 1.55), (-0.4, 1.15, 1.7)], (1.3, 0.1, 12.6), 0.6)):
            rows = []
            for t in np.linspace(0, 1, 6):
                rows.append([tuple((1 - t) * np.array(f) + t * np.array(head) + np.array([0, bulge * np.sin(t * np.pi) * (0.4 + 0.5 * k), 0])) for k, f in enumerate(foot)])
            p = [q for r in rows for q in r]
            m.add(p, [f for r in range(5) for k in range(2) for f in ((3 * r + k, 3 * r + k + 1, 3 * r + k + 4), (3 * r + k, 3 * r + k + 4, 3 * r + k + 3))], (238, 236, 228), 0)
        m.beamlike((1.1, 0, 2.0), (-3.7, 0.9, 1.95), 0.13, METAL)
    else:
        m.beamlike((1.1, 0, 2.05), (-3.6, 0, 2.05), 0.34, (40, 60, 110), CANVAS)
        m.box((-2.6, 0, 2.55), (2.0, 1.9, 0.06), (40, 60, 110), CANVAS)
    return m


def motor():
    """Eleven meters, with a cabin and a flying bridge."""
    m = Ship()
    hull(m, [(5.6, 0.06, 1.95, 0.02, 0.1), (3.8, 1.3, 1.75, 0.8, 0.5), (0.8, 1.85, 1.5, 1.55, 0.6), (-3.0, 1.85, 1.3, 1.65, 0.5), (-5.4, 1.75, 1.25, 1.6, 0.35)])
    m.box((0.1, 0, 2.15), (5.0, 2.7, 1.4), WHITE)
    m.box((0.1, 0, 2.35), (4.6, 2.76, 0.62), GLASS)
    m.add([(2.6, -1.3, 2.9), (2.6, 1.3, 2.9), (3.7, 1.0, 1.85), (3.7, -1.0, 1.85)], [(0, 1, 2), (0, 2, 3)], GLASS)
    m.box((-0.6, 0, 3.15), (3.2, 2.5, 0.6), WHITE)
    m.box((-0.9, 0, 4.55), (2.4, 2.2, 0.07), (40, 60, 110), CANVAS)
    for x in (0.1, -1.9):
        for y in (-1.0, 1.0):
            m.box((x, y, 3.95), (0.06, 0.06, 1.2), METAL)
    m.box((-4.2, 0, 1.4), (2.0, 2.6, 0.08), TEAK)
    return m


def skiff():
    """Six meters, open, with an outboard engine."""
    m = Ship()
    hull(m, [(3.1, 0.05, 0.95, 0.02, 0.05), (1.9, 0.85, 0.85, 0.5, 0.3), (-0.6, 1.1, 0.72, 0.9, 0.35), (-3.0, 1.05, 0.7, 0.9, 0.25)])
    m.box((0.2, 0, 1.05), (0.9, 0.8, 0.75), WHITE)
    m.add([(0.7, -0.55, 1.1), (0.7, 0.55, 1.1), (0.45, 0.5, 1.75), (0.45, -0.5, 1.75)], [(0, 1, 2), (0, 2, 3)], GLASS)
    m.box((-3.2, 0, 0.75), (0.45, 0.4, 0.95), DARK)
    m.box((-1.3, 0, 0.85), (0.5, 1.5, 0.3), (40, 60, 110), CANVAS)
    return m


def fine_hull(m, long, beam, bow, stern, entry=0.55, transom=0.72, rake=0.10, deep=0.5, stripe=True):
    """Smooth hull of a small boat: height of the side at bow and stern, share of the bow, width of the transom."""
    half = long / 2

    def top(x):
        t = (x + half) / long
        return stern + (bow - stern) * t**2.2 - 0.05 * long * 0.3 * math.sin(math.pi * t) * 0.35

    def end(v):
        return half - rake * long * (1 - v) ** 1.2

    def wide(x, v):
        d = max(0.0, end(v) - x) / (entry * long)
        front = 1.0 if d >= 1 else (1 - (1 - d) ** 2.1) ** (0.95 - 0.15 * v)
        t = max(0.0, x + half) / (0.45 * long)
        back = 1.0 if t >= 1 else transom + (1 - transom) * math.sin(t * math.pi / 2)
        return max(0.015, beam / 2 * front * back * (0.80 + 0.20 * v**0.7))

    levels = [(0.0, HULL), (0.14, HULL), (0.45, HULL), (0.74, HULL), (0.86, CANVAS if stripe else HULL), (1.0, HULL)]
    places = np.concatenate([[0, 0.02, 0.06, 0.12], np.linspace(0.2, 1, 8)])
    for side in (1, -1):
        rows = [[(end(v) * (1 - q) - half * q, side * wide(end(v) * (1 - q) - half * q, v), v * top(end(v) * (1 - q) - half * q)) for v, _ in levels] for q in places]
        under = [[(x, y * 0.45, -deep * min(1.0, 4 * q)), (x, y, z)] for (x, y, z), q in ((r[0], q) for r, q in zip(rows, places))]
        for k in range(len(levels) - 1):
            strip = [p for r in rows for p in (r[k], r[k + 1])]
            m.add(strip, [f for r in range(len(rows) - 1) for f in ((2 * r, 2 * r + 1, 2 * r + 3), (2 * r, 2 * r + 3, 2 * r + 2))], (34, 44, 70) if k == 0 else WHITE, 0 if k == 0 else levels[k][1] if k != 3 else levels[4][1])
        strip = [p for r in under for p in r]
        m.add(strip, [f for r in range(len(under) - 1) for f in ((2 * r, 2 * r + 1, 2 * r + 3), (2 * r, 2 * r + 3, 2 * r + 2))], (34, 44, 70))
    back = [(-half, s * wide(-half, v), v * top(-half)) for v, _ in levels for s in (1, -1)]
    m.add(back, [f for k in range(len(levels) - 1) for f in ((2 * k, 2 * k + 1, 2 * k + 3), (2 * k, 2 * k + 3, 2 * k + 2))], WHITE, HULL)
    return top, lambda x: wide(x, 1.0)


def deck_plate(m, top, wide, xs, drop=0.06, color=DECK):
    p = [(x, s * (wide(x) - 0.03), top(x) - drop) for x in xs for s in (1, -1)]
    m.add(p, [f for k in range(len(xs) - 1) for f in ((2 * k, 2 * k + 1, 2 * k + 3), (2 * k, 2 * k + 3, 2 * k + 2))], color)


def cabin(m, rings, color=WHITE, paint=0, sides=10, power=3.2):
    """Rounded house from (x, foot, half width, height)."""
    m.loft([(x, z + h / 2, w, h / 2) for x, z, w, h in rings], sides, color, paint, power)


def fine_sail(under):
    """The sailing boat from close by."""
    m = Ship()
    top, wide = fine_hull(m, 10.0, 3.3, 1.35, 1.0)
    deck_plate(m, top, wide, [4.8, 4.2, 3.2, 2.0, 0.5, -1.0, -1.7])
    # Cockpit with benches, wheel and lockers; side decks beside it.
    for s in (1, -1):
        p = [(x, s * y, top(x) - 0.06) for x in (-1.7, -3.2, -4.9) for y in (wide(x) - 0.03, 0.95)]
        m.add(p, [f for k in range(2) for f in ((2 * k, 2 * k + 1, 2 * k + 3), (2 * k, 2 * k + 3, 2 * k + 2))], DECK)
        m.box((-3.2, s * 0.72, 0.72), (3.0, 0.46, 0.1), TEAK)
        m.quad((-1.7, s * 0.95, 0.4), (-4.7, s * 0.95, 0.4), (-4.7, s * 0.95, 1.05), (-1.7, s * 0.95, 1.05), WHITE)
        m.quad((-1.7, s * 0.95, 1.05), (-4.7, s * 0.95, 1.05), (-4.7, s * 1.05, 1.3), (-1.7, s * 1.05, 1.3), WHITE)
        for x in (-2.3, -3.4):
            m.tube((x, s * 1.12, 1.05), (x, s * 1.12, 1.32), 0.10, 0.08, 8, METAL)
    m.quad((-1.7, 0.95, 0.4), (-1.7, -0.95, 0.4), (-4.8, -0.95, 0.4), (-4.8, 0.95, 0.4), TEAK)
    m.tube((-4.0, 0, 0.4), (-4.0, 0, 1.25), 0.09, 0.07, 6, WHITE)
    ring = [(-3.88, 0.42 * math.cos(a), 1.28 + 0.42 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 13)]
    for a, b in zip(ring, ring[1:]):
        m.beamlike(a, b, 0.035, METAL)
    # Trunk of the cabin with its lights and hatches.
    cabin(m, [(3.0, 1.02, 0.35, 0.10), (2.5, 1.0, 0.62, 0.30), (1.2, 0.96, 0.92, 0.48), (-0.8, 0.94, 1.02, 0.58), (-1.75, 0.92, 1.0, 0.62)])
    for s in (1, -1):
        for x, w in ((1.6, 0.875), (0.7, 0.955), (-0.2, 1.005), (-1.1, 1.035)):
            m.box((x, s * w, 1.27), (0.55, 0.04, 0.17), GLASS)
        m.beamlike((1.6, s * 0.62, 1.52), (-1.4, s * 0.72, 1.60), 0.04, TEAK)
    m.box((1.75, 0, 1.44), (0.55, 0.55, 0.06), GLASS)
    m.box((3.6, 0, 1.18), (0.5, 0.5, 0.05), GLASS)
    m.box((-1.2, 0, 1.58), (0.9, 0.7, 0.06), GLASS)
    # Hood over the way down.
    m.add([(-0.9, 0.95, 1.52), (-0.9, -0.95, 1.52), (-1.2, -0.85, 2.1), (-1.2, 0.85, 2.1), (-2.0, -0.95, 2.18), (-2.0, 0.95, 2.18), (-2.0, 1.0, 1.55), (-2.0, -1.0, 1.55)], [(0, 1, 2), (0, 2, 3), (3, 2, 4), (3, 4, 5), (0, 3, 5), (0, 5, 6), (1, 7, 4), (1, 4, 2)], (40, 60, 110), CANVAS)
    # Mast with spreaders, boom, wires, rail.
    m.tube((1.1, 0, 1.4), (1.05, 0, 13.7), 0.085, 0.06, 8, METAL)
    for z, w in ((5.6, 0.95), (9.6, 0.7)):
        m.beamlike((1.05, w, z), (1.05, -w, z), 0.045, METAL)
    for s in (1, -1):
        m.beamlike((1.0, s * 1.5, 1.1), (1.05, s * 0.95, 5.6), 0.018, METAL)
        m.beamlike((1.05, s * 0.95, 5.6), (1.05, s * 0.7, 9.6), 0.018, METAL)
        m.beamlike((1.05, s * 0.7, 9.6), (1.05, 0.02 * s, 13.4), 0.018, METAL)
        m.beamlike((-4.85, s * 0.8, 1.1), (-3.4, 0, 4.0), 0.018, METAL)
        m.rail([(x, s * (wide(x) - 0.08), top(x)) for x in (4.5, 3.4, 2.0, 0.4, -1.4, -3.2, -4.8)], 0.62)
    m.beamlike((-3.4, 0, 4.0), (1.05, 0, 13.6), 0.018, METAL)
    m.tube((1.05, 0, 13.7), (1.05, 0, 14.5), 0.015, 0.01, 4, METAL)
    m.box((4.75, 0, 1.38), (0.6, 0.25, 0.12), METAL)
    for s in (1, -1):
        # Fenders hang out only at a pier.
        for x in () if under else (2.2, 0.2, -2.0):
            m.tube((x, s * (wide(x) + 0.10), 0.35), (x, s * (wide(x) + 0.10), 0.92), 0.11, 0.11, 6, (226, 228, 230))
    if under:
        for foot, head, bulge, rows in (([(0.95, 0, 2.05), (-0.6, 0.42, 1.98), (-2.2, 0.76, 1.96), (-3.6, 0.95, 2.0)], (0.98, 0.1, 13.3), 0.55, 9), ([(4.7, 0, 1.55), (3.0, 0.62, 1.55), (1.2, 1.0, 1.65), (-0.4, 1.15, 1.8)], (1.25, 0.1, 12.7), 0.65, 9)):
            grid = [[tuple((1 - t) * np.array(f) + t * np.array(head) + np.array([-0.28 * math.sin(t * math.pi) * (k == 3), bulge * math.sin(t * math.pi) * (0.25 + 0.75 * math.sin(k / 3 * math.pi * 0.8)) * (k > 0), 0])) for k, f in enumerate(foot)] for t in np.linspace(0, 1, rows)]
            p = [q for r in grid for q in r]
            m.add(p, [f for r in range(rows - 1) for k in range(3) for f in ((4 * r + k, 4 * r + k + 1, 4 * r + k + 5), (4 * r + k, 4 * r + k + 5, 4 * r + k + 4))], (238, 236, 228), SAIL)
        m.tube((1.0, 0, 2.0), (-3.7, 0.95, 1.95), 0.07, 0.06, 6, METAL)
        for y in (0.45, -0.45):
            person(m, -3.2, y, 0.78)
    else:
        m.tube((1.0, 0, 2.05), (-3.6, 0, 2.05), 0.07, 0.06, 6, METAL)
        m.loft([(1.0, 2.35, 0.10, 0.34), (0.2, 2.30, 0.17, 0.27), (-2.0, 2.25, 0.15, 0.20), (-3.5, 2.2, 0.09, 0.12)], 8, (40, 60, 110), CANVAS)
        m.tube((4.85, 0, 1.4), (1.15, 0, 13.2), 0.075, 0.05, 6, (222, 224, 226))
    return m


def person(m, x, y, z, color=(170, 60, 44)):
    m.loft([(z + h, 0, w, w * 0.7) for h, w in ((0, 0.18), (0.3, 0.2), (0.55, 0.22), (0.62, 0.1))], 6, color, 0)
    m.points[-24:] = [(x + c, y + b, a) for a, b, c in m.points[-24:]]
    m.box((x, y, z + 0.76), (0.2, 0.18, 0.25), (196, 150, 120))


def fine_motor():
    """The motor yacht from close by."""
    m = Ship()
    top, wide = fine_hull(m, 11.0, 3.9, 2.0, 1.25, 0.5, 0.92, 0.12, 0.5)
    deck_plate(m, top, wide, [5.2, 4.4, 3.2, 1.8, 0.0, -2.6, -5.4])
    m.box((-5.75, 0, 0.42), (0.7, 3.3, 0.1), TEAK)
    cabin(m, [(4.0, 1.72, 0.45, 0.10), (3.2, 1.62, 0.95, 0.42), (2.0, 1.5, 1.25, 0.65)])
    m.box((3.1, 0, 2.08), (0.6, 0.6, 0.06), GLASS)
    # Saloon: slanting front pane, long side windows with posts, roof with a brow.
    w = 1.42
    outline = [(2.35, 1.55), (1.15, 2.95), (-2.7, 2.95), (-2.9, 1.3), (2.35, 1.3)]
    for s in (1, -1):
        m.add([(x, s * w * (0.93 if z > 2 else 1), z) for x, z in outline], [(0, 1, 2), (0, 2, 3), (0, 3, 4)], WHITE)
        for a, b, c, d in ((1.85, 0.95, 0.85, 0.15), (0.7, 0.05, 0.05, -0.05), (-0.2, -0.2, -1.25, -1.25), (-1.45, -1.45, -2.45, -2.45)):
            m.quad((a, s * (w * 0.985 + 0.02), 1.98), (c, s * (w * 0.985 + 0.02), 1.98), (d, s * (w * 0.94 + 0.02), 2.72), (b, s * (w * 0.94 + 0.02), 2.72), GLASS)
    m.quad((2.35, w, 1.55), (2.35, -w, 1.55), (1.15, -w * 0.93, 2.95), (1.15, w * 0.93, 2.95), WHITE)
    for y in (0.72, -0.72):
        m.quad((2.20, y + 0.58, 1.75), (2.20, y - 0.58, 1.75), (1.33, y - 0.54, 2.76), (1.33, y + 0.54, 2.76), GLASS)
    m.quad((-2.9, w, 1.3), (-2.9, -w, 1.3), (-2.7, -w * 0.93, 2.95), (-2.7, w * 0.93, 2.95), GLASS)
    cabin(m, [(1.5, 2.93, 1.30, 0.10), (1.0, 2.92, 1.45, 0.18), (-3.0, 2.92, 1.45, 0.18), (-4.6, 2.93, 1.35, 0.12)], power=4)
    # Flying bridge with screen, seats, arch and roof.
    for s in (1, -1):
        m.quad((0.6, s * 1.25, 3.05), (-2.6, s * 1.3, 3.05), (-2.6, s * 1.3, 3.5), (0.3, s * 1.2, 3.65), WHITE)
        m.beamlike((-2.4, s * 1.28, 3.1), (-1.9, s * 1.15, 4.95), 0.12, WHITE)
        m.beamlike((-0.2, s * 1.2, 3.6), (-0.4, s * 1.12, 4.95), 0.05, METAL)
        m.beamlike((-4.5, s * 1.25, 1.2), (-4.4, s * 1.25, 2.95), 0.08, WHITE)
        m.rail([(x, s * (wide(x) - 0.1), top(x)) for x in (5.0, 4.0, 2.8, 1.4, -0.4)], 0.7)
        m.rail([(-2.7, s * 1.3, 3.05), (-4.5, s * 1.28, 3.05)], 0.8)
    m.quad((0.6, 1.25, 3.05), (0.6, -1.25, 3.05), (0.3, -1.2, 3.65), (0.3, 1.2, 3.65), WHITE)
    m.quad((0.3, 1.15, 3.65), (0.3, -1.15, 3.65), (-0.05, -1.05, 3.98), (-0.05, 1.05, 3.98), GLASS)
    m.box((-0.5, 0.5, 3.35), (0.5, 0.9, 0.7), (206, 204, 196))
    m.box((-1.9, 0, 3.3), (0.6, 2.2, 0.5), (206, 204, 196))
    cabin(m, [(0.3, 4.95, 1.1, 0.05), (0.0, 4.93, 1.25, 0.10), (-2.4, 4.93, 1.25, 0.10)], (40, 60, 110), CANVAS, power=4)
    m.box((-1.7, 0, 5.15), (0.25, 1.1, 0.2), WHITE)
    m.tube((-2.1, 0.7, 5.0), (-2.6, 0.7, 7.3), 0.02, 0.01, 4, WHITE)
    m.box((-4.0, 0, 1.2), (2.3, 3.0, 0.05), TEAK)
    m.box((-5.0, 0, 1.5), (0.5, 2.6, 0.5), (206, 204, 196))
    return m


def fine_skiff():
    """The open boat from close by."""
    m = Ship()
    top, wide = fine_hull(m, 6.2, 2.25, 1.0, 0.72, 0.5, 0.9, 0.10, 0.3)
    deck_plate(m, top, wide, [2.95, 2.5, 1.9, 1.35])
    for s in (1, -1):
        xs = [1.35, 0.2, -1.4, -3.05]
        p = [(x, s * y, top(x) - 0.03) for x in xs for y in (wide(x) - 0.02, wide(x) - 0.24)]
        m.add(p, [f for k in range(3) for f in ((2 * k, 2 * k + 1, 2 * k + 3), (2 * k, 2 * k + 3, 2 * k + 2))], DECK)
        p = [(x, s * (wide(x) - 0.24), z) for x in xs for z in (0.22, top(x) - 0.03)]
        m.add(p, [f for k in range(3) for f in ((2 * k, 2 * k + 1, 2 * k + 3), (2 * k, 2 * k + 3, 2 * k + 2))], (206, 204, 196))
        m.beamlike((0.55, s * 0.42, 1.3), (0.2, s * 0.42, 2.05), 0.04, METAL)
        m.beamlike((-0.3, s * 0.42, 1.0), (-0.4, s * 0.42, 2.05), 0.04, METAL)
    m.quad((1.35, 0.8, 0.22), (1.35, -0.8, 0.22), (-3.0, -0.8, 0.22), (-3.0, 0.8, 0.22), (178, 176, 166))
    m.quad((1.35, 0.85, 0.22), (1.35, -0.85, 0.22), (1.35, -0.8, 0.8), (1.35, 0.8, 0.8), WHITE)
    m.box((0.2, 0, 0.75), (0.6, 0.75, 1.05), WHITE)
    m.quad((0.52, -0.38, 1.25), (0.52, 0.38, 1.25), (0.25, 0.34, 1.75), (0.25, -0.34, 1.75), GLASS)
    m.box((-0.15, 0, 2.07), (1.5, 1.3, 0.06), (40, 60, 110), CANVAS)
    m.box((-0.95, 0, 0.6), (0.5, 0.95, 0.75), (206, 204, 196))
    m.box((-2.6, 0, 0.5), (0.4, 1.5, 0.45), (206, 204, 196))
    cabin(m, [(-3.05, 0.95, 0.16, 0.45), (-3.3, 0.9, 0.22, 0.58), (-3.7, 0.95, 0.17, 0.45)], DARK, power=3)
    m.box((-3.35, 0, 0.4), (0.2, 0.14, 1.1), DARK)
    return m


def fine_ferry():
    """A fast catamaran of forty meters for commuters."""
    m = Ship()
    navy = (24, 52, 98)
    for y in (4.2, -4.2):
        at = len(m.points)
        ribs = [(20.6, 0.10, 3.1, 0.04), (18.5, 0.75, 3.0, 0.30), (15.0, 1.25, 2.85, 0.75), (9.0, 1.45, 2.7, 1.1), (0.0, 1.5, 2.6, 1.2), (-19.8, 1.5, 2.6, 1.2)]
        for s in (1, -1):
            for low, high, color in ((-1.0, 0.0, (60, 30, 30)), (0.0, 0.16, (60, 30, 30)), (0.16, 0.8, navy), (0.8, 1.0, WHITE)):
                p = [(x - (1 - max(v, 0)) * 1.6 * (k == 0), s * (low_ + (w - low_) * max(v, 0) ** 0.8) * (0.7 if v < 0 else 1), v * z if v > 0 else v) for k, (x, w, z, low_) in enumerate(ribs) for v in (low, high)]
                m.add(p, [f for k in range(len(ribs) - 1) for f in ((2 * k, 2 * k + 1, 2 * k + 3), (2 * k, 2 * k + 3, 2 * k + 2))], color)
        m.quad((-19.8, 1.35, 0), (-19.8, -1.35, 0), (-19.8, -1.5, 2.6), (-19.8, 1.5, 2.6), navy)
        for s in (0.6, -0.6):
            m.tube((-19.8, s, 0.35), (-20.6, s, 0.3), 0.42, 0.36, 8, DARK)
        m.points[at:] = [(a, b + y, c) for a, b, c in m.points[at:]]
    m.box((-1.2, 0, 2.75), (37.2, 9.0, 0.7), WHITE)
    m.quad((17.4, 4.5, 3.1), (17.4, -4.5, 3.1), (15.6, -4.5, 1.7), (15.6, 4.5, 1.7), WHITE)

    def cabin_deck(z, high, front, back, wide, lean):
        """One deck: a white body whose front leans back, with a long band of windows."""
        o = lambda x, y, h: (x - (lean * h if x > 0 else 0), y, z + h)
        c = 1.8
        ring = [(front, wide - c), (front - c, wide), (back, wide), (back, -wide), (front - c, -wide), (front, -wide + c)]
        for low, top, color, paint in ((0, 0.34, WHITE, 0), (0.34, 0.80, GLASS, PANES), (0.80, 1, WHITE, 0)):
            for k in range(6):
                a, b = ring[k], ring[(k + 1) % 6]
                rear = k == 2
                m.quad(o(*a, low * high), o(*b, low * high), o(*b, top * high), o(*a, top * high), WHITE if rear else color, 0 if rear else paint)
        m.add([o(*a, high) for a in ring], [(0, k, k + 1) for k in range(1, 5)], (222, 222, 218), PLATE)
        for s in (1, -1):
            m.box(((front + back) / 2 - 2, s * (wide + 0.03), z + high * 0.12), (front - back - 8, 0.05, 0.22), navy)

    cabin_deck(3.1, 2.7, 15.2, -17.0, 5.6, 0.75)
    cabin_deck(5.9, 2.6, 9.6, -11.5, 5.0, 0.8)
    m.box((-15.5, 0, 5.85), (8.5, 10.9, 0.14), (150, 156, 160))
    # Open deck behind with seats, and on the roof the wheelhouse.
    for x in np.arange(-19.0, -12.0, 1.2):
        for y in (3.0, 0, -3.0):
            m.box((x, y, 6.2), (0.5, 2.4, 0.45), navy)
    m.rail([(-11.5, 5.3, 5.9), (-19.7, 5.3, 5.9), (-19.7, -5.3, 5.9), (-11.5, -5.3, 5.9)])
    m.rail([(15.0, 5.2, 3.1), (18.6, 4.9, 3.1), (19.4, 3.5, 3.1), (19.4, -3.5, 3.1), (18.6, -4.9, 3.1), (15.0, -5.2, 3.1)])
    m.box((16.8, 0, 3.05), (5.0, 9.8, 0.12), (150, 156, 160))
    m.rail([(-17.0, 5.5, 3.1), (-19.7, 5.5, 3.1), (-19.7, -5.5, 3.1), (-17.0, -5.5, 3.1)])
    cabin_deck(8.5, 2.2, 5.6, -0.5, 3.2, 0.55)
    m.box((2.2, 0, 10.75), (5.6, 6.0, 0.14), WHITE)
    m.lattice((-0.8, 0, 10.8), (-1.6, 0, 14.6), 0.8, 0.9)
    m.box((-0.9, 0, 12.6), (0.4, 2.8, 0.3), WHITE)
    m.box((-1.4, 0, 14.0), (0.3, 3.6, 0.1), WHITE)
    dome(m, (0.6, 1.8, 11.5), 0.5)
    m.tube((-1.4, 1.6, 14.0), (-1.4, 1.6, 17.0), 0.03, 0.02, 4, WHITE)
    for s in (1, -1):
        m.box((-9.0, s * 3.4, 9.2), (2.4, 1.0, 1.5), WHITE)
        m.box((-9.6, s * 3.4, 10.2), (0.8, 0.5, 0.6), DARK)
        for x in (-3.0, -5.0, -7.0):
            m.tube((x - 0.7, s * 4.2, 8.85), (x + 0.7, s * 4.2, 8.85), 0.34, 0.34, 8, (236, 236, 232))
        m.box((3.0, s * 5.72, 5.35), (12.0, 0.04, 0.35), (214, 82, 22))
    m.quad((-11.6, 1.0, 5.95), (-11.6, 0.0, 5.95), (-14.5, 0.0, 3.2), (-14.5, 1.0, 3.2), METAL)
    return m


def all_kinds():
    """Name, own length and half width at the water, model, blocks that cast shadows: on itself and on the water."""
    yield "sail", 10.0, 1.2, sail(False), [], []
    yield "motor", 11.0, 1.6, motor(), [], []
    yield "skiff", 6.2, 0.9, skiff(), [], []
    sails = [(-3.6, -0.7, 2.0, 3.6, -0.5, 6.0), (-2.4, -0.7, 6.0, 2.6, -0.5, 9.0), (-0.6, -0.7, 9.0, 1.8, -0.5, 12.5)]
    yield "sailing", 10.0, 1.2, fine_sail(True), [], [(-5, -1.4, 0, 3, 1.4, 1.1), *sails]
    decks = [(-17, -5.6, 3.1, 13.5, 5.6, 5.8), (-11.5, -5, 5.9, 7.5, 5, 8.5), (-0.5, -3.2, 8.5, 5, 3.2, 10.7)]
    yield "ferry", 40.0, 5.2, fine_ferry(), decks[1:], [(-19.8, -5.6, 0, 16, 5.6, 3.1), *decks]
    yield "container", 336.0, 22.0, *ships.big_box()
    yield "feeder", 222.0, 15.6, *ships.small_box()
    yield "tanker", 244.0, 20.4, *ships.tanker()
    yield "bulker", 190.0, 15.6, *ships.bulker()
    yield "sail-near", 10.0, 1.2, fine_sail(False), [], []
    yield "motor-near", 11.0, 1.6, fine_motor(), [], []
    yield "skiff-near", 6.2, 0.9, fine_skiff(), [], []


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    a = p.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    parts, kinds = [], []
    turned = lambda boxes: [[round(float(v), 1) for v in (x0, z0, -y1, x1, z1, -y0)] for x0, y0, z0, x1, y1, z1 in boxes]
    for name, long, wide, m, own, water in all_kinds():
        parts.append((name, finish(m, long, (RAIL,))))
        kinds.append({"length": long, "beam": wide, "boxes": turned(own), "shade": turned(water), "boot": {"container": 1.3, "feeder": 0.9, "tanker": 3.4, "bulker": 4.6}.get(name, 0)})
    pack(out, "boats.mesh", parts, kinds)


if __name__ == "__main__":
    main()
