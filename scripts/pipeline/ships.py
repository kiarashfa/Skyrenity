"""
Shapes of the large ships for boats.py, from plain measures, no ship in particular: two container ships,
a tanker and a bulk carrier. x ahead, y left, z up from the water, in meters.

What the shader draws on a surface is told by the last byte of its color; some of them use the other
three bytes for measures instead of a color:
    HULL   1  paint of small boats, by chance     CANVAS 2  cloth, by chance
    BOXES  3  containers: number of the bay * 2 + end, row and tier at this corner
    HOUSE  4  wall with windows: foot in 1/8 m, height of a floor in 1/40 m, way between windows in 1/40 m
    GLASS  5  panes with bars between them
    SIDE   6  side of a ship: its color by chance, red below, streaks of rust
    BAND   7  color of the company, by chance
    RAIL   8  bars with air between them: height at this corner (0 or 255), size of a cross brace in 1/20 m
              (0: posts and rails), tone (and 8 when it stands upright)
    PLATE  9  painted steel with stains
"""

import math

import numpy as np

from parked import Model as Plain

HULL, CANVAS, BOXES, HOUSE, PANES, SIDE, BAND, RAIL, PLATE = 1, 2, 3, 4, 5, 6, 7, 8, 9
WHITE, STEEL, DARK, GLASS = (228, 228, 222), (142, 146, 148), (52, 54, 57), (24, 30, 36)
RED_DECK, GREEN_DECK, GRAY_DECK = (100, 57, 48), (62, 94, 78), (112, 116, 116)
ORANGE, YELLOW, BUFF = (214, 82, 22), (206, 160, 44), (196, 178, 136)
FLOOR = 2.9
ROW, TIER = 2.52, 2.7

# Strokes of the letters on a grid of 4 by 6.
LETTERS = {
    "A": [(0, 0, 1.6, 6), (1.6, 6, 2.4, 6), (2.4, 6, 4, 0), (0.7, 2, 3.3, 2)],
    "B": [(0, 0, 0, 6), (0, 6, 3.2, 6), (3.2, 6, 3.8, 5.2), (3.8, 5.2, 3.8, 4), (3.8, 4, 3.2, 3.2), (0, 3.2, 3.2, 3.2), (3.2, 3.2, 4, 2.4), (4, 2.4, 4, 0.8), (4, 0.8, 3.2, 0), (3.2, 0, 0, 0)],
    "E": [(0, 0, 0, 6), (0, 6, 4, 6), (0, 3, 3.2, 3), (0, 0, 4, 0)],
    "G": [(4, 5, 3.2, 6), (3.2, 6, 0.8, 6), (0.8, 6, 0, 5), (0, 5, 0, 1), (0, 1, 0.8, 0), (0.8, 0, 3.2, 0), (3.2, 0, 4, 1), (4, 1, 4, 2.8), (4, 2.8, 2.2, 2.8)],
    "I": [(0.4, 0, 0.4, 6)],
    "K": [(0, 0, 0, 6), (0, 2.4, 4, 6), (1.3, 3.6, 4, 0)],
    "L": [(0, 6, 0, 0), (0, 0, 4, 0)],
    "M": [(0, 0, 0, 6), (0, 6, 2, 2.5), (2, 2.5, 4, 6), (4, 6, 4, 0)],
    "N": [(0, 0, 0, 6), (0, 6, 4, 0), (4, 0, 4, 6)],
    "O": [(0.8, 0, 3.2, 0), (3.2, 0, 4, 1), (4, 1, 4, 5), (4, 5, 3.2, 6), (3.2, 6, 0.8, 6), (0.8, 6, 0, 5), (0, 5, 0, 1), (0, 1, 0.8, 0)],
    "R": [(0, 0, 0, 6), (0, 6, 3.2, 6), (3.2, 6, 4, 5.2), (4, 5.2, 4, 3.8), (4, 3.8, 3.2, 3), (3.2, 3, 0, 3), (1.8, 3, 4, 0)],
    "S": [(4, 5, 3.2, 6), (3.2, 6, 0.8, 6), (0.8, 6, 0, 5), (0, 5, 0, 4), (0, 4, 0.8, 3.2), (0.8, 3.2, 3.2, 2.8), (3.2, 2.8, 4, 2), (4, 2, 4, 1), (4, 1, 3.2, 0), (3.2, 0, 0.8, 0), (0.8, 0, 0, 1)],
    "W": [(0, 6, 1, 0), (1, 0, 2, 4), (2, 4, 3, 0), (3, 0, 4, 6)],
    "Y": [(0, 6, 2, 3), (4, 6, 2, 3), (2, 3, 2, 0)],
}


def text_width(words, high):
    return sum({" ": 3.2, "I": 2.4}.get(c, 5.6) * high / 6 for c in words)


