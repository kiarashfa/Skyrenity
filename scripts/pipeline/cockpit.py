"""Builds the cabin of the Cessna 177 as the pilot sees it.

    blender -b --factory-startup --python scripts/pipeline/cockpit.py -- <model folder> <out folder> [draft]

The cabin comes from the same licensed model as the exterior. Its shapes are smoothed, and the flight
panel, the instruments and the switches are built new: the real layout from the handbook, round
holes, needles that turn. Then the soft light of the cabin is baked: how much light reaches each spot
from six directions, straight and after bouncing, so that it stays right when the aircraft turns.

Out come `cockpit.glb` and four pictures `light-*.webp`. Axes as in `aircraft.py`: x right, y up,
z back, in meters from the datum. `draft` skips the light, `keep` takes the light of the last run,
for changes that move nothing.
"""

import json
import math
import os
import sys
import tempfile
import time

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import aircraft as base  # noqa: E402
from cabin_tools import (  # noqa: E402
    BAND,
    BELT,
    BEZEL,
    BLACK_PAINT,
    CARPET,
    CELLS,
    CLOTH,
    Cabin,
    FACE,
    GAUGE,
    GAUGES,
    GRAY_PAINT,
    GRIP,
    HOOD,
    KNOB,
    LAMP,
    LITTLE,
    LOWER,
    METAL,
    ORANGE,
    P,
    PARTS,
    PLASTIC,
    PLATE_RIGHT,
    LABELS,
    PRINT,
    RED,
    SCREEN,
    SEAT,
    SHEET,
    SHELF,
    SHIELD,
    STEEL,
    UPPER,
    VINYL,
    WALL,
    WHITE,
    WINDOWS,
    box,
    cell_uv,
    circle,
    evaluated,
    finish,
    hand,
    knob,
    label,
    lathe,
    needle,
    on_panel,
    pivot,
    plate,
    printed,
    ring,
    screw,
    to_mesh,
)
from cockpit_gps import UNITS, hooded, portable  # noqa: E402
from cockpit_right import RADIOS, STACK, STACK_GAP, STACK_TOP, right_side  # noqa: E402

# A small aircraft as instruments show it: seen from behind and from above.
def plane_behind(s):
    half = [(0, 0.16), (0.09, 0.12), (0.13, 0.05), (0.95, 0.03), (0.97, -0.02), (0.13, -0.05), (0.09, -0.11), (0, -0.13)]
    return [(x * s, y * s) for x, y in half] + [(-x * s, y * s) for x, y in half[-2:0:-1]]


def plane_above(s):
    half = [(0, 1), (0.1, 0.8), (0.12, 0.32), (0.86, 0.12), (0.86, -0.08), (0.12, -0.06), (0.07, -0.62), (0.36, -0.76), (0.36, -0.9), (0, -0.84)]
    return [(x * s, y * s) for x, y in half] + [(-x * s, y * s) for x, y in half[-2:0:-1]]


