"""
Grows eight kinds of trees, leaf by leaf, and pictures each from 64 sides of the upper half of the sky.

    python tree_shapes.py --out <folder>

trees.webp:  one square below the other, one for each kind in the order of trees.py. A square has
             8 x 8 pictures; the place of a picture tells the direction it was taken from (an
             octahedron, unfolded). Red and green: direction of the surface to the east and south;
             blue: below a quarter bark, above it leaves, from dark hollows to open crown; alpha:
             leaves or none. Every tree fills a box from -1 to 1 east and south and 0 to 1 upward.
tufts.webp:  for the trees nearest to the eye, one twig full of leaves for each kind. Red and green:
             lean of the leaves to the right and up; blue and alpha as above, without bark.
trees.mesh:  the same trees from flat cards with such twigs, and from tapered branches. For all kinds
             together, first the corners, one kind of value after the other: place in the box from -1
             to 1 (3 numbers of 4 bytes: east, up, south), way from there to the corner against the
             radius of the crown, for cards that turn to the eye (2 numbers of 4 bytes), place on the
             picture, wood or not, light (4 bytes), direction of the surface (4 signed bytes); then
             the triangles (4 bytes for each corner).
index.json:  sizes, and for each kind the measures it was grown with and its part of the triangles.
"""

import argparse
import json
import math
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numba
import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.cluster.vq import kmeans2
from scipy.spatial import cKDTree

FRAMES, SIZE, FINE = 8, 128, 4
TUFT = 256
KINDS = ("oak", "round", "street", "gum", "redwood", "pine", "cypress", "palm")
# Height and radius of the crown that each kind is grown with, m.
MEASURES = {"oak": (10, 6.5), "round": (14, 5.5), "street": (9, 3.6), "gum": (28, 7), "redwood": (36, 4.8), "pine": (18, 4.6), "cypress": (14, 6), "palm": (15, 2.6)}


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def sphere(random, n):
    return unit(random.normal(size=(n, 3)))


