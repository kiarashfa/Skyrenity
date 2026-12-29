"""Turns the licensed Cessna 177 model into the files that the simulator draws.

    blender -b --factory-startup --python scripts/pipeline/aircraft.py -- <model folder> <out folder>

The model folder holds `cessna-177b.fbx` with its color pictures, and `cessna-177b.glb`, the same
model with the maps for shading and roughness.

Out come `exterior.glb` (one mesh for the skin and one for the glass) and `shade.webp`. Axes of the
result: x right, y up, z back, in meters. The origin is the handbook datum on the propeller axis.
"""

import json
import math
import os
import struct
import sys
import tempfile

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import people  # noqa: E402

# The middle of the model, its propeller, and how its size compares with the handbook.
CENTER = 46.3475
HUB_AHEAD = -53.602
HUB_UP = -6.2815
HUB_STATION = -0.533
WIDE, LONG = 0.989, 0.998

SHEETS = {"Carlingue": 0, "Ailes": 1, "Part_01": 2}
CABIN = ("Int_Cloison", "Int_Sieges")
# Glass has an outer and an inner pane in the source; one of them is enough.
PANES = ("Glass_01", "Glass_04", "Glass_06", "Glass_07", "Glass_09")

PARTS = [
    "airframe", "flapLeft", "flapRight", "aileronLeft", "aileronRight", "tailplane", "tab",
    "rudder", "spinner", "blades", "noseStrut", "noseWheel", "gearLeft", "wheelLeft",
    "gearRight", "wheelRight", "cowlFlapLeft", "cowlFlapRight", "headPilot", "headCoPilot", "cabinSkin",
]  # fmt: skip
P = {name: k for k, name in enumerate(PARTS)}
# What a surface is: how it is colored and lit.
PLAIN, SIDE, TOP, CABIN_KIND, RED, GREEN, WHITE, BEACON, BLADE, LANDING, TAXI, STROBE = range(12)
# What covers the cabin, in the order of the trim colors that the simulator knows; 0 keeps its own color.
OWN, SEAT, INSERT, THREAD, BELT, BAND, WALL, LINING, CARPET, GLOWING = range(10)
# Lines along the side walls of the cabin: height at z 2.2, and how it changes backward.
SILL, BAND_TOP, BAND_LOW = (-0.130, -0.038), (-0.2945, -0.046), (-0.490, -0.037)
# Pieces that this file adds have no place in the shading maps.
ADDED = 4
# What can be chosen on the outside: a group and a choice. The number of a piece is its place here plus one, and is
# kept above the lowest three bits of the column that tells its sheet.
FITTINGS = [
    "com.whips", "com.bent", "com.blades", "nav.whiskers", "nav.bars", "tail.blade", "tail.whip",
    "belly.blades", "belly.stubs", "gps.dome", "wicks.on", "wheels.fairings", "map.dash",
]  # fmt: skip
fitted = lambda name: 8 * (FITTINGS.index(name) + 1)


def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=path)
    groups = {}
    for o in bpy.data.objects:
        if o.type == "MESH":
            name = o.material_slots[0].material.name.split(".")[0]
            groups.setdefault(name, []).append(o)
    return groups


def corners(objects, share=1.0, weld=0.0):
    """
    Position, normal and texture place of every triangle corner, as (n, 3, k) arrays. A share below
    one simplifies the shape to that part of its triangles. Points closer than `weld` meters become
    one point.
    """
    out = []
    if share < 1:
        for o in objects:
            for kind, settings in (
                ("WELD", {"merge_threshold": 1e-6}),
                ("DECIMATE", {"ratio": share}),
            ):
                m = o.modifiers.new(kind, kind)
                for k, v in settings.items():
                    setattr(m, k, v)
    seen_by = bpy.context.evaluated_depsgraph_get()
    for o in objects:
        me = o.evaluated_get(seen_by).data
        me.calc_loop_triangles()
        n = len(me.loop_triangles)
        loops, verts = np.empty(n * 3, np.int32), np.empty(n * 3, np.int32)
        me.loop_triangles.foreach_get("loops", loops)
        me.loop_triangles.foreach_get("vertices", verts)
        co = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get("co", co)
        no = np.empty(len(me.loops) * 3, np.float32)
        me.corner_normals.foreach_get("vector", no)
        uv = np.empty(len(me.loops) * 2, np.float32)
        me.uv_layers[0].uv.foreach_get("vector", uv)
        m = np.array(o.matrix_world, np.float64)
        p = co.reshape(-1, 3).astype(np.float64)[verts] @ m[:3, :3].T + m[:3, 3]
        q = no.reshape(-1, 3).astype(np.float64)[loops] @ np.linalg.inv(m[:3, :3])
        p *= 100
        right = (p[:, 0] + CENTER) * WIDE
        back = -((p[:, 1] - HUB_AHEAD) * LONG + HUB_STATION)
        up = (p[:, 2] - HUB_UP) * LONG
        place = np.stack([right, up, back], 1)
        normal = np.stack([q[:, 0] / WIDE, q[:, 2] / LONG, -q[:, 1] / LONG], 1)
        normal /= np.linalg.norm(normal, axis=1, keepdims=True) + 1e-12
        out.append((place, normal, uv.reshape(-1, 2)[loops]))
    place, normal, uv = [np.concatenate([x[k] for x in out]).reshape(-1, 3, w) for k, w in enumerate((3, 3, 2))]
    if weld:
        points, at = np.unique(place.reshape(-1, 3), axis=0, return_inverse=True)
        tree = KDTree(len(points))
        for k, q in enumerate(points):
            tree.insert(q, k)
        tree.balance()
        first = np.arange(len(points))
        for k, q in enumerate(points):
            if first[k] == k:
                for _, other, _ in tree.find_range(q, weld):
                    if other > k and first[other] == other:
                        first[other] = k
        place = points[first[at.ravel()]].reshape(place.shape)
    return [place, normal, uv]


def pieces(place):
    """Number of the connected piece that each triangle belongs to."""
    _, at = np.unique((place.reshape(-1, 3) * 2e4).round().astype(np.int64), axis=0, return_inverse=True)
    at = at.reshape(-1, 3)
    label = np.arange(at.max() + 1)
    while True:
        low = label[at].min(1)
        new = label.copy()
        for k in range(3):
            np.minimum.at(new, at[:, k], low)
        new = new[new]
        if (new == label).all():
            break
        label = new
    return np.unique(label[at[:, 0]], return_inverse=True)[1]


