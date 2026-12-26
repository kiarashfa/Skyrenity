"""Builds the cabin of the Cessna 177 as the pilot sees it.

    blender -b --factory-startup --python scripts/pipeline/cockpit.py -- <model folder> <out folder> [draft]

The cabin comes from the same licensed model as the exterior. Its shapes are smoothed, and the flight
panel, the instruments and the switches are built new: the real layout from the handbook, round
holes, needles that turn. Then the soft light of the cabin is baked: how much light reaches each spot
from six directions, straight and after bouncing, so that it stays right when the aircraft turns.

Out come `cockpit.glb` and four pictures `light-*.webp`. Axes as in `aircraft.py`: x right, y up,
z back, in meters from the datum. `draft` skips the light.
"""

import json
import math
import os
import sys
import time

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import aircraft as base  # noqa: E402

# What a surface is made of. The shader has the same list.
PAINT, PLASTIC, METAL, VINYL, CLOTH, CARPET, PRINT, PICTURE, LAMP = range(9)

PARTS = [
    "cabin", "yokeLeft", "yokeRight", "airspeed", "horizonBall", "horizonRing", "altitude100",
    "altitude1000", "altitude10000", "turn", "slip", "headingCard", "climb", "manifold", "rpm",
    "clockHour", "clockMinute", "mixture",
]  # fmt: skip
P = {n: k for k, n in enumerate(PARTS)}

# Printed faces share one picture. Each has a place in it: left, top, width, height in 1/2048.
SHEET = 2048
CELLS = {
    name: [(k % 4) * 512, (k // 4) * 512, 512, 512]
    for k, name in enumerate(
        ("airspeed", "altitude", "turn", "heading", "climb", "course", "manifold", "rpm",
         "clock", "mixture", "horizonBall", "horizonRing")
    )
}  # fmt: skip
LABELS = [
    "PRIMER", "MASTER", "IGNITION", "PANEL LT", "RADIO LT", "FUEL PUMP", "PITOT HT", "NAV LT",
    "BEACON", "STROBE", "TAXI LT", "LDG LT", "CARB HEAT", "THROTTLE", "PROP RPM", "MIXTURE",
    "ALT STATIC", "PUSH OPEN", "CLOSE", "FUEL QTY", "OIL", "AMP", "MANEUVER SPEED 102 KIAS",
    "PLATE",
]  # fmt: skip
for k, name in enumerate(LABELS):
    CELLS[name] = [(k % 4) * 512, 1536 + (k // 4) * 80, 512, 80]

# Paint and materials: linear color, roughness, kind.
BLACK_PAINT = ((0.018, 0.0185, 0.0195), 0.62, PAINT)
GRAY_PAINT = ((0.075, 0.077, 0.08), 0.55, PAINT)
BEZEL = ((0.011, 0.011, 0.012), 0.42, PLASTIC)
KNOB = ((0.014, 0.014, 0.015), 0.38, PLASTIC)
WHITE = ((0.68, 0.68, 0.64), 0.5, PLASTIC)
ORANGE = ((0.72, 0.17, 0.02), 0.5, PLASTIC)
RED = ((0.42, 0.018, 0.012), 0.38, PLASTIC)
SCREW = ((0.05, 0.05, 0.052), 0.35, METAL)
STEEL = ((0.52, 0.52, 0.53), 0.28, METAL)
SHIELD = ((0.021, 0.0205, 0.02), 0.72, VINYL)
GRIP = ((0.013, 0.013, 0.014), 0.5, VINYL)

# The upper and the lower panel lean forward by the same small angle.
LEAN = 0.0307
UPPER, LOWER, SHELF = 1.9223, 1.9295, 1.9334
GAUGE = 0.0385
FACE = 0.0335
GAUGES = {
    "airspeed": (-0.3884, 0.1121, UPPER, FACE),
    "horizon": (-0.2923, 0.1121, UPPER, FACE),
    "altitude": (-0.198, 0.1121, UPPER, FACE),
    "course1": (-0.1012, 0.1121, UPPER, FACE),
    "turn": (-0.3884, 0.0174, UPPER, FACE),
    "heading": (-0.2923, 0.0174, UPPER, FACE),
    "climb": (-0.198, 0.0174, UPPER, FACE),
    "course2": (-0.1012, 0.0174, UPPER, FACE),
    "clock": (-0.474, 0.0186, UPPER, 0.0262),
    "mixture": (-0.472, -0.1291, LOWER, 0.0262),
    "manifold": (-0.1772, -0.1078, LOWER, FACE),
    "rpm": (-0.0891, -0.1078, LOWER, FACE),
}
WINDOWS = {"OIL": -0.412, "FUEL QTY": -0.3587, "AMP": -0.2523}
PLATE_RIGHT = -0.0435


def on_panel(z0):
    """Frame of a panel: across, up along the panel, out toward the pilot."""
    n = 1 / math.hypot(1, LEAN)
    up, out = Vector((0, n, LEAN * n)), Vector((0, -LEAN * n, n))
    return Matrix(((1, up.x, out.x, 0), (0, up.y, out.y, 0), (0, up.z, out.z, z0), (0, 0, 0, 1)))


class Cabin:
    """Collects shapes until they are joined into one mesh."""

    def __init__(self):
        self.verts, self.faces, self.rows = [], [], []
        self.near = []
        self.count = {}

    def add(self, verts, faces, look, part="cabin", uv=None, near=4.0, colors=None, normals=None, wear=None):
        """
        `uv` belongs to the printed picture, one pair for each corner of each face. `near` is the
        share of room in the light picture: large for what the pilot looks at closely.
        """
        color, rough, kind = look
        maker = sys._getframe(1).f_code.co_name
        if maker == "add_mesh":
            maker = sys._getframe(2).f_code.co_name
        self.count[maker] = self.count.get(maker, 0) + len(faces)
        start = len(self.verts)
        self.verts += [tuple(v) for v in verts]
        at = 0
        for k, f in enumerate(faces):
            self.faces.append([start + i for i in f])
            for j in range(len(f)):
                c = colors[at + j] if colors is not None else color
                t = uv[at + j] if uv is not None else (0, 0)
                n = normals[at + j] if normals is not None else (0, 0, 0)
                w = wear[at + j] if wear is not None else 0
                self.rows.append((*c, rough, P[part], kind, w, *t, *n))
            self.near.append(near)
            at += len(f)

    def add_mesh(self, me, matrix, look, part="cabin", near=4.0, colors=None, uv=None, wear=1.0):
        """Takes over a mesh with its smooth normals. Convex edges get marks of use."""
        me.calc_loop_triangles()
        flip = matrix.to_3x3().determinant() < 0
        turn = matrix.to_3x3().inverted().transposed()
        verts = [matrix @ v.co for v in me.vertices]
        around = [[] for _ in me.vertices]
        for e in me.edges:
            a, b = e.vertices
            around[a].append(b)
            around[b].append(a)
        rub = []
        for i, v in enumerate(me.vertices):
            n = (turn @ v.normal).normalized()
            s = sum((verts[j] - verts[i]).normalized().dot(n) for j in around[i]) / max(1, len(around[i]))
            rub.append(max(0.0, min(1.0, (-s - 0.06) * 3.2)) * wear)
        faces, cols, uvs, nor, w = [], [], [], [], []
        ns = me.corner_normals
        for t in me.loop_triangles:
            order = (0, 2, 1) if flip else (0, 1, 2)
            faces.append([t.vertices[k] for k in order])
            # Only narrow triangles are edges; a wide one would carry the mark across a whole plate.
            a, b, c = (verts[j] for j in faces[-1])
            widest = max((a - b).length, (b - c).length, (c - a).length)
            narrow = (b - a).cross(c - a).length / (widest + 1e-12) < 0.003
            for k in order:
                loop = t.loops[k]
                nor.append((turn @ ns[loop].vector).normalized())
                w.append(rub[t.vertices[k]] if narrow else 0)
                if colors:
                    cols.append(tuple(colors.data[loop].color)[:3])
                if uv:
                    uvs.append(tuple(uv.uv[loop].vector))
        self.add(verts, faces, look, part, uvs or None, near, cols or None, nor, w)


def lathe(profile, sides=64):
    """A ring from points (radius, height) that run from the outside in, facing up."""
    verts, faces = [], []
    n = len(profile)
    for r, h in profile:
        for k in range(sides):
            a = 2 * math.pi * k / sides
            verts.append((r * math.cos(a), r * math.sin(a), h))
    for j in range(n - 1):
        for k in range(sides):
            a, b = j * sides + k, j * sides + (k + 1) % sides
            faces.append((a, b, b + sides, a + sides))
    return verts, faces


def to_mesh(verts, faces, smooth=0.6):
    me = bpy.data.meshes.new("m")
    me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    me.validate()
    finish(me, smooth)
    return me


def finish(me, smooth):
    """Smooth shading, except over edges sharper than the angle."""
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    if smooth < math.pi:
        me.set_sharp_from_angle(angle=smooth)
    me.update()


def ring(cabin, profile, frame, look, part="cabin", sides=64, wear=0.0, smooth=0.5):
    cabin.add_mesh(to_mesh(*lathe(profile, sides), smooth), frame, look, part, wear=wear)


def evaluated(o):
    bpy.context.view_layer.update()
    return bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))


def plate(outlines, thick, bevel=0.0009, steps=2, back=False):
    """A flat piece with holes and soft edges; its front lies at height 0. Its back is left out."""
    c = bpy.data.curves.new("plate", "CURVE")
    c.dimensions, c.fill_mode = "2D", "BOTH"
    c.extrude, c.bevel_depth, c.bevel_resolution = thick / 2 - bevel, bevel, steps
    c.offset = -bevel
    for points in outlines:
        s = c.splines.new("POLY")
        s.points.add(len(points) - 1)
        for p, q in zip(s.points, points):
            p.co = (*q, 0, 1)
        s.use_cyclic_u = True
    o = bpy.data.objects.new("plate", c)
    bpy.context.collection.objects.link(o)
    me = evaluated(o)
    bpy.data.objects.remove(o)
    me.transform(Matrix.Translation((0, 0, -thick / 2)))
    if not back:
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -0.95], context="FACES")
        bm.to_mesh(me)
        bm.free()
    finish(me, 0.7)
    return me