class Model(Plain):
    """The builder of the aircraft with what ships need besides."""

    def quad(self, a, b, c, d, color, paint=0):
        self.add([a, b, c, d], [(0, 1, 2), (0, 2, 3)], color, paint)

    def tube(self, a, b, r0, r1=None, sides=8, color=STEEL, paint=0, caps=True):
        a, b = np.array(a, float), np.array(b, float)
        d = (b - a) / np.linalg.norm(b - a)
        s = np.cross(d, (0, 0, 1.0) if abs(d[2]) < 0.9 else (1.0, 0, 0))
        s /= np.linalg.norm(s)
        u, r1 = np.cross(s, d), r0 if r1 is None else r1
        turn = [(math.cos(2 * math.pi * k / sides), math.sin(2 * math.pi * k / sides)) for k in range(sides)]
        p = [q + r * (c * s + n * u) for q, r in ((a, r0), (b, r1)) for c, n in turn]
        f = [t for k in range(sides) for t in ((k, (k + 1) % sides, (k + 1) % sides + sides), (k, (k + 1) % sides + sides, k + sides))]
        if caps:
            f += [(sides, sides + k, sides + k + 1) for k in range(1, sides - 1)]
        self.add(p, f, color, paint)

    def wall(self, middle, size, foot, floor=FLOOR, gap=2.6, roof=WHITE):
        """A block of rooms: windows on all sides, a plain roof."""
        (x, y, z), (a, b, c) = middle, (v / 2 for v in size)
        color = (round(foot * 8), round(floor * 40), round(gap * 40))
        ring = [(x + a, y + b), (x - a, y + b), (x - a, y - b), (x + a, y - b)]
        for k in range(4):
            (p, q), (r, s) = ring[k], ring[(k + 1) % 4]
            self.quad((p, q, z - c), (r, s, z - c), (r, s, z + c), (p, q, z + c), color, HOUSE)
        self.quad(*((p, q, z + c) for p, q in ring), roof, PLATE)

    def rail(self, line, high=1.1, brace=0.0, tone=0):
        """Railing or lattice that stands on a line of places."""
        n = len(line)
        self.add([*line, *((x, y, z + high) for x, y, z in line)], [f for k in range(n - 1) for f in ((k, k + 1, n + k + 1), (k, n + k + 1, n + k))], (0, round(brace * 20), tone), RAIL)
        self.colors[-n:] = [(255, round(brace * 20), tone, RAIL)] * n

    def lattice(self, a, b, wide, brace, tone=0):
        """A square beam of braces between two places."""
        a, b = np.array(a, float), np.array(b, float)
        d = (b - a) / np.linalg.norm(b - a)
        s = np.cross(d, (0, 0, 1.0) if abs(d[2]) < 0.9 else (1.0, 0, 0))
        s = s / np.linalg.norm(s) * wide / 2
        u = np.cross(s, d)
        edge = [s + u, u - s, -s - u, s - u]
        for k in range(4):
            i, j = edge[k], edge[(k + 1) % 4]
            mark = tone + (8 if abs(d[2]) > 0.7 else 0)
            low, high = (0, round(brace * 20), mark, RAIL), (255, round(brace * 20), mark, RAIL)
            self.quad(a + i, b + i, b + j, a + j, low[:3], RAIL)
            self.colors[-4:] = [low, low, high, high]
            self.beamlike(a + i, b + i, wide * 0.09, ((228, 228, 222), STEEL, YELLOW, DARK)[tone])

    def text(self, words, start, along, high, color, thick=0.16, paint=0):
        """Letters on an upright wall, from `start` on; `along` is the direction of reading."""
        start, along = np.array(start, float), np.array(along, float)
        unit, x = high / 6, 0.0
        for letter in words:
            for a, b, c, d in LETTERS.get(letter, []):
                p, q = np.array((a, b), float) * unit, np.array((c, d), float) * unit
                way = (q - p) / np.linalg.norm(q - p)
                side, more = np.array((-way[1], way[0])) * high * thick / 2, way * high * thick * 0.42
                spots = [p - more - side, q + more - side, q + more + side, p - more + side]
                self.quad(*(start + along * (x + s[0]) + np.array((0, 0, s[1])) for s in spots), color, paint)
            x += text_width(letter, high)