def post_height(r):
    """How far above the middle of a gauge its lamp stands."""
    return max(1.3 * r, r + 0.0075)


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

    def turns(part, gauge, depth=0.0):
        f = frames[gauge] @ Matrix.Translation((0, 0, depth))
        pivots[part] = {"at": list(f.translation), "axis": list((f.to_3x3() @ Vector((0, 0, 1))).normalized())}

    for name, part in (("airspeed", "airspeed"), ("climb", "climb"), ("manifold", "manifold"), ("rpm", "rpm"), ("mixture", "mixture")):
        needle(cabin, part, dial(name), GAUGES[name][3], 0.0022)
        turns(part, name)

    r = FACE
    for gauge, name in (("altitude", "altitude"), ("altitude2", "altitudeB")):
        f = dial(gauge, "altitude")
        hand(cabin, f"{name}10000", f, [(-0.0003, 0), (0.0003, 0), (0.0003, r * 0.72), (r * 0.09, r * 0.92), (-r * 0.09, r * 0.92), (-0.0003, r * 0.72)], WHITE, 0.0013)
        hand(cabin, f"{name}1000", f, [(-r * 0.045, -r * 0.16), (r * 0.045, -r * 0.16), (r * 0.045, 0), (r * 0.1, r * 0.36), (0, r * 0.56), (-r * 0.1, r * 0.36), (-r * 0.045, 0)], WHITE, 0.0024)
        needle(cabin, f"{name}100", f, r, 0.0035, 0.0014, 0.2)
        for feet in ("100", "1000", "10000"):
            turns(name + feet, gauge)

    # A card that turns with the heading, and a needle to the station of the second radio.
    f = frames["bearing"] @ Matrix.Translation((0, 0, -0.0098))
    printed(cabin, "heading", f, FACE, "bearingCard")
    turns("bearingCard", "bearing")
    turns("bearing", "bearing")
    arrow = [(-0.0008, -r * 0.62), (0.0008, -r * 0.62), (0.0008, r * 0.4), (0.0034, r * 0.4), (0, r * 0.66), (-0.0034, r * 0.4), (-0.0008, r * 0.4)]
    hand(cabin, "bearing", f, arrow, ((0.62, 0.42, 0.03), 0.5, PLASTIC), 0.002)
    top = [(-0.0016, r * 0.985), (0, r * 0.87), (0.0016, r * 0.985)]
    cabin.add_mesh(plate([top], 0.0004, 0.00008, 0), f @ Matrix.Translation((0, 0, 0.0030)), ORANGE)
    ring(cabin, [(0.0042, 0), (0.004, 0.0032), (0.0001, 0.0034)], f, BEZEL, sides=28)

    f = dial("clock")
    r = 0.0262
    hand(cabin, "clockHour", f, [(-0.0011, -r * 0.12), (0.0011, -r * 0.12), (0.0008, r * 0.5), (-0.0008, r * 0.5)], WHITE, 0.0014)
    hand(cabin, "clockMinute", f, [(-0.0009, -r * 0.15), (0.0009, -r * 0.15), (0.0004, r * 0.8), (-0.0004, r * 0.8)], WHITE, 0.0024)
    ring(cabin, [(0.0022, 0), (0.002, 0.0035), (0.0001, 0.0037)], f, BEZEL, sides=24)
    for part in ("clockHour", "clockMinute"):
        turns(part, "clock")

    # Heading: a card that turns under a fixed aircraft.
    f = frames["heading"] @ Matrix.Translation((0, 0, -0.0098))
    printed(cabin, "heading", f, FACE, "headingCard")
    turns("headingCard", "heading")
    s = FACE * 0.42
    outer, inner = plane_above(s), [(x * 0.72, y * 0.84 + s * 0.02) for x, y in plane_above(s)]
    cabin.add_mesh(plate([outer, inner], 0.0005, 0.0001, 1), f @ Matrix.Translation((0, 0, 0.0035)), ORANGE)
    for k in range(8):
        a = Matrix.Rotation(k * math.pi / 4, 4, "Z")
        t = [(-0.0016, FACE * 0.985), (0, FACE * (0.87 if k == 0 else 0.92)), (0.0016, FACE * 0.985)]
        cabin.add_mesh(plate([t], 0.0004, 0.00008, 0), f @ a @ Matrix.Translation((0, 0, 0.0035)), ORANGE if k == 0 else WHITE)

    # The mark that the autopilot steers for sits on the rim of the card.
    notch = [(-0.0036, FACE * 0.86), (-0.0036, FACE * 0.965), (-0.0013, FACE * 0.965), (0, FACE * 0.905), (0.0013, FACE * 0.965), (0.0036, FACE * 0.965), (0.0036, FACE * 0.86)]
    cabin.add_mesh(plate([notch[::-1]], 0.0008, 0.0002, 1), f @ Matrix.Translation((0, 0, 0.0015)), ((0.80, 0.24, 0.02), 0.45, PLASTIC), "headingMark")
    turns("headingMark", "heading")

    # Turn coordinator: the aircraft leans with the turn, the ball rolls in its curved glass.
    f = dial("turn")
    hand(cabin, "turn", f @ Matrix.Translation((0, FACE * 0.06, 0)), plane_behind(FACE * 0.84), WHITE, 0.0026)
    turns("turn", "turn")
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
    # Its housing: from close by one can look past the ball.
    ring(cabin, [(0.0335, -0.0125), (0.0420, -0.0200), (0.0420, -0.0900), (0.0001, -0.0900)], f, ((0.006, 0.006, 0.006), 0.9, PLASTIC), sides=48)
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

    for k in ("1", "2"):
        course(cabin, frames[f"course{k}"] @ Matrix.Translation((0, 0, -0.0098)), k, pivots)
    for name, (x, y, z0) in LITTLE.items():
        # The same body as the large ones, smaller.
        f = frames[name] = on_panel(z0) @ Matrix.Translation((x, y, 0))
        ring(cabin, [(0.0166, -0.0024), (0.0150, -0.0024), (0.0136, -0.0021), (0.0131, -0.0062), (0.0126, -0.0066)], f, BEZEL, sides=56)
        f = f @ Matrix.Translation((0, 0, -0.0065))
        printed(cabin, name, f, 0.0131, sides=40)
        needle(cabin, name, f, 0.0131, 0.0012, 0.0006)
        pivots[name] = {"at": list(f.translation), "axis": list((f.to_3x3() @ Vector((0, 0, 1))).normalized())}

    # A small lamp with a cap over each round gauge.
    for x, y, z0, r in [*GAUGES.values(), *((x, y, z0, 0.0131) for x, y, z0 in LITTLE.values())]:
        f = on_panel(z0) @ Matrix.Translation((x, y + post_height(r), 0))
        ring(cabin, [(0.0034, 0), (0.0034, 0.0012), (0.0023, 0.0017), (0.0023, 0.0082), (0.0030, 0.0088), (0.0030, 0.0110), (0.0022, 0.0118), (0.0001, 0.0119)], f, KNOB, sides=16, wear=0.6)

    for name in ("altitude", "heading", "course1", "course2", "clock", "altitude2", "bearing"):
        x, y, z0, face = GAUGES[name]
        d = 0.033 if face == FACE else 0.0262
        part = {"altitude": "altimeterKnob", "heading": "headingKnob", "course1": "courseKnob1", "course2": "courseKnob2"}.get(name, "cabin")
        knob(cabin, on_panel(z0), x - d, y - d, 0.0062, 0.011, part=part, mark=part != "cabin")
        if part != "cabin":
            pivot(pivots, part, on_panel(z0), x - d, y - d)
    x, y, z0, _ = GAUGES["heading"]
    knob(cabin, on_panel(z0), x + 0.033, y - 0.033, 0.0062, 0.011, ((0.17, 0.042, 0.006), 0.42, PLASTIC), "markKnob", mark=False)
    pivot(pivots, "markKnob", on_panel(z0), x + 0.033, y - 0.033)
    return frames


# Where the flags and the arrow of a course indicator stand, shares of the face.
FLAGS = {"navFlag": (-0.235, 0.21), "glideFlag": (-0.265, -0.19), "toFrom": (0.27, 0.19)}


def course(cabin, f, k, pivots):
    """
    A course indicator. A disc with dots, over it the needles, over those the turning card, whose
    ring hides their ends. Flags sink behind the disc when all is well.
    """
    at = lambda z: f @ Matrix.Translation((0, 0, z))
    printed(cabin, "courseDisc", at(0.0012), FACE * 0.52, sides=48)
    printed(cabin, "heading", at(0.0036), FACE, f"courseCard{k}", hole=FACE * 0.47)
    ring(cabin, [(FACE * 0.485, 0.0037), (FACE * 0.470, 0.0038), (FACE * 0.470, 0.0012)], f, BEZEL, sides=64)
    pivot(pivots, f"courseCard{k}", f)
    for turn in (0, math.pi):
        t = [(-0.0017, FACE * 0.985), (0, FACE * 0.86), (0.0017, FACE * 0.985)]
        cabin.add_mesh(plate([t], 0.0004, 0.00008, 0), at(0.0046) @ Matrix.Rotation(turn, 4, "Z"), ORANGE)
    long = FACE * 0.475
    needles = [(f"course{k}", 0, (1, 0, 0), 0.0027)] + [("glide1", math.pi / 2, (0, 1, 0), 0.0021)] * (k == "1")
    for part, turn, way, lift in needles:
        me = plate([box(-0.00045, -long, 0.00045, long, 0.0002, 1)], 0.0004, 0.0001, 0)
        cabin.add_mesh(me, at(lift) @ Matrix.Rotation(turn, 4, "Z"), WHITE, part)
        pivot(pivots, part, f, axis=way)
    for name, (u, v) in FLAGS.items():
        if name == "glideFlag" and k == "2":
            continue
        g = at(0.0014) @ Matrix.Translation((u * FACE, v * FACE, 0))
        if name == "toFrom":
            arrow = [(-0.0030, -0.0022), (0.0030, -0.0022), (0, 0.0030)]
            cabin.add_mesh(plate([arrow], 0.0003, 0.00006, 0), g @ Matrix.Translation((0, 0, 0.0002)), WHITE, name + k)
        else:
            label(cabin, "flag NAV" if name == "navFlag" else "flag GS", g, 0, 0, 0.0088, 0.0001, name + k)
        pivot(pivots, name + k, g)