class Grower:
    """Collects leaves (middle, direction of the leaf, direction of the surface, size) and branches."""

    def __init__(self, seed):
        self.random = np.random.default_rng(seed)
        self.leaves, self.wood, self.limbs, self.fronds = [], [], [], []

    def branch(self, a, b, thick, thin, bend=0.0, steps=6, crooked=0.04):
        a, b = np.array(a, float), np.array(b, float)
        t = np.linspace(0, 1, steps + 1)[:, None]
        p = a + (b - a) * t
        p[:, 2] += bend * np.linalg.norm(b - a) * np.sin(t[:, 0] * math.pi)
        side = self.random.normal(size=3) * np.linalg.norm(b - a) * crooked
        p += np.sin(t * math.pi) * side
        self.limbs.append((p, thick, thin))
        for k in range(steps):
            self.wood.append((*p[k], *p[k + 1], thick + (thin - thick) * k / steps, thick + (thin - thick) * (k + 1) / steps))

    def puff(self, middle, radii, count, size, up=0.25, shell=0.45, ragged=0.20):
        """A clump of leaves: ragged tufts, most of them near its surface, few below."""
        r = self.random
        tufts = max(7, count // 85)
        d = sphere(r, tufts)
        d[:, 2] = np.where(d[:, 2] < -0.3, -d[:, 2] * r.random(tufts), d[:, 2])
        d = unit(d)
        way = (shell + (1 - shell) * r.random(tufts) ** 0.5) * (0.72 + 0.5 * r.random(tufts))
        k = r.integers(0, tufts, count)
        # Leaves of a tuft stand around the end of a twig that points outward.
        off = r.normal(size=(count, 3)) * ragged * (0.6 + 0.8 * r.random(tufts))[k][:, None]
        off += d[k] * (r.random(count) ** 2 * 0.22)[:, None]
        p = np.array(middle) + (d[k] * way[k][:, None] + off) * np.array(radii)
        turn = r.normal(size=(tufts, 3)) * 0.38
        n = unit(unit(d[k] / np.array(radii) * min(radii)) + turn[k] + off / ragged * 0.30 + np.array([0, 0, up]))
        leaf = unit(n + r.normal(size=(count, 3)) * 0.8)
        self.leaves.append(np.concatenate([p, leaf, n, (size * (0.6 + 0.8 * r.random(count)))[:, None]], 1))

    def spray(self, a, b, wide, count, size, hang=0.0, up=0.8):
        """Leaves or needles along a branch, in a flat fan that hangs toward its end."""
        r = self.random
        a, b = np.array(a, float), np.array(b, float)
        t = r.random(count) ** 0.8
        d = b - a
        side = unit(np.cross(d, [0, 0, 1.0]))
        off = (r.random(count) * 2 - 1) * wide * (1 - 0.75 * t)
        p = a + d * t[:, None] + side * off[:, None]
        p[:, 2] -= hang * (t**2 + (off / max(wide, 0.01)) ** 2 * 0.35) * np.linalg.norm(d) - r.normal(size=count) * 0.12 * wide
        n = unit(unit(d) * 0.55 + np.array([0, 0, up]) + side * (off / max(wide, 0.01) * 0.35)[:, None] + r.normal(size=(count, 3)) * 0.18)
        leaf = unit(n + r.normal(size=(count, 3)) * 0.6)
        self.leaves.append(np.concatenate([p, leaf, n, (size * (0.7 + 0.6 * r.random(count)))[:, None]], 1))


def crown_points(random, n, radius, low, high, wide_at=0.45, least=0.5):
    """Middles of clumps spread evenly over an egg between two heights."""
    out = []
    tries = 0
    gap = radius * 1.5 / math.sqrt(n) * 1.55
    while len(out) < n and tries < 6000:
        tries += 1
        if tries % 600 == 0:
            gap *= 0.85
        d = sphere(random, 1)[0]
        if d[2] < -0.45:
            continue
        way = least + (1 - least) * random.random() ** 0.5
        middle = low + (high - low) * wide_at
        z = middle + d[2] * way * ((high - middle) if d[2] > 0 else (middle - low))
        p = np.array([d[0] * way * radius, d[1] * way * radius, z])
        if all(np.linalg.norm(p - q) > gap for q in out):
            out.append(p)
    return out


def boughs(g, fork, ends, thick, count, split=0.5):
    """A few thick boughs, each of which splits into branches to the clumps near it."""
    ends, fork = np.array(ends), np.array(fork, float)
    way = unit((ends - fork) * (1, 1, 0.6))
    which = kmeans2(way, count, iter=20, minit="++", seed=2)[1]
    for k in range(count):
        mine = ends[which == k]
        if not len(mine):
            continue
        middle = fork + (mine.mean(0) - fork) * split
        g.branch(fork - (0, 0, thick * 0.6), middle, thick, thick * 0.62, 0.06)
        # Halfway a branch parts once more.
        for q in mine:
            t = 0.45 + 0.55 * g.random.random()
            g.branch(fork + (middle - fork) * t, q, thick * (0.62 - 0.2 * t), 0.03, 0.1, steps=5, crooked=0.07)


def broad(g, height, radius, clumps, size, bare, leaves, lean=0.0, leaf=0.16, flat=0.75, least=0.5, wide_at=0.4):
    r = g.random
    fork = np.array([lean * r.normal(), lean * r.normal(), height * bare])
    trunk = 0.022 * height + 0.05 * radius / 3
    g.branch((0, 0, -0.3), fork, trunk, trunk * 0.75)
    ends = crown_points(r, clumps, radius * (1 - size * 0.62), height * bare, height * (1 - size * 0.36), wide_at, least)
    boughs(g, fork, ends, trunk * 0.6, 5)
    for p in ends:
        c = radius * size * (0.75 + 0.5 * r.random())
        g.puff(p, (c, c, c * flat), int(leaves * (c / radius / size) ** 2), leaf)
    # The inside is full of small twigs with some leaves: light rarely falls right through.
    g.puff((0, 0, height * (0.55 + bare * 0.3)), (radius * 0.62, radius * 0.62, height * (1 - bare) * 0.34), int(leaves * clumps * 0.12), leaf, shell=0.1)


def grow(kind, seed):
    g = Grower(seed)
    r = g.random
    h, w = MEASURES[kind]
    if kind == "oak":
        broad(g, h, w, 34, 0.33, 0.13, 2100, lean=0.4, leaf=0.17, least=0.45)
    elif kind == "round":
        broad(g, h, w, 40, 0.34, 0.14, 2000, lean=0.2, leaf=0.17, flat=0.95, least=0.45)
    elif kind == "street":
        broad(g, h, w, 30, 0.36, 0.22, 1800, leaf=0.12, flat=1.0, least=0.4)
    elif kind == "gum":
        fork = np.array([0.4, -0.3, h * 0.28])
        g.branch((0, 0, -0.3), fork, 0.62, 0.5)
        ends = crown_points(r, 24, w * 0.76, h * 0.36, h * 0.93, 0.6, 0.35)
        boughs(g, fork, ends, 0.36, 4, 0.6)
        for p in ends:
            c = w * 0.33 * (0.7 + 0.6 * r.random())
            g.puff(p, (c, c, c * 0.8), int(1900 * (c / w / 0.33) ** 2), 0.2, up=0.15, shell=0.35)
    elif kind == "redwood":
        g.branch((0, 0, -0.5), (0, 0, h * 0.96), 0.7, 0.03, steps=10, crooked=0.002)
        z = h * 0.1
        while z < h * 0.985:
            t = z / h
            reach = w * min(1.0, (1.0 - t) ** 0.85 * 1.12) * (0.55 + 0.45 * min(1, t / 0.22))
            for a in np.arange(5) * 2.513 + r.random() * 6.28:
                a += r.normal() * 0.35
                l = reach * (0.68 + 0.4 * r.random())
                b = np.array([math.cos(a) * l, math.sin(a) * l, z + l * (0.10 if t < 0.8 else 0.5)])
                g.branch((0, 0, z), b, 0.07, 0.02, steps=2)
                g.spray((0, 0, z), b, 0.34 * l + 0.06, int(70 + 210 * l / w), 0.19, hang=0.33)
            # Short twigs close around the trunk.
            g.puff((0, 0, z + 0.3), (0.08 + 0.26 * reach, 0.08 + 0.26 * reach, 0.8), 260, 0.17, up=0.1, shell=0.6)
            z += 0.35 + 0.65 * (1 - t)
    elif kind == "pine":
        g.branch((0, 0, -0.4), (0.5, 0.2, h * 0.94), 0.36, 0.06, steps=8)
        for k in range(30):
            t = 0.3 + 0.68 * (k + r.random()) / 30
            a = k * 2.4 + r.normal() * 0.4
            l = w * (0.95 * math.sin(min(1, (1.12 - t) / 0.55) * 1.57)) * (0.6 + 0.45 * r.random())
            b = np.array([math.cos(a) * l + 0.5 * t, math.sin(a) * l + 0.2 * t, h * t + l * 0.22])
            g.branch((0.5 * t, 0.2 * t, h * t), b, 0.1, 0.03, steps=3)
            c = 0.5 + 0.26 * l
            for s in (0.55, 1.0):
                g.puff(b * s + np.array([0.5 * t, 0.2 * t, h * t]) * (1 - s), (c * 1.15, c * 1.15, c * 0.62), 900, 0.14, up=0.5, shell=0.3)
        g.puff((0.5, 0.2, h * 0.94), (0.9, 0.9, 1.0), 1000, 0.13)
    elif kind == "cypress":
        fork = np.array([0.5, 0.0, h * 0.3])
        g.branch((0, 0, -0.3), fork, 0.5, 0.4)
        ends = []
        for k in range(23):
            a, l = k * 2.4, w * 0.8 * math.sqrt((k + 0.4) / 23)
            p = np.array([math.cos(a) * l, math.sin(a) * l, h * (0.86 - 0.3 * (l / w) ** 2) - (r.random() ** 2) * h * 0.24])
            c = w * 0.3 * (0.8 + 0.5 * r.random())
            ends.append(p)
            g.puff(p, (c * 1.25, c * 1.25, c * 0.5), 2100, 0.14, up=0.6, shell=0.3)
        boughs(g, fork, ends, 0.3, 5)
    else:
        g.branch((0, 0, -0.2), (0.15, 0.1, h * 0.86), 0.26, 0.2, steps=10)
        head = np.array([0.15, 0.1, h * 0.87])
        for k in range(44):
            a, up = k * 2.4 + r.normal() * 0.15, 1.45 - 2.0 * (k / 44) ** 0.9
            l = w * (0.95 + 0.15 * r.random())
            d = np.array([math.cos(a) * math.cos(up), math.sin(a) * math.cos(up), math.sin(up)])
            # Each frond bends down along its way.
            before = head
            for s in range(1, 7):
                d = unit(d - np.array([0, 0, 0.10 + 0.05 * s]))
                after = before + d * l / 6
                g.fronds.append((before, after, s))
                g.spray(before, after, 0.42 * math.sin(0.5 + 2.5 * s / 7), 75, 0.10, up=0.9)
                before = after
        g.puff(head - np.array([0, 0, 0.9]), (0.42, 0.42, 1.0), 500, 0.12)
    leaves, wood = np.concatenate(g.leaves), np.array(g.wood)
    # A tree is as large as the box it is drawn in.
    top = np.quantile(leaves[:, 2], 0.9995) + 0.05
    wide = np.quantile(np.hypot(leaves[:, 0], leaves[:, 1]), 0.998) + 0.05
    leaves = leaves[(leaves[:, 2] > 0.02 * top) & (np.hypot(leaves[:, 0], leaves[:, 1]) < wide * 1.02)]
    return leaves, wood, top, wide, g


@numba.njit(cache=False)
def draw(depth, who, u, v, w, ax, ay, bx, by, number):
    """Leaves as small tilted ellipses, nearest first. a and b are the half axes on the picture."""
    n = depth.shape[0]
    for k in range(len(u)):
        ex, ey = max(abs(ax[k]), abs(bx[k])), max(abs(ay[k]), abs(by[k]))
        det = ax[k] * by[k] - ay[k] * bx[k]
        thin = abs(det) < 0.18
        for j in range(max(0, int(v[k] - ey)), min(n, int(v[k] + ey) + 2)):
            for i in range(max(0, int(u[k] - ex)), min(n, int(u[k] + ex) + 2)):
                x, y = i + 0.5 - u[k], j + 0.5 - v[k]
                if thin:
                    if abs(x) > 0.5 or abs(y) > 0.5:
                        continue
                else:
                    s, t = (x * by[k] - y * bx[k]) / det, (ax[k] * y - ay[k] * x) / det
                    if s * s + t * t > 1:
                        continue
                if w[k] > depth[j, i]:
                    depth[j, i] = w[k]
                    who[j, i] = number[k]


def direction(col, row):
    """Middle of a picture on the square, as a direction toward the eye: east, north, up."""
    x, y = col / (FRAMES - 1) * 2 - 1, row / (FRAMES - 1) * 2 - 1
    a, b = (x + y) / 2, (x - y) / 2
    # y counts south on the square.
    return unit(np.array([a, -b, max(0.0, 1 - abs(a) - abs(b))]))


def axes(d):
    """Right and up of a picture seen from d, in the space of the unit box."""
    right = np.array([-d[1], d[0], 0.0])
    if np.hypot(*right[:2]) < 1e-4:
        right = np.array([1.0, 0, 0])
    right = unit(right)
    return right, np.cross(d, right)


def picture(points, first, second, d, n, extent):
    right, up = axes(d)
    s = n / 2 / extent
    u, v, w = points @ right * s + n / 2, n / 2 - points @ up * s, points @ d
    depth, who = np.full((n, n), -1e9), np.full((n, n), -1, np.int32)
    draw(depth, who, u, v, w, first @ right * s, -(first @ up) * s, second @ right * s, -(second @ up) * s, np.arange(len(u), dtype=np.int32))
    return depth, who


def make(kind):
    leaves, wood, top, wide, grower = grow(kind, 11 + KINDS.index(kind))
    # Into the unit box: 1 in each direction from its middle.
    scale = np.array([1 / wide, 1 / wide, 2 / top])
    p, leaf, n, size = leaves[:, :3], leaves[:, 3:6], leaves[:, 6:9], leaves[:, 9:]
    side = unit(np.cross(leaf, np.random.default_rng(1).normal(size=leaf.shape)))
    a, b = side * size, np.cross(leaf, side) * size * 0.55
    # Wood as rows of round spots.
    spots = []
    for x0, y0, z0, x1, y1, z1, r0, r1 in wood:
        l = math.dist((x0, y0, z0), (x1, y1, z1))
        t = (np.arange(max(2, int(l / max(0.03, min(r0, r1) * 0.5)))) + 0.5) / max(2, int(l / max(0.03, min(r0, r1) * 0.5)))
        spots.append(np.stack([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t, r0 + (r1 - r0) * t], 1))
    spots = np.concatenate(spots)
    spots = spots[spots[:, 2] > -0.05]
    middle = np.array([0, 0, top / 2])

    # Light that reaches each leaf from the sky: seen from many sides, how often is it in front?
    open_, sum_ = np.zeros(len(p)), 0.0
    ball = sphere(np.random.default_rng(3), 60)
    ball[:, 2] = np.abs(ball[:, 2]) * 0.98 + 0.02
    ball = unit(ball)
    extent = math.hypot(wide, top / 2) * 1.02
    for d in ball:
        depth, _ = picture(p - middle, a, b, d, 220, extent)
        right, up = axes(d)
        s = 110 / extent
        i = np.clip(((p - middle) @ right * s + 110).astype(int), 0, 219)
        j = np.clip((110 - (p - middle) @ up * s).astype(int), 0, 219)
        behind = depth[j, i] - (p - middle) @ d
        weight = 0.4 + d[2]
        # Light also seeps through some leaves.
        open_ += weight * np.exp(-np.maximum(behind - 0.10, 0) / (0.07 * wide + 0.12))
        sum_ += weight
    open_ /= sum_
    lo, hi = np.quantile(open_, [0.03, 0.97])
    light = np.clip((open_ - lo) / (hi - lo), 0, 1)

    def boxed(q, move=True):
        return (q - middle if move else q) * scale

    allp = np.concatenate([boxed(p), boxed(spots[:, :3])])
    flat = np.zeros((len(spots), 3))
    big = 4 * SIZE * FINE // 4
    out = np.zeros((FRAMES * SIZE, FRAMES * SIZE, 4), np.float32)
    for row in range(FRAMES):
        for col in range(FRAMES):
            d = direction(col, row)
            right, up = axes(d)
            # Wood turns its broad side to every eye.
            wr = (right[None] * spots[:, 3:]) * scale
            wu = (up[None] * spots[:, 3:]) * scale
            _, who = picture(allp, np.concatenate([boxed(a, False), wr]), np.concatenate([boxed(b, False), wu]), d, big, math.sqrt(2) * 1.01)
            hit, isleaf = who >= 0, (who >= 0) & (who < len(p))
            image = np.zeros((big, big, 4), np.float32)
            k = who[isleaf]
            image[isleaf, 0], image[isleaf, 1] = n[k, 0], -n[k, 1]
            image[isleaf, 2] = 0.27 + 0.73 * light[k]
            wood_ = hit & ~isleaf
            image[wood_, 0], image[wood_, 1], image[wood_, 2] = d[0] * 0.5, -d[1] * 0.5, 0.12
            image[..., 3] = hit
            small = image.reshape(SIZE, big // SIZE, SIZE, big // SIZE, 4).mean((1, 3))
            share = small[..., 3:]
            small[..., :3] = np.where(share > 0, small[..., :3] / np.maximum(share, 1e-6), 0)
            # Empty places take the values beside them, so that edges do not darken when they blur.
            at = ndimage.distance_transform_edt(share[..., 0] < 0.02, return_indices=True, return_distances=False)
            small[..., :3] = small[at[0], at[1], :3]
            small[..., :2] = small[..., :2] * 0.5 + 0.5
            out[row * SIZE : (row + 1) * SIZE, col * SIZE : (col + 1) * SIZE] = small
    return kind, out, len(p), top, wide, model(kind, grower, p, n, light, top, wide), tuft(kind)


# Cards of a tree, and by how much they are turned at random.
CARDS = {"oak": (200, 3.1), "round": (200, 3.1), "street": (140, 3.1), "gum": (150, 0.5), "redwood": (240, 0.25), "pine": (170, 3.1), "cypress": (150, 3.1)}


def model(kind, g, p, n, light, top, wide):
    """Corners and triangles of a tree that is seen from near."""
    random = np.random.default_rng(5)
    place, corner, spot, normal, faces = [], [], [], [], []
    scale = np.array([1 / wide, 1 / wide, 2 / top])

    def add(points, offsets, maps, normals, triangles):
        first = sum(map(len, place))
        # From east, north, up to east, up, south.
        q = (np.asarray(points) - (0, 0, top / 2)) * scale
        place.append(np.stack([q[:, 0], q[:, 2], -q[:, 1]], 1))
        corner.append(np.asarray(offsets, float))
        spot.append(np.asarray(maps, float))
        m = np.asarray(normals, float)
        normal.append(np.stack([m[:, 0], m[:, 2], -m[:, 1]], 1))
        faces.append(np.asarray(triangles) + first)

    square = np.array([[-1, -1], [1, -1], [1, 1], [-1, 1]], float)
    two = np.array([[0, 1, 2], [0, 2, 3]])
    if kind == "palm":
        for a, b, s in g.fronds:
            d = unit(b - a)
            side = unit(np.cross(d, [0, 0, 1.0])) * 0.5
            up = unit(np.cross(side, d))
            u0, u1 = (s - 1) / 6, s / 6
            shine = 0.45 + 0.5 * max(0.0, up[2])
            add([a - side, b - side, b + side, a + side], np.zeros((4, 2)), [[u0, 1, 0, shine], [u1, 1, 0, shine], [u1, 0, 0, shine], [u0, 0, 0, shine]], np.tile(up, (4, 1)), two)
    else:
        count, turn = CARDS[kind]
        some = random.choice(len(p), 14000, replace=False)
        # Leaves in the dark middle of the crown need fewer cards.
        some = some[random.random(len(some)) < 0.25 + light[some]]
        middle = kmeans2(p[some], count, iter=12, minit="++", seed=3)[0]
        near = cKDTree(middle).query(p)[1]
        size = np.bincount(near, minlength=count)
        for k in np.flatnonzero(size > 8):
            mine = near == k
            c, m = p[mine].mean(0), unit(n[mine].mean(0))
            reach = np.sqrt(((p[mine] - c) ** 2).sum(1).mean()) * (1.75 if kind != "redwood" else 1.6)
            a = (random.random() * 2 - 1) * turn
            t = square @ np.array([[math.cos(a), math.sin(a)], [-math.sin(a), math.cos(a)]]) * reach / wide
            uv = square * (0.5, -0.5) + 0.5
            if random.random() < 0.5:
                uv[:, 0] = 1 - uv[:, 0]
            add(np.tile(c, (4, 1)), t, np.column_stack([uv, np.zeros(4), np.full(4, light[mine].mean())]), np.tile(m, (4, 1)), two)
    if kind == "redwood":
        # The leader: twigs around the trunk up to a pointed top.
        for t in np.linspace(0.55, 0.975, 16):
            reach = wide * (0.13 + 0.8 * (1 - t))
            uv = square * (0.5, -0.5) + 0.5
            add(np.tile([0.0, 0.0, top * t], (4, 1)), square * reach / wide, np.column_stack([uv, np.zeros(4), np.full(4, 0.55 + 0.4 * t)]), np.tile([0.0, 0.0, 1.0], (4, 1)), two)
    limbs = sorted(g.limbs, key=lambda l: -l[1])[: 1 if kind in ("redwood", "palm") else 26]
    for path, thick, thin in limbs:
        sides, every = (6, 2) if thick > 0.18 else (3, 3)
        at = list(range(0, len(path) - 1, every)) + [len(path) - 1]
        rings, out = [], []
        for i in at:
            d = unit(path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)])
            x = unit(np.cross(d, [0.3, 1, 0.1]))
            a = np.arange(sides) / sides * 2 * math.pi
            o = np.cos(a)[:, None] * x + np.sin(a)[:, None] * np.cross(d, x)
            rings.append(path[i] + o * (thick + (thin - thick) * i / (len(path) - 1)))
            out.append(o)
        t = []
        for r in range(len(at) - 1):
            for s in range(sides):
                q, w = r * sides + s, r * sides + (s + 1) % sides
                t += [(q, w, w + sides), (q, w + sides, q + sides)]
        v = np.concatenate(rings)
        # Wood lies in the shade of its crown.
        shine = 0.5 + 0.4 * np.clip(1 - v[:, 2] / top, 0, 1)
        add(v, np.zeros((len(v), 2)), np.column_stack([np.full(len(v), 0.5), np.full(len(v), 0.5), np.ones(len(v)), shine]), np.concatenate(out), t)
    return [np.concatenate(a) for a in (place, corner, spot, normal, faces)]