def ship_hull(m, long, beam, top, rake, entry, under=3.0, stern=0.62, deck=RED_DECK, bulwark=1.1):
    """
    Side of a ship, its deck and its transom. `top(x)` is the upper edge of the side, `rake` how far the
    bow leans forward, `entry` the share of the length that the bow takes at the water and at the deck.
    Gives the half width of the deck at a place.
    """
    half, high = long / 2, top(long / 2)

    def stem(z):
        return half - rake * (1 - max(z, 0.0) / high) ** 1.25

    def tail(z):
        return -half + 0.035 * long * max(0.0, 1 - max(z, 0.0) / (0.55 * high)) ** 1.6

    def wide(x, z):
        t = min(1.0, max(0.0, z / high))
        ahead = entry[0] + (entry[1] - entry[0]) * t**0.8
        d = max(0.0, stem(z) - x) / (ahead * long)
        front = 1.0 if d >= 1 else (1 - (1 - d) ** (1.9 + 0.9 * t)) ** (0.92 - 0.12 * t)
        e = max(0.0, x - tail(z)) / (0.17 * long)
        full = stern + (0.96 - stern) * min(1.0, t * 1.9) ** 0.8
        back = 1.0 if e >= 1 else full + (1 - full) * math.sin(e * math.pi / 2)
        return max(0.12, beam / 2 * front * back * (1 - 0.10 * max(0.0, -z) / under))

    places = np.concatenate([[0, 0.004, 0.012, 0.025, 0.045, 0.07, 0.10, 0.14, 0.19, 0.25], np.linspace(0.33, 0.80, 7), [0.86, 0.91, 0.95, 0.98, 1.0]])
    levels = [-1.0, 0.0, 0.08, 0.2, 0.36, 0.55, 0.76, 1.0]
    n = len(levels)
    for side in (1, -1):
        p, f = [], []
        for s in places:
            for v in levels:
                # The highest level follows the edge of the deck.
                x = stem(high * max(v, 0)) * (1 - s) + tail(high * max(v, 0)) * s
                z = -under if v < 0 else v * top(x)
                p.append((x, side * wide(x, z), z))
        for r in range(len(places) - 1):
            for k in range(n - 1):
                a = r * n + k
                f += [(a, a + 1, a + n + 1), (a, a + n + 1, a + n)]
        m.add(p, f, (0, 0, 0), SIDE)
    last = [(tail(z), wide(tail(z), z), z) for z in [-under, *(v * top(-half) for v in levels[1:])]]
    m.add([(x, s * y, z) for x, y, z in last for s in (1, -1)], [t for k in range(n - 1) for t in ((2 * k, 2 * k + 1, 2 * k + 3), (2 * k, 2 * k + 3, 2 * k + 2))], (0, 0, 0), SIDE)

    def at_deck(x):
        return wide(x, top(x) - bulwark)

    xs = [x for x in np.concatenate([half - rake * 0.08 - np.array([0.5, 2, 5, 9, 14, 20, 28, 40, 55]) * long / 300, np.linspace(half - 0.25 * long, -half + 0.3, 14)])]
    p = [(x, s * at_deck(x), top(x) - bulwark) for x in xs for s in (1, -1)]
    m.add(p, [t for k in range(len(xs) - 1) for t in ((2 * k, 2 * k + 1, 2 * k + 3), (2 * k, 2 * k + 3, 2 * k + 2))], deck, PLATE)
    # Bulb of the bow, just under the water; anchors.
    m.loft([(stem(0) + 5.5, -2.7, 0.2, 0.2), (stem(0) + 4.6, -2.6, 1.5, 1.6), (stem(0) + 2, -2.4, 2.2, 2.5), (stem(0) - 8, -2.4, 2.3, 2.6)], 10, (112, 42, 34), PLATE)
    for s in (1, -1):
        x, z = half - 0.052 * long, high * 0.66
        m.box((x, s * (wide(x, z) + 0.1), z), (2.4, 0.7, 2.6), DARK)
        m.box((x, s * (wide(x, z - 1.4) + 0.3), z - 1.5), (3.2, 0.5, 0.8), DARK)
    return at_deck