def flight_panel(cabin, pivots):
    up, low, shelf = on_panel(UPPER), on_panel(LOWER), on_panel(SHELF)
    edge = [
        (PLATE_RIGHT, 0.2035), (-0.095, 0.2045), (-0.151, 0.2045), (-0.214, 0.2045), (-0.278, 0.2045), (-0.33, 0.2035),
        (-0.375, 0.2020), (-0.41, 0.1985), (-0.442, 0.1885), (-0.466, 0.1725), (-0.485, 0.1500), (-0.5, 0.1205),
        (-0.512, 0.0955), (-0.522, 0.0755), (-0.532, 0.0575), (-0.5385, 0.022), (-0.544, -0.0385), (PLATE_RIGHT, -0.0385),
    ]  # fmt: skip
    holes = [circle(x, y, GAUGE if face == FACE else 0.0312) for x, y, z0, face in GAUGES.values() if z0 == UPPER and x < 0]
    holes += [circle(x, y, 0.0152, 56) for x, y, z0 in LITTLE.values() if z0 == UPPER]
    cabin.add_mesh(plate([edge, *holes], 0.0032, 0.0007), up, BLACK_PAINT, wear=0.8)
    for x, y in ((-0.056, 0.192), (-0.056, 0.065), (-0.056, -0.028), (-0.245, 0.192), (-0.245, 0.065), (-0.43, 0.172), (-0.245, -0.03), (-0.44, -0.03), (-0.531, -0.028), (-0.505, 0.078)):
        screw(cabin, up, x, y, 0.0036)
    label(cabin, "MANEUVER SPEED 102 KIAS", up, -0.452, 0.118, 0.046)

    edge = box(-0.5385, -0.1725, PLATE_RIGHT, -0.0445, 0.003)
    holes = [circle(x, y, GAUGE if face == FACE else 0.0312) for x, y, z0, face in GAUGES.values() if z0 == LOWER]
    holes += [circle(x, y, 0.0152, 56) for x, y, z0 in LITTLE.values() if z0 == LOWER]
    holes += [box(x - 0.0205, -0.1065, x + 0.0205, -0.0655, 0.003) for x in WINDOWS.values()]
    holes.append(circle(-0.305, -0.0905, 0.0205))
    cabin.add_mesh(plate([edge, *holes], 0.0032, 0.0007), low, BLACK_PAINT, wear=0.8)
    for x, y in ((-0.529, -0.055), (-0.529, -0.162), (-0.13, -0.052), (-0.13, -0.166), (-0.0525, -0.052), (-0.0525, -0.166), (-0.25, -0.162), (-0.385, -0.162)):
        screw(cabin, low, x, y, 0.0036)
    label(cabin, "ALT STATIC", low, -0.4275, -0.128, 0.03)
    knob(cabin, low, -0.4275, -0.144, 0.0068, 0.014, part="alternateStatic")
    pivot(pivots, "alternateStatic", low, -0.4275, -0.144)
    # The collar where the yoke goes through.
    ring(cabin, [(0.0255, 0), (0.025, 0.0022), (0.0235, 0.003), (0.0195, 0.003), (0.0187, 0.002), (0.0185, -0.012)], low @ Matrix.Translation((-0.305, -0.0905, 0)), KNOB, wear=0.8)
    # The step between the two panels, and a dark wall behind the joints.
    ledge = Matrix.Translation((0, -0.0412, 1.9205)) @ Matrix.Rotation(-math.pi / 2, 4, "X")
    cabin.add_mesh(plate([box(-0.5455, -0.012, PLATE_RIGHT, 0.0095, 0.001, 1)], 0.003, 0.0005, 1), ledge, BLACK_PAINT, wear=0.6)
    back = Matrix.Translation((0, -0.0415, 1.9100))
    cabin.add_mesh(plate([box(-0.5455, -0.013, PLATE_RIGHT, 0.013, 0.001, 1)], 0.002, 0.0003, 0), back, ((0.004, 0.004, 0.0045), 0.7, PLASTIC))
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
        small_gauges(cabin, low @ Matrix.Translation((x, -0.086, 0)), name, pivots)
    # Warns when the alternator has been shut off because of its voltage.
    jewel = low @ Matrix.Translation((-0.2165, -0.0600, 0))
    ring(cabin, [(0.0056, 0), (0.0054, 0.0016), (0.0044, 0.0019), (0.0040, 0.0012)], jewel, STEEL, sides=28, wear=0.5)
    ring(cabin, [(0.0041, 0.0010), (0.0034, 0.0030), (0.0020, 0.0041), (0.0001, 0.0045)], jewel, ((0.09, 0.004, 0.003), 0.16, PLASTIC), "highVoltage", sides=28, smooth=2)
    pivot(pivots, "highVoltage", jewel)
    label(cabin, "HIGH VOLTAGE", low, -0.2165, -0.0715, 0.0245)

    # The shelf with the switches.
    edge, inner = box(-0.5385, -0.241, -0.1335, -0.1755, 0.003), box(-0.531, -0.2355, -0.141, -0.181, 0.003)
    cabin.add_mesh(plate([edge, inner], 0.0055, 0.0009), shelf, BLACK_PAINT, wear=1)
    f = shelf @ Matrix.Translation((0, 0, -0.0045))
    cabin.add_mesh(plate([box(-0.536, -0.239, -0.137, -0.178, 0.002)], 0.002, 0.0003, 0), f, GRAY_PAINT)
    knob(cabin, f, -0.507, -0.212, 0.0105, 0.021, STEEL, "primer", flutes=20)
    ring(cabin, [(0.0032, 0.004), (0.0032, -0.0450)], f @ Matrix.Translation((-0.507, -0.212, 0)), STEEL, "primer", 16)
    pivot(pivots, "primer", f, -0.507, -0.212)
    label(cabin, "PRIMER", f, -0.507, -0.1895, 0.031)
    rocker(cabin, f, -0.4745, -0.2095, RED, "alternator", pivots)
    rocker(cabin, f, -0.4595, -0.2095, RED, "battery", pivots)
    label(cabin, "MASTER", f, -0.467, -0.1895, 0.031)
    ignition(cabin, f, -0.4245, -0.2105, pivots)
    label(cabin, "IGNITION", f, -0.4245, -0.1895, 0.031)
    for x, name, part in ((-0.378, "PANEL LT", "panelLights"), (-0.339, "RADIO LT", "radioLights")):
        knob(cabin, f, x, -0.2115, 0.0085, 0.016, part=part, mark=True)
        pivot(pivots, part, f, x, -0.2115)
        label(cabin, name, f, x, -0.1895, 0.031)
    row = {"FUEL PUMP": "fuelPump", "PITOT HT": "pitotHeat", "NAV LT": "navLights", "BEACON": "beacon", "STROBE": "strobes", "TAXI LT": "taxiLight", "LDG LT": "landingLight"}
    for k, (name, part) in enumerate(row.items()):
        x = -0.3005 + k * 0.0242
        rocker(cabin, f, x, -0.2115, WHITE, part, pivots)
        label(cabin, name, f, x, -0.1885, 0.0232)