def picture(path):
    im = bpy.data.images.load(path)
    im.colorspace_settings.name = "Non-Color"
    w, h = im.size
    a = np.empty(w * h * 4, np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    return a.reshape(h, w, 4)[:, :, :3]


def surface_maps(path):
    """The shading and roughness maps of each material. They are stored upside down in this file."""
    with open(path, "rb") as f:
        b = f.read()
    n = struct.unpack("<I", b[12:16])[0]
    head, blob = json.loads(b[20 : 20 + n]), b[28 + n :]
    out = {}
    with tempfile.TemporaryDirectory() as folder:
        for m in head["materials"]:
            if m["name"] not in (*SHEETS, *CABIN):
                continue
            out[m["name"]] = {}
            for kind, index in (
                ("occlusion", m["occlusionTexture"]["index"]),
                ("roughness", m["pbrMetallicRoughness"]["metallicRoughnessTexture"]["index"]),
            ):
                image = head["images"][head["textures"][index]["source"]]
                view = head["bufferViews"][image["bufferView"]]
                at = view.get("byteOffset", 0)
                file = os.path.join(folder, f"{len(out)}-{kind}." + image["mimeType"].split("/")[1])
                with open(file, "wb") as f:
                    f.write(blob[at : at + view["byteLength"]])
                out[m["name"]][kind] = picture(file)[::-1]
    return out


def sample(pic, uv):
    h, w = pic.shape[:2]
    x = (np.floor(uv[..., 0] * w).astype(int)) % w
    y = (np.floor(uv[..., 1] * h).astype(int)) % h
    return pic[y, x]


def linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def part_of(sheet, lo, hi):
    """Which moving part a piece belongs to, from where it lies and how large it is."""
    (x, y, z), size = (lo + hi) / 2, hi - lo
    side = "Left" if x < 0 else "Right"
    if sheet == "Ailes" and size[2] < 0.8 and abs(x) > 1 and z > 3.4:
        if 2.6 < size[0] < 3:
            return P["flap" + side]
        if 1.6 < size[0] < 1.9:
            return P["aileron" + side]
    if sheet == "Ailes" and 3.45 < abs(x) < 3.8 and z > 3.75:
        return P["aileron" + side]
    if sheet != "Part_01":
        return P["airframe"]
    if size[0] > 3.4:
        return P["tailplane"]
    if size[0] > 1.6 and z > 7:
        return P["tab"]
    if abs(x) > 0.15 and 7.1 < z < 8.05:
        return P["tailplane"]
    if z > 7 and size[1] > 1.4 and size[2] < 1.4 or z > 8.4:
        return P["rudder"]
    if z < 0.68 and math.hypot(x, y) < 0.95:
        if size[0] > 0.7:
            return P["blades"]
        return P["spinner"] if math.hypot(x, y) < 0.05 and size[0] > 0.2 else P["airframe"]
    if abs(x) < 0.25 and y < -0.7 and z < 2.2:
        return P["noseWheel" if 0.34 < size[1] < 0.37 and size[0] > 0.17 else "noseStrut"]
    if abs(x) > 0.28 and y < -0.72 and 2.75 < z < 4.2:
        return P[("wheel" if 0.4 < size[1] < 0.43 and size[0] < 0.21 else "gear") + side]
    return P["airframe"]


def cabin_cover(name, place, tint, metal):
    """Which color of the trim each triangle of the cabin gets, by the rules of the cabin seen from inside."""
    out = np.zeros(len(place), int)
    which = pieces(place)
    for k in range(which.max() + 1):
        own = np.flatnonzero(which == k)
        a = place[own].reshape(-1, 3)
        lo, hi = a.min(0), a.max(0)
        (x, y, z), size = (lo + hi) / 2, hi - lo
        mean = tint[own].reshape(-1, 3).mean(0)
        red, shiny = mean[0] > 1.6 * mean[1], metal[own].mean() > 0.5
        if name == "Int_Sieges":
            if size[2] > 3:
                out[own] = CARPET
            elif red and (shiny or max(size) < 0.3 or y < -0.55):
                out[own] = BELT
            elif red and not shiny and z > 2.2:
                out[own] = SEAT
        elif size[0] > 1.0 and size[2] > 0.6:
            mid = place[own].mean(1)
            above = lambda line: mid[:, 1] > line[0] + line[1] * (mid[:, 2] - 2.2)
            wall = np.select([above(SILL), above(BAND_TOP), above(BAND_LOW)], [WALL, LINING, BAND], CARPET)
            rest = np.where(mid[:, 1] < -0.1, CARPET, WALL)
            out[own] = np.where((np.abs(mid[:, 0]) > 0.4) & (mid[:, 1] < 0.45), wall, rest)
    return out


def rod(a, b, ra, rb, sides=8):
    """A thin rod, as corners and normals."""
    a, b = Vector(a), Vector(b)
    way = (b - a).normalized()
    out = way.orthogonal().normalized()
    other = way.cross(out)
    ring = [out * math.cos(k * math.tau / sides) + other * math.sin(k * math.tau / sides) for k in range(sides)]
    p, n = [], []
    for k in range(sides):
        u, v = ring[k], ring[(k + 1) % sides]
        p += [(a + u * ra, a + v * ra, b + v * rb), (a + u * ra, b + v * rb, b + u * rb), (b + u * rb, b + v * rb, b + way * rb * 0.6)]
        n += [(u, v, v), (u, v, u), (u, v, way)]
    return np.array(p, float), np.array(n, float)


def block(corner):
    """A solid with six faces from its eight corners: four around the foot, four around the top."""
    c = np.array(corner, float)
    p, n = [], []
    for f in ((0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7), (3, 2, 1, 0)):
        q = c[list(f)]
        way = np.cross(q[1] - q[0], q[3] - q[0])
        way /= np.linalg.norm(way) + 1e-12
        if way @ (q.mean(0) - c.mean(0)) < 0:
            q, way = q[::-1], -way
        p += [q[[0, 1, 2]], q[[0, 2, 3]]]
        n += [np.tile(way, (3, 1))] * 2
    return np.array(p), np.array(n)


def dome(at, size, sides=14, rings=5):
    """Half of a ball that sits on a surface facing up, or down with a negative height."""
    at, size = np.array(at, float), np.array(size, float)
    row = lambda t: [np.array((math.cos(a) * math.cos(t), math.sin(t), math.sin(a) * math.cos(t))) for a in np.linspace(0, math.tau, sides, endpoint=False)]
    rows = [row(t) for t in np.linspace(0, math.pi / 2, rings)]
    p, n = [], []
    for lower, upper in zip(rows, rows[1:]):
        for k in range(sides):
            a, b, c, d = lower[k], lower[(k + 1) % sides], upper[(k + 1) % sides], upper[k]
            for tri in ((a, c, b), (a, d, c)):
                tri = tri if size[1] > 0 else tri[::-1]
                p.append([at + v * size for v in tri])
                n.append([v / size / np.linalg.norm(v / size) for v in tri])
    return np.array(p), np.array(n)


def moving_map():
    """The hooded map on the shield, as one sees it through the windshield: corners, normals, cover."""
    x0, y0, z0 = -0.118, 0.2245, 1.970
    us, ds = np.linspace(-0.100, 0.100, 21), np.linspace(0, 0.085, 9)
    ease = lambda t: np.clip(t, 0, 1) ** 2 * (3 - 2 * np.clip(t, 0, 1))
    grid = np.array([[(x0 + u, y0 - 0.022 + 0.092 * ease((0.100 - abs(u)) / 0.048) * (1 - ease(d / 0.085) * 0.95), z0 - d) for d in ds] for u in us])
    slope = np.cross(np.gradient(grid, axis=0), np.gradient(grid, axis=1))
    slope /= np.linalg.norm(slope, axis=-1, keepdims=True)
    slope *= np.sign(slope[..., 1].mean())
    p, n, cover = [], [], []

    def quad(corner, normal, look):
        for t in ((0, 1, 2), (0, 2, 3)):
            q, w = np.array([corner[k] for k in t]), np.array([normal[k] for k in t])
            if np.cross(q[1] - q[0], q[2] - q[0]) @ w.sum(0) < 0:
                q, w = q[::-1], w[::-1]
            p.append(q)
            n.append(w)
            cover.append(look)

    for i in range(len(us) - 1):
        for j in range(len(ds) - 1):
            at = ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))
            quad([grid[a] for a in at], [slope[a] for a in at], OWN)
        # The side toward the pilot is closed.
        a, b = grid[i, 0], grid[i + 1, 0]
        quad([a, b, b * (1, 0, 1) + (0, y0 - 0.03, 0), a * (1, 0, 1) + (0, y0 - 0.03, 0)], [(0, 0, 1)] * 4, OWN)
    w, h, y, z = 0.045, 0.0267, 0.2576, z0 + 0.002
    quad([(x0 - w, y - h, z), (x0 + w, y - h, z), (x0 + w, y + h, z), (x0 - w, y + h, z)], [(0, 0, 1)] * 4, GLOWING)
    return np.array(p), np.array(n, float), np.array(cover)