def island(m, x, y_wide, deep, z, floors, beam, bridge=True, lines=True):
    """A deck house: floors with walkways and railings, and the bridge with its wings on top."""
    top = z + floors * FLOOR
    m.wall((x, 0, (z + top) / 2), (deep, y_wide, top - z), z)
    for k in range(1, floors + 1):
        h = z + k * FLOOR
        out = 1.5 if k % 2 else 1.0
        m.box((x - 0.8, 0, h), (deep + 2.4, y_wide + 2 * out, 0.16), WHITE)
        a, b, c = x + deep / 2 + 0.3, x - deep / 2 - 1.9, y_wide / 2 + out
        m.rail([(a, c, h), (b, c, h), (b, -c, h), (a, -c, h)])
        # Stairs behind, from floor to floor.
        side = 1 if k % 2 else -1
        m.quad((b + 0.1, side * 2.2, h - FLOOR), (b + 1.0, side * 2.2, h - FLOOR), (b + 1.0, -side * 1.4, h), (b + 0.1, -side * 1.4, h), STEEL)
    if not bridge:
        return top
    # The bridge reaches over the full width, glass leaning forward.
    w, d = beam / 2 - 0.3, deep * 0.72
    f = x + deep / 2 + 0.4
    m.box((f - d * 0.5, 0, top + 0.15), (d, 2 * w, 0.3), WHITE)
    for s in (1, -1):
        m.beamlike((f - d * 0.5, s * (w - 1.0), top), (f - d * 0.5, s * y_wide * 0.5, top - 3.6), 0.5, WHITE)
        m.box((f - d * 0.42, s * (w - 2.0), top + 0.85), (d * 0.62, 4.0, 1.2), WHITE)
    core = y_wide * 0.5 + 1.0
    back = f - d
    m.box(((f - 0.9 + back) / 2, 0, top + 0.75), (f - 0.9 - back, 2 * core, 1.0), WHITE)
    lean = 0.55
    ring = [(f - 0.9, core), (back, core), (back, -core), (f - 0.9, -core)]
    for k in range(4):
        (a, b), (c, e) = ring[k], ring[(k + 1) % 4]
        g = lambda p, q: (p + (lean if p > back else 0), q + (0.25 if q > 0 else -0.25))
        m.quad((a, b, top + 1.25), (c, e, top + 1.25), (*g(c, e), top + 2.7), (*g(a, b), top + 2.7), GLASS, PANES)
    m.box(((f + back) / 2, 0, top + 2.9), (f - back + 0.8, 2 * core + 1.4, 0.4), WHITE)
    roof = top + 3.1
    m.rail([(f - 0.6, core, roof), (back, core, roof), (back, -core, roof), (f - 0.6, -core, roof), (f - 0.6, core, roof)])
    # Mast with radars, domes and lamps.
    c = (f + back) / 2
    m.lattice((c, 0, roof), (c, 0, roof + 9.5), 1.7, 1.5)
    m.box((c + 0.6, 0, roof + 5.0), (2.4, 3.6, 0.2), WHITE)
    m.box((c + 1.2, 0, roof + 5.7), (0.5, 5.2, 0.55), WHITE)
    m.box((c, 0, roof + 9.6), (1.8, 6.5, 0.2), WHITE)
    m.box((c, 1.4, roof + 10.3), (0.4, 3.4, 0.4), WHITE)
    m.tube((c, -2.6, roof + 9.6), (c, -2.6, roof + 13.4), 0.07, 0.03, 4, WHITE)
    m.tube((c, 0, roof + 9.6), (c, 0, roof + 12.6), 0.1, 0.05, 4, WHITE)
    for s, r in ((1, 1.1), (-1, 0.8)):
        dome(m, (c - 1.0, s * core * 0.62, roof + 1.7), r)
        m.tube((c - 1.0, s * core * 0.62, roof), (c - 1.0, s * core * 0.62, roof + 1.3), 0.3, 0.3, 6, WHITE)
    if lines:
        for s in (1, -1):
            m.beamlike((c, s * 3.0, roof + 9.6), (c - 6, s * core, roof), 0.05, DARK)
    return roof


def dome(m, middle, r, color=WHITE):
    x, y, z = middle
    at = len(m.points)
    m.loft([(math.sin(a) * r, 0, max(0.02, math.cos(a) * r), max(0.02, math.cos(a) * r)) for a in np.linspace(-1.55, 1.55, 6)], 10, color, 0)
    m.points[at:] = [(x + b, y + c, z + a) for a, b, c in m.points[at:]]


def funnel(m, x, y, z, size, high):
    """Chimney with the band of the company, louvers and pipes."""
    a, b = size
    for low, top, color, paint in ((0, 0.42, WHITE, PLATE), (0.42, 0.82, WHITE, BAND), (0.82, 1.0, DARK, 0)):
        rings = []
        for h in (low * high, top * high):
            s = 1 - 0.10 * h / high
            rings.append([(x - 0.09 * h + a / 2 * s * i, y + b / 2 * s * j, z + h) for i, j in ((1, 0.62), (0.72, 1), (-0.8, 1), (-1, 0.75), (-1, -0.75), (-0.8, -1), (0.72, -1), (1, -0.62))])
        m.add(rings[0] + rings[1], [f for k in range(8) for f in ((k, (k + 1) % 8, (k + 1) % 8 + 8), (k, (k + 1) % 8 + 8, k + 8))] + [(8, 8 + k, 9 + k) for k in range(1, 7)], color, paint)
    t = z + high
    for i, j in ((0.18, 0.2), (0.18, -0.2), (-0.14, 0.22), (-0.14, -0.22), (0.02, 0)):
        m.tube((x - 0.09 * high + i * a, y + j * b, t - 0.5), (x - 0.09 * high + i * a - 0.7, y + j * b, t + 1.7), 0.36, 0.33, 8, DARK)


def lifeboat(m, x, y, z, long=9.0):
    m.loft([(x + long * s, z, w, h) for s, w, h in ((0.5, 0.1, 0.3), (0.42, 0.8, 0.9), (0.2, 1.35, 1.35), (-0.25, 1.35, 1.35), (-0.44, 1.0, 1.1), (-0.5, 0.5, 0.7))], 10, ORANGE, 0)
    at = len(m.points) - 60
    m.points[at:] = [(a, b + y, c) for a, b, c in m.points[at:]]
    m.box((x - long * 0.12, y, z + 1.45), (long * 0.3, 1.5, 0.7), ORANGE)
    for s in (0.34, -0.34):
        m.beamlike((x + long * s, y * 0.90, z - 2.2), (x + long * s, y, z + 2.6), 0.35, WHITE)