# Each square gauge: the pointer of its upper and of its lower scale, and where they are marked.
SCALES = {
    "OIL": (("oilPressure", "green"), ("oilWarmth", "green")),
    "FUEL QTY": (("fuelLeft", "empty"), ("fuelRight", "empty")),
    "AMP": (("ampere", ""), ("headWarmth", "green")),
}


def small_gauges(cabin, f, name, pivots):
    """A square instrument with two short scales. The pointers slide along them."""
    outer, inner = box(-0.0218, -0.0218, 0.0218, 0.0218, 0.003), box(-0.0178, -0.0178, 0.0178, 0.0178, 0.0015)
    cabin.add_mesh(plate([outer, inner], 0.004, 0.0009), f @ Matrix.Translation((0, 0, -0.0012)), BEZEL, wear=0.3)
    cabin.add_mesh(plate([box(-0.02, -0.02, 0.02, 0.02, 0.001, 1)], 0.001, 0.0002, 0), f @ Matrix.Translation((0, 0, -0.0075)), ((0.007, 0.007, 0.0075), 0.6, PLASTIC))
    d = f @ Matrix.Translation((0, 0, -0.0073))
    label(cabin, name, d, 0, 0, 0.026)
    for y, (part, marks) in zip((0.0105, -0.0105), SCALES[name]):
        for k in range(9):
            tall = 0.0042 if k % 4 == 0 else 0.0026
            look = ((0.03, 0.36, 0.07), 0.6, PLASTIC) if marks == "green" and 2 <= k <= 6 else RED if marks == "empty" and k == 0 else WHITE
            x = (k - 4) * 0.0036
            cabin.add_mesh(plate([box(x - 0.00028, y - tall / 2, x + 0.00028, y + tall / 2, 0.0001, 1)], 0.0002, 0.00004, 0), d @ Matrix.Translation((0, 0, 0.0002)), look)
        cabin.add_mesh(plate([box(-0.0005, y - 0.004, 0.0005, y + 0.0055, 0.0002, 1)], 0.0004, 0.0001, 0), d @ Matrix.Translation((0, 0, 0.0014)), WHITE, part)
        pivots[part] = {"at": list((d @ Vector((0, y, 0.0014)))), "axis": list((d.to_3x3() @ Vector((1, 0, 0))).normalized())}


def rocker(cabin, f, x, y, look, part, pivots):
    """It stands level here; the simulator tilts it."""
    frame = plate([box(-0.0088, -0.0155, 0.0088, 0.0155, 0.0015), box(-0.0067, -0.0132, 0.0067, 0.0132, 0.0008)], 0.003, 0.0006, 1)
    cabin.add_mesh(frame, f @ Matrix.Translation((x, y, 0.0022)), BEZEL, wear=0.4)
    me = plate([box(-0.0062, -0.0127, 0.0062, 0.0127, 0.0009, 3)], 0.007, 0.0011, 3)
    for v in me.vertices:
        # Hollow along its length, as a finger expects it.
        if v.co.z > -0.001:
            v.co.z += 0.9 * (v.co.y / 0.0127) ** 2 * 0.0022
    finish(me, 0.7)
    g = f @ Matrix.Translation((x, y, 0.0036))
    cabin.add_mesh(me, g, look, part, wear=0.6)
    pivot(pivots, part, g, axis=(1, 0, 0))


def ignition(cabin, f, x, y, pivots):
    """The key points up here; the simulator turns it."""
    f = f @ Matrix.Translation((x, y, 0))
    printed(cabin, "ignition", f @ Matrix.Translation((0, 0, 0.0002)), 0.0186, hole=0.0100, sides=48)
    pivot(pivots, "ignition", f)
    ring(cabin, [(0.0108, 0), (0.0106, 0.0018), (0.0100, 0.0026), (0.0092, 0.0028), (0.0088, 0.0022), (0.0086, 0.0062), (0.0080, 0.0068), (0.0001, 0.0068)], f, STEEL, wear=0.5)
    key = f @ Matrix.Translation((0, 0, 0.0068))
    bow = plate([circle(0, 0.0205, 0.0098, 40) , circle(0, 0.0255, 0.0024, 16)], 0.0019, 0.0004, 1, True)
    stem = plate([box(-0.0036, 0.0, 0.0036, 0.013, 0.0006, 1)], 0.0019, 0.0003, 1, True)
    stand = key @ Matrix.Rotation(math.pi / 2, 4, "X") @ Matrix.Translation((0, 0, 0.001))
    for me in (bow, stem):
        cabin.add_mesh(me, stand, STEEL, "ignition", wear=0.6)


def smoothed(place, uv, color, levels, crease=0.75, hard=math.radians(38), keep=1):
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
    bm.normal_update()
    # Here and there a single triangle is missing.
    filled = bmesh.ops.holes_fill(bm, edges=bm.edges, sides=3)["faces"]
    for f in filled:
        for loop in f.loops:
            near = [k for k in loop.vert.link_loops if k.face not in filled]
            if near:
                loop[lay_c], loop[lay_uv].uv = near[0][lay_c], near[0][lay_uv].uv
    if filled:
        print("FILLED", len(filled), np.array([f.calc_center_median() for f in filled]).round(2).tolist()[:4])
    # A few faces of the source look the wrong way: they follow their neighbors.
    for _ in range(3):
        odd = [f for f in bm.faces if (s := [e for e in f.edges if len(e.link_faces) == 2]) and sum(not e.is_contiguous for e in s) * 2 > len(s)]
        if not odd:
            break
        bmesh.ops.reverse_faces(bm, faces=odd)
    bmesh.ops.join_triangles(bm, faces=bm.faces, angle_face_threshold=0.35, angle_shape_threshold=1.2)
    creases = bm.edges.layers.float.new("crease_edge")
    for e in bm.edges:
        bend = e.calc_face_angle(4.0) if len(e.link_faces) == 2 else 4.0
        if bend > hard:
            e[creases] = crease if bend < 4 else 1.0
    me = bpy.data.meshes.new("s")
    bm.to_mesh(me)
    bm.free()
    if levels or keep < 1:
        o = bpy.data.objects.new("s", me)
        bpy.context.collection.objects.link(o)
        if keep < 1:
            o.modifiers.new("k", "DECIMATE").ratio = keep
        if levels:
            m = o.modifiers.new("d", "SUBSURF")
            m.levels, m.boundary_smooth = levels, "PRESERVE_CORNERS"
        me = evaluated(o)
        bpy.data.objects.remove(o)
    finish(me, math.radians(50))
    return me