def details(place, part, kind, sheet, hinge):
    """Antennas, wicks, cowl flaps and flash lamps that the source leaves out. Places after photographs."""
    hull = place[((part == 0) | (part == P["rudder"])) & (sheet < 3)]
    tree = BVHTree.FromPolygons([tuple(v) for v in hull.reshape(-1, 3)], [(3 * i, 3 * i + 1, 3 * i + 2) for i in range(len(hull))])

    def on(x, z, up=True, y=None):
        """The place on the skin above or below a point."""
        way = Vector((0, -1 if up else 1, 0))
        hit = tree.ray_cast(Vector((x, 3 if up else -3, z)), way)[0]
        assert hit, (x, z)
        return np.array(hit)

    out = []

    def add(shape, tint, rough, metal=0.0, name="airframe", look=PLAIN, fit=0):
        p, n = shape
        # Only front sides are drawn: every triangle has to turn the way its normals say.
        wrong = (np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]) * n.sum(1)).sum(1) < 0
        p, n = p.copy(), n.copy()
        p[wrong], n[wrong] = p[wrong][:, ::-1], n[wrong][:, ::-1]
        out.append((p, n, (*tint, rough), P[name], look, metal, ADDED + fit))

    black, steel, white = (0.02, 0.02, 0.022), (0.55, 0.55, 0.56), (0.72, 0.72, 0.70)
    # Whiskers of the VOR receiver: a V that opens forward, on top of the fin.
    root = np.array((0, 1.135, 7.99))
    for s in (-1, 1):
        foot = root + (s * 0.028, 0, 0)
        fit = fitted("nav.whiskers")
        add(rod(foot, foot + (s * 0.40, 0.045, -0.40), 0.0042, 0.0024), steel, 0.3, 1.0, fit=fit)
        add(rod(root, foot + (s * 0.02, 0.002, -0.02), 0.013, 0.008), black, 0.5, fit=fit)
        # Or a bar on each side of the fin, on three feet.
        fit = fitted("nav.bars")
        side = [tree.ray_cast(Vector((s * 1.0, 0.86, z)), Vector((-s, 0, 0)))[0] for z in (7.80, 7.97, 8.14)]
        bar = [np.array(q) + (s * 0.075, 0, 0) for q in side]
        for q, r in zip(side, bar):
            add(rod(np.array(q) - (s * 0.006, 0, 0), r, 0.0055, 0.0045), white, 0.4, fit=fit)
        add(rod(bar[0] - (0, 0, 0.10), bar[2] + (0, 0, 0.10), 0.0055, 0.0055), white, 0.4, fit=fit)

    # What the wheel fairings hide: leg and fork of the nose wheel, and the caps of the hubs.
    w = (place[part == P["noseWheel"]].reshape(-1, 3).min(0) + place[part == P["noseWheel"]].reshape(-1, 3).max(0)) / 2
    crown = w + (0, 0.205, 0.022)
    add(rod(crown, crown + (0, 0.30, 0.036), 0.021, 0.021, 14), (0.60, 0.60, 0.61), 0.16, 1.0, "noseStrut")
    add(rod(crown + (0, 0.115, 0.014), crown + (0, 0.30, 0.036), 0.029, 0.029, 14), white, 0.4, 0.0, "noseStrut")
    add(rod(crown - (0.086, 0, 0), crown + (0.086, 0, 0), 0.020, 0.020, 10), white, 0.4, 0.0, "noseStrut")
    # Links that keep the wheel straight.
    knee = crown + (0, 0.085, 0.105)
    add(rod(crown + (0, 0.01, 0.01), knee, 0.010, 0.007), white, 0.4, 0.0, "noseStrut")
    add(rod(knee, crown + (0, 0.155, 0.030), 0.007, 0.010), white, 0.4, 0.0, "noseStrut")
    for s in (-1, 1):
        top, foot = crown + (s * 0.082, 0.005, 0), w + (s * 0.082, -0.014, 0)
        q = [(sx * 0.0055, 0, sz * 0.018) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        add(block([*(foot + np.array(q)), *(top + np.array(q))]), white, 0.4, 0.0, "noseStrut")
        add(rod(w + (s * 0.05, 0, 0), w + (s * 0.094, 0, 0), 0.020, 0.013, 12), steel, 0.3, 1.0, "noseWheel")
    for s, name in ((-1, "wheelLeft"), (1, "wheelRight")):
        a = place[part == P[name]].reshape(-1, 3)
        c = (a.min(0) + a.max(0)) / 2
        p, n = dome((0, 0, 0), (0.052, 0.020, 0.052), 18, 5)
        turn = np.array([[0, -s, 0], [s, 0, 0], [0, 0, 1.0]])
        add((p @ turn + c + (s * 0.045, 0, 0), n @ turn), (0.62, 0.62, 0.63), 0.25, 1.0, name)

    def blade(x, z, high, long, tint, up=True, fit=0):
        """A flat antenna that leans back."""
        foot = on(x, z, up) - (0, 0.004 if up else -0.004, 0)
        h = high if up else -high
        w, lean = 0.007, 0.35 * high
        corner = [(sx * w, 0, sz * long / 2) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        top = [(sx * w * 0.4, h, lean + sz * long * 0.24) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        add(block(foot + np.array(corner + top)), tint, 0.4, fit=fit)

    # Behind the cabin: a blade, or a thin whip that leans back.
    blade(0, 5.38, 0.17, 0.11, black, fit=fitted("tail.blade"))
    t = on(0, 5.30)
    add(rod(t - (0, 0.004, 0), t + (0, 0.02, 0.008), 0.012, 0.007, 10), black, 0.5, fit=fitted("tail.whip"))
    add(rod(t, t + (0, 0.36, 0.20), 0.0030, 0.0016, 6), steel, 0.3, 1.0, fit=fitted("tail.whip"))
    # Under the belly, for transponder and distance reader.
    for x, z in ((0.13, 2.55), (-0.13, 3.05)):
        blade(x, z, 0.075, 0.07, white, up=False, fit=fitted("belly.blades"))
        t = on(x, z, up=False)
        add(rod(t, t - (0, 0.062, 0), 0.0028, 0.0028, 6), steel, 0.3, 1.0, fit=fitted("belly.stubs"))
        add((lambda d: (d[0], d[1]))(dome(t - (0, 0.060, 0), (0.0065, 0.0065, 0.0065), 8, 3)), steel, 0.3, 1.0, fit=fitted("belly.stubs"))
        add(dome(t - (0, 0.060, 0), (0.0065, -0.0065, 0.0065), 8, 3), steel, 0.3, 1.0, fit=fitted("belly.stubs"))
    add(dome(on(0, 3.02) - (0, 0.003, 0), (0.044, 0.016, 0.056)), white, 0.4, fit=fitted("gps.dome"))
    # The two radios: bent whips over the wings, or two blades in line on the roof. The long whips are in the source.
    for s in (-1, 1):
        t = on(s * 0.86, 3.02)
        fit = fitted("com.bent")
        add(rod(t - (0, 0.004, 0), t + (0, 0.022, 0), 0.014, 0.009, 10), black, 0.5, fit=fit)
        knee = t + (0, 0.17, 0.10)
        add(rod(t, knee, 0.0045, 0.0040), white, 0.4, fit=fit)
        add(rod(knee, knee + (0, 0.035, 0.30), 0.0040, 0.0022), white, 0.4, fit=fit)
    blade(0, 2.86, 0.24, 0.15, white, fit=fitted("com.blades"))
    blade(0, 3.42, 0.24, 0.15, white, fit=fitted("com.blades"))
    # The thermometer above the windshield.
    t = on(0.20, 2.62)
    add(rod(t, t + (0, 0.050, -0.030), 0.0045, 0.0045), steel, 0.25, 1.0)
    # Wicks at the rear edges lead static electricity away.
    for name, xs in (("aileronLeft", (-5.10, -4.62, -4.14)), ("aileronRight", (5.10, 4.62, 4.14)), ("tailplane", (-1.66, -1.30, 1.30, 1.66)), ("rudder", (0.0,))):
        own = place[part == P[name]].reshape(-1, 3)
        for x in xs:
            if name == "rudder":
                edge = own[np.abs(own[:, 1] - 1.05) < 0.12]
            else:
                edge = own[np.abs(own[:, 0] - x) < 0.35]
            e = edge[edge[:, 2].argmax()].copy()
            if name != "rudder":
                e[0] = x
            add(rod(e - (0, 0, 0.012), e + (0, -0.006, 0.105), 0.0030, 0.0018, 6), black, 0.6, 0.0, name, fit=fitted("wicks.on"))
    # White flashes behind the position lights.
    for s in (-1, 1):
        tip = place[(kind == (RED if s < 0 else GREEN))].reshape(-1, 3).mean(0)
        foot = tip + (-s * 0.024, 0.0, 0.115)
        p, n = dome((0, 0, 0), (0.017, 0.030, 0.026))
        # Turned to the side.
        turn = np.array([[0, -s, 0], [s, 0, 0], [0, 0, 1.0]])
        add((p @ turn + foot, n @ turn), (0.8, 0.82, 0.85), 0.1, 0.0, "airframe", STROBE)
    NX, NZ = 14, 14
    # Cowl flaps: they follow the skin and open at their rear edge. Below each lies the dark opening.
    for s, name in ((-1, "cowlFlapLeft"), (1, "cowlFlapRight")):
        xs, zs = np.linspace(0.160, 0.305, NX + 1), np.linspace(1.110, 1.310, NZ + 1)
        grid = np.array([[on(s * x, z, up=False) for z in zs] for x in xs])
        # The flap itself is one smooth sheet, whatever small bumps the hull has there.
        u, v = np.meshgrid(xs, zs, indexing="ij")
        terms = np.stack([u * 0 + 1, u, u * u, v, v * v, u * v], -1)
        fit = np.linalg.lstsq(terms.reshape(-1, 6), grid[..., 1].ravel(), rcond=None)[0]
        sheet_ = grid.copy()
        sheet_[..., 1] = terms @ fit
        sheet_[..., 1] -= max(0, (sheet_[..., 1] - grid[..., 1]).max())
        for lift, thick, look, tint, own in ((0.0025, 0.0, PLAIN, (0.010, 0.010, 0.010), "airframe"), (0.0045, 0.0030, SIDE, (1, 1, 1), name)):
            low = (sheet_ if thick else grid) - (0, lift + thick, 0)
            high = (sheet_ if thick else grid) - (0, lift, 0)
            cells = [(i, j) for i in range(NX) for j in range(NZ)]
            faces = [[low[i, j], low[i + 1, j], low[i + 1, j + 1], low[i, j + 1]] for i, j in cells]
            if thick:
                faces += [[high[i, j], high[i, j + 1], high[i + 1, j + 1], high[i + 1, j]] for i, j in cells]
                faces += [[low[i, NZ], low[i + 1, NZ], high[i + 1, NZ], high[i, NZ]] for i in range(NX)]
                for i in (0, NX):
                    faces += [[low[i, j], low[i, j + 1], high[i, j + 1], high[i, j]] for j in range(NZ)]
            p, n = [], []
            for k, f in enumerate(faces):
                f = np.array(f)
                way = np.cross(f[1] - f[0], f[3] - f[0])
                way /= np.linalg.norm(way)
                want = np.array((0, -1, 0)) if k < NX * NZ else np.array((0, 1, 0)) if k < 2 * NX * NZ else f.mean(0) - grid.mean((0, 1))
                if way @ want < 0:
                    f, way = f[::-1], -way
                p += [f[[0, 1, 2]], f[[0, 2, 3]]]
                n += [np.tile(way, (3, 1))] * 2
            add((np.array(p), np.array(n)), tint, 0.6, 0.0, own, look)
        a, b = grid[0, 0], grid[-1, 0]
        way = (b - a) if s > 0 else (a - b)
        hinge[name] = {"at": ((a + b) / 2).round(4).tolist(), "axis": (way / np.linalg.norm(way)).round(5).tolist()}
    return out


def front_edge(p, axis, low, high):
    """The line along the front of a surface, from thin slices near its two ends."""
    a = p.reshape(-1, 3)
    lo, hi = a[:, axis].min(), a[:, axis].max()
    ends = []
    for share in (low, high):
        level = lo + (hi - lo) * share
        # Points where the edges of the triangles cross the slice.
        cut = []
        for i, j in ((0, 1), (1, 2), (2, 0)):
            s, e = p[:, i], p[:, j]
            d = e[:, axis] - s[:, axis]
            with np.errstate(divide="ignore", invalid="ignore"):
                t = (level - s[:, axis]) / d
            ok = (t >= 0) & (t <= 1)
            cut.append(s[ok] + (e - s)[ok] * t[ok, None])
        cut = np.concatenate(cut)
        near = cut[cut[:, 2] < cut[:, 2].min() + 0.02]
        ends.append(near.mean(0))
    return ends[0], ends[1]


def hinges(place, part):
    """Pivot and axis of each moving part. Positive angles follow the right-hand rule."""
    of = lambda name: place[part == P[name]]
    out = {}

    def line(name, axis, low=0.1, high=0.9):
        a, b = front_edge(of(name), axis, low, high)
        out[name] = [a, (b - a) / np.linalg.norm(b - a)]

    for name in ("flapLeft", "flapRight", "aileronLeft", "aileronRight", "tab"):
        line(name, 0)
    line("rudder", 1, 0.25, 0.75)
    for name in ("flapLeft", "flapRight"):
        # The flaps swing around a line below the wing, so they also move back.
        out[name][0] = out[name][0] + np.array([0, -0.24, 0.02])
    tail = of("tailplane").reshape(-1, 3)
    # Both sides get the same hinges, mirrored: small parts disturb the edges found above.
    for a, b in (("flapLeft", "flapRight"), ("aileronLeft", "aileronRight")):
        (pa, wa), (pb, wb) = out[a], out[b]
        ends = [
            (np.array([-1, 1, 1]) * (pa + wa * t) + pb + wb * u) / 2
            for t, u in ((np.linalg.norm(of(a)[..., 0].max() - pa[0]), 0.0), (0.0, of(b)[..., 0].max() - pb[0]))
        ]
        way = (ends[1] - ends[0]) / np.linalg.norm(ends[1] - ends[0])
        out[b] = [ends[0], way]
        out[a] = [ends[0] * (-1, 1, 1), way * (1, -1, -1)]
    out["tailplane"] = [np.array([0, (tail[:, 1].min() + tail[:, 1].max()) / 2, 6.82 - HUB_STATION]), np.array([1.0, 0, 0])]
    for name in ("spinner", "blades"):
        out[name] = [np.array([0, 0, -HUB_STATION]), np.array([0, 0, -1.0])]
    for name in ("noseWheel", "wheelLeft", "wheelRight"):
        a = of(name).reshape(-1, 3)
        out[name] = [(a.min(0) + a.max(0)) / 2, np.array([1.0, 0, 0])]
    nose = out["noseWheel"][0]
    # The nose leg leans forward; it slides and steers along that line.
    out["noseStrut"] = [np.array([0, nose[1] + 0.35, nose[2] + 0.04]), np.array([0, 1.0, 0])]
    for side in ("Left", "Right"):
        a = of("gear" + side).reshape(-1, 3)
        root = a[np.abs(a[:, 0]) < np.abs(a[:, 0]).min() + 0.03].mean(0)
        out["gear" + side] = [root, np.array([0, 0, 1.0])]
    return {k: {"at": v[0].round(4).tolist(), "axis": v[1].round(5).tolist()} for k, v in out.items()}


def level_tail(place, normal, part, hinge):
    """The source shows the tailplane deflected. Turns it, with its tab, until the chord is level."""
    a = place[part == P["tailplane"]].reshape(-1, 3)
    a = a[np.abs(a[:, 0]) > 0.5]
    front, rear = a[a[:, 2] < a[:, 2].min() + 0.01].mean(0), a[a[:, 2] > a[:, 2].max() - 0.005].mean(0)
    slope = math.atan2(rear[1] - front[1], rear[2] - front[2])
    pivot = np.array(hinge["tailplane"]["at"])
    pivot[1] = front[1] + (pivot[2] - front[2]) * math.tan(slope)
    c, s = math.cos(slope), math.sin(slope)
    turn = np.array([[1, 0, 0], [0, c, s], [0, -s, c]])
    own = (part == P["tailplane"]) | (part == P["tab"])
    place[own] = (place[own] - pivot) @ turn + pivot
    normal[own] = normal[own] @ turn
    hinge["tailplane"]["at"] = pivot.round(4).tolist()
    hinge["tab"]["at"] = ((np.array(hinge["tab"]["at"]) - pivot) @ turn + pivot).round(4).tolist()
    print("TAIL was turned by", round(math.degrees(slope), 2))


def seen(place, normal, solid, check):
    """Which triangles can be seen from anywhere outside, looking also through the glass."""
    tree = BVHTree.FromPolygons(
        [tuple(v) for v in place[solid].reshape(-1, 3)],
        [(3 * i, 3 * i + 1, 3 * i + 2) for i in range(int(solid.sum()))],
    )
    golden = math.pi * (3 - math.sqrt(5))
    ways = []
    for k in range(90):
        y = 1 - 2 * (k + 0.5) / 90
        r = math.sqrt(1 - y * y)
        ways.append(Vector((r * math.cos(golden * k), y, r * math.sin(golden * k))))
    keep = np.ones(len(place), bool)
    spots = ((1 / 3, 1 / 3, 1 / 3), (0.8, 0.1, 0.1), (0.1, 0.8, 0.1), (0.1, 0.1, 0.8))
    for i in np.flatnonzero(check):
        p, n = place[i], Vector(normal[i].mean(0))
        found = False
        for s in spots:
            at = Vector(s[0] * p[0] + s[1] * p[1] + s[2] * p[2])
            for w in sorted(ways, key=lambda w: -w.dot(n))[:52]:
                if tree.ray_cast(at + w * 0.002 + n * 0.001, w)[0] is None:
                    found = True
                    break
            if found:
                break
        keep[i] = found
    return keep


def even(place, normal, tint, painted):
    """One color for each point of the surface, so that neighbors can share it."""
    tint[painted] = (1, 1, 1, 0.3)
    key = np.concatenate([(place * 2e4).round(), (normal * 40).round()], -1).reshape(-1, 6)
    _, at, n = np.unique(key.astype(np.int64), axis=0, return_inverse=True, return_counts=True)
    at = at.ravel()
    flat = tint.reshape(-1, 4)
    mean = np.stack([np.bincount(at, flat[:, k]) for k in range(4)], 1) / n[:, None]
    return mean[at].reshape(tint.shape)


def pack(columns):
    """Joins equal corners. Returns the columns without repeats and the index."""
    raw = np.concatenate([c.reshape(len(c), -1).view(np.uint8).reshape(len(c), -1) for c in columns], 1)
    _, first, at = np.unique(raw.view([("", np.void, raw.shape[1])]).ravel(), return_index=True, return_inverse=True)
    order = np.argsort(first)
    rank = np.empty_like(order)
    rank[order] = np.arange(len(order))
    return [np.ascontiguousarray(c[first[order]]) for c in columns], rank[at.ravel()].astype(np.uint32)


FLOAT, BYTE, UBYTE, USHORT, UINT = 5126, 5120, 5121, 5123, 5125


LAYOUT = {
    "POSITION": ("VEC3", FLOAT, False, 0),
    "NORMAL": ("VEC3", BYTE, True, 4),
    "TEXCOORD_0": ("VEC2", USHORT, True, 0),
    "TEXCOORD_1": ("VEC2", USHORT, True, 0),
    "_TINT": ("VEC4", UBYTE, True, 0),
    "_INFO": ("VEC4", UBYTE, False, 0),
}


def glb(path, meshes, extras, names=("POSITION", "NORMAL", "TEXCOORD_0", "_TINT", "_INFO")):
    blob = b""
    views, accessors, prims, nodes = [], [], [], []

    def add(data, kind, count, component, normalized=False, target=34962, bounds=None, stride=0):
        nonlocal blob
        blob += b"\0" * (-len(blob) % 4)
        raw = data.tobytes()
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(raw), "target": target})
        if stride:
            views[-1]["byteStride"] = stride
        a = {"bufferView": len(views) - 1, "componentType": component, "count": count, "type": kind}
        if normalized:
            a["normalized"] = True
        if bounds is not None:
            a["min"], a["max"] = bounds.min(0).tolist(), bounds.max(0).tolist()
        accessors.append(a)
        blob += raw
        return len(accessors) - 1

    for name, (cols, index) in meshes.items():
        attributes = {}
        for key, column in zip(names, cols):
            kind, component, normalized, stride = LAYOUT[key]
            bounds = column if key == "POSITION" else None
            attributes[key] = add(column, kind, len(column), component, normalized, stride=stride, bounds=bounds)
        indices = add(index, "SCALAR", len(index), UINT, target=34963)
        prims.append({"name": name, "primitives": [{"attributes": attributes, "indices": indices}]})
        nodes.append({"name": name, "mesh": len(prims) - 1})
    head = {
        "asset": {"version": "2.0", "copyright": extras.pop("credit")},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "meshes": prims,
        "accessors": accessors,
        "bufferViews": views,
        "buffers": [{"byteLength": len(blob)}],
        "extras": extras,
    }
    text = json.dumps(head, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    blob += b"\0" * (-len(blob) % 4)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, 28 + len(text) + len(blob)))
        f.write(struct.pack("<II", len(text), 0x4E4F534A) + text)
        f.write(struct.pack("<II", len(blob), 0x004E4942) + blob)