def winches(m, x, z, wide, turn=1):
    """Mooring gear on a deck."""
    for s in (1, -1):
        m.tube((x, s * wide * 0.2, z + 0.9), (x, s * wide * 0.55, z + 0.9), 0.7, 0.7, 8, GREEN_DECK)
        m.box((x, s * wide * 0.17, z + 0.7), (1.6, 0.8, 1.4), GREEN_DECK)
        for d in (3.5, 6.5):
            for k in (0.0, 0.9):
                m.tube((x + turn * d + k, s * wide * 0.62, z), (x + turn * d + k, s * wide * 0.62, z + 0.9), 0.28, 0.28, 6, DARK)


def foremast(m, x, z, high):
    m.tube((x, 0, z), (x, 0, z + high), 0.45, 0.2, 6, WHITE)
    m.box((x, 0, z + high * 0.72), (1.2, 2.6, 0.15), WHITE)
    for s in (1, -1):
        m.beamlike((x, 0, z + high * 0.7), (x - high * 0.3, s * 1.8, z), 0.22, WHITE)


def side_rail(m, at_deck, top, xs, bulwark):
    for s in (1, -1):
        m.rail([(x, s * (at_deck(x) - 0.15), top(x) - bulwark) for x in xs])


def ramp(x, a, b):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def hull_blocks(long, beam, deck, at_deck):
    """Blocks that stand for the hull in its shadow, narrower toward the bow."""
    half = long / 2
    steps = [half - long * s for s in (0.2, 0.12, 0.075, 0.045, 0.02)]
    blocks = [(-half + 2, -beam / 2, 0, steps[0], beam / 2, deck)]
    for a, b in zip(steps, steps[1:]):
        w = at_deck((a + b) / 2)
        blocks.append((a - 7, -w, 0, b, w, deck + (3 if b > half - 0.09 * long else 0)))
    return blocks