def circle(x, y, r, n=96):
    return [(x + r * math.cos(2 * math.pi * k / n), y + r * math.sin(2 * math.pi * k / n)) for k in range(n)]


def box(x0, y0, x1, y1, r=0.002, n=5):
    out = []
    for cx, cy, a in ((x1 - r, y1 - r, 0), (x0 + r, y1 - r, 1), (x0 + r, y0 + r, 2), (x1 - r, y0 + r, 3)):
        for k in range(n + 1):
            t = (a + k / n) * math.pi / 2
            out.append((cx + r * math.cos(t), cy + r * math.sin(t)))
    return out


def cell_uv(name, u, v):
    """`u` and `v` run from 0 to 1, v upward."""
    x, y, w, h = CELLS[name]
    return ((x + u * w) / SHEET, (y + (1 - v) * h) / SHEET)


def printed(cabin, name, frame, r, part="cabin", rough=0.6, hole=0.0, sides=64):
    """A round printed face; the picture reaches a little beyond its edge."""
    verts, faces, uv = [], [], []
    for q in (r, hole):
        for k in range(sides):
            a = 2 * math.pi * k / sides
            verts.append(frame @ Vector((q * math.cos(a), q * math.sin(a), 0)))
    n = frame.to_3x3() @ Vector((0, 0, 1))
    for k in range(sides):
        f = (k, (k + 1) % sides, sides + (k + 1) % sides, sides + k)
        for t in ((f[0], f[1], f[2]), (f[0], f[2], f[3])):
            faces.append(t)
            for i in t:
                q, a = (r if i < sides else hole), 2 * math.pi * (i % sides) / sides
                s = q / r * 0.48
                uv.append(cell_uv(name, 0.5 + s * math.cos(a), 0.5 + s * math.sin(a)))
    cabin.add(verts, faces, ((1, 1, 1), rough, PRINT), part, uv, normals=[n] * len(uv))


def label(cabin, name, frame, x, y, width, lift=0.0002):
    """A small printed strip. Its height follows from the shape of its place in the picture."""
    h = width * 80 / 512
    pts = [(x - width / 2, y - h / 2), (x + width / 2, y - h / 2), (x + width / 2, y + h / 2), (x - width / 2, y + h / 2)]
    verts = [frame @ Vector((*p, lift)) for p in pts]
    uv = [cell_uv(name, *c) for c in ((0, 0), (1, 0), (1, 1), (0, 0), (1, 1), (0, 1))]
    n = frame.to_3x3() @ Vector((0, 0, 1))
    cabin.add(verts, [(0, 1, 2), (0, 2, 3)], ((1, 1, 1), 0.6, PRINT), "cabin", uv, normals=[n] * 6)


def screw(cabin, frame, x, y, r=0.0031, look=SCREW, seed=[0]):
    """A countersunk screw with a cross, each turned a little differently."""
    seed[0] += 1
    f = frame @ Matrix.Translation((x, y, 0)) @ Matrix.Rotation(seed[0] * 2.399, 4, "Z")
    ring(cabin, [(r, -0.0002), (r * 0.94, 0.0003), (r * 0.6, 0.0006), (r * 0.02, 0.0007)], f, look, sides=20, wear=1)
    for a in (0, math.pi / 2):
        w, l = r * 0.14, r * 0.62
        me = plate([box(-l, -w, l, w, w * 0.6, 1)], 0.0002, 0.00004, 0)
        cabin.add_mesh(me, f @ Matrix.Rotation(a, 4, "Z") @ Matrix.Translation((0, 0, 0.0009)), ((0.004, 0.004, 0.004), 0.9, PLASTIC))


def knob(cabin, frame, x, y, r, length, look=KNOB, part="cabin", flutes=18, mark=False):
    """A knob with grooves around it."""
    sides = flutes * 4
    prof = [(r * 1.12, 0), (r * 1.12, length * 0.16), (r, length * 0.22), (r * 0.97, length * 0.82), (r * 0.86, length * 0.96), (r * 0.7, length), (r * 0.02, length * 0.985)]
    verts, faces = lathe(prof, sides)
    for j in (2, 3):
        for k in range(sides):
            s = 1 - 0.09 * (k % 4 in (0, 1))
            v = verts[j * sides + k]
            verts[j * sides + k] = (v[0] * s, v[1] * s, v[2])
    f = frame @ Matrix.Translation((x, y, 0))
    cabin.add_mesh(to_mesh(verts, faces, 0.55), f, look, part, wear=0.7)
    if mark:
        me = plate([box(-r * 0.05, r * 0.2, r * 0.05, r * 0.8, r * 0.02, 1)], 0.0003, 0.00005, 0)
        cabin.add_mesh(me, f @ Matrix.Translation((0, 0, length + 0.0003)), WHITE, part)


def hand(cabin, part, frame, points, look, lift, thick=0.0005):
    """A flat needle, drawn pointing up."""
    me = plate([points], thick, 0.00012, 1)
    cabin.add_mesh(me, frame @ Matrix.Translation((0, 0, lift)), look, part)


def needle(cabin, part, frame, r, lift, width=0.0013, tail=0.22):
    pts = [(-width * 1.1, -r * tail), (width * 1.1, -r * tail), (width, r * 0.55), (width * 0.12, r * 0.86), (-width * 0.12, r * 0.86), (-width, r * 0.55)]
    hand(cabin, part, frame, pts, WHITE, lift)
    ring(cabin, [(r * 0.13, 0), (r * 0.12, 0.0011), (r * 0.02, 0.0013)], frame @ Matrix.Translation((0, 0, lift)), BEZEL, part, 28)


# A small aircraft as instruments show it: seen from behind and from above.
def plane_behind(s):
    half = [(0, 0.16), (0.09, 0.12), (0.13, 0.05), (0.95, 0.03), (0.97, -0.02), (0.13, -0.05), (0.09, -0.11), (0, -0.13)]
    return [(x * s, y * s) for x, y in half] + [(-x * s, y * s) for x, y in half[-2:0:-1]]