def columns(place, normal, uv, tint, info):
    n8 = np.zeros((len(place) * 3, 4), np.int8)
    n8[:, :3] = (normal.reshape(-1, 3) * 127).round()
    return [
        (place.reshape(-1, 3) * 1e4).round().astype(np.float32) / np.float32(1e4),
        n8,
        (np.stack([uv[..., 0], 1 - uv[..., 1]], -1).reshape(-1, 2).clip(0, 1) * 65535).round().astype(np.uint16),
        (tint.reshape(-1, 4).clip(0, 1) * 255).round().astype(np.uint8),
        info.reshape(-1, 4).astype(np.uint8),
    ]


def main():
    source, out = map(os.path.abspath, sys.argv[sys.argv.index("--") + 1 :][:2])
    maps = surface_maps(os.path.join(source, "cessna-177b.glb"))
    groups = load(os.path.join(source, "cessna-177b.fbx"))
    store = {k: [] for k in ("place", "normal", "uv", "tint", "part", "kind", "sheet", "metal")}
    for name in (*SHEETS, *CABIN):
        # The cabin is only seen through tinted glass.
        place, normal, uv = corners(groups[name], 0.65 if name in CABIN else 1)
        color = picture(os.path.join(source, f"{name}.png"))
        ao = maps[name]["occlusion"][:, :, 0]
        orm = maps[name]["roughness"]
        # Some parts use a neighboring copy of the picture: bring them back.
        uv = uv - np.floor(uv.mean(1, keepdims=True))
        inner = uv * 0.8 + uv.mean(1, keepdims=True) * 0.2
        srgb = sample(color, inner)
        middle = srgb.mean(1)
        tint = np.ones((*uv.shape[:2], 4))
        tint[..., :3] = linear(srgb)
        tint[..., 3] = sample(orm, inner)[..., 1]
        metal = sample(orm, inner)[..., 2].mean(1)
        n = len(place)
        part, kind = np.zeros(n, int), np.zeros(n, int)
        sheet = np.full(n, SHEETS.get(name, 3))
        if name in CABIN:
            cover = cabin_cover(name, place, tint[..., :3], metal)
            tint[cover > 0, :, :3] = 1
            tint[..., :3] *= sample(ao[..., None], inner)
            # Inside, this column tells the color of the trim.
            metal = cover / 255
            kind[:] = CABIN_KIND
            uv = uv * 0
        else:
            # The old paint is white, red, or a mix of both where an edge crosses a triangle.
            white, red = np.array([0.98, 0.98, 0.98]), np.array([0.5, 0.12, 0.19])
            share = ((middle - white) @ (red - white) / ((red - white) @ (red - white))).clip(0, 1.1)
            off = np.linalg.norm(middle - white - share[:, None] * (red - white), axis=1)
            painted = (off < 0.13) & (metal < 0.3)
            which = pieces(place)
            for k in range(which.max() + 1):
                own = which == k
                a = place[own].reshape(-1, 3)
                lo, hi = a.min(0), a.max(0)
                q = part[own] = part_of(name, lo, hi)
                (x, y, z), size = (lo + hi) / 2, hi - lo
                q = part[own][0]
                if q == 0 and hi[1] > 0.85 and z < 4:
                    sheet[own] += fitted("com.whips")
                covers = q in (P["noseStrut"], P["gearLeft"], P["gearRight"]) and (size[2] > 0.6 or own.sum() <= 12 and y < -0.86)
                if covers:
                    sheet[own] += fitted("wheels.fairings")
                if name != "Carlingue" and max(size) > 0.5 and metal[own].mean() < 0.3 and share[own].mean() < 1:
                    # Outer shells are painted all over, whatever dirt the old picture shows.
                    near = off[own].copy()
                    painted[own] |= np.median(near) < 0.13
                flat = name == "Ailes" or q in (P["tailplane"], P["tab"])
                kind[own] = np.where(painted[own], TOP if flat else SIDE, PLAIN)
                if own.sum() <= 12 and z < 0.62 and math.hypot(x, y) < 0.17:
                    part[own] = q = P["spinner"]
                if (own.sum() <= 12 and max(size) < 0.05 or own.sum() <= 2 and max(size) < 0.3) and q not in (P["blades"], P["spinner"], P["noseWheel"], P["wheelLeft"], P["wheelRight"]):
                    # Heads of screws and splinters of the skin carry the paint of what is around them.
                    kind[own] = TOP if flat else SIDE
                    metal[own] = 0
                if q == P["blades"]:
                    kind[own] = BLADE
                if q == P["spinner"]:
                    kind[own] = PLAIN
                    tint[own] = (0.66, 0.66, 0.67, 0.20)
                    metal[own] = 1
                if name == "Ailes" and max(size) < 0.03 and abs(x) > 5.3 and own.sum() > 40:
                    kind[own] = RED if x < 0 else GREEN
                if name == "Carlingue" and own.sum() == 105 and 0.8 < z < 0.86:
                    # Two lamps behind one pane in the nose.
                    kind[own] = LANDING if x < 0 else TAXI
                if name == "Part_01" and y > 1.1 and max(size) < 0.06:
                    kind[own] = WHITE if q == P["rudder"] else BEACON
        for key, v in zip(store, (place, normal, uv, tint, part, kind, sheet, metal)):
            store[key].append(v)
        print("GROUP", name, n)
    place, normal, uv, tint, part, kind, sheet, metal = (np.concatenate(v) for v in store.values())
    hinge = hinges(place, part)
    level_tail(place, normal, part, hinge)

    for name, p, n, t in people.crew():
        count = len(p)
        color = np.concatenate([t, np.full((count, 3, 1), 0.8)], 2)
        for key, v in (("place", p), ("normal", n), ("uv", np.zeros((count, 3, 2))), ("tint", color), ("part", np.full(count, P[name])), ("kind", np.full(count, CABIN_KIND)), ("sheet", np.full(count, 3)), ("metal", np.zeros(count))):
            store[key].append(v)
    p, n, cover = moving_map()
    count = len(p)
    color = np.where((cover == GLOWING)[:, None, None], np.ones((count, 3, 4)), np.array((0.021, 0.0205, 0.02, 0.8)))
    for key, v in (("place", p), ("normal", n), ("uv", np.zeros((count, 3, 2))), ("tint", color), ("part", np.zeros(count, int)), ("kind", np.full(count, CABIN_KIND)), ("sheet", np.full(count, 3 + fitted("map.dash"))), ("metal", cover / 255)):
        store[key].append(v)
    for name, at in people.HEADS.items():
        hinge[name] = {"at": [at[0], at[1] - 0.09, at[2] + 0.02], "axis": [0.0, 1.0, 0.0]}
    painted = np.isin(kind, (SIDE, TOP))
    metal[painted] = 0
    for (p, n), t, own, look, m, fit in ((d[:2], *d[2:]) for d in details(place, part, kind, sheet, hinge)):
        count = len(p)
        for key, v in (("place", p), ("normal", n), ("uv", np.zeros((count, 3, 2))), ("tint", np.broadcast_to(np.array(t, float), (count, 3, 4)).copy()), ("part", np.full(count, own)), ("kind", np.full(count, look)), ("sheet", np.full(count, fit)), ("metal", np.full(count, m))):
            store[key].append(v)
    # The tail has been turned since, so the first groups are taken from here.
    added = {key: np.concatenate(v[len(SHEETS) + len(CABIN) :]) for key, v in store.items()}
    place, normal, uv, tint, part, kind, sheet, metal = (
        np.concatenate([v, added[key]]) for key, v in zip(store, (place, normal, uv, tint, part, kind, sheet, metal))
    )

    # Moving parts uncover what lies behind them, so they hide nothing and are kept whole.
    still = (part == 0) & (sheet < ADDED)
    keep = seen(place, normal, still, still)
    print("SEEN", {int(s): (int(keep[sheet == s].sum()), int((sheet == s).sum())) for s in np.unique(sheet)})
    place, normal, uv, tint, part, kind, sheet, metal = (
        v[keep] for v in (place, normal, uv, tint, part, kind, sheet, metal)
    )
    # Some normals of the spinner are broken: they follow from its outline, round about the shaft.
    own = np.flatnonzero((part == P["spinner"]) & (normal[..., 2].mean(1) < 0.6))
    p = place[own]
    r = np.hypot(p[..., 0], p[..., 1])
    at = np.linspace(p[..., 2].min(), p[..., 2].max(), 25)
    wide = np.array([r[np.abs(p[..., 2] - z) < 0.015].max(initial=0) for z in at])
    outer = r > np.interp(p[..., 2], at, wide) * 0.72
    rise = np.interp(p[..., 2], at, np.gradient(np.maximum.accumulate(wide), at))
    turned = np.stack([p[..., 0] / (r + 1e-6), p[..., 1] / (r + 1e-6), -rise], -1)
    turned /= np.linalg.norm(turned, axis=-1, keepdims=True)
    good = outer.any(1) & (r.max(1) > 0.004)
    normal[own[good]] = turned[good]
    # The blades are a little short in the source; the handbook gives 76 inches across.
    blades = part == P["blades"]
    reach = np.abs(place[blades][..., 0]).max()
    place[blades, :, 0] *= 0.9652 / reach
    painted = np.isin(kind, (SIDE, TOP))
    metal[painted] = 0
    metal = np.where(kind == CABIN_KIND, metal, (metal * 4).round() / 4)
    smooth = kind != CABIN_KIND
    tint[smooth] = even(place[smooth], normal[smooth], tint[smooth], painted[smooth])
    # The skin around the cabin can be left out when the pilot looks from inside.
    around = (part == 0) & (sheet == 0) & (place[..., 2].min(1) > np.where(np.abs(place[..., 0]).max(1) > 0.5, 1.45, 1.75))
    around &= place[..., 2].max(1) < 5.0
    # The top of the cowling in front of the windshield stays.
    around &= (place[..., 2].min(1) > 2.0) | (normal[..., 1].mean(1) < 0.35) | (np.abs(place[..., 0]).max(1) > 0.5)
    part = np.where(around & (place[..., 1].max(1) < 0.75), P["cabinSkin"], part)
    # What nobody sees from the seat comes last, so that it can be left out.
    away = (part == P["cabinSkin"]) | (sheet % 8 == 3)
    order = np.argsort(away, kind="stable")
    place, normal, uv, tint, part, kind, sheet, metal = (v[order] for v in (place, normal, uv, tint, part, kind, sheet, metal))
    info = np.stack([part, kind, (metal * 255).round(), sheet], 1)[:, None].repeat(3, 1)
    skin = pack(columns(place, normal, uv, tint, info))

    panes = [corners(groups[n]) for n in PANES]
    g = [np.concatenate([p[k] for p in panes]) for k in range(3)]
    glass = pack(columns(*g, np.ones((len(g[0]), 3, 4)), np.zeros((len(g[0]), 3, 4))))

    os.makedirs(out, exist_ok=True)
    extras = {
        "credit": '"Cessna 177 Cardinal" by Escou, CC BY 4.0, modified',
        "parts": PARTS,
        "hinges": hinge,
        "fittings": FITTINGS,
        # Corners that are drawn from the seat.
        "inside": int((~away).sum()) * 3,
    }
    file = os.path.join(out, "exterior.glb")
    glb(file, {"skin": skin, "glass": glass}, extras)
    size = 2048
    sheets = np.ones((size, size, 4), np.float32)
    for name, k in SHEETS.items():
        sheets[:, :, k] = maps[name]["occlusion"][:, :, 0]
    im = bpy.data.images.new("shade", size, size)
    im.colorspace_settings.name = "Non-Color"
    im.pixels.foreach_set(sheets.ravel())
    s = bpy.context.scene
    s.view_settings.view_transform = "Raw"
    s.render.image_settings.file_format = "WEBP"
    s.render.image_settings.color_mode = "RGB"
    s.render.image_settings.quality = 88
    im.save_render(os.path.join(out, "shade.webp"), scene=s)
    for k, name in enumerate(PARTS):
        a = place[part == k].reshape(-1, 3)
        print("PART", name, len(a) // 3, a.min(0).round(3).tolist(), a.max(0).round(3).tolist(), hinge.get(name))
    print("KINDS", np.bincount(kind).tolist())
    print("SKIN", len(skin[1]) // 3, len(skin[0][0]), "GLASS", len(glass[1]) // 3, "BYTES", os.path.getsize(file))


if __name__ == "__main__":
    main()
