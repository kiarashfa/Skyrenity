"""
Builds the boats and ships that lie in the harbors and sail on the water, from plain measures.

    python boats.py --out <folder>

boats.mesh and index.json hold them the way parked.py does with its aircraft: place in meters from the
water below the middle (ahead, up, right), color, triangles. The last byte of a color says what changes
from boat to boat: 0 nothing, 1 the hull, 2 canvas, 3 containers.
"""

import argparse
import json
from pathlib import Path

import numpy as np

from parked import DARK, GLASS, METAL, Model

HULL, CANVAS, BOXES = 1, 2, 3
WHITE, DECK, TEAK, RED = (232, 232, 228), (214, 210, 198), (150, 116, 78), (122, 40, 34)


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
    m = Model()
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
    m = Model()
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
    m = Model()
    hull(m, [(3.1, 0.05, 0.95, 0.02, 0.05), (1.9, 0.85, 0.85, 0.5, 0.3), (-0.6, 1.1, 0.72, 0.9, 0.35), (-3.0, 1.05, 0.7, 0.9, 0.25)])
    m.box((0.2, 0, 1.05), (0.9, 0.8, 0.75), WHITE)
    m.add([(0.7, -0.55, 1.1), (0.7, 0.55, 1.1), (0.45, 0.5, 1.75), (0.45, -0.5, 1.75)], [(0, 1, 2), (0, 2, 3)], GLASS)
    m.box((-3.2, 0, 0.75), (0.45, 0.4, 0.95), DARK)
    m.box((-1.3, 0, 0.85), (0.5, 1.5, 0.3), (40, 60, 110), CANVAS)
    return m


def ferry():
    """A catamaran of forty meters for commuters."""
    m = Model()
    for y in (-4.2, 4.2):
        at = len(m.points)
        hull(m, [(20.0, 0.15, 3.0, 0.05, 0.4), (15.0, 1.15, 2.8, 0.75, 1.2), (0.0, 1.45, 2.6, 1.2, 1.4), (-20.0, 1.45, 2.6, 1.2, 1.1)], paint=0, color=(30, 62, 112))
        m.points[at:] = [(a, b + y, c) for a, b, c in m.points[at:]]
    m.box((-1.5, 0, 2.9), (37.0, 11.0, 0.8), WHITE)
    m.box((-2.5, 0, 4.7), (31.0, 10.6, 2.9), WHITE)
    m.box((-2.5, 0, 4.9), (30.0, 10.7, 1.2), GLASS)
    m.box((-4.0, 0, 7.4), (24.0, 9.6, 2.5), WHITE)
    m.box((-3.0, 0, 7.6), (21.0, 9.7, 1.1), GLASS)
    m.box((7.0, 0, 9.4), (5.0, 7.0, 2.2), WHITE)
    m.box((7.3, 0, 9.7), (4.8, 7.1, 1.0), GLASS)
    m.box((-3.5, 0, 6.2), (34.0, 10.9, 0.18), (30, 62, 112))
    for y in (-3.8, 3.8):
        m.box((-13.0, y, 9.6), (2.2, 1.2, 2.2), DARK)
    m.box((4.5, 0, 12.6), (0.3, 0.3, 4.6), METAL)
    for y in (-4.4, 4.4):
        m.box((-10.0, y, 9.2), (9.0, 0.06, 0.9), METAL)
    return m


def cargo():
    """A container ship of three hundred meters."""
    m, random = Model(), np.random.default_rng(4)
    hull(m, [(150.0, 1.0, 19.0, 0.3, 4), (138.0, 11.0, 17.5, 4.0, 9), (118.0, 19.0, 15.5, 13.0, 12), (90.0, 21.4, 14.5, 20.0, 12), (-110.0, 21.4, 14.5, 21.0, 12), (-148.0, 20.0, 15.0, 13.0, 6)], deck=(110, 62, 52), below=RED, color=(40, 52, 74))
    m.box((-86.0, 0, 30.0), (13.0, 40.0, 32.0), WHITE)
    m.box((-86.0, 0, 44.2), (13.4, 42.6, 2.0), GLASS)
    m.box((-86.0, 0, 47.0), (9.0, 20.0, 2.4), WHITE)
    m.box((-108.0, 0, 33.0), (10.0, 11.0, 30.0), (52, 70, 110))
    m.box((-86.0, 0, 55.0), (1.0, 1.0, 15.0), METAL)
    m.box((134.0, 0, 26.0), (0.8, 0.8, 16.0), METAL)
    tones = ((150, 52, 40), (44, 78, 124), (170, 112, 44), (62, 104, 82), (178, 178, 172), (112, 60, 52), (46, 56, 74), (196, 150, 60))
    for bay in range(17):
        x = 112.0 - 12.9 * bay - (22.0 if bay > 14 else 0)
        if -96 < x < -76:
            continue
        rows = 16 if x < 96 else 12
        for row in range(rows):
            high = int(random.integers(3, 8)) if bay else 3
            # A stack shows a few colors, not each of its containers.
            y, z = (row - (rows - 1) / 2) * 2.5, 15.0
            while high > 0:
                n = min(high, int(random.integers(1, 4)))
                m.box((x, y, z + n * 1.3), (12.2, 2.44, 2.6 * n), tones[int(random.integers(0, len(tones)))])
                z, high = z + 2.6 * n, high - n
    return m


def all_kinds():
    """Name, own length and half width at the water, model."""
    yield "sail", 10.0, 1.2, sail(False)
    yield "motor", 11.0, 1.6, motor()
    yield "skiff", 6.2, 0.9, skiff()
    yield "sailing", 10.0, 1.2, sail(True)
    yield "ferry", 40.0, 5.2, ferry()
    yield "cargo", 300.0, 21.0, cargo()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    a = p.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    places, colors, faces, kinds, corners, count = [], [], [], [], 0, 0
    for name, long, wide, m in all_kinds():
        q = np.array(m.points)
        places.append(np.stack([q[:, 0], q[:, 2], -q[:, 1]], 1))
        colors.append(np.array(m.colors, np.uint8))
        faces.append(np.array(m.faces) + corners)
        kinds.append({"name": name, "length": long, "beam": wide, "from": count, "triangles": len(m.faces)})
        corners, count = corners + len(q), count + len(m.faces)
        print(kinds[-1])
    data = np.concatenate(places).astype("<f4").tobytes() + np.concatenate(colors).tobytes() + np.concatenate(faces).astype("<u4").tobytes()
    (out / "boats.mesh").write_bytes(data)
    (out / "index.json").write_text(json.dumps({"corners": corners, "kinds": kinds}), "utf-8")
    print(f"boats.mesh {len(data) / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