def container_ship(long, beam, deck, bays, houses, seed, name, front, tiers, rows_most):
    """`bays` are the middles of the stacks along the ship, `houses` its islands: place, floors, funnel."""
    m, random = Model(), np.random.default_rng(seed)
    half = long / 2
    wall = 1.2

    def top(x):
        return deck + wall + 4.2 * ramp(x, half - 0.105 * long, half - 0.075 * long) + 1.6 * ramp(x, half - 0.075 * long, half)

    at_deck = ship_hull(m, long, beam, top, 0.052 * long, (0.30, 0.17), deck=GRAY_DECK, bulwark=wall)
    stacks, blocks = {}, []
    hatch = 2.0
    for b, x in enumerate(bays):
        narrow = min(at_deck(x + 6.1), at_deck(x - 6.1))
        rows = min(rows_most, int((2 * narrow - 0.6) / ROW))
        # Stacks stay low enough to see over them from the bridge, and high behind it.
        ahead = x > houses[0][0]
        share = (half - x) / (half - houses[0][0])
        most = round(front[0] + (front[1] - front[0]) * min(1.0, share)) if ahead else tiers
        if x < -half + 0.09 * long:
            most -= 2
        base, short = random.random(), random.integers(0, rows)
        highs = []
        for r in range(rows):
            high = most - (random.random() < 0.35) - (random.random() < 0.13) * int(random.integers(1, 4))
            if base < 0.28 and abs(r - short) < 4:
                high -= int(random.integers(1, 4))
            if r in (0, rows - 1):
                high = min(high, most - 1)
            highs.append(max(1, high))
        stacks[b] = (x, rows, highs)
        foot = top(x) - wall + hatch
        w = rows * ROW / 2
        m.box((x, 0, foot - hatch / 2), (12.6, 2 * w - 1.0, hatch), GREEN_DECK if seed % 2 else STEEL, PLATE)
        blocks.append((x, w, foot + float(np.mean(highs)) * TIER))
        for r, high in enumerate(highs):
            y0, y1 = -w + r * ROW + 0.03, -w + (r + 1) * ROW - 0.03
            x0, x1, z1 = x - 6.1, x + 6.1, foot + high * TIER

            def corner(i, j, t):
                return (x1 if i else x0, y1 if j else y0, foot + t * TIER), (b * 2 + i, r + j, t, BOXES)

            def face(*those):
                m.quad(*(p for p, _ in those), (0, 0, 0), BOXES)
                m.colors[-4:] = [c for _, c in those]

            face(corner(0, 0, high), corner(1, 0, high), corner(1, 1, high), corner(0, 1, high))
            for i in (0, 1):
                # The order of the corners makes the face look outward.
                face(corner(i, 1 - i, 0), corner(i, i, 0), corner(i, i, high), corner(i, 1 - i, high))
            for j, other in ((0, highs[r - 1] if r else 0), (1, highs[r + 1] if r + 1 < rows else 0)):
                if other < high:
                    face(corner(j, j, other), corner(1 - j, j, other), corner(1 - j, j, high), corner(j, j, high))
        # Bridge for lashing behind each bay: posts, walkways and braces.
        lash = x - 6.1 - 0.95
        if all(abs(lash - h[0]) > 9 for h in houses) and x > -half + 12:
            for level in (0, TIER * 1.0, TIER * 2.0):
                m.box((lash, 0, foot + level), (0.9, 2 * w, 0.14), STEEL)
            for off in (-0.42, 0.42):
                m.rail([(lash + off, w, foot - hatch), (lash + off, -w, foot - hatch)], hatch + TIER * 2 + 1.0, 2.5, 1)
            for s in (1, -1):
                m.box((lash, s * (w - 0.1), foot + TIER), (0.8, 0.25, TIER * 2 + hatch), STEEL)
    boxes = []
    for x, floors, chimney in houses:
        z = top(x) - wall
        broad = min(2 * at_deck(x) - 5.0, beam * 0.74)
        deep = 12.0 if not chimney or len(houses) == 1 else 14.0
        if chimney and len(houses) > 1:
            h = island(m, x, broad * 0.8, deep, z, floors, beam, bridge=False)
            funnel(m, x, 0, h, (10.5, 8.0), 13.0)
            boxes += [(x - 7, -broad * 0.4, z, x + 7, broad * 0.4, h), (x - 6, -4, h, x + 5, 4, h + 13)]
            m.lattice((x + 5, broad * 0.3, h), (x + 5, broad * 0.3, h + 7), 1.2, 1.2)
        else:
            h = island(m, x, broad, deep, z, floors, beam)
            boxes += [(x - deep / 2, -broad / 2, z, x + deep / 2, broad / 2, h - 3), (x - 1, -beam / 2, h - 5, x + 6, beam / 2, h)]
            if chimney:
                funnel(m, x - 14.0, 0, z + 9, (9.0, 7.4), floors * FLOOR - 1.0)
                m.wall((x - 13.5, 0, z + 4.5), (13.0, broad * 0.8, 9.0), z)
                boxes.append((x - 19, -4, z, x - 9, 4, z + 8 + floors * FLOOR))
            for s in (1, -1):
                lifeboat(m, x - 1.0, s * (broad / 2 + 2.6), z + 8.6)
    bow = half - 0.045 * long
    winches(m, bow - 6, top(bow) - wall, at_deck(bow - 4), 1)
    foremast(m, bow - 1, top(bow) - wall, 13.0)
    # Breakwater before the first stacks.
    x = max(bays) + 9.5
    w = at_deck(x) - 1.0
    m.quad((x + 1.5, w, top(x) - wall), (x + 1.5, -w, top(x) - wall), (x, -w, top(x) + 4.2), (x, w, top(x) + 4.2), WHITE, PLATE)
    winches(m, -half + 5, top(-half) - wall, at_deck(-half + 4), -1)
    side_rail(m, at_deck, top, np.linspace(half - 0.12 * long, -half + 0.4, 24), 0.1)
    tall = deck * 0.52
    for s in (1, -1):
        wide = text_width(name, tall)
        begin = 0.02 * long + s * wide / 2
        m.text(name, (begin, s * (beam / 2 + 0.09), deck * 0.30), (-s, 0, 0), tall, WHITE)
    # A pilot ladder amidships.
    for s in (1, -1):
        m.rail([(-0.16 * long, s * (beam / 2 + 0.14), 1.5), (-0.16 * long + 7.5, s * (beam / 2 + 0.14), deck)], 1.0, 0.0, 2)
    shade = hull_blocks(long, beam, deck, at_deck)
    runs, run = [], []
    for b in sorted(blocks, key=lambda v: v[0]):
        if run and (b[0] - run[-1][0] > 18 or len(run) == 7):
            runs.append(run)
            run = []
        run.append(b)
    runs.append(run)
    shade += [(r[0][0] - 6, -max(q[1] for q in r) * 0.97, deck, r[-1][0] + 6, max(q[1] for q in r) * 0.97, float(np.mean([q[2] for q in r]))) for r in runs]
    return m, boxes, shade


def big_box():
    """336 meters: the bridge stands far ahead of the engine."""
    houses = [(66.0, 9, False), (-88.0, 5, True)]
    bays = [141 - 14.4 * k for k in range(5)] + [51.0 - 14.4 * k for k in range(9)] + [-103.5 - 14.4 * k for k in range(4)]
    return container_ship(336, 45.6, 15.5, bays, houses, 5, "SKYREN", (4, 7), 8, 17)


def small_box():
    """222 meters, an older ship with everything aft."""
    bays = [90 - 14.3 * k for k in range(10)] + [-86.5 - 0.0]
    return container_ship(222, 32.2, 11.5, bays, [(-56.0, 7, True)], 8, "BAYLINE", (3, 5), 4, 12)


