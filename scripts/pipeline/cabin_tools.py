"""Shapes that a cabin is built from: plates with holes, rings, knobs, needles, labels, screws."""

import math
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

# What a surface is made of. The shader has the same list.
# From SEAT on the trim gives the color: skin of the shield (HOOD) and of the yokes (HAND), belts,
# the band along the doors, molded walls.
PAINT, PLASTIC, METAL, VINYL, CLOTH, CARPET, PRINT, LAMP, SEAT, HOOD, HAND, BELT, BAND, WALL, SCREEN = range(15)

PARTS = [
    "cabin", "yokeLeft", "yokeRight", "airspeed", "horizonBall", "horizonRing", "altitude100",
    "altitude1000", "altitude10000", "turn", "slip", "headingCard", "climb", "manifold", "rpm",
    "clockHour", "clockMinute", "mixture", "altitudeB100", "altitudeB1000", "altitudeB10000",
    "throttle", "propeller", "cowlLever", "flapLever", "flapNeedle", "trimWheel", "compass",
    "suction", "fuelPressure", "oilPressure", "oilWarmth", "fuelLeft", "fuelRight", "ampere", "headWarmth",
    "fuelSelector",
    # What a hand can move besides the levers above.
    "alternator", "battery", "fuelPump", "pitotHeat", "navLights", "beacon", "strobes", "taxiLight", "landingLight",
    "ignition", "primer", "panelLights", "radioLights", "alternateStatic", "carbHeat", "mixtureLever", "defrost",
    "cabinHeat", "fuelShutoff", "parkingBrake", "altimeterKnob", "headingKnob", "rudderTrim", "highVoltage",
    # Radios and what they move.
    "courseCard1", "courseCard2", "course1", "course2", "glide1", "toFrom1", "toFrom2", "navFlag1", "navFlag2",
    "glideFlag1", "courseKnob1", "courseKnob2", "headingMark", "markKnob", "bearingCard", "bearing",
    "com1Mhz", "com1Khz", "nav1Mhz", "nav1Khz", "com2Mhz", "com2Khz", "nav2Mhz", "nav2Khz", "dmeSwitch",
    "codeMode", "code1", "code2", "code3", "code4", "codeIdent", "codeLamp",
    "pilotOn", "pilotHeading", "pilotNav", "pilotApproach", "pilotBack", "pilotAltitude", "pilotTurn", "pilotNose",
    # The moving map, on the shield or on the yoke.
    "gpsDash", "gpsYoke", "gpsCord", "gpsKeyNear", "gpsKeyDirect", "gpsKeyPlan", "gpsKeyIn", "gpsKeyOut",
]  # fmt: skip
P = {n: k for k, n in enumerate(PARTS)}