def source_cabin(cabin, groups, source, maps, pivots):
    """Takes over the cabin of the model, without what is built new."""
    count = {}
    for name in base.CABIN:
        # Points of the source that belong together lie up to a quarter of a millimeter apart.
        place, _, uv = base.corners(groups[name], weld=2.5e-4 if name == "Int_Cloison" else 1e-4)
        color = base.picture(os.path.join(source, f"{name}.png"))
        metal = base.sample(maps[name]["roughness"], uv)
        uv = uv - np.floor(uv.mean(1, keepdims=True))
        inner = uv * 0.8 + uv.mean(1, keepdims=True) * 0.2
        tint = base.linear(base.sample(color, inner))
        which = base.pieces(place)
        for k in np.unique(which):
            own = which == k
            p, c, t = place[own], tint[own], uv[own]
            a = p.reshape(-1, 3)
            lo, hi = a.min(0), a.max(0)
            (x, y, z), size = (lo + hi) / 2, hi - lo
            if name == "Int_Cloison" and 1.90 < z < 1.97 and y > -0.66 and max(size) < 0.12 and x > -0.56 and x < 0.545:
                continue  # Knobs, switches and stray bits of the old panel.
            if abs(x) < 0.06 and 0.36 < y < 0.465 and 2.12 < z < 2.3 and max(size) < 0.12:
                continue  # The compass is built new.
            if name == "Int_Cloison" and size[0] > 1.0 and size[2] < 0.6:
                panel_and_shield(cabin, p, c, t)
                continue
            part, near = "cabin", z < 2.62 and x < 0.05
            mean = c.reshape(-1, 3).mean(0)
            shiny = metal[own][..., 2].mean() > 0.5
            # The arm that holds compass and mirror is painted black.
            arm = abs(x) < 0.09 and y > 0.36 and 2.1 < z < 2.42 and shiny
            levels = 1 if near and own.sum() > 20 else 0
            look = (tuple(mean), 0.5, PLASTIC)
            if name == "Int_Cloison":
                if 1.93 < z < 2.13 and -0.15 < y < 0 and size[0] < 0.1:
                    if size[2] > 0.1:
                        continue  # The shaft is built new.
                    part = "yokeLeft" if x < 0 else "yokeRight"
                    levels, look = 2 if x < 0 else 1, GRIP
                    c = np.broadcast_to(np.array(GRIP[0]), c.shape)
                elif 1.55 < z < 1.95 and y > -0.1 and own.sum() < 8:
                    continue  # Loose doubles that lie on the shield.
                elif 1.55 < z < 1.95 and y > -0.1 and size[0] > 0.3:
                    # The shield goes on over the right side.
                    c, look = np.broadcast_to(np.array(SHIELD[0]), c.shape), SHIELD
                    windshield_strip(cabin, p, 1.95)
                elif size[0] > 1.0:
                    walls(cabin, p, c, t)
                    continue
            else:
                look = seat_look(x, y, z, size, mean, shiny)
                if look[2] in (CARPET, SEAT, BELT):
                    c = np.broadcast_to(np.array(look[0]), c.shape)
            if arm:
                look = ((0.016, 0.016, 0.017), 0.5, PLASTIC)
                c = np.broadcast_to(np.array(look[0]), c.shape)
            if abs(x) > 0.5 and -0.26 < y < -0.05 and 2.15 < z < 2.45 and look[2] == PLASTIC and min(mean) > 0.2:
                # Handles of the doors: chrome.
                look = ((0.40, 0.40, 0.41), 0.24, METAL)
                c = np.broadcast_to(np.array(look[0]), c.shape)
            # The rear seats are hardly ever seen.
            me = smoothed(p, t, c, levels, keep=0.4 if z > 3 and own.sum() > 200 else 1)
            cabin.add_mesh(me, Matrix(), look, part, 1.6 if near or look is SHIELD else 0.45, me.color_attributes["c"], wear=0.5 if look[2] in (PLASTIC, METAL) else 0)
            count[part] = count.get(part, 0) + 1
    for side, x in (("yokeLeft", -0.305), ("yokeRight", 0.2576)):
        f = on_panel(LOWER) @ Matrix.Translation((x, -0.0905, -0.25))
        n = 0.355
        ring(cabin, [(0.0166, n), (0.0166, 0)], f, STEEL, side, 40)
        me = plate([box(-0.026, -0.0042, 0.026, 0.0042, 0.0008, 2)], 0.002, 0.0005, 1)
        cabin.add_mesh(me, Matrix.Translation((x, -0.0825, 2.1176)) @ Matrix.Rotation(-0.06, 4, "X"), STEEL, side, wear=0.4)
        pivots[side] = {"at": list(f.translation), "axis": list((f.to_3x3() @ Vector((0, 0, 1))).normalized())}


def windshield_strip(cabin, p, limit):
    """Rubber along the front edge of the shield, where it meets the windshield."""
    ahead = p.reshape(-1, 3)
    ahead = ahead[(ahead[:, 2] < limit) & (ahead[:, 1] > 0.0)]
    grid = np.round(ahead[:, 0] / 0.05)
    line = []
    for g in np.unique(grid):
        own = ahead[grid == g]
        own = own[own[:, 2] < own[:, 2].min() + 0.03]
        line.append(own[own[:, 1].argmax()])
    cord(cabin, [(x, y + 0.002, z) for x, y, z in line], 0.0075, ((0.012, 0.012, 0.012), 0.8, PLASTIC))