def tanker():
    """244 meters, for oil; half loaded."""
    m = Model()
    long, beam, deck, wall = 244.0, 42.0, 12.5, 1.1
    half = long / 2

    def top(x):
        return deck + wall + 2.6 * ramp(x, half - 22, half - 14) + 1.0 * ramp(x, half - 14, half)

    at_deck = ship_hull(m, long, beam, top, 7.0, (0.17, 0.11), stern=0.66, deck=RED_DECK, bulwark=wall)
    d = deck
    # Pipes along the middle on low frames, with a catwalk above, and the manifold amidships.
    for y in (-3.6, -2.5, -1.4, 1.4, 2.5, 3.6):
        m.tube((92, y, d + 1.5), (-74, y, d + 1.5), 0.36, 0.36, 7, (176, 178, 172) if abs(y) > 2 else RED_DECK)
    for x in np.arange(-72, 92, 8.0):
        m.box((x, 0, d + 0.6), (0.4, 9.0, 1.2), RED_DECK)
    m.box((9, 0, d + 3.0), (166, 1.3, 0.12), STEEL)
    for s in (0.65, -0.65):
        m.rail([(92, s, d + 3.0), (-74, s, d + 3.0)])
    for x in np.arange(-70, 92, 16.0):
        m.box((x, 0, d + 1.9), (0.25, 1.2, 2.2), STEEL)
    for k, x in enumerate((-4.5, -1.5, 1.5, 4.5, 7.5)):
        m.tube((x, 17.5, d + 1.9), (x, -17.5, d + 1.9), 0.42, 0.42, 8, (176, 178, 172) if k % 2 else (170, 60, 44))
        for s in (1, -1):
            m.tube((x, s * 17.5, d + 1.9), (x, s * 18.1, d + 1.9), 0.62, 0.62, 8, DARK)
            m.box((x, s * 15.5, d + 1.2), (0.3, 0.4, 1.4), RED_DECK)
    for s in (1, -1):
        m.box((1.5, s * 17.4, d + 0.5), (16, 3.4, 0.9), STEEL)
        # Cranes for the hoses.
        m.tube((12.5, s * 11, d), (12.5, s * 11, d + 11), 0.95, 0.8, 10, WHITE)
        m.box((12.5, s * 11, d + 11.6), (2.4, 2.2, 2.0), WHITE)
        m.beamlike((12.5, s * 11, d + 11.8), (-6.0, s * 11.5, d + 13.5), 0.8, WHITE)
        m.beamlike((12.5, s * 11, d + 8.0), (3.5, s * 11.3, d + 12.4), 0.35, STEEL)
    # Tanks: hatches, vents and cross frames on both sides.
    for x in np.arange(-66, 92, 24.0):
        for s in (1, -1):
            m.tube((x, s * 11.5, d), (x, s * 11.5, d + 1.1), 1.0, 1.0, 10, RED_DECK)
            m.tube((x + 5, s * 8.5, d), (x + 5, s * 8.5, d + 3.0), 0.16, 0.16, 6, WHITE)
            m.box((x + 5, s * 8.5, d + 3.0), (0.6, 0.6, 0.5), (170, 60, 44))
            m.box((x - 7, s * 13, d + 0.35), (0.5, 13.5, 0.7), RED_DECK)
            m.tube((x + 11, s * 5.6, d), (x + 11, s * 5.6, d + 2.6), 0.35, 0.35, 6, (170, 60, 44))
            m.box((x + 11, s * 5.6, d + 2.9), (1.8, 0.4, 0.4), (170, 60, 44))
    # Place for a helicopter to winch: a yellow ring on the deck.
    ring = [(-38 + r * math.cos(a), 14 + r * math.sin(a), d + 0.06) for r in (3.6, 4.2) for a in np.linspace(0, 2 * math.pi, 25)]
    m.add(ring, [f for k in range(24) for f in ((k, k + 1, k + 26), (k, k + 26, k + 25))], YELLOW)
    x = -half + 36
    broad = 29.0
    h = island(m, x, broad, 13.0, d, 6, beam)
    m.text("NO SMOKING", (x + 6.6, -text_width("NO SMOKING", 2.0) / 2, d + 2 * FLOOR + 0.45), (0, 1, 0), 2.0, (176, 30, 24), 0.2)
    m.wall((x - 15, 0, d + 4.4), (17, 20.0, 8.8), d)
    funnel(m, x - 15, 0, d + 8.8, (9.5, 7.6), 14.5)
    for s in (1, -1):
        m.tube((x - 10, s * 8, d + 8.8), (x - 10, s * 8, d + 11.6), 0.9, 0.9, 8, WHITE)
        m.tube((x - 8, s * 14.2, d + 3), (x - 8, s * 14.2, d + 9), 0.55, 0.4, 8, WHITE)
        m.beamlike((x - 8, s * 14.2, d + 9), (x - 15, s * 15, d + 11), 0.45, WHITE)
    # Lifeboat on its slide over the stern.
    at = len(m.points)
    lifeboat(m, 0, 0.0, 0, 9.5)
    c, n = math.cos(0.6), math.sin(0.6)
    m.points[at:] = [(-half + 6 + (a * c + e * n) * -1, b, d + 8 + (a * -n + e * c)) for a, b, e in m.points[at:]]
    for s in (1.3, -1.3):
        m.beamlike((-half + 13, s, d + 10.8), (-half + 1, s, d + 3.4), 0.35, WHITE)
        m.beamlike((-half + 11, s, d), (-half + 11, s, d + 9.4), 0.35, WHITE)
    winches(m, half - 17, top(half - 14) - wall, at_deck(half - 14), 1)
    winches(m, -half + 9, d, at_deck(-half + 6), -1)
    for x in (62, 30, -30):
        winches(m, x, d, 26, 1)
    foremast(m, half - 13, top(half - 13) - wall, 12)
    side_rail(m, at_deck, top, np.linspace(half - 26, -half + 0.4, 20), wall)
    x = -half + 36
    boxes = [(x - 6.5, -broad / 2, d, x + 6.5, broad / 2, h - 3), (x - 3, -beam / 2, h - 5.6, x + 6, beam / 2, h), (x - 20, -4, d, x - 10, 4, d + 23)]
    shade = [*hull_blocks(long, beam, d, at_deck), *boxes]
    return m, boxes, shade