def tuft(kind):
    """One twig with its leaves, as they are seen from outside the crown."""
    r = np.random.default_rng(40 + KINDS.index(kind))
    n = TUFT * 2
    if kind == "palm":
        # A whole frond from left to right, its leaflets on both sides.
        t = np.repeat(np.linspace(0.02, 0.99, 95), 2)
        s = np.tile([1.0, -1.0], 95)
        l = 0.43 * np.sin(0.35 + 2.65 * t) ** 0.8
        lean = 0.35 + 0.5 * t
        d = np.stack([np.sin(lean), np.cos(lean) * s], 1)
        root = np.stack([t, np.full(len(t), 0.5)], 1)
        middle, half, thin = root + d * l[:, None] / 2, l / 2, np.full(len(t), 0.0055)
        shine = 0.75 + 0.25 * r.random(len(t))
        tilt = d * 0.5
        height = r.random(len(t))
    else:
        needles = kind in ("redwood", "pine")
        count = {"gum": 620, "redwood": 5200, "pine": 2600, "cypress": 2600}.get(kind, 1500)
        # Small side twigs in all directions; those of redwoods hang.
        twigs = 95 if kind == "redwood" else 30
        a = r.random(twigs) * 2 * math.pi
        end = np.stack([np.cos(a), np.sin(a)], 1) * (0.16 + 0.24 * r.random(twigs) ** 0.6)[:, None]
        k = r.integers(0, twigs, count)
        t = r.random(count) ** 0.7
        way = np.stack([np.cos(a), np.sin(a)], 1)[k]
        if kind == "redwood":
            start = np.stack([(r.random(twigs) - 0.5) * 0.66, 0.05 + (r.random(twigs) - 0.3) * (0.62 - 0.3 * r.random(twigs))], 1)
            end = np.stack([start[:, 0] * 0.45 + r.normal(size=twigs) * 0.05, -0.17 - 0.1 * r.random(twigs)], 1) * (0.7 + 0.6 * r.random(twigs))[:, None]
            way = unit(end)[k]
            middle = 0.5 + (start[k] + end[k] * t[:, None]) * (1, -1)
        else:
            middle = 0.5 + end[k] * t[:, None] * (1, -1) + r.normal(size=(count, 2)) * (0.022 if needles else 0.045)
        turn = np.arctan2(-way[:, 1], way[:, 0]) + r.normal(size=count) * (0.8 if needles else 1.4)
        if kind == "gum":
            turn = math.pi / 2 + r.normal(size=count) * 0.5
        long, wide = {"gum": (0.034, 0.2), "redwood": (0.019, 0.22), "pine": (0.030, 0.12), "cypress": (0.015, 0.45), "oak": (0.017, 0.6), "street": (0.022, 0.62)}.get(kind, (0.021, 0.6))
        half = long * (0.7 + 0.6 * r.random(count))
        d = np.stack([np.cos(turn), np.sin(turn)], 1)
        thin = half * wide * (0.6 + 0.6 * r.random(count))
        height = r.random(twigs)[k] * 0.5 + r.random(count) * 0.35 + t * 0.4
        shine = np.clip(1.25 * height - 0.12, 0, 1)
        tilt = (middle - 0.5) * (1.5, -1.5) + r.normal(size=(count, 2)) * 0.3
        keep = np.hypot(*(middle - 0.5).T) + half < 0.49
        middle, half, d, thin, height, shine, tilt = (v[keep] for v in (middle, half, d, thin, height, shine, tilt))
    depth, who = np.full((n, n), -1e9), np.full((n, n), -1, np.int32)
    ax, ay = d[:, 0] * half * n, d[:, 1] * half * n
    bx, by = -d[:, 1] * thin * n, d[:, 0] * thin * n
    draw(depth, who, middle[:, 0] * n, middle[:, 1] * n, height, ax, ay, bx, by, np.arange(len(half), dtype=np.int32))
    hit = who >= 0
    image = np.zeros((n, n, 4), np.float32)
    image[hit, :2], image[hit, 2], image[hit, 3] = np.clip(tilt[who[hit]], -1, 1), 0.27 + 0.73 * shine[who[hit]], 1
    small = image.reshape(TUFT, 2, TUFT, 2, 4).mean((1, 3))
    share = small[..., 3:]
    small[..., :3] /= np.maximum(share, 1e-6)
    at = ndimage.distance_transform_edt(share[..., 0] < 0.02, return_indices=True, return_distances=False)
    small[..., :3] = small[at[0], at[1], :3]
    small[..., :2] = small[..., :2] * 0.5 + 0.5
    return small


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    p.add_argument("--only")
    a = p.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    kinds = a.only.split(",") if a.only else KINDS
    with ProcessPoolExecutor(8) as pool:
        done = list(pool.map(make, kinds))
    for kind, image, count, top, wide, parts, _ in done:
        print(f"{kind}: {count} leaves, {len(parts[4])} triangles from near, {top:.1f} m high, {wide:.1f} m to the side, {image[..., 3].mean():.2f} filled")
    for name, pictures in (("trees", [d[1] for d in done]), ("tufts", [d[6] for d in done])):
        im = Image.fromarray((np.clip(np.concatenate(pictures), 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA")
        im.save(out / f"{name}.webp", quality=88, alpha_quality=92, method=5, exact=True)
        print(f"{name}.webp {(out / f'{name}.webp').stat().st_size / 1e6:.1f} MB")
    corners, triangles, faces, kinds = 0, 0, [], []
    for kind, _, _, top, wide, parts, _ in done:
        faces.append(parts[4] + corners)
        kinds.append({"name": kind, "height": round(top, 2), "radius": round(wide, 2), "from": triangles, "triangles": len(parts[4])})
        corners, triangles = corners + len(parts[0]), triangles + len(parts[4])
    place, corner, spot, normal = (np.concatenate([d[5][k] for d in done]) for k in range(4))
    data = place.astype("<f4").tobytes() + corner.astype("<f4").tobytes() + (np.clip(spot, 0, 1) * 255 + 0.5).astype(np.uint8).tobytes()
    data += np.column_stack([np.round(np.clip(normal, -1, 1) * 127), np.zeros(corners)]).astype(np.int8).tobytes() + np.concatenate(faces).astype("<u4").tobytes()
    (out / "trees.mesh").write_bytes(data)
    print(f"trees.mesh {len(data) / 1e6:.2f} MB, {triangles} triangles")
    (out / "index.json").write_text(json.dumps({"frames": FRAMES, "size": SIZE * FRAMES, "tuft": TUFT, "corners": corners, "kinds": kinds}), "utf-8")


if __name__ == "__main__":
    main()