def panel_and_shield(cabin, p, c, t):
    """The shield over the instruments and the post under the radios."""
    fn = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    size = np.linalg.norm(fn, axis=1)
    p, c, t, fn = p[size > 1e-9], c[size > 1e-9], t[size > 1e-9], (fn / (size[:, None] + 1e-15))[size > 1e-9]
    mid = p.mean(1)
    # Everything that faces the pilot is built new.
    front = (p[:, :, 2].min(1) > 1.90) & (p[:, :, 2].max(1) < 1.95) & (mid[:, 1] < 0.2055)
    rest = ~front
    post = rest & (mid[:, 1] < -0.24) & (np.abs(mid[:, 0] - 0.05) < 0.1)
    me = smoothed(p[post], t[post], np.broadcast_to(np.array(BLACK_PAINT[0]), c[post].shape), 0)
    cabin.add_mesh(me, Matrix(), BLACK_PAINT, near=1.4, wear=0.3)
    # A small flap beside the old panel; the new one reaches further.
    rest &= ~post & ~((mid[:, 0] < -0.5) & (mid[:, 2] < 1.96) & (mid[:, 1] < 0.05))
    dark = np.broadcast_to(np.array(SHIELD[0]), c[rest].shape)
    # A rubber strip covers the edge at the windshield.
    windshield_strip(cabin, p[rest], 1.80)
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
    # The trim brings its own colors. These are grays of a middling brightness, for the light that bounces.
    cream, sand, red, brown = (0.42,) * 3, (0.17,) * 3, (0.06,) * 3, (0.06,) * 3
    for shape, color, rough, kind in (
        (trim, cream, 0.6, WALL),
        (upper, sand, 0.6, VINYL),
        (band, red, 0.55, BAND),
        (lower, brown, 1.0, CARPET),
        (rest[roof], cream, 0.95, CLOTH),
        (rest[foot], brown, 1.0, CARPET),
        (rest[~roof & ~foot], cream, 0.6, WALL),
    ):
        if len(shape):
            col = np.broadcast_to(np.array(color), shape.shape)
            me = smoothed(shape, np.zeros((*shape.shape[:2], 2)), col, 0)
            cabin.add_mesh(me, Matrix(), (color, rough, kind), near=0.9, wear=0.25 if kind == WALL else 0)
    for s in (-1, 1):
        piping(cabin, sill, s, 0.0032, ((0.012, 0.012, 0.012), 0.6, PLASTIC))
        piping(cabin, top, s, 0.0024, STEEL)
        piping(cabin, low, s, 0.0024, STEEL)


def seat_look(x, y, z, size, mean, shiny):
    if size[2] > 3:
        return ((0.06,) * 3, 1.0, CARPET)
    if mean[0] > 1.6 * mean[1] and (shiny or max(size) < 0.3 or y < -0.55):
        return ((0.09,) * 3, 0.85, BELT)
    if shiny:
        return (tuple(mean), 0.3, METAL)
    if max(size) > 0.3 and y > -0.55 and z > 2.2:
        return ((0.2,) * 3, 0.6, SEAT) if mean[0] > 1.6 * mean[1] else (tuple(mean), 0.6, VINYL)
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
    cream = ((0.42,) * 3, 0.6, WALL)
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
    flight_panel(cabin, pivots)
    frames = instruments(cabin, pivots)
    cabin.density = 2.6
    right_side(cabin, pivots)
    cabin.density = 4.0
    source_cabin(cabin, groups, source, maps, pivots)
    stitches(cabin)
    frames_of_windows(cabin, groups)
    on_the_walls(cabin, pivots)
    cabin.density = 3.0
    screens = {"dash": hooded(cabin), "yoke": portable(cabin, pivots)}
    return cabin, pivots, frames, screens


def on_the_walls(cabin, pivots):
    """What stands on surfaces of the source: plates at the door handles, the fuel selector on the floor."""
    tree = BVHTree.FromPolygons(cabin.verts, cabin.faces)
    for side in (-1, 1):
        # Below the handle, flat on the wall.
        at, n, _, _ = tree.ray_cast(Vector((side * 0.45, -0.276, 2.222)), Vector((side, 0, 0)))
        if at is None:
            continue
        n = n if n.x * side < 0 else -n
        across = Vector((0, 1, 0)).cross(n).normalized()
        f = Matrix((across, n.cross(across), n)).transposed().to_4x4()
        f.translation = at + n * 0.0004
        cabin.add_mesh(plate([box(-0.030, -0.0065, 0.030, 0.0065, 0.0015)], 0.0012, 0.0003, 1), f @ Matrix.Translation((0, 0, 0.0008)), ((0.02, 0.02, 0.021), 0.45, PLASTIC), wear=0.5)
        label(cabin, "door", f, 0, 0, 0.056, 0.0011)
    x, z = 0.0495, 2.085
    at, _, _, _ = tree.ray_cast(Vector((x, -0.5, z)), Vector((0, -1, 0)))
    if at is None:
        raise RuntimeError("no floor for the fuel selector")
    f = Matrix(((1, 0, 0, x), (0, 0, 1, at.y + 0.004), (0, -1, 0, z), (0, 0, 0, 1)))
    print("SELECTOR", [round(v, 3) for v in at])
    ring(cabin, [(0.052, -0.006), (0.0515, 0.003), (0.0495, 0.0045), (0.0465, 0.0045), (0.0460, 0.0032)], f, BLACK_PAINT, sides=72, wear=0.9)
    printed(cabin, "fuelSelector", f @ Matrix.Translation((0, 0, 0.0033)), 0.0465)
    ring(cabin, [(0.0150, 0.0033), (0.0146, 0.0120), (0.0120, 0.0142), (0.0001, 0.0146)], f, RED, "fuelSelector", 40, wear=0.6)
    grip = [(-0.0062, -0.012), (0.0062, -0.012), (0.0050, 0.026), (0, 0.034), (-0.0050, 0.026)]
    cabin.add_mesh(plate([grip], 0.011, 0.0022, 3), f @ Matrix.Translation((0, 0, 0.0225)), RED, "fuelSelector", wear=0.9)
    pivots["fuelSelector"] = {"at": list(f.translation), "axis": [0, 1, 0]}


# Everything a hand can move, and the eye of the pilot: as in the seat, and leaning toward it.
CONTROLS = (
    "alternator battery fuelPump pitotHeat navLights beacon strobes taxiLight landingLight ignition primer panelLights "
    "radioLights alternateStatic carbHeat mixtureLever defrost cabinHeat fuelShutoff parkingBrake altimeterKnob headingKnob "
    "rudderTrim throttle propeller cowlLever flapLever trimWheel fuelSelector "
    "courseKnob1 courseKnob2 markKnob com1Mhz com1Khz nav1Mhz nav1Khz com2Mhz com2Khz nav2Mhz nav2Khz dmeSwitch codeMode "
    "code1 code2 code3 code4 codeIdent pilotOn pilotHeading pilotNav pilotApproach pilotBack pilotAltitude pilotTurn pilotNose"
).split() + [p for p in PARTS if p.startswith("breaker")]
EYE = Vector((-0.259, 0.400, 2.590))


