"""
Builds the aircraft that stand on the airports and fly between them: small ones from plain measures, no
make in particular, and the airliners of airliners.py after the measures of real types.

    python parked.py --out <folder>

parked.mesh: for all kinds together first the corners, one kind of value after the other: place in
             meters from the ground below the middle of the wing (3 numbers of 4 bytes: ahead, up,
             right), color (4 bytes; the last one says what the paint of each aircraft changes: 0
             nothing, 1 the body, 2 fin and tips, 3 the engines, 4 wings; on airliners also 5 the fin, 6
             wheels with their legs, 7 the fan; 8 the blades of a propeller), then the triangles (4 bytes for each corner).
index.json:  for each kind its name, the class of place it stands on (airfield.py), how often it does,
             its size, place of the nose wheel, middle height and radius of the body, the box around
             the fin (back, front, foot, top), and its part of the triangles, its outline from above for the shadow, and its propellers. Airliners also have the code
             of their type and `skin`: what the shader needs to draw windows and doors, see airliners.py.
"""

import argparse
import json
import math
from pathlib import Path

import numpy as np

from airliners import AIRLINERS
from plain import BODY, DARK, ENGINE, GLASS, METAL, TRIM, WHITE, WING, Model, between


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
    m.box((2.52, 0, up), (0.05, 0.14, 1.88), DARK, PROP)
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
        m.box((2.72, y, 1.38), (0.05, 0.16, 2.1), DARK, PROP)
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
        m.box((4.62, 0, z - 0.05), size, DARK, PROP)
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
    m.box((2.14, 0, z), (0.05, 0.13, 1.8), (96, 70, 44), PROP)
    # Its tail rests on the ground.
    a = math.atan2(z - 0.30, 5.2)
    pivot = (0.95, 0.31)
    m.points = [(pivot[0] + (x - pivot[0]) * math.cos(a) - (u - pivot[1]) * math.sin(a), y, pivot[1] + (u - pivot[1]) * math.cos(a) + (x - pivot[0]) * math.sin(a)) for x, y, u in m.points]
    m.wheel(-4.05, 0, 0.09, 0.05)
    m.beamlike((-4.05, 0, 0.12), (-4.2, 0, 0.36), 0.05, METAL)
    return m


# Blades of a propeller; they are not drawn while it turns.
PROP = 8
# Middle and radius of each propeller: ahead, right, up, m; how far it leans back, rad.
PROPS = {
    "high": [[2.55, 0, 1.25, 0.94, 0]],
    "low": [[2.55, 0, 1.0, 0.94, 0]],
    "taildragger": [[1.96, 0, 1.51, 0.90, 0.19]],
    "twin": [[2.75, 2.35, 1.38, 1.05, 0], [2.75, -2.35, 1.38, 1.05, 0]],
    "utility": [[4.65, 0, 1.70, 1.33, 0]],
}
# The small ones from above, see Plane.outline.
OUTLINES = {
    "high": {"hull": [2.6, -4.7, 0.5, 1.4], "wing": [0.72, 1.6, 0.5, 1.1, 5.5, 2.25], "tail": [-3.75, 0.95, -3.95, 0.62, 1.65, 1.5]},
    "low": {"hull": [2.6, -4.7, 0.5, 1.2], "wing": [0.72, 1.6, 0.5, 1.1, 5.5, 0.95], "tail": [-3.75, 0.95, -3.95, 0.62, 1.65, 1.25]},
    "taildragger": {"hull": [2.1, -4.3, 0.36, 1.2], "wing": [0.85, 1.6, 0.62, 1.2, 5.3, 2.05], "tail": [-3.4, 1.1, -3.7, 0.75, 1.35, 0.8]},
    "twin": {"hull": [4.7, -5.9, 0.62, 1.6], "wing": [1.35, 2.3, 0.45, 1.15, 7.4, 1.4], "tail": [-4.6, 1.35, -5.1, 0.8, 2.5, 1.9]},
    "utility": {"hull": [4.6, -7.1, 0.78, 1.9], "wing": [0.85, 2.0, 0.3, 1.0, 7.9, 3.1], "tail": [-5.9, 1.35, -6.15, 0.9, 3.1, 2.65]},
    "business": {"hull": [7.5, -8.5, 0.92, 1.8], "wing": [0.3, 4.2, -3.6, 1.0, 8.0, 1.3], "tail": [-7.2, 1.7, -8.4, 0.75, 2.8, 5.4]},
}


def all_kinds():
    """Name, class of place, how often, nose wheel, middle height and radius of the body, model."""
    yield "high", "small", 42, 1.75, 1.3, 0.55, light(True)
    yield "low", "small", 34, 1.75, 1.1, 0.55, light(False)
    yield "taildragger", "small", 12, 1.75, 1.3, 0.45, taildragger()
    yield "twin", "twin", 58, 3.7, 1.65, 0.75, twin()
    yield "utility", "twin", 42, 3.3, 1.95, 0.9, utility()
    yield "business", "business", 100, 5.0, 1.75, 0.95, liner(16.0, 16.0, 0.95, 1.75, (1.75,), 7, business=True)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    a = p.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    places, colors, faces, kinds, corners, count = [], [], [], [], 0, 0

    def add(name, where, often, wheel, body, m, fin_box=None):
        nonlocal corners, count
        q, c = np.array(m.points), np.array(m.colors, np.uint8)
        places.append(np.stack([q[:, 0], q[:, 2], -q[:, 1]], 1))
        colors.append(c)
        faces.append(np.array(m.faces) + corners)
        fin = q[(c[:, 3] == TRIM) & (np.abs(q[:, 1]) < 0.6)]
        box = fin_box or (fin[:, 0].min(), fin[:, 0].max(), fin[:, 2].min(), fin[:, 2].max())
        kinds.append({"name": name, "class": where, "often": often, "length": round(float(np.ptp(q[:, 0])), 1), "span": round(float(np.ptp(q[:, 1])), 1), "height": round(float(q[:, 2].max()), 1), "wheel": wheel, "body": list(body), "fin": [round(float(v), 2) for v in box], "from": count, "triangles": len(m.faces)})
        corners, count = corners + len(q), count + len(m.faces)
        print(kinds[-1])

    for name, where, often, wheel, middle, radius, m in all_kinds():
        add(name, where, often, wheel, (middle, radius), m)
        kinds[-1] |= {"outline": OUTLINES[name], "props": PROPS.get(name, [])}
    for p in AIRLINERS:
        m = p.build()
        add(p.name, p.place, p.often, round(p.nose_at, 2), (p.floor, p.body[1]), m, p.fin_box)
        outline = {k: [round(float(v), 2) for v in row] for k, row in p.outline().items()}
        kinds[-1] |= {"icao": p.icao, "skin": p.shader_numbers(), "outline": outline}
    data = np.concatenate(places).astype("<f4").tobytes() + np.concatenate(colors).tobytes() + np.concatenate(faces).astype("<u4").tobytes()
    (out / "parked.mesh").write_bytes(data)
    (out / "index.json").write_text(json.dumps({"corners": corners, "kinds": kinds}), "utf-8")
    print(f"parked.mesh {len(data) / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