def plane_above(s):
    half = [(0, 1), (0.1, 0.8), (0.12, 0.32), (0.86, 0.12), (0.86, -0.08), (0.12, -0.06), (0.07, -0.62), (0.36, -0.76), (0.36, -0.9), (0, -0.84)]
    return [(x * s, y * s) for x, y in half] + [(-x * s, y * s) for x, y in half[-2:0:-1]]


def instruments(cabin, pivots):
    frames = {}
    for name, (x, y, z0, face) in GAUGES.items():
        f = frames[name] = on_panel(z0) @ Matrix.Translation((x, y, 0))
        hole = GAUGE if face == FACE else 0.0312
        # The body behind the hole: a flat rim, then a cone down to the dial.
        ring(cabin, [(hole + 0.003, -0.0024), (hole - 0.0012, -0.0024), (face + 0.0021, -0.0021), (face + 0.0013, -0.0027), (face + 0.0001, -0.0092), (face - 0.0009, -0.0099)], f, BEZEL, sides=96)
        q = hole * 0.815
        for sx, sy in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
            screw(cabin, on_panel(z0), x + sx * q * 1.075, y + sy * q * 1.075, 0.0029)

    def dial(name, cell=None, depth=-0.0098):
        f = frames[name] @ Matrix.Translation((0, 0, depth))
        printed(cabin, cell or name, f, GAUGES[name][3])
        return f

    def pivot(part, gauge, depth=0.0):
        f = frames[gauge] @ Matrix.Translation((0, 0, depth))
        pivots[part] = {"at": list(f.translation), "axis": list((f.to_3x3() @ Vector((0, 0, 1))).normalized())}

    for name, part in (("airspeed", "airspeed"), ("climb", "climb"), ("manifold", "manifold"), ("rpm", "rpm"), ("mixture", "mixture")):
        needle(cabin, part, dial(name), GAUGES[name][3], 0.0022)
        pivot(part, name)

    f = dial("altitude")
    r = FACE
    hand(cabin, "altitude10000", f, [(-0.0003, 0), (0.0003, 0), (0.0003, r * 0.72), (r * 0.09, r * 0.92), (-r * 0.09, r * 0.92), (-0.0003, r * 0.72)], WHITE, 0.0013)
    hand(cabin, "altitude1000", f, [(-r * 0.045, -r * 0.16), (r * 0.045, -r * 0.16), (r * 0.045, 0), (r * 0.1, r * 0.36), (0, r * 0.56), (-r * 0.1, r * 0.36), (-r * 0.045, 0)], WHITE, 0.0024)
    needle(cabin, "altitude100", f, r, 0.0035, 0.0014, 0.2)
    for part in ("altitude100", "altitude1000", "altitude10000"):
        pivot(part, "altitude")

    f = dial("clock")
    r = 0.0262
    hand(cabin, "clockHour", f, [(-0.0011, -r * 0.12), (0.0011, -r * 0.12), (0.0008, r * 0.5), (-0.0008, r * 0.5)], WHITE, 0.0014)
    hand(cabin, "clockMinute", f, [(-0.0009, -r * 0.15), (0.0009, -r * 0.15), (0.0004, r * 0.8), (-0.0004, r * 0.8)], WHITE, 0.0024)
    ring(cabin, [(0.0022, 0), (0.002, 0.0035), (0.0001, 0.0037)], f, BEZEL, sides=24)
    for part in ("clockHour", "clockMinute"):
        pivot(part, "clock")

    # Heading: a card that turns under a fixed aircraft.
    f = frames["heading"] @ Matrix.Translation((0, 0, -0.0098))
    printed(cabin, "heading", f, FACE, "headingCard")
    pivot("headingCard", "heading")
    s = FACE * 0.42
    outer, inner = plane_above(s), [(x * 0.72, y * 0.84 + s * 0.02) for x, y in plane_above(s)]
    cabin.add_mesh(plate([outer, inner], 0.0005, 0.0001, 1), f @ Matrix.Translation((0, 0, 0.0035)), ORANGE)
    for k in range(8):
        a = Matrix.Rotation(k * math.pi / 4, 4, "Z")
        t = [(-0.0016, FACE * 0.985), (0, FACE * (0.87 if k == 0 else 0.92)), (0.0016, FACE * 0.985)]
        cabin.add_mesh(plate([t], 0.0004, 0.00008, 0), f @ a @ Matrix.Translation((0, 0, 0.0035)), ORANGE if k == 0 else WHITE)

    # Turn coordinator: the aircraft leans with the turn, the ball rolls in its curved glass.
    f = dial("turn")
    hand(cabin, "turn", f @ Matrix.Translation((0, FACE * 0.06, 0)), plane_behind(FACE * 0.84), WHITE, 0.0026)
    pivot("turn", "turn")
    pivots["turn"]["at"] = list((f @ Matrix.Translation((0, FACE * 0.06, 0))).translation)
    bow = FACE * 2.1
    middle = Vector((0, -FACE * 0.52 + bow, 0.0022))
    verts, faces = [], []
    for j in range(9):
        for k in range(16):
            t, a = math.pi * j / 8, 2 * math.pi * k / 16
            verts.append((0.0031 * math.sin(t) * math.cos(a), -bow + 0.0031 * math.sin(t) * math.sin(a), 0.0031 * math.cos(t)))
    for j in range(8):
        for k in range(16):
            a, b = j * 16 + k, j * 16 + (k + 1) % 16
            faces.append((a, a + 16, b + 16, b))
    g = f @ Matrix.Translation(middle)
    cabin.add_mesh(to_mesh(verts, faces, 4), g, ((0.006, 0.006, 0.006), 0.18, PLASTIC), "slip")
    pivots["slip"] = {"at": list(g.translation), "axis": list((g.to_3x3() @ Vector((0, 0, 1))).normalized())}
    for sx in (-1, 1):
        me = plate([box(-0.00025, -0.0042, 0.00025, 0.0042, 0.0001, 1)], 0.0004, 0.00005, 0)
        cabin.add_mesh(me, f @ Matrix.Translation((sx * 0.0036, -FACE * 0.52, 0.0062)), WHITE)

    # Horizon: a ball behind a ring that leans with it, and a fixed small aircraft in front.
    f = frames["horizon"]
    radius, back = 0.0375, -0.0455
    verts, faces, uv, nor = [], [], [], []
    g = f @ Matrix.Translation((0, 0, back))
    reach, n = 1.35, 40
    for j in range(n + 1):
        for k in range(n + 1):
            lon, lat = (k / n * 2 - 1) * reach, (j / n * 2 - 1) * reach
            verts.append((radius * math.cos(lat) * math.sin(lon), radius * math.sin(lat), radius * math.cos(lat) * math.cos(lon)))
    for j in range(n):
        for k in range(n):
            a = j * (n + 1) + k
            for t in ((a, a + 1, a + n + 2), (a, a + n + 2, a + n + 1)):
                faces.append(t)
                for i in t:
                    uv.append(cell_uv("horizonBall", (i % (n + 1)) / n * 0.98 + 0.01, (i // (n + 1)) / n * 0.98 + 0.01))
                    nor.append((g.to_3x3() @ Vector(verts[i])).normalized())
    cabin.add([g @ Vector(v) for v in verts], faces, ((1, 1, 1), 0.6, PRINT), "horizonBall", uv, normals=nor)
    out = list((f.to_3x3() @ Vector((0, 0, 1))).normalized())
    pivots["horizonBall"] = {"at": list(g.translation), "axis": out}
    printed(cabin, "horizonRing", f @ Matrix.Translation((0, 0, -0.0098)), FACE, "horizonRing", hole=FACE * 0.79)
    ring(cabin, [(FACE * 0.8, -0.0098), (FACE * 0.785, -0.0106), (FACE * 0.785, -0.0135)], f, BEZEL, "horizonRing")
    pivots["horizonRing"] = {"at": list(f.translation), "axis": out}
    s = FACE
    for side in (-1, 1):
        wing = [(side * s * 0.2, 0.0007), (side * s * 0.62, 0.0007), (side * s * 0.62, -0.0007), (side * s * 0.24, -0.0007), (side * s * 0.1, -s * 0.13), (side * s * 0.07, -s * 0.1)]
        cabin.add_mesh(plate([wing if side > 0 else wing[::-1]], 0.0006, 0.0001, 1), f @ Matrix.Translation((0, 0, -0.0046)), ORANGE)
    ring(cabin, [(0.0011, 0), (0.0009, 0.0005), (0.0001, 0.0006)], f @ Matrix.Translation((0, 0, -0.005)), ORANGE, sides=20)
    cabin.add_mesh(plate([[(-0.0021, s * 0.985), (0, s * 0.83), (0.0021, s * 0.985)]], 0.0005, 0.0001, 1), f @ Matrix.Translation((0, 0, -0.0055)), ORANGE)
    base_ = [(-s * 0.34, -s * 0.995), (s * 0.34, -s * 0.995), (s * 0.2, -s * 0.66), (-s * 0.2, -s * 0.66)]
    cabin.add_mesh(plate([base_], 0.0012, 0.0004, 1), f @ Matrix.Translation((0, 0, -0.006)), BEZEL)

    for name in ("course1", "course2"):
        f = dial(name, "course")
        for a in (0, math.pi / 2):
            me = plate([box(-0.0004, -FACE * 0.5, 0.0004, FACE * 0.5, 0.0002, 1)], 0.0004, 0.0001, 0)
            cabin.add_mesh(me, f @ Matrix.Rotation(a, 4, "Z") @ Matrix.Translation((0, 0, 0.0018)), WHITE)
    for name in ("altitude", "heading", "course1", "course2", "clock"):
        x, y, z0, face = GAUGES[name]
        d = 0.033 if face == FACE else 0.0262
        knob(cabin, on_panel(z0), x - d, y - d, 0.0062, 0.011)
    return frames


def flight_panel(cabin):
    up, low, shelf = on_panel(UPPER), on_panel(LOWER), on_panel(SHELF)
    edge = [
        (PLATE_RIGHT, 0.2035), (-0.095, 0.2045), (-0.151, 0.2045), (-0.214, 0.2045), (-0.278, 0.2045), (-0.33, 0.2035),
        (-0.375, 0.2020), (-0.41, 0.1985), (-0.442, 0.1885), (-0.466, 0.1725), (-0.485, 0.1500), (-0.5, 0.1205),
        (-0.512, 0.0955), (-0.522, 0.0755), (-0.532, 0.0575), (-0.5385, 0.022), (-0.544, -0.0385), (PLATE_RIGHT, -0.0385),
    ]  # fmt: skip
    holes = [circle(x, y, GAUGE if face == FACE else 0.0312) for x, y, z0, face in GAUGES.values() if z0 == UPPER]
    cabin.add_mesh(plate([edge, *holes], 0.0032, 0.0007), up, BLACK_PAINT, wear=0.8)
    for x, y in ((-0.056, 0.192), (-0.056, 0.065), (-0.056, -0.028), (-0.245, 0.192), (-0.245, 0.065), (-0.43, 0.172), (-0.245, -0.03), (-0.44, -0.03), (-0.531, -0.028), (-0.505, 0.078)):
        screw(cabin, up, x, y, 0.0036)
    label(cabin, "MANEUVER SPEED 102 KIAS", up, -0.452, 0.118, 0.046)

    edge = box(-0.5385, -0.1725, PLATE_RIGHT, -0.0445, 0.003)
    holes = [circle(x, y, GAUGE if face == FACE else 0.0312) for x, y, z0, face in GAUGES.values() if z0 == LOWER]
    holes += [box(x - 0.0205, -0.1065, x + 0.0205, -0.0655, 0.003) for x in WINDOWS.values()]
    holes.append(circle(-0.305, -0.0905, 0.0205))
    cabin.add_mesh(plate([edge, *holes], 0.0032, 0.0007), low, BLACK_PAINT, wear=0.8)
    for x, y in ((-0.529, -0.055), (-0.529, -0.162), (-0.13, -0.052), (-0.13, -0.166), (-0.0525, -0.052), (-0.0525, -0.166), (-0.25, -0.162), (-0.385, -0.162)):
        screw(cabin, low, x, y, 0.0036)
    label(cabin, "ALT STATIC", low, -0.4275, -0.128, 0.03)
    knob(cabin, low, -0.4275, -0.144, 0.0068, 0.014)
    # The collar where the yoke goes through.
    ring(cabin, [(0.0255, 0), (0.025, 0.0022), (0.0235, 0.003), (0.0195, 0.003), (0.0187, 0.002), (0.0185, -0.012)], low @ Matrix.Translation((-0.305, -0.0905, 0)), KNOB, wear=0.8)
    # The step between the two panels, and a dark wall behind the joints.
    ledge = Matrix.Translation((0, -0.0412, 1.9205)) @ Matrix.Rotation(-math.pi / 2, 4, "X")
    cabin.add_mesh(plate([box(-0.5455, -0.012, PLATE_RIGHT, 0.0095, 0.001, 1)], 0.003, 0.0005, 1), ledge, BLACK_PAINT, wear=0.6)
    joint = Matrix.Translation((0, -0.1745, 1.918))
    cabin.add_mesh(plate([box(-0.5385, -0.006, PLATE_RIGHT, 0.006, 0.001, 1)], 0.003, 0.0005, 0), joint, BLACK_PAINT)
    # Rails cover the joint with the radios.
    for f, low_, high in ((up, -0.0385, 0.2030), (low, -0.1725, -0.0445)):
        rail = plate([box(-0.0470, low_, -0.0305, high, 0.0015)], 0.0065, 0.0009)
        cabin.add_mesh(rail, f @ Matrix.Translation((0, 0, 0.0022)), BLACK_PAINT, wear=0.8)
        for k in range(2 if f == low else 4):
            span = high - low_ - 0.03
            screw(cabin, f @ Matrix.Translation((0, 0, 0.0022)), -0.03875, low_ + 0.015 + span * k / (1 if f == low else 3), 0.0031)
    for name, x in WINDOWS.items():
        small_gauges(cabin, low @ Matrix.Translation((x, -0.086, 0)), name)

    # The shelf with the switches.
    edge, inner = box(-0.5385, -0.241, -0.1335, -0.1755, 0.003), box(-0.531, -0.2355, -0.141, -0.181, 0.003)
    cabin.add_mesh(plate([edge, inner], 0.0055, 0.0009), shelf, BLACK_PAINT, wear=1)
    f = shelf @ Matrix.Translation((0, 0, -0.0045))
    cabin.add_mesh(plate([box(-0.536, -0.239, -0.137, -0.178, 0.002)], 0.002, 0.0003, 0), f, GRAY_PAINT)
    knob(cabin, f, -0.507, -0.212, 0.0105, 0.021, STEEL, flutes=20)
    label(cabin, "PRIMER", f, -0.507, -0.1895, 0.031)
    rocker(cabin, f, -0.4745, -0.2095, RED, True)
    rocker(cabin, f, -0.4595, -0.2095, RED, False)
    label(cabin, "MASTER", f, -0.467, -0.1895, 0.031)
    ignition(cabin, f, -0.4245, -0.2105)
    label(cabin, "IGNITION", f, -0.4245, -0.1895, 0.031)
    for x, name in ((-0.378, "PANEL LT"), (-0.339, "RADIO LT")):
        knob(cabin, f, x, -0.2115, 0.0085, 0.016, mark=True)
        label(cabin, name, f, x, -0.1895, 0.031)
    row = ("FUEL PUMP", "PITOT HT", "NAV LT", "BEACON", "STROBE", "TAXI LT", "LDG LT")
    for k, name in enumerate(row):
        x = -0.3005 + k * 0.0242
        rocker(cabin, f, x, -0.2115, WHITE, name in ("NAV LT", "BEACON"))
        label(cabin, name, f, x, -0.1885, 0.0232)


def small_gauges(cabin, f, name):
    """A square instrument with two short scales."""
    outer, inner = box(-0.0218, -0.0218, 0.0218, 0.0218, 0.003), box(-0.0178, -0.0178, 0.0178, 0.0178, 0.0015)
    cabin.add_mesh(plate([outer, inner], 0.004, 0.0009), f @ Matrix.Translation((0, 0, -0.0012)), BEZEL, wear=0.3)
    cabin.add_mesh(plate([box(-0.02, -0.02, 0.02, 0.02, 0.001, 1)], 0.001, 0.0002, 0), f @ Matrix.Translation((0, 0, -0.0075)), ((0.007, 0.007, 0.0075), 0.6, PLASTIC))
    d = f @ Matrix.Translation((0, 0, -0.0073))
    label(cabin, name, d, 0, 0, 0.026)
    for y in (0.0105, -0.0105):
        for k in range(9):
            tall = 0.0042 if k % 4 == 0 else 0.0026
            green = 2 <= k <= 6
            look = ((0.03, 0.36, 0.07), 0.6, PLASTIC) if green else WHITE
            x = (k - 4) * 0.0036
            cabin.add_mesh(plate([box(x - 0.00028, y - tall / 2, x + 0.00028, y + tall / 2, 0.0001, 1)], 0.0002, 0.00004, 0), d @ Matrix.Translation((0, 0, 0.0002)), look)
        x = 0.002 if y > 0 else 0.0045
        cabin.add_mesh(plate([box(x - 0.0005, y - 0.004, x + 0.0005, y + 0.0055, 0.0002, 1)], 0.0004, 0.0001, 0), d @ Matrix.Translation((0, 0, 0.0014)), WHITE)


def rocker(cabin, f, x, y, look, on):
    frame = plate([box(-0.0088, -0.0155, 0.0088, 0.0155, 0.0015), box(-0.0067, -0.0132, 0.0067, 0.0132, 0.0008)], 0.003, 0.0006, 1)
    cabin.add_mesh(frame, f @ Matrix.Translation((x, y, 0.0022)), BEZEL, wear=0.4)
    me = plate([box(-0.0062, -0.0127, 0.0062, 0.0127, 0.0009, 3)], 0.007, 0.0011, 3)
    for v in me.vertices:
        # Hollow along its length, as a finger expects it.
        if v.co.z > -0.001:
            v.co.z += 0.9 * (v.co.y / 0.0127) ** 2 * 0.0022
    finish(me, 0.7)
    tilt = Matrix.Rotation(-0.19 if on else 0.19, 4, "X")
    cabin.add_mesh(me, f @ Matrix.Translation((x, y, 0.0036)) @ tilt, look, wear=0.6)


def ignition(cabin, f, x, y):
    f = f @ Matrix.Translation((x, y, 0))
    ring(cabin, [(0.0138, 0), (0.0136, 0.0018), (0.0126, 0.0026), (0.0098, 0.0028), (0.0092, 0.0022), (0.0088, 0.0062), (0.0082, 0.0068), (0.0001, 0.0068)], f, STEEL, wear=0.5)
    key = f @ Matrix.Translation((0, 0, 0.0068)) @ Matrix.Rotation(math.radians(-55), 4, "Z")
    bow = plate([circle(0, 0.0205, 0.0098, 40) , circle(0, 0.0255, 0.0024, 16)], 0.0019, 0.0004, 1, True)
    stem = plate([box(-0.0036, 0.0, 0.0036, 0.013, 0.0006, 1)], 0.0019, 0.0003, 1, True)
    stand = key @ Matrix.Rotation(math.pi / 2, 4, "X") @ Matrix.Translation((0, 0, 0.001))
    for me in (bow, stem):
        cabin.add_mesh(me, stand, STEEL, wear=0.6)


def smoothed(place, uv, color, levels, crease=0.75, hard=math.radians(38)):
    """
    A coarse piece of the source, made round: triangles become quads where they can, then the
    surface is divided. Edges with a clear bend stay edges, with a small radius.
    """
    bm = bmesh.new()
    lay_uv, lay_c = bm.loops.layers.uv.new("u"), bm.loops.layers.float_color.new("c")
    points = {}
    for t in range(len(place)):
        vs = []
        for k in range(3):
            key = tuple((place[t, k] * 2e4).round().astype(int))
            if key not in points:
                points[key] = bm.verts.new(place[t, k])
            vs.append(points[key])
        if len(set(vs)) < 3 or bm.faces.get(vs):
            continue
        face = bm.faces.new(vs)
        for k, loop in enumerate(face.loops):
            loop[lay_uv].uv = uv[t, k]
            loop[lay_c] = (*color[t, k], 1)
    bmesh.ops.join_triangles(bm, faces=bm.faces, angle_face_threshold=0.35, angle_shape_threshold=1.2)
    creases = bm.edges.layers.float.new("crease_edge")
    for e in bm.edges:
        bend = e.calc_face_angle(4.0) if len(e.link_faces) == 2 else 4.0
        if bend > hard:
            e[creases] = crease if bend < 4 else 1.0
    me = bpy.data.meshes.new("s")
    bm.to_mesh(me)
    bm.free()
    if levels:
        o = bpy.data.objects.new("s", me)
        bpy.context.collection.objects.link(o)
        m = o.modifiers.new("d", "SUBSURF")
        m.levels, m.boundary_smooth = levels, "PRESERVE_CORNERS"
        me = evaluated(o)
        bpy.data.objects.remove(o)
    finish(me, math.radians(50))
    return me


def gathered(place, which):
    """Loose single triangles go back to the wall or to the shield that they are a patch of."""
    mid = place.mean(1)
    size = np.bincount(which)
    largest = np.argsort(-size)[:2]
    wall, shield = sorted(largest, key=lambda k: -np.ptp(place[which == k][..., 2]))
    loose = size[which] < 4
    front = (mid[:, 2] > 1.89) & (mid[:, 2] < 1.95)
    out = np.where(loose & (mid[:, 2] >= 1.95) & (np.abs(mid[:, 0]) > 0.42), wall, which)
    return np.where(loose & ~front & (mid[:, 2] < 1.95), shield, out)


def source_cabin(cabin, groups, source, maps, pivots):
    """Takes over the cabin of the model, without what is built new."""
    count = {}
    for name in base.CABIN:
        place, _, uv = base.corners(groups[name])
        color = base.picture(os.path.join(source, f"{name}.png"))
        metal = base.sample(maps[name]["roughness"], uv)
        uv = uv - np.floor(uv.mean(1, keepdims=True))
        inner = uv * 0.8 + uv.mean(1, keepdims=True) * 0.2
        tint = base.linear(base.sample(color, inner))
        which = gathered(place, base.pieces(place)) if name == "Int_Cloison" else base.pieces(place)
        for k in np.unique(which):
            own = which == k
            p, c, t = place[own], tint[own], uv[own]
            a = p.reshape(-1, 3)
            lo, hi = a.min(0), a.max(0)
            (x, y, z), size = (lo + hi) / 2, hi - lo
            if name == "Int_Cloison" and 1.90 < z < 1.95 and y > -0.245 and x < PLATE_RIGHT and max(size) < 0.12:
                continue  # Knobs, switches and stray bits of the old panel.
            if name == "Int_Cloison" and own.sum() < 4 and 1.89 < z < 1.95:
                # Loose triangles of the dials and the panel on the right.
                me = smoothed(p, t, c, 0)
                cabin.add_mesh(me, Matrix(), ((1, 1, 1), 0.55, PICTURE), uv=me.uv_layers["u"], near=0.8)
                continue
            if name == "Int_Cloison" and size[0] > 1.0 and size[2] < 0.6:
                keep = ~(
                    (p[:, :, 0].max(1) < PLATE_RIGHT + 0.012)
                    & (p[:, :, 2].min(1) > 1.905)
                    & (p[:, :, 2].max(1) < 1.94)
                )
                # What reaches across the joint is cut there.
                p, c, t = clip(p[keep], c[keep], t[keep])
                panel_and_shield(cabin, p, c, t)
                continue
            part, near = "cabin", z < 2.62 and x < 0.05
            mean = c.reshape(-1, 3).mean(0)
            shiny = metal[own][..., 2].mean() > 0.5
            levels = 1 if near and own.sum() > 20 else 0
            look = (tuple(mean), 0.5, PLASTIC)
            if name == "Int_Cloison":
                if 1.93 < z < 2.13 and -0.15 < y < 0 and size[0] < 0.1:
                    if size[2] > 0.1:
                        continue  # The shaft is built new.
                    part = "yokeLeft" if x < 0 else "yokeRight"
                    levels, look = 2 if x < 0 else 1, GRIP
                    c = np.broadcast_to(np.array(GRIP[0]), c.shape)
                elif 1.6 < z < 1.95 and size[0] > 0.3:
                    # The shield goes on over the right side.
                    c, look = np.broadcast_to(np.array(SHIELD[0]), c.shape), SHIELD
                elif size[0] > 1.0:
                    walls(cabin, p, c, t)
                    continue
            else:
                look = seat_look(x, y, z, size, mean, shiny)
                if look[2] == CARPET:
                    c = np.broadcast_to(np.array(look[0]), c.shape)
            me = smoothed(p, t, c, levels)
            cabin.add_mesh(me, Matrix(), look, part, 1.6 if near else 0.45, me.color_attributes["c"], wear=0.5 if look[2] != VINYL else 0)
            count[part] = count.get(part, 0) + 1
    for side, x in (("yokeLeft", -0.305), ("yokeRight", 0.2576)):
        f = on_panel(LOWER) @ Matrix.Translation((x, -0.0905, -0.25))
        n = 0.355
        ring(cabin, [(0.0166, n), (0.0166, 0)], f, STEEL, side, 40)
        me = plate([box(-0.026, -0.0042, 0.026, 0.0042, 0.0008, 2)], 0.002, 0.0005, 1)
        cabin.add_mesh(me, Matrix.Translation((x, -0.0825, 2.1176)) @ Matrix.Rotation(-0.06, 4, "X"), STEEL, side, wear=0.4)
        pivots[side] = {"at": list(f.translation), "axis": list((f.to_3x3() @ Vector((0, 0, 1))).normalized())}


def clip(p, c, t):
    """Cuts triangles of the old panel at the joint; only the right side stays."""
    keep = []
    out = []
    for i in range(len(p)):
        flat = p[i, :, 2].min() > 1.905 and p[i, :, 2].max() < 1.94
        if not flat or p[i, :, 0].min() >= PLATE_RIGHT:
            keep.append(i)
            continue
        poly = [(p[i, k], c[i, k], t[i, k]) for k in range(3)]
        cut = []
        for a, b in zip(poly, poly[1:] + poly[:1]):
            da, db = a[0][0] - PLATE_RIGHT, b[0][0] - PLATE_RIGHT
            if da >= 0:
                cut.append(a)
            if da * db < 0:
                s = da / (da - db)
                cut.append(tuple(u + (v - u) * s for u, v in zip(a, b)))
        for k in range(1, len(cut) - 1):
            out.append((cut[0], cut[k], cut[k + 1]))
    if not out:
        return p[keep], c[keep], t[keep]
    more = [np.array([[v[j] for v in tri] for tri in out]) for j in range(3)]
    return tuple(np.concatenate([a[keep], b]) for a, b in zip((p, c, t), more))


def panel_and_shield(cabin, p, c, t):
    """The shield over the instruments, and the right side of the panel with its old picture."""
    fn = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    size = np.linalg.norm(fn, axis=1)
    p, c, t, fn = p[size > 1e-9], c[size > 1e-9], t[size > 1e-9], (fn / (size[:, None] + 1e-15))[size > 1e-9]
    mid = p.mean(1)
    front = (p[:, :, 2].min(1) > 1.90) & (p[:, :, 2].max(1) < 1.95) & (mid[:, 1] < 0.2055) & (mid[:, 0] > PLATE_RIGHT - 0.001)
    me = smoothed(p[front], t[front], c[front], 0)
    cabin.add_mesh(me, Matrix(), ((1, 1, 1), 0.55, PICTURE), uv=me.uv_layers["u"], near=0.8, wear=0.3)
    rest = ~front
    post = rest & (mid[:, 1] < -0.24) & (np.abs(mid[:, 0] - 0.05) < 0.1)
    if post.any():
        me = smoothed(p[post], t[post], c[post], 0)
        cabin.add_mesh(me, Matrix(), ((1, 1, 1), 0.55, PICTURE), uv=me.uv_layers["u"], near=0.8, wear=0.3)
    # A small flap beside the old panel; the new one reaches further.
    rest &= ~post & ~((mid[:, 0] < -0.5) & (mid[:, 2] < 1.96) & (mid[:, 1] < 0.05))
    dark = np.broadcast_to(np.array(SHIELD[0]), c[rest].shape)
    # A rubber strip covers the edge at the windshield.
    ahead = p[rest].reshape(-1, 3)
    ahead = ahead[(ahead[:, 2] < 1.80) & (ahead[:, 1] > 0.0)]
    grid = np.round(ahead[:, 0] / 0.05)
    line = [ahead[grid == g][ahead[grid == g][:, 2].argmin()] for g in np.unique(grid)]
    cord(cabin, [(x, y + 0.002, z) for x, y, z in line], 0.0075, ((0.012, 0.012, 0.012), 0.8, PLASTIC))
    me = smoothed(p[rest], t[rest], dark, 1, 0.6)
    cabin.add_mesh(me, Matrix(), SHIELD, near=1.4, wear=0)


# Seams of the side walls: height at z = 2.2, change with z.
SILL, BAND_TOP, BAND_LOW = (-0.130, -0.038), (-0.2945, -0.046), (-0.490, -0.037)


def split(p, line):
    """Cuts triangles along a line on the side walls. Returns those above, below, and the cut."""
    height = lambda q: q[..., 1] - (line[0] + line[1] * (q[..., 2] - 2.2))
    d = height(p)
    above, below, cut = list(p[(d >= 0).all(1)]), list(p[(d <= 0).all(1) & (d < 0).any(1)]), []
    for tri, h in zip(p[(d > 0).any(1) & (d < 0).any(1)], d[(d > 0).any(1) & (d < 0).any(1)]):
        for sign, out in ((1, above), (-1, below)):
            poly = []
            for k in range(3):
                a, b, u, v = tri[k], tri[(k + 1) % 3], h[k] * sign, h[(k + 1) % 3] * sign
                if u >= 0:
                    poly.append(a)
                if u * v < 0:
                    q = a + (b - a) * (u / (u - v))
                    poly.append(q)
                    cut.append(q)
            out += [np.array((poly[0], poly[k], poly[k + 1])) for k in range(1, len(poly) - 1)]
    pack = lambda x: np.array(x).reshape(-1, 3, 3)
    return pack(above), pack(below), np.array(cut).reshape(-1, 3)


def piping(cabin, cut, side, radius, look, reach=(1.99, 3.3)):
    """A thin cord along a seam of the wall."""
    q = cut[(cut[:, 0] * side > 0.3) & (cut[:, 2] > reach[0]) & (cut[:, 2] < reach[1])]
    grid = np.round(q[:, 2] / 0.004)
    # Where the wall is double, the inner skin counts.
    pts = [q[grid == g][np.abs(q[grid == g][:, 0]).argmin()] for g in np.unique(grid)]
    cord(cabin, [(b[0] - side * radius * 0.35, b[1], b[2]) for b in pts], radius, look)


def cord(cabin, pts, radius, look):
    """A round cord through points."""
    if len(pts) < 2:
        return
    c = bpy.data.curves.new("cord", "CURVE")
    c.dimensions, c.bevel_depth, c.bevel_resolution, c.use_fill_caps = "3D", radius, 1, True
    sp = c.splines.new("POLY")
    sp.points.add(len(pts) - 1)
    for a, b in zip(sp.points, pts):
        a.co = (*b, 1)
    o = bpy.data.objects.new("cord", c)
    bpy.context.collection.objects.link(o)
    me = evaluated(o)
    bpy.data.objects.remove(o)
    finish(me, 2)
    cabin.add_mesh(me, Matrix(), look, near=1.0)


def walls(cabin, p, c, t):
    """Walls, window frames and ceiling, cut along the seams of the real cabin."""
    side = (np.abs(p[:, :, 0]).min(1) > 0.4) & (p[:, :, 1].max(1) < 0.45)
    rest, wall = p[~side], p[side]
    trim, wall, sill = split(wall, SILL)
    upper, wall, top = split(wall, BAND_TOP)
    band, lower, low = split(wall, BAND_LOW)
    roof = rest.mean(1)[:, 1] > 0.3
    foot = rest.mean(1)[:, 1] < -0.1
    cream, sand, red, brown = (0.47, 0.435, 0.36), (0.21, 0.175, 0.135), (0.115, 0.017, 0.018), (0.032, 0.026, 0.021)
    for shape, color, rough, kind in (
        (trim, cream, 0.6, PLASTIC),
        (upper, sand, 0.6, VINYL),
        (band, red, 0.55, VINYL),
        (lower, brown, 1.0, CARPET),
        (rest[roof], cream, 0.95, CLOTH),
        (rest[foot], brown, 1.0, CARPET),
        (rest[~roof & ~foot], cream, 0.6, PLASTIC),
    ):
        if len(shape):
            col = np.broadcast_to(np.array(color), shape.shape)
            me = smoothed(shape, np.zeros((*shape.shape[:2], 2)), col, 0)
            cabin.add_mesh(me, Matrix(), (color, rough, kind), near=0.9, wear=0.25 if kind == PLASTIC else 0)
    for s in (-1, 1):
        piping(cabin, sill, s, 0.0032, ((0.012, 0.012, 0.012), 0.6, PLASTIC))
        piping(cabin, top, s, 0.0024, STEEL)
        piping(cabin, low, s, 0.0024, STEEL)


def seat_look(x, y, z, size, mean, shiny):
    if size[2] > 3:
        return ((0.045, 0.037, 0.03), 1.0, CARPET)
    if shiny:
        return (tuple(mean), 0.3, METAL)
    if max(size) > 0.3 and y > -0.55 and z > 2.2:
        return (tuple(mean), 0.6, VINYL)
    return (tuple(mean), 0.45, PLASTIC)


def frames_of_windows(cabin, groups):
    """
    The depth of the window frames and the feet of the pillars. In the source they belong to the
    outer skin: everything of it that faces the pilot's head is taken into the cabin.
    """
    p, n, _ = base.corners(groups["Carlingue"])
    mid = p.mean(1)
    fn = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    fn /= np.linalg.norm(fn, axis=1, keepdims=True) + 1e-15
    seen = np.zeros(len(p), bool)
    for x in (-0.42, -0.26, -0.1, 0.25):
        for y in (0.28, 0.4, 0.5):
            for z in (2.35, 2.6, 2.75):
                to = np.array((x, y, z)) - mid
                seen |= (fn * to).sum(1) > 0.02 * np.linalg.norm(to, axis=1)
    around = (p[..., 2].min(1) > 1.6) & (p[..., 2].max(1) < 4.95) & (mid[:, 1] > -0.2) & (mid[:, 1] < 0.72)
    # The cowling in front of the windshield stays outside.
    around &= (np.abs(mid[:, 0]) > 0.44) | (mid[:, 2] > 2.1)
    take = seen & around
    cream = ((0.47, 0.435, 0.36), 0.6, PLASTIC)
    corners_ = p[take].reshape(-1, 3)
    faces = np.arange(len(corners_)).reshape(-1, 3).tolist()
    print("FRAMES", int(take.sum()))
    cabin.add(corners_.tolist(), faces, cream, near=1.2, normals=n[take].reshape(-1, 3).tolist())


def stitches(cabin):
    """The seam along the front edge of the shield."""
    path = [(-0.479, 0.1835, 1.9935), (-0.452, 0.2022, 1.9995), (-0.416, 0.2125, 2.0025), (-0.378, 0.2148, 2.0035), (-0.329, 0.2148, 2.0035), (-0.28, 0.2148, 2.0035), (-0.151, 0.2148, 2.0035), (-0.04, 0.2138, 2.0035), (0.019, 0.2128, 2.0035), (0.082, 0.2118, 2.0035)]
    pts = [Vector(p) for p in path]
    step, carry = 0.0062, 0.0
    for a, b in zip(pts, pts[1:]):
        way = b - a
        length = way.length
        d = way.normalized()
        s = carry
        while s < length:
            m = Matrix.Translation(a + d * s + Vector((0, 0.0002, -0.004))) @ d.to_track_quat("X", "Y").to_matrix().to_4x4()
            verts, faces = lathe([(0.00001, -0.0021), (0.00042, -0.0017), (0.0005, 0), (0.00042, 0.0017), (0.00001, 0.0021)], 6)
            faces = [f[::-1] for f in faces]
            cabin.add_mesh(to_mesh(verts, faces, 4), m @ Matrix.Rotation(math.pi / 2, 4, "Y"), ((0.09, 0.085, 0.075), 0.8, CLOTH))
            s += step
        carry = s - length


def build(source, groups, maps):
    cabin, pivots = Cabin(), {}
    flight_panel(cabin)
    frames = instruments(cabin, pivots)
    source_cabin(cabin, groups, source, maps, pivots)
    stitches(cabin)
    frames_of_windows(cabin, groups)
    return cabin, pivots, frames


def glass_panes(groups, frames):
    """The windows from inside, and the round glass of each instrument."""
    place, normal, kind = [], [], []
    for name in ("Glass_02", "Glass_04", "Glass_06", "Glass_08"):
        p, n, _ = base.corners(groups[name])
        place.append(p)
        normal.append(n)
        kind.append(np.zeros(len(p)))
    for name, f in frames.items():
        r, n = GAUGES[name][3] + 0.0012, 48
        ring_ = [f @ Vector((r * math.cos(2 * math.pi * k / n), r * math.sin(2 * math.pi * k / n), -0.0032)) for k in range(n)]
        mid = f @ Vector((0, 0, -0.0026))
        tris = np.array([[mid, ring_[k], ring_[(k + 1) % n]] for k in range(n)])
        out = np.array((f.to_3x3() @ Vector((0, 0, 1))).normalized())
        # Slightly domed, so that a reflection does not fill the whole glass at once.
        lean = (tris - np.array(mid)) / r * 0.16
        nn = out + lean
        place.append(tris)
        normal.append(nn / np.linalg.norm(nn, axis=-1, keepdims=True))
        kind.append(np.ones(n))
    place, normal, kind = (np.concatenate(x) for x in (place, normal, kind))
    info = np.zeros((len(place), 3, 4))
    info[..., 1] = kind[:, None]
    zero = np.zeros((len(place), 3, 2))
    return base.pack(columns(place, normal, zero, zero, np.zeros((len(place), 3, 4)), info))


def columns(place, normal, light, print_, tint, info):
    n8 = np.zeros((len(place) * 3, 4), np.int8)
    n8[:, :3] = (normal.reshape(-1, 3) * 127).round()
    short = lambda uv: (uv.reshape(-1, 2).clip(0, 1) * 65535).round().astype(np.uint16)
    return [
        (place.reshape(-1, 3) * 2e4).round().astype(np.float32) / np.float32(2e4),
        n8,
        short(light),
        short(print_),
        (tint.reshape(-1, 4).clip(0, 1) * 255).round().astype(np.uint8),
        info.reshape(-1, 4).round().astype(np.uint8),
    ]


def scene_mesh(cabin, rows, groups):
    """The cabin as one Blender mesh with a place for every spot in the light picture."""
    skin = [base.corners(groups[n])[0] for n in ("Carlingue", "Ailes")]
    skin = np.concatenate(skin).reshape(-1, 3)
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    turn = lambda a: np.asarray(a)[:, [0, 2, 1]] * (1, -1, 1)
    me = bpy.data.meshes.new("cabin")
    me.from_pydata(turn(cabin.verts).tolist(), [], cabin.faces)
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    me.normals_split_custom_set(turn(rows[:, 9:12]).tolist())
    c = me.color_attributes.new("tint", "FLOAT_COLOR", "CORNER")
    tint = np.ones((len(rows), 4), np.float32)
    tint[:, :3] = np.where(np.isin(rows[:, 5], (PRINT, PICTURE))[:, None], 0.04, rows[:, :3])
    c.data.foreach_set("color", tint.ravel())
    cabin_ = bpy.data.objects.new("cabin", me)
    bpy.context.collection.objects.link(cabin_)
    mat = bpy.data.materials.new("cabin")
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    col = nodes.new("ShaderNodeVertexColor")
    col.layer_name = "tint"
    shader = nodes["Principled BSDF"]
    links.new(col.outputs[0], shader.inputs["Base Color"])
    shader.inputs["Roughness"].default_value = 1
    me.materials.append(mat)
    # The skin and the wings keep light out of the cabin, but get none themselves.
    sm = bpy.data.meshes.new("skin")
    sm.from_pydata(turn(skin).tolist(), [], np.arange(len(skin)).reshape(-1, 3).tolist())
    dark = bpy.data.materials.new("skin")
    dark.use_nodes = True
    dark.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.3, 0.3, 0.3, 1)
    sm.materials.append(dark)
    bpy.context.collection.objects.link(bpy.data.objects.new("skin", sm))
    return cabin_, mat


def unwrap(o, near):
    """Every surface gets room in the light picture; what the pilot sees close gets more of it."""
    me = o.data
    layer = me.uv_layers.new(name="light")
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0, rotate_method="AXIS_ALIGNED")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
    uv = np.empty(len(me.loops) * 2, np.float32)
    layer = me.uv_layers["light"]
    layer.uv.foreach_get("vector", uv)
    layer.uv.foreach_set("vector", (uv.reshape(-1, 6) * near[:, None]).ravel())
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=False, scale=True, margin_method="FRACTION", margin=0.0012, shape_method="AABB")
    bpy.ops.object.mode_set(mode="OBJECT")
    layer = me.uv_layers["light"]
    layer.uv.foreach_get("vector", uv)
    return uv.reshape(-1, 2)