def reach(cabin):
    """Proves that the pilot sees every control, past everything but the yokes, which can be hidden."""
    parts = np.array(cabin.rows)[::3, 4].astype(int)
    # Hidden with the yokes, or not there at all.
    away = [P[n] for n in ("yokeLeft", "yokeRight", *UNITS["yoke"])]
    faces = [f for f, p in zip(cabin.faces, parts) if p not in away]
    tree = BVHTree.FromPolygons(cabin.verts, faces)
    hidden = []
    for name in CONTROLS:
        own = np.unique(np.array([f for f, p in zip(cabin.faces, parts) if p == P[name]]))
        spots = [Vector(cabin.verts[i]) for i in own]
        assert spots, name
        share = {}
        for how, eye in (("seat", EYE), ("lean", EYE + Vector((0.10, -0.10, -0.25)))):
            seen = 0
            for s in spots:
                way = s - eye
                hit = tree.ray_cast(eye, way.normalized(), way.length - 0.0015)
                seen += hit[0] is None
            share[how] = seen / len(spots)
        # Half of any shape faces away from the eye.
        if max(share.values()) < 0.12:
            hidden.append((name, share))
        print("REACH", name, *(f"{k} {v:.0%}" for k, v in share.items()))
    if hidden:
        raise SystemExit(f"out of sight: {hidden}")


def glass_panes(groups, frames, lenses):
    """The windows from inside, and the round glass of each instrument."""
    place, normal, kind = [], [], []
    for name in ("Glass_02", "Glass_04", "Glass_06", "Glass_08"):
        p, n, _ = base.corners(groups[name])
        place.append(p)
        normal.append(n)
        kind.append(np.zeros(len(p)))
    for f, r in [(f, GAUGES[name][3] + 0.0012 if name in GAUGES else 0.0140) for name, f in frames.items()] + lenses:
        n = 48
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
    tint[:, :3] = np.where(np.isin(rows[:, 5], (PRINT, LAMP, SCREEN))[:, None], 0.04, rows[:, :3])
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
    clock = time.time()
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0, rotate_method="AXIS_ALIGNED")
    print("PROJECTED", round(time.time() - clock, 1), "s")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
    uv = np.empty(len(me.loops) * 2, np.float32)
    layer = me.uv_layers["light"]
    layer.uv.foreach_get("vector", uv)
    layer.uv.foreach_set("vector", (uv.reshape(-1, 6) * near[:, None]).ravel())
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.uv.select_all(action="SELECT")
    print("SCALED", round(time.time() - clock, 1), "s")
    bpy.ops.uv.pack_islands(rotate=False, scale=True, margin_method="FRACTION", margin=0.0012, shape_method="AABB")
    bpy.ops.object.mode_set(mode="OBJECT")
    layer = me.uv_layers["light"]
    layer.uv.foreach_get("vector", uv)
    return uv.reshape(-1, 2)


def apart(o, chosen):
    """Moves some triangles into an object of their own, with their places in the light picture."""
    bpy.ops.object.select_all(action="DESELECT")
    other = o.copy()
    other.data = o.data.copy()
    bpy.context.collection.objects.link(other)
    for part, away in ((o, chosen), (other, ~chosen)):
        bm = bmesh.new()
        bm.from_mesh(part.data)
        bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[bm.faces[k] for k in np.flatnonzero(away)], context="FACES")
        bm.to_mesh(part.data)
        bm.free()
    return other


def bake(o, units, mat, out, size, samples):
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
    total = np.zeros((size, size), np.float32)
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
            for one, clear in ((o, True), (units, False)):
                bpy.ops.object.select_all(action="DESELECT")
                one.select_set(True)
                bpy.context.view_layer.objects.active = one
                # The cabin is baked without the units, the units with the cabin around them.
                units.hide_render = one is o
                s.render.bake.margin = 6 if clear else 2
                bpy.ops.object.bake(type="DIFFUSE", pass_filter={way}, uv_layer="light", use_clear=clear)
            mat.node_tree.nodes.remove(node)
            a = np.empty(size * size * 4, np.float32)
            im.pixels.foreach_get(a)
            a = a.reshape(size, size, 4)
            total += a[..., :3].sum(-1)
            # Bounced light is weak: it is stored four times as strong. Roots keep dark steps fine.
            a[..., :3] = np.sqrt((a[..., :3] * (4 if way == "INDIRECT" else 1)).clip(0, 1))
            # Bounced light has no sharp shadows, so it can be smoothed more.
            for step in (1, 2):
                a[..., :3] = calm(a[..., :3], step, 0.12 if way == "INDIRECT" else 0.03)
            a[..., 3] = 1
            im.pixels.foreach_set(a.ravel())
            save(im, os.path.join(out, f"light-{'a' if side > 0 else 'b'}-{way.lower()}.webp"), 92)
            print("BAKED", side, way, round(time.time() - t, 1), "s, mean", a[..., :3].mean((0, 1)).round(3).tolist())
    return total