# Printed faces share one picture. Each has a place in it, px: left, top, width, height.
SHEET = (2048, 3584)
CELLS = {
    name: [(k % 4) * 512, (k // 4) * 512, 512, 512]
    for k, name in enumerate(
        ("airspeed", "altitude", "turn", "heading", "climb", "course", "manifold", "rpm",
         "clock", "mixture", "horizonBall", "horizonRing")
    )
}  # fmt: skip
CELLS |= {
    "audio": [0, 2048, 1024, 239],
    "navcom1": [0, 2287, 1024, 377],
    "navcom2": [0, 2664, 1024, 377],
    "transponder": [1024, 2048, 1024, 251],
    "dme": [1024, 2299, 1024, 126],
    "autopilot": [1024, 2425, 1024, 350],
    "compass": [1024, 2775, 1024, 96],
    "suction": [0, 3312, 256, 256],
    "fuelPressure": [256, 3312, 256, 256],
    "fuelSelector": [512, 3312, 256, 256],
    "ignition": [768, 3312, 256, 256],
    "courseDisc": [1024, 3312, 256, 256],
}
# What is written on each label.
LABELS = {}


def _row(names, x, y, w, h, across):
    for k, name in enumerate(names):
        key, text = name if isinstance(name, tuple) else (name, name)
        CELLS[key] = [x + (k % across) * w, y + (k // across) * h, w, h]
        LABELS[key] = text


_row(
    ("PRIMER", "MASTER", "IGNITION", "PANEL LT", "RADIO LT", "FUEL PUMP", "PITOT HT", "NAV LT",
     "BEACON", "STROBE", "TAXI LT", "LDG LT", "CARB HEAT", "THROTTLE", "PROP RPM", "MIXTURE",
     "ALT STATIC", "PUSH OPEN", "CLOSE", ("FUEL QTY", "L  FUEL  R"), ("OIL", "PSI  OIL  F"), ("AMP", "AMP  CHT"), "MANEUVER SPEED 102 KIAS",
     ("PLATE", "CARDINAL")),
    0, 1536, 512, 80, 4,
)  # fmt: skip
_row(("DEFROST", "CABIN HEAT", "WING FLAPS", "MAP", "COWL FLAPS", "RUDDER TRIM", "LIGHTER", "CIRCUIT BREAKERS"), 1024, 2880, 512, 64, 2)
# Breakers and the circuits behind them, after the wiring picture of the handbook (7-26).
BREAKERS = (
    (("ALT", "Alternator"), ("ALT FLD", "Field"), ("FUEL P", "FuelPump"), ("FLAP", "Flaps"), ("BCN", "Beacon"),
     ("INST", "Instruments"), ("NAV", "NavLights"), ("LAND", "Landing"), ("STROBE", "Strobes")),
    (("TURN C", "Turn"), ("PITOT", "PitotHeat"), ("LTR", "Lighter"), ("AUDIO", "Audio"), ("AUTO P", "Autopilot"),
     ("RAD 1", "Radio1"), ("RAD 2", "Radio2"), ("RAD 3", "Radio3"), ("RAD 4", "Radio4"), ("RAD 5", "Radio5")),
)
PARTS += [f"breaker{part}" for row in BREAKERS for _, part in row]
P.update({n: k for k, n in enumerate(PARTS)})
_small = [(f"breaker {n}", n) for row in BREAKERS for n, _ in row] + [(f"flaps {n}", n) for n in ("0", "10", "20", "30")]
_small += [("open", "OPEN"), ("closed", "CLSD")]
# The flags are red and would shine into a label above or beside them.
_row(
    [*_small[:14], ("blank 1", ""), ("blank 2", ""), *_small[14:], *((f"blank {k}", "") for k in (3, 4, 5)), ("flag NAV", "NAV"), ("flag GS", "GS")],
    0, 3144, 128, 40, 16,
)  # fmt: skip

# Course indicators have a disc of their own; the room of their old face holds the keys of the map.
del CELLS["course"]
_row(("NRST", ("gps direct", "D\u2192"), "PLAN", ("gps in", "+"), ("gps out", "\u2212")), 512, 512, 128, 80, 4)
_row(("HIGH VOLTAGE", "PARKING BRAKE", "FUEL SHUTOFF", ("door", "OPEN   CLOSE   LOCK")), 0, 3236, 512, 64, 4)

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
SHIELD = ((0.021, 0.0205, 0.02), 0.72, HOOD)
BLUE = ((0.012, 0.035, 0.15), 0.38, PLASTIC)
GRIP = ((0.013, 0.013, 0.014), 0.5, HAND)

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
    "altitude2": (0.1745, 0.1123, UPPER, FACE),
    "bearing": (0.1893, 0.0169, UPPER, FACE),
}
WINDOWS = {"OIL": -0.412, "FUEL QTY": -0.3587, "AMP": -0.2523}
# Small round gauges: suction on the upper panel, fuel pressure on the lower.
LITTLE = {"suction": (-0.4700, 0.0820, UPPER), "fuelPressure": (-0.4620, -0.0705, LOWER)}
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
        # Share of room in the light picture for what is added next, and round glasses to come.
        self.density = 4.0
        self.lenses = []
        self.count = {}

    def add(self, verts, faces, look, part="cabin", uv=None, near=None, colors=None, normals=None, wear=None):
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
                # The last one: how much it stays in place while its part moves.
                self.rows.append((*c, rough, P[part], kind, w, *t, *n, 0.0))
            self.near.append(near or self.density)
            at += len(f)

    def add_mesh(self, me, matrix, look, part="cabin", near=None, colors=None, uv=None, wear=1.0):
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
    return ((x + u * w) / SHEET[0], (y + (1 - v) * h) / SHEET[1])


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


def label(cabin, name, frame, x, y, width, lift=0.0002, part="cabin"):
    """A small printed strip. Its height follows from the shape of its place in the picture."""
    h = width * CELLS[name][3] / CELLS[name][2]
    pts = [(x - width / 2, y - h / 2), (x + width / 2, y - h / 2), (x + width / 2, y + h / 2), (x - width / 2, y + h / 2)]
    verts = [frame @ Vector((*p, lift)) for p in pts]
    uv = [cell_uv(name, *c) for c in ((0, 0), (1, 0), (1, 1), (0, 0), (1, 1), (0, 1))]
    n = frame.to_3x3() @ Vector((0, 0, 1))
    cabin.add(verts, [(0, 1, 2), (0, 2, 3)], ((1, 1, 1), 0.6, PRINT), part, uv, normals=[n] * 6)


def screw(cabin, frame, x, y, r=0.0031, look=SCREW, seed=[0]):
    """A countersunk screw with a cross, each turned a little differently."""
    seed[0] += 1
    f = frame @ Matrix.Translation((x, y, 0)) @ Matrix.Rotation(seed[0] * 2.399, 4, "Z")
    ring(cabin, [(r, -0.0002), (r * 0.94, 0.0003), (r * 0.6, 0.0006), (r * 0.02, 0.0007)], f, look, sides=20, wear=1)
    for a in (0, math.pi / 2):
        w, l = r * 0.14, r * 0.62
        me = plate([box(-l, -w, l, w, w * 0.6, 1)], 0.0002, 0.00004, 0)
        cabin.add_mesh(me, f @ Matrix.Rotation(a, 4, "Z") @ Matrix.Translation((0, 0, 0.0009)), ((0.004, 0.004, 0.004), 0.9, PLASTIC))


def pivot(pivots, part, frame, x=0.0, y=0.0, axis=(0, 0, 1)):
    """Where a part turns or slides, and along which axis of its frame."""
    at = frame @ Vector((x, y, 0))
    pivots[part] = {"at": list(at), "axis": list((frame.to_3x3() @ Vector(axis)).normalized())}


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