def bake(o, mat, out, size, samples):
    """Four pictures: light from +x, up, back and from the opposite sides, straight and bounced."""
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            break
        except TypeError:
            continue
    for d in prefs.devices:
        d.use = d.type != "CPU"
    s.cycles.device = "GPU" if any(d.use for d in prefs.devices) else "CPU"
    s.cycles.samples, s.cycles.max_bounces, s.cycles.diffuse_bounces = samples, 4, 4
    s.render.bake.margin = 6
    s.render.bake.use_pass_color = False
    world = bpy.data.worlds.new("w")
    s.world = world
    world.use_nodes = True
    nodes, links = world.node_tree.nodes, world.node_tree.links
    where = nodes.new("ShaderNodeTexCoord")
    parts = nodes.new("ShaderNodeSeparateXYZ")
    links.new(where.outputs["Generated"], parts.inputs[0])
    mix = nodes.new("ShaderNodeCombineColor")
    signs = []
    # Blender's axes: x right, y ahead, z up.
    for k, (axis, sign) in enumerate((("X", 1), ("Z", 1), ("Y", -1))):
        times, top, square = (nodes.new("ShaderNodeMath") for _ in range(3))
        times.operation, top.operation, square.operation = "MULTIPLY", "MAXIMUM", "POWER"
        top.inputs[1].default_value, square.inputs[1].default_value = 0, 2
        links.new(parts.outputs[axis], times.inputs[0])
        links.new(times.outputs[0], top.inputs[0])
        links.new(top.outputs[0], square.inputs[0])
        links.new(square.outputs[0], mix.inputs[k])
        signs.append((times, sign))
    links.new(mix.outputs[0], nodes["Background"].inputs[0])
    for side in (1, -1):
        for node, sign in signs:
            node.inputs[1].default_value = sign * side
        for way in ("DIRECT", "INDIRECT"):
            t = time.time()
            im = bpy.data.images.new("light", size, size, float_buffer=True)
            im.colorspace_settings.name = "Non-Color"
            node = mat.node_tree.nodes.new("ShaderNodeTexImage")
            node.image = im
            mat.node_tree.nodes.active = node
            bpy.ops.object.bake(type="DIFFUSE", pass_filter={way}, uv_layer="light")
            mat.node_tree.nodes.remove(node)
            a = np.empty(size * size * 4, np.float32)
            im.pixels.foreach_get(a)
            a = a.reshape(size, size, 4)
            # Bounced light is weak: it is stored four times as strong. Roots keep dark steps fine.
            a[..., :3] = np.sqrt((a[..., :3] * (4 if way == "INDIRECT" else 1)).clip(0, 1))
            # Bounced light has no sharp shadows, so it can be smoothed more.
            for step in (1, 2):
                a[..., :3] = calm(a[..., :3], step, 0.12 if way == "INDIRECT" else 0.03)
            a[..., 3] = 1
            im.pixels.foreach_set(a.ravel())
            save(im, os.path.join(out, f"light-{'a' if side > 0 else 'b'}-{way.lower()}.webp"), 92)
            print("BAKED", side, way, round(time.time() - t, 1), "s, mean", a[..., :3].mean((0, 1)).round(3).tolist())