def borrow(place, light, normals, kinds, total, wide=0.007, reach=0.05):
    """
    Narrow triangles often miss every spot of the light picture, or lie inside a joint, and would
    show as black lines. Those take the light of the nearest wide triangle that faces the same way.
    The thinnest ones take its normal too. Only pieces of the source need this.
    """
    size = len(total)
    cross = np.cross(place[:, 1] - place[:, 0], place[:, 2] - place[:, 0])
    twice = np.linalg.norm(cross, axis=1)
    longest = np.max([np.linalg.norm(place[:, k] - place[:, k - 1], axis=1) for k in range(3)], axis=0)
    tall, normal = twice / (longest + 1e-12), cross / (twice[:, None] + 1e-15)
    mid, spot = place.mean(1), light.reshape(-1, 3, 2).mean(1)
    px = (spot * size).astype(int).clip(0, size - 1)
    lit = total[px[:, 1], px[:, 0]]
    good = np.flatnonzero((tall > wide) & (lit > 0.02))
    # Points all over the wide triangles, because some are long. Those near an edge lie a little inside.
    points, owner, spots = [], [], []
    corner = light.reshape(-1, 3, 2)
    for n in range(1, 9):
        own = good[np.ceil(longest[good] / 0.03).clip(1, 8).astype(int) == n]
        if not len(own):
            continue
        grid = [((i + 1 / 3) / n, (j + 1 / 3) / n) for i in range(n) for j in range(n - i)]
        w = np.array([(1 - u - v, u, v) for u, v in grid])
        points.append(np.einsum("gk,tkc->tgc", w, place[own]).reshape(-1, 3))
        spots.append(np.einsum("gk,tkc->tgc", w, corner[own]).reshape(-1, 2))
        owner.append(np.repeat(own, len(w)))
    points, spots, owner = np.concatenate(points), np.concatenate(spots), np.concatenate(owner)
    tree = KDTree(len(points))
    for i, q in enumerate(points):
        tree.insert(q, i)
    tree.balance()
    out, count = light.copy(), 0
    source = np.isin(kinds, (VINYL, CLOTH, CARPET, SEAT, HOOD, BELT, BAND, WALL))
    normals = normals.copy()
    for t in np.flatnonzero(source & (tall < wide) & (lit < 0.25)):
        thin = tall[t] < 0.003
        near = [i for _, i, d in tree.find_n(mid[t], 32) if d < reach]
        near = [i for i in near if (thin or abs(normal[owner[i]] @ normal[t]) > 0.6) and lit[owner[i]] > 3 * lit[t]]
        if near:
            if thin:
                normals[3 * t : 3 * t + 3] = normals[3 * owner[near[0]]]
            out[3 * t : 3 * t + 3] = spots[near[0]]
            count += 1
    print("BORROWED", count)
    return out, normals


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


def places():
    """Where the lamps of the panel shine: round gauges, and what is lit from within."""
    gauges = {k: [x, y, r] for k, (x, y, _, r) in GAUGES.items()} | {k: [x, y, 0.0131] for k, (x, y, _) in LITTLE.items()}
    boxes = {k: [x, -0.086, 0.0356, 0.0356] for k, x in WINDOWS.items()} | {"compass": [0, 0.424, 0.041, 0.019]}
    y = STACK_TOP
    for name in STACK:
        w, h = RADIOS[name]["size"]
        boxes[name] = [0.0532, y - h / 2, w, h]
        y -= h + STACK_GAP
    boxes["autopilot"] = [0.05375, -0.1095, *RADIOS["autopilot"]["size"]]
    # The flap scale and the strip of switches glow too.
    boxes["flaps"] = [0.186, -0.109, 0.057, 0.105]
    boxes["switches"] = [0.0, -0.2085, 1.09, 0.066]
    boxes["breakers"] = [0.3765, -0.2085, 0.297, 0.058]
    return {"gauges": gauges, "boxes": boxes}


def main():
    args = sys.argv[sys.argv.index("--") + 1 :]
    source, out = map(os.path.abspath, args[:2])
    draft = "draft" in args
    start = time.time()
    groups = base.load(os.path.join(source, "cessna-177b.fbx"))
    maps = base.surface_maps(os.path.join(source, "cessna-177b.glb"))
    cabin, pivots, frames, screens = build(source, groups, maps)
    rows = np.array(cabin.rows)
    kinds = np.bincount(rows[:, 5].astype(int), minlength=9) // 3
    print("BUILT", len(cabin.faces), "kinds", kinds.tolist(), cabin.count, round(time.time() - start, 1), "s")
    reach(cabin)
    if draft:
        return cabin
    panes = glass_panes(groups, frames, cabin.lenses)
    o, mat = scene_mesh(cabin, rows, groups)
    light = unwrap(o, np.array(cabin.near))
    print("UNWRAPPED", round(time.time() - start, 1), "s")
    quick = "quick" in args
    os.makedirs(out, exist_ok=True)
    last = os.path.join(tempfile.gettempdir(), "skyrenity-cabin-light.npz")
    if "keep" in args:
        old = np.load(last)
        light, total = old["light"], old["total"]
        if len(light) != len(rows):
            raise SystemExit("the shape has changed: bake it again")
    else:
        # Only one of the units is there later, so none of them may darken the cabin.
        units = apart(o, np.isin(rows[::3, 4], [P[n] for names in UNITS.values() for n in names]))
        total = bake(o, units, mat, out, 1024 if quick else 2048, 24 if quick else 1500)
        np.savez(last, light=light, total=total)
    # Our own thin surfaces are whole; only those of the source need repair.
    own = np.isin(rows[::3, 4], [P[n] for names in UNITS.values() for n in names])
    kinds = np.where(own, PLASTIC, rows[::3, 5])
    light, rows[:, 9:12] = borrow(np.array(cabin.verts)[np.array(cabin.faces)], light, rows[:, 9:12], kinds, total)

    # The compass card turns, its light must not: all of it gets that of the side in the window.
    card = np.flatnonzero(rows[:, 4] == P["compass"])
    front = card[rows[card, 11].argmax()] // 3 * 3
    light[card] = light[front : front + 3].mean(0)

    place = np.array(cabin.verts)[np.array(cabin.faces)]
    tint = np.concatenate([np.sqrt(rows[:, :3].clip(0, 1)), rows[:, 3:4]], 1)
    info = np.stack([rows[:, 4], rows[:, 5], rows[:, 6] * 255, rows[:, 12] * 255], 1)
    flip = lambda uv: np.stack([uv[:, 0], 1 - uv[:, 1]], 1)
    skin = base.pack(columns(place, rows[:, 9:12], flip(light), rows[:, 7:9], tint, info))
    extras = {
        "credit": '"Cessna 177 Cardinal" by Escou, CC BY 4.0, modified',
        "parts": PARTS,
        "pivots": {k: {a: [round(float(x), 5) for x in b] for a, b in v.items()} for k, v in pivots.items()},
        "cells": CELLS,
        "sheet": SHEET,
        "labels": LABELS,
        "radios": RADIOS,
        "places": places(),
        "units": UNITS,
        "screens": {k: {a: [round(float(x), 5) for x in b] if a != "part" else b for a, b in v.items()} for k, v in screens.items()},
    }
    names = ("POSITION", "NORMAL", "TEXCOORD_0", "TEXCOORD_1", "_TINT", "_INFO")
    file = os.path.join(out, "cockpit.glb")
    base.glb(file, {"cabin": skin, "glass": panes}, extras, names)
    print("CABIN", len(skin[1]) // 3, len(skin[0][0]), "GLASS", len(panes[1]) // 3, "BYTES", os.path.getsize(file), round(time.time() - start, 1), "s")
    return cabin


if __name__ == "__main__":
    main()