def bulker():
    """190 meters, five holds and four cranes, high out of the water."""
    m = Model()
    long, beam, deck, wall = 190.0, 32.2, 11.8, 1.0
    half = long / 2

    def top(x):
        return deck + wall + 2.8 * ramp(x, half - 17, half - 12) + 0.8 * ramp(x, half - 12, half)

    at_deck = ship_hull(m, long, beam, top, 6.5, (0.18, 0.11), stern=0.64, deck=RED_DECK, bulwark=wall)
    d = deck
    holds = [66.0, 37.0, 8.0, -21.0, -50.0]
    for k, x in enumerate(holds):
        w, l = (15.0, 17.5) if k == 0 else (17.5, 20.0)
        m.box((x, 0, d + 1.1), (l + 1, w + 1, 2.2), RED_DECK, PLATE)
        # Two covers that fold, with ribs.
        for s in (1, -1):
            m.box((x + s * l / 4, 0, d + 2.6), (l / 2 - 0.15, w, 0.9), GREEN_DECK, PLATE)
            for r in np.linspace(-0.4, 0.4, 5):
                m.box((x + s * l / 4 + r * l / 2, 0, d + 3.12), (0.25, w - 0.4, 0.18), GREEN_DECK)
        for s in (1, -1):
            for q in np.linspace(-0.45, 0.45, 9):
                m.box((x + q * l, s * (w / 2 + 0.75), d + 1.1), (0.18, 0.5, 2.0), RED_DECK)
    for k, x in enumerate((51.5, 22.5, -6.5, -35.5)):
        m.tube((x, 0, d), (x, 0, d + 11.5), 1.5, 1.35, 12, BUFF)
        m.box((x, 0, d + 0.9), (5.5, 9.0, 1.8), WHITE, PLATE)
        # House of the crane with its cabin, jib lying forward or aft.
        m.box((x, 0, d + 14.2), (3.6, 3.6, 5.6), BUFF)
        m.box((x - 0.6, 0, d + 18.2), (2.0, 2.8, 2.6), BUFF)
        m.box((x + 2.2, 1.0, d + 13.6), (1.3, 1.5, 1.9), GLASS, PANES)
        tip = (x + 25.5, 0.0, d + 9.6 + (2.2 if k == 1 else 0))
        for s in (1.1, -1.1):
            m.beamlike((x + 1.8, s, d + 12.4), (tip[0], s * 0.45, tip[2]), 0.75, BUFF)
        for q in np.linspace(0.12, 0.95, 7):
            a = np.array((x + 1.8, 0, d + 12.4)) * (1 - q) + np.array(tip) * q
            m.box(a, (0.3, 2.2 * (1 - q * 0.55), 0.3), BUFF)
        for s in (0.5, -0.5):
            m.beamlike((x - 0.4, s, d + 19.3), (tip[0], s * 0.5, tip[2] + 0.4), 0.10, DARK)
        # The grab lies on deck.
        m.box((x + 3.5, 5.6, d + 1.5), (2.6, 2.2, 2.6), DARK)
    x = -half + 22.5
    broad = 23.0
    h = island(m, x, broad, 11.5, d, 5, beam)
    m.wall((x - 11.5, 0, d + 3.6), (11, 15, 7.2), d)
    funnel(m, x - 11.5, 0, d + 7.2, (7.4, 6.2), 12.0)
    for s in (1, -1):
        lifeboat(m, x - 2.0, s * (broad / 2 + 2.3), d + 8.0, 7.5)
    winches(m, half - 14, top(half - 11) - wall, at_deck(half - 11), 1)
    winches(m, -half + 6.5, d, at_deck(-half + 4), -1)
    foremast(m, half - 10.5, top(half - 10.5) - wall, 11)
    side_rail(m, at_deck, top, np.linspace(half - 20, -half + 0.4, 18), wall)
    boxes = [(x - 5.7, -broad / 2, d, x + 5.7, broad / 2, h - 3), (x - 2, -beam / 2, h - 5.6, x + 6, beam / 2, h), (x - 15, -3, d, x - 8, 3, d + 19)]
    shade = [*hull_blocks(long, beam, d, at_deck), *boxes]
    boxes += [(q - 1.8, -1.8, d, q + 1.8, 1.8, d + 17) for q in (51.5, 22.5, -6.5, -35.5)]
    return m, boxes, shade