def calm(a, step, alike):
    """Takes the last noise out of baked light: each spot leans toward neighbors that are alike."""
    total, weight = a.copy(), np.ones(a.shape[:2])[..., None]
    for y in range(-2, 3):
        for x in range(-2, 3):
            if not (x or y):
                continue
            b = np.roll(a, (y * step, x * step), (0, 1))
            w = np.exp(-(((a - b) / alike) ** 2).sum(-1, keepdims=True) - (x * x + y * y) / 6)
            w = w * (b.sum(-1, keepdims=True) > 0)
            total += b * w
            weight = weight + w
    return total / weight


def save(im, path, quality):
    s = bpy.context.scene
    s.view_settings.view_transform = "Raw"
    s.render.image_settings.file_format = "WEBP"
    s.render.image_settings.color_mode = "RGB"
    s.render.image_settings.quality = quality
    im.save_render(path, scene=s)


def main():
    args = sys.argv[sys.argv.index("--") + 1 :]
    source, out = map(os.path.abspath, args[:2])
    draft = "draft" in args
    start = time.time()
    groups = base.load(os.path.join(source, "cessna-177b.fbx"))
    maps = base.surface_maps(os.path.join(source, "cessna-177b.glb"))
    cabin, pivots, frames = build(source, groups, maps)
    rows = np.array(cabin.rows)
    kinds = np.bincount(rows[:, 5].astype(int), minlength=9) // 3
    print("BUILT", len(cabin.faces), "kinds", kinds.tolist(), cabin.count, round(time.time() - start, 1), "s")
    if draft:
        return cabin
    panes = glass_panes(groups, frames)
    o, mat = scene_mesh(cabin, rows, groups)
    light = unwrap(o, np.array(cabin.near))
    print("UNWRAPPED", round(time.time() - start, 1), "s")
    quick = "quick" in args
    os.makedirs(out, exist_ok=True)
    bake(o, mat, out, 1024 if quick else 2048, 24 if quick else 1500)

    place = np.array(cabin.verts)[np.array(cabin.faces)]
    tint = np.concatenate([np.sqrt(rows[:, :3].clip(0, 1)), rows[:, 3:4]], 1)
    info = np.stack([rows[:, 4], rows[:, 5], rows[:, 6] * 255, rows[:, 6] * 0], 1)
    flip = lambda uv: np.stack([uv[:, 0], 1 - uv[:, 1]], 1)
    printed_ = np.where((rows[:, 5] == PICTURE)[:, None], flip(rows[:, 7:9]), rows[:, 7:9])
    skin = base.pack(columns(place, rows[:, 9:12], flip(light), printed_, tint, info))
    extras = {
        "credit": '"Cessna 177 Cardinal" by Escou, CC BY 4.0, modified',
        "parts": PARTS,
        "pivots": {k: {a: [round(float(x), 5) for x in b] for a, b in v.items()} for k, v in pivots.items()},
        "cells": CELLS,
    }
    names = ("POSITION", "NORMAL", "TEXCOORD_0", "TEXCOORD_1", "_TINT", "_INFO")
    file = os.path.join(out, "cockpit.glb")
    base.glb(file, {"cabin": skin, "glass": panes}, extras, names)
    im = bpy.data.images.load(os.path.join(source, "Int_Cloison.png"))
    save(im, os.path.join(out, "panel.webp"), 82)
    print("CABIN", len(skin[1]) // 3, len(skin[0][0]), "GLASS", len(panes[1]) // 3, "BYTES", os.path.getsize(file), round(time.time() - start, 1), "s")
    return cabin


if __name__ == "__main__":
    main()
