"""The right side of the Cardinal's panel: radios, engine controls, flap switch, breakers, pedestal."""

import math

import bpy
from mathutils import Matrix, Vector

from cabin_tools import (
    BEZEL,
    BLACK_PAINT,
    BLUE,
    BREAKERS,
    GAUGE,
    GRAY_PAINT,
    KNOB,
    LAMP,
    LOWER,
    PLASTIC,
    PRINT,
    RED,
    SCREW,
    SHELF,
    STEEL,
    UPPER,
    WHITE,
    box,
    cell_uv,
    circle,
    evaluated,
    finish,
    knob,
    label,
    on_panel,
    pivot,
    plate,
    ring,
    screw,
    to_mesh,
)

FACEPLATE = ((0.026, 0.0265, 0.028), 0.5, PLASTIC)
DARK = ((0.004, 0.004, 0.0045), 0.7, PLASTIC)
CREAM = ((0.52, 0.5, 0.44), 0.45, PLASTIC)

# What sits where on each radio, for the shapes here and for the printed faces. Places are shares
# of the face from the lower left; sizes of knobs are radii in meters.
RADIOS = {
    "audio": {
        "size": [0.163, 0.038],
        "words": [["SPEAKER", 0.70, 0.90, 0.10], ["PHONE", 0.70, 0.10, 0.10], ["MARKER", 0.13, 0.90, 0.10]],
        "windows": [],
        "knobs": [[0.36, 0.45, 0.0068, "XMTR"]],
        "switches": [[0.485 + 0.063 * k, 0.48, n] for k, n in enumerate(("COM1", "COM2", "NAV1", "NAV2", "ADF", "DME", "MKR", "AUTO"))],
        "lamps": [[0.07, 0.62, "#e8e8e0", "A"], [0.13, 0.62, "#4a7dd6", "O"], [0.19, 0.62, "#d8952a", "M"]],
    },
    # How far away a station is, and how fast that changes.
    "dme": {
        "size": [0.163, 0.020],
        "words": [["DME", 0.055, 0.5, 0.26], ["NM", 0.405, 0.32, 0.24], ["KT", 0.665, 0.32, 0.24]],
        "windows": [[0.115, 0.18, 0.365, 0.82, "", True], [0.455, 0.18, 0.625, 0.82, "", True]],
        "knobs": [[0.83, 0.42, 0.0050, "OFF N1 N2", "dmeSwitch"]],
        "switches": [],
        "lamps": [],
    },
    "transponder": {
        "size": [0.163, 0.040],
        "words": [["IDENT", 0.27, 0.62, 0.10], ["TRANSPONDER", 0.60, 0.12, 0.10]],
        "windows": [],
        "digits": [[0.40, 0.80, "1"], [0.55, 0.80, "2"], [0.70, 0.80, "0"], [0.85, 0.80, "0"]],
        "knobs": [[0.12, 0.42, 0.0070, "OFF SBY ON ALT", "codeMode"]]
        + [[0.40 + 0.15 * k, 0.40, 0.0056, "", f"code{k + 1}"] for k in range(4)],
        "switches": [],
        "buttons": [[0.27, 0.36, "", "codeIdent"]],
        "lamps": [[0.27, 0.82, "#d8952a", "", "codeLamp"]],
    },
    "autopilot": {
        "size": [0.155, 0.053],
        "words": [["AUTOPILOT", 0.17, 0.10, 0.10], ["TURN", 0.69, 0.10, 0.09], ["ON", 0.11, 0.62, 0.10], ["DN", 0.885, 0.70, 0.09], ["UP", 0.885, 0.13, 0.09], ["L", 0.385, 0.17, 0.12], ["R", 0.615, 0.17, 0.12]]
        + [[n, 0.26 + 0.12 * k, 0.42, 0.075] for k, n in enumerate(("HDG", "NAV", "APR", "REV", "ALT"))],
        "windows": [[0.20, 0.76, 0.80, 0.94, "HDG NAV APR REV GS ALT", True]],
        "knobs": [[0.5, 0.19, 0.0075, "", "pilotTurn"]],
        "switches": [[0.11, 0.38, "", "pilotOn"]],
        "buttons": [[0.26 + 0.12 * k, 0.575, "", n] for k, n in enumerate(("pilotHeading", "pilotNav", "pilotApproach", "pilotBack", "pilotAltitude"))],
        "wheels": [[0.885, 0.42, "pilotNose"]],
        "lamps": [],
    },
}  # fmt: skip
# From the top down, with a small gap between them.
STACK, STACK_TOP, STACK_GAP = ("audio", "navcom1", "navcom2", "dme", "transponder"), 0.1975, 0.0033
for _n, _com, _nav in ((1, "119.00", "115.80"), (2, "122.80", "113.90")):
    RADIOS[f"navcom{_n}"] = {
        "size": [0.163, 0.060],
        "words": [["COM", 0.055, 0.80, 0.085], ["NAV", 0.945, 0.80, 0.085], [f"NAV/COM {_n}", 0.5, 0.80, 0.065],
                  ["VOL", 0.10, 0.05, 0.055], ["SQ", 0.305, 0.05, 0.055], ["VOL", 0.695, 0.05, 0.055], ["ID", 0.90, 0.05, 0.055]],
        "windows": [[0.13, 0.68, 0.40, 0.92, _com, True], [0.60, 0.68, 0.87, 0.92, _nav, True]],
        "knobs": [[0.20, 0.42, 0.0074, "MHZ", f"com{_n}Mhz"], [0.40, 0.42, 0.0074, "KHZ", f"com{_n}Khz"],
                  [0.60, 0.42, 0.0074, "MHZ", f"nav{_n}Mhz"], [0.80, 0.42, 0.0074, "KHZ", f"nav{_n}Khz"],
                  [0.10, 0.19, 0.0043, ""], [0.305, 0.19, 0.0043, ""], [0.695, 0.19, 0.0043, ""], [0.90, 0.19, 0.0043, ""]],
        "switches": [],
        "lamps": [],
    }  # fmt: skip


def picture(cabin, frame, cell, area, x0, y0, x1, y1, kind=PRINT, lift=0.0002):
    """A flat piece that shows a part of a cell."""
    u0, v0, u1, v1 = area
    pts = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    ends = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
    order = (0, 1, 2, 0, 2, 3)
    n = frame.to_3x3() @ Vector((0, 0, 1))
    uv = [cell_uv(cell, *ends[k]) for k in order]
    verts = [frame @ Vector((*p, lift)) for p in pts]
    cabin.add(verts, [(0, 1, 2), (0, 2, 3)], ((1, 1, 1), 0.5, kind), "cabin", uv, normals=[n] * 6)


def radio(cabin, f, name, x, y, pivots):
    """One unit: face with its print, windows, knobs, switches and lamps. `y` is its middle."""
    r = RADIOS[name]
    w, h = r["size"]
    g = f @ Matrix.Translation((x, y, 0.0012))
    at = lambda u, v: ((u - 0.5) * w, (v - 0.5) * h)
    holes = []
    for u0, v0, u1, v1, *_ in r["windows"]:
        holes.append(box(*at(u0, v0), *at(u1, v1), 0.0014))
    cabin.add_mesh(plate([box(-w / 2, -h / 2, w / 2, h / 2, 0.0022), *holes], 0.004, 0.0008), g, FACEPLATE, wear=0.7)
    # The print lies around the windows, in strips between their edges.
    m = 0.0011
    vs = sorted({m / h, 1 - m / h, *(v for q in r["windows"] for v in (q[1], q[3]))})
    for v0, v1 in zip(vs, vs[1:]):
        inside = sorted((q[0], q[2]) for q in r["windows"] if q[1] <= v0 + 1e-9 and q[3] >= v1 - 1e-9)
        u = m / w
        for a, b in [*inside, (1 - m / w, None)]:
            picture(cabin, g, name, (u, v0, a, v1), *at(u, v0), *at(a, v1))
            u = b
    for u0, v0, u1, v1, _, lit in r["windows"]:
        d = g @ Matrix.Translation((0, 0, -0.0026))
        picture(cabin, d, name, (u0, v0, u1, v1), *at(u0, v0), *at(u1, v1), LAMP if lit else PRINT, 0)
    for u, v, radius, _, *part in r["knobs"]:
        px, py = at(u, v)
        big = radius > 0.0069
        own = part[0] if part else "cabin"
        knob(cabin, g, px, py, radius, 0.0125 if big else 0.009, KNOB, own, flutes=14 if big else 10, mark=radius > 0.0048)
        if part:
            pivot(pivots, own, g, px, py)
        if big and name.startswith("navcom"):
            # A second, smaller knob on the same axis.
            knob(cabin, g @ Matrix.Translation((0, 0, 0.0122)), px, py, radius * 0.62, 0.0075, STEEL, own, flutes=10)
    for u, v, _, *part in r["switches"]:
        toggle(cabin, g, *at(u, v), name == "audio", part[0] if part else "cabin", pivots)
    for u, v, _, part in r.get("buttons", ()):
        push_button(cabin, g, *at(u, v), part, pivots)
    for u, v, part in r.get("wheels", ()):
        # It stands out of a slot; turning its upper edge toward the pilot lets the nose down.
        px, py = at(u, v)
        cabin.add_mesh(plate([box(-0.0046, -0.0108, 0.0046, 0.0108, 0.001)], 0.0012, 0.0003), g @ Matrix.Translation((px, py, 0.0008)), DARK)
        axle = g @ Matrix.Translation((px, py, -0.0040)) @ Matrix.Rotation(math.pi / 2, 4, "Y")
        wheel(cabin, axle, 0.0108, 0.0066, part, ridges=16)
        pivots[part] = {"at": list(axle.translation), "axis": way(g, (1, 0, 0))}
    for u, v, _, _, *part in r["lamps"]:
        px, py = at(u, v)
        d = 0.0031 / h
        e = 0.0031 / w
        ring(cabin, [(0.0042, 0), (0.004, 0.0013), (0.0031, 0.0013), (0.003, 0.0006)], g @ Matrix.Translation((px, py, 0)), BEZEL, sides=24)
        if part:
            ring(cabin, [(0.0031, 0.0004), (0.0026, 0.0016), (0.0014, 0.0024), (0.0001, 0.0026)], g @ Matrix.Translation((px, py, 0)), ((0.16, 0.05, 0.004), 0.2, PLASTIC), part[0], 24, smooth=2)
            pivot(pivots, part[0], g, px, py)
        else:
            picture(cabin, g, name, (u - e, v - d, u + e, v + d), px - 0.0031, py - 0.0031, px + 0.0031, py + 0.0031, lift=0.0007)
    for sx in (-1, 1):
        if name != "audio":
            screw(cabin, g, sx * (w / 2 - 0.0045), h / 2 - 0.0045, 0.0021, STEEL)
            screw(cabin, g, sx * (w / 2 - 0.0045), -h / 2 + 0.0045, 0.0021, STEEL)


def push_button(cabin, f, x, y, part, pivots):
    """A small square key in a frame."""
    g = f @ Matrix.Translation((x, y, 0))
    edge = [box(-0.0058, -0.0036, 0.0058, 0.0036, 0.0009, 1), box(-0.0050, -0.0028, 0.0050, 0.0028, 0.0006, 1)]
    cabin.add_mesh(plate(edge, 0.0016, 0.0003, 0), g @ Matrix.Translation((0, 0, 0.0014)), BEZEL, wear=0.6)
    cabin.add_mesh(plate([box(-0.0047, -0.0025, 0.0047, 0.0025, 0.0007, 2)], 0.0042, 0.0006, 1), g @ Matrix.Translation((0, 0, 0.0036)), CREAM, part, wear=0.7)
    pivot(pivots, part, g)


def toggle(cabin, f, x, y, up, part="cabin", pivots=None):
    """A small bat switch, or a rocker for the larger ones."""
    g = f @ Matrix.Translation((x, y, 0))
    ring(cabin, [(0.0032, 0), (0.0031, 0.0011), (0.0022, 0.0013), (0.0016, 0.0009)], g, STEEL, sides=18, wear=0.4)
    # One that moves is built upright; its place comes from the switch.
    lean = g if pivots is not None and part != "cabin" else g @ Matrix.Rotation(-0.32 if up else 0.32, 4, "X")
    if part != "cabin":
        pivot(pivots, part, g, axis=(1, 0, 0))
    ring(cabin, [(0.0009, 0), (0.0011, 0.004), (0.0016, 0.0078), (0.0013, 0.0092), (0.0001, 0.0095)], lean, STEEL, part, 12)


def push_pull(cabin, f, x, y, look, part, radius, rim, length=0.019):
    """A control on a rod: pushed in it sits close to the panel."""
    g = f @ Matrix.Translation((x, y, 0))
    ring(cabin, [(0.0088, 0), (0.0086, 0.0032), (0.0062, 0.0038), (0.0042, 0.0038)], g, STEEL, sides=6, wear=0.6, smooth=0.3)
    ring(cabin, [(0.0033, length + 0.004), (0.0033, -0.085)], g, STEEL, part, 20)
    k = g @ Matrix.Translation((0, 0, length))
    if rim:
        knob(cabin, k, 0, 0, radius, 0.0135, look, part, flutes=16)
        ring(cabin, [(radius * 0.42, 0.0132), (radius * 0.4, 0.0165), (radius * 0.02, 0.017)], k, STEEL, part, 24, wear=0.4)
    else:
        prof = [(0.0036, 0), (radius * 0.72, 0.001), (radius, 0.005), (radius, 0.0115), (radius * 0.86, 0.0155), (radius * 0.5, 0.0178), (radius * 0.01, 0.0183)]
        ring(cabin, prof[::-1][::-1], k, look, part, 40, wear=0.5, smooth=0.9)


def cord(cabin, points, radius, look, sides=1, part="cabin"):
    """A round cord through many points."""
    c = bpy.data.curves.new("cord", "CURVE")
    c.dimensions, c.bevel_depth, c.bevel_resolution = "3D", radius, sides
    s = c.splines.new("POLY")
    s.points.add(len(points) - 1)
    for a, b in zip(s.points, points):
        a.co = (*b, 1)
    o = bpy.data.objects.new("cord", c)
    bpy.context.collection.objects.link(o)
    me = evaluated(o)
    bpy.data.objects.remove(o)
    finish(me, 2)
    cabin.add_mesh(me, Matrix(), look, part, wear=0)


def wheel(cabin, frame, radius, width, part="cabin", ridges=36):
    """A trim wheel that stands out of a slot, with ridges for the thumb. Its axis is up in `frame`."""
    n = ridges * 4
    verts, faces = [], []
    prof = [(radius * 0.8, -width / 2), (radius * 0.97, -width / 2), (radius, -width * 0.36), (radius, width * 0.36), (radius * 0.97, width / 2), (radius * 0.8, width / 2)]
    for j, (r, h) in enumerate(prof):
        for k in range(n):
            a = 2 * math.pi * k / n
            q = r * (0.965 if j in (2, 3) and k % 4 in (0, 1) else 1)
            verts.append((q * math.cos(a), q * math.sin(a), h))
    for j in range(len(prof) - 1):
        for k in range(n):
            a, b = j * n + k, j * n + (k + 1) % n
            faces.append((a, b, b + n, a + n))
    cabin.add_mesh(to_mesh(verts, faces, 0.5), frame, KNOB, part, wear=0.8)


def way(frame, axis):
    """Direction of an axis of a frame, as a list."""
    return list((frame.to_3x3() @ Vector(axis)).normalized())


def upper_right(cabin, pivots):
    f = on_panel(UPPER)
    edge = [
        (-0.0305, -0.0385), (0.2785, -0.0385), (0.2655, -0.005), (0.2585, 0.017), (0.2515, 0.035), (0.2445, 0.055),
        (0.2385, 0.072), (0.2305, 0.094), (0.2215, 0.121), (0.2065, 0.15), (0.1885, 0.1735), (0.164, 0.1895),
        (0.136, 0.1990), (0.104, 0.2025), (-0.0305, 0.2030),
    ]  # fmt: skip
    bay = box(-0.0300 + 0.0012, -0.0350, 0.1352, 0.1985, 0.002)
    holes = [bay, circle(0.1745, 0.1123, GAUGE), circle(0.1893, 0.0169, GAUGE)]
    cabin.add_mesh(plate([edge, *holes], 0.0032, 0.0007), f, BLACK_PAINT, wear=0.8)
    for x, y in ((0.246, -0.028), (0.226, 0.062), (0.146, 0.180), (0.146, 0.062), (0.146, -0.028)):
        screw(cabin, f, x, y, 0.0033)
    cabin.add_mesh(plate([box(-0.034, -0.04, 0.14, 0.2, 0.001, 1)], 0.002, 0.0003, 0), f @ Matrix.Translation((0, 0, -0.011)), DARK)
    y = STACK_TOP
    for name in STACK:
        h = RADIOS[name]["size"][1]
        radio(cabin, f, name, 0.0532, y - h / 2, pivots)
        y -= h + STACK_GAP


def lower_right(cabin, pivots):
    f = on_panel(LOWER)
    edge = box(-0.0305, -0.1725, 0.5385, -0.0445, 0.003)
    door = (0.310, -0.163, 0.516, -0.056)
    holes = [
        box(-0.0250, -0.1375, 0.1325, -0.0815, 0.002),
        circle(0.2576, -0.0905, 0.0205),
        box(0.1590, -0.1600, 0.2130, -0.0580, 0.003),
        box(*door, 0.006),
    ]
    cabin.add_mesh(plate([edge, *holes], 0.0032, 0.0007), f, BLACK_PAINT, wear=0.8)
    for x, y in ((-0.018, -0.052), (0.125, -0.052), (-0.018, -0.165), (0.125, -0.165), (0.295, -0.052), (0.295, -0.165), (0.530, -0.052), (0.530, -0.165)):
        screw(cabin, f, x, y, 0.0036)
    radio(cabin, f, "autopilot", 0.05375, -0.1095, pivots)
    # Nothing shines through the gap around it.
    cabin.add_mesh(plate([box(-0.0290, -0.1415, 0.1365, -0.0775, 0.001, 1)], 0.002, 0.0003, 0), f @ Matrix.Translation((0, 0, -0.011)), DARK)
    collar = f @ Matrix.Translation((0.2576, -0.0905, 0))
    ring(cabin, [(0.0255, 0), (0.025, 0.0022), (0.0235, 0.003), (0.0195, 0.003), (0.0187, 0.002), (0.0185, -0.012)], collar, KNOB, wear=0.8)

    # The door of the map compartment, with its latch.
    x0, y0, x1, y1 = door
    cabin.add_mesh(plate([box(x0 + 0.0012, y0 + 0.0012, x1 - 0.0012, y1 - 0.0012, 0.005)], 0.004, 0.0013, 3), f @ Matrix.Translation((0, 0, 0.0008)), BLACK_PAINT, wear=0.9)
    g = f @ Matrix.Translation(((x0 + x1) / 2, y1 - 0.018, 0.0008))
    ring(cabin, [(0.0095, 0), (0.0092, 0.0025), (0.0078, 0.0032), (0.0072, 0.0026), (0.0001, 0.0026)], g, STEEL, sides=40, wear=0.6)
    cabin.add_mesh(plate([box(-0.0062, -0.0011, 0.0062, 0.0011, 0.0009, 2)], 0.0035, 0.0006, 1), g @ Matrix.Translation((0, 0, 0.0058)), STEEL, wear=0.5)
    label(cabin, "MAP", f @ Matrix.Translation((0, 0, 0.0008)), (x0 + x1) / 2, y1 - 0.036, 0.036)

    flaps(cabin, f, pivots)


FLAP_TOP, FLAP_LOW = -0.0735, -0.1445


def step(cabin):
    """The ledge between the upper and the lower panel."""
    ledge = Matrix.Translation((0, -0.0412, 1.9205)) @ Matrix.Rotation(-math.pi / 2, 4, "X")
    cabin.add_mesh(plate([box(-0.0470, -0.012, 0.5385, 0.0095, 0.001, 1)], 0.003, 0.0005, 1), ledge, BLACK_PAINT, wear=0.6)
    back = Matrix.Translation((0, -0.0415, 1.9120))
    cabin.add_mesh(plate([box(-0.0470, -0.008, 0.5385, 0.008, 0.001, 1)], 0.002, 0.0003, 0), back, DARK)


def behind(cabin):
    """Nothing shines through the joints and holes of the lower panel."""
    wall = on_panel(LOWER) @ Matrix.Translation((0, 0, -0.058))
    cabin.add_mesh(plate([box(-0.5385, -0.2450, 0.5385, -0.0440, 0.002, 1)], 0.002, 0.0003, 0), wall, DARK)


def flaps(cabin, f, pivots):
    """The switch slides down for more flaps; the pointer beside it follows as they move."""
    cx = 0.186
    cabin.add_mesh(plate([box(0.1575, -0.1615, 0.2145, -0.0565, 0.002)], 0.002, 0.0003, 0), f @ Matrix.Translation((0, 0, -0.0045)), DARK)
    g = f @ Matrix.Translation((0, 0, -0.0042))
    label(cabin, "WING FLAPS", g, cx, -0.0635, 0.042, 0.0003)
    span = FLAP_LOW - FLAP_TOP
    for deg in (0, 10, 20, 30):
        y = FLAP_TOP + span * deg / 30
        label(cabin, f"flaps {deg}", g, 0.1735, y, 0.0165, 0.0003)
        cabin.add_mesh(plate([box(0.1815, y - 0.0004, 0.1865, y + 0.0004, 0.0001, 1)], 0.0003, 0.00005, 0), g @ Matrix.Translation((0, 0, 0.0004)), WHITE)
    # Slots for the pointer and for the lever.
    for x, w in ((0.1893, 0.0011), (0.2025, 0.0018)):
        outer = box(x - w - 0.0012, FLAP_LOW - 0.007, x + w + 0.0012, FLAP_TOP + 0.007, 0.0012)
        inner = box(x - w, FLAP_LOW - 0.006, x + w, FLAP_TOP + 0.006, 0.0008)
        cabin.add_mesh(plate([outer, inner], 0.0012, 0.0004, 1), g @ Matrix.Translation((0, 0, 0.0012)), BEZEL, wear=0.5)
    up = way(f, (0, 1, 0))
    n = g @ Matrix.Translation((0.1893, FLAP_TOP, 0.0018))
    cabin.add_mesh(plate([[(0.0012, 0.0014), (-0.0052, 0), (0.0012, -0.0014)]], 0.0012, 0.0002, 1), n, ((0.75, 0.22, 0.02), 0.5, PLASTIC), "flapNeedle")
    pivots["flapNeedle"] = {"at": list(n.translation), "axis": up}
    s = g @ Matrix.Translation((0.2025, FLAP_TOP, 0))
    cabin.add_mesh(plate([box(-0.0012, -0.004, 0.0012, 0.004, 0.0008, 2)], 0.012, 0.0004, 1, True), s @ Matrix.Translation((0, 0, 0.012)), STEEL, "flapLever")
    # A flat paddle, as the wing it moves.
    paddle = plate([box(-0.0085, -0.0052, 0.0085, 0.0052, 0.0030, 4)], 0.0085, 0.0024, 3, True)
    cabin.add_mesh(paddle, s @ Matrix.Translation((0, 0, 0.0195)), CREAM, "flapLever", wear=0.6)
    pivots["flapLever"] = {"at": list(s.translation), "axis": up}


def shelf_right(cabin, pivots):
    """Engine controls in the order of the real aircraft, heat, and the circuit breakers."""
    shelf = on_panel(SHELF)
    edge, inner = box(-0.1235, -0.241, 0.5385, -0.1755, 0.003), box(-0.1165, -0.2355, 0.5310, -0.181, 0.003)
    cabin.add_mesh(plate([edge, inner], 0.0055, 0.0009), shelf, BLACK_PAINT, wear=1)
    f = shelf @ Matrix.Translation((0, 0, -0.0045))
    cabin.add_mesh(plate([box(-0.121, -0.239, 0.536, -0.178, 0.002)], 0.002, 0.0003, 0), f, GRAY_PAINT)
    for x, name, look, part, radius, rim in (
        (-0.0835, "CARB HEAT", KNOB, "carbHeat", 0.0105, False),
        (-0.0130, "THROTTLE", KNOB, "throttle", 0.0150, False),
        (0.0560, "PROP RPM", BLUE, "propeller", 0.0142, True),
        (0.1270, "MIXTURE", RED, "mixtureLever", 0.0142, True),
    ):
        y = -0.2135
        push_pull(cabin, f, x, y, look, part, radius, rim)
        label(cabin, name, f, x, -0.1885, 0.034)
        pivot(pivots, part, f, x, y)
    # The ring that holds the throttle where it is set.
    knob(cabin, f, -0.0130, -0.2135, 0.0112, 0.0085, KNOB, flutes=20)
    for y, name, part in ((-0.1925, "DEFROST", "defrost"), (-0.2240, "CABIN HEAT", "cabinHeat")):
        push_pull(cabin, f, 0.2090, y, KNOB, part, 0.0078, False, 0.012)
        pivot(pivots, part, f, 0.2090, y)
        label(cabin, name, f, 0.1800, y, 0.029)
    for names, y in zip(BREAKERS, (-0.1985, -0.2255)):
        for k, (name, part) in enumerate(names):
            x = 0.2420 + k * 0.0236
            g = f @ Matrix.Translation((x, y, 0))
            ring(cabin, [(0.0058, 0), (0.0057, 0.0016), (0.0047, 0.0021), (0.0040, 0.0021), (0.0038, 0.0009)], g, STEEL, sides=6, wear=0.4, smooth=0.3)
            # Out, it shows a white band below its head.
            part = f"breaker{part}"
            ring(cabin, [(0.0035, 0.0012), (0.0035, 0.0046), (0.0030, 0.0053), (0.0001, 0.0054)], g, KNOB, part, 20, wear=0.8)
            ring(cabin, [(0.0032, -0.0042), (0.0032, 0.0013)], g, WHITE, part, 20)
            pivot(pivots, part, g)
            label(cabin, f"breaker {name}", f, x, y + 0.0098, 0.0205)
    label(cabin, "CIRCUIT BREAKERS", f, 0.4900, -0.1985, 0.062)

    # The trim wheel of the tail stands between the two shelves.
    at = Vector((-0.12855, -0.2085, 1.9005))
    stand = Matrix.Translation(at) @ Matrix.Rotation(math.pi / 2, 4, "Y")
    wheel(cabin, stand, 0.0530, 0.0078, "trimWheel", 40)
    pivots["trimWheel"] = {"at": list(at), "axis": [1, 0, 0]}


def parking_brake(cabin, pivots):
    """A handle under the switches, pulled out and turned to hold the brakes."""
    f = on_panel(SHELF) @ Matrix.Translation((-0.3600, -0.2580, 0))
    pivot(pivots, "parkingBrake", f)
    ring(cabin, [(0.0040, 0.0150), (0.0040, -0.0800)], f, STEEL, "parkingBrake", 18)
    ring(cabin, [(0.0085, -0.0100), (0.0080, -0.0060), (0.0045, -0.0055)], f, KNOB, sides=24, wear=0.5)
    grip = plate([box(-0.0310, -0.0068, 0.0310, 0.0068, 0.0060, 6)], 0.0120, 0.0030, 3, True)
    cabin.add_mesh(grip, f @ Matrix.Translation((0, 0, 0.0230)), KNOB, "parkingBrake", wear=0.8)
    label(cabin, "PARKING BRAKE", f, 0, 0, 0.0460, 0.0233, "parkingBrake")


def pedestal(cabin, pivots):
    f = on_panel(LOWER)
    mid = 0.0495
    cabin.add_mesh(plate([box(-0.0352, -0.5735, 0.1343, -0.2405, 0.0015)], 0.003, 0.0008), f, BLACK_PAINT, wear=0.8)
    # Rudder trim: a wheel that lies flat and shows its edge.
    slot = [box(mid - 0.040, -0.272, mid + 0.040, -0.252, 0.004), box(mid - 0.034, -0.2675, mid + 0.034, -0.2565, 0.002)]
    cabin.add_mesh(plate(slot, 0.003, 0.0008), f @ Matrix.Translation((0, 0, 0.0025)), BEZEL, wear=0.7)
    cabin.add_mesh(plate([box(mid - 0.036, -0.269, mid + 0.036, -0.255, 0.001, 1)], 0.001, 0.0002, 0), f @ Matrix.Translation((0, 0, 0.0008)), DARK)
    flat = f @ Matrix.Translation((mid, -0.262, -0.0300)) @ Matrix.Rotation(-math.pi / 2, 4, "X")
    wheel(cabin, flat, 0.0430, 0.0088, "rudderTrim")
    pivot(pivots, "rudderTrim", flat)
    label(cabin, "RUDDER TRIM", f, mid, -0.2815, 0.034, 0.0004)
    # Pulled out, it stops the fuel.
    push_pull(cabin, f, -0.0135, -0.2620, RED, "fuelShutoff", 0.0085, False, 0.012)
    pivot(pivots, "fuelShutoff", f, -0.0135, -0.2620)
    label(cabin, "FUEL SHUTOFF", f, -0.0125, -0.2830, 0.0335, 0.0004)
    # Ashtray.
    a = f @ Matrix.Translation((mid, -0.318, 0))
    cabin.add_mesh(plate([box(-0.046, -0.0235, 0.046, 0.0235, 0.007), box(-0.0425, -0.020, 0.0425, 0.020, 0.0045)], 0.003, 0.0009), a @ Matrix.Translation((0, 0, 0.0026)), STEEL, wear=0.5)
    cabin.add_mesh(plate([box(-0.042, -0.0195, 0.042, 0.0195, 0.0042)], 0.003, 0.0008), a @ Matrix.Translation((0, 0, 0.0022)), BLACK_PAINT, wear=0.8)
    cabin.add_mesh(plate([box(-0.036, 0.0075, 0.036, 0.0115, 0.0018)], 0.003, 0.0011, 2), a @ Matrix.Translation((0, 0, 0.0048)), STEEL, wear=0.5)
    # Lighter.
    c = f @ Matrix.Translation((0.0090, -0.3730, 0))
    ring(cabin, [(0.0125, 0), (0.0122, 0.0022), (0.0100, 0.0030), (0.0092, 0.0022)], c, STEEL, wear=0.6)
    knob(cabin, f, 0.0090, -0.3730, 0.0084, 0.0125, KNOB, flutes=16)
    label(cabin, "LIGHTER", f, 0.0090, -0.3560, 0.026, 0.0004)
    # Cowl flaps: up is closed.
    x, top, low = 0.1020, -0.3700, -0.4500
    slot = [box(x - 0.0052, low - 0.008, x + 0.0052, top + 0.008, 0.004), box(x - 0.0022, low - 0.004, x + 0.0022, top + 0.004, 0.0015)]
    cabin.add_mesh(plate(slot, 0.003, 0.0008), f @ Matrix.Translation((0, 0, 0.0022)), BEZEL, wear=0.7)
    cabin.add_mesh(plate([box(x - 0.003, low - 0.005, x + 0.003, top + 0.005, 0.001, 1)], 0.001, 0.0002, 0), f @ Matrix.Translation((0, 0, 0.0004)), DARK)
    label(cabin, "COWL FLAPS", f, x, top + 0.0145, 0.034, 0.0004)
    label(cabin, "closed", f, x - 0.0165, top, 0.0185, 0.0004)
    label(cabin, "open", f, x - 0.0165, low, 0.0185, 0.0004)
    g = f @ Matrix.Translation((x, top, 0))
    ring(cabin, [(0.0020, 0.016), (0.0020, -0.004)], g, STEEL, "cowlLever", 14)
    ring(cabin, [(0.0022, 0.0125), (0.0062, 0.0145), (0.0078, 0.0200), (0.0066, 0.0258), (0.0036, 0.0286), (0.0001, 0.0293)], g, KNOB, "cowlLever", 32, wear=0.5, smooth=0.9)
    pivots["cowlLever"] = {"at": list(g.translation), "axis": way(f, (0, 1, 0))}
    microphone(cabin, f)


def microphone(cabin, f):
    """It hangs in its clip, with a coiled cord that runs up behind the left side."""
    g = f @ Matrix.Translation((0.0440, -0.4650, 0))
    cabin.add_mesh(plate([box(-0.012, -0.010, 0.012, 0.014, 0.003)], 0.006, 0.001), g @ Matrix.Translation((0, 0, 0.0055)), STEEL, wear=0.5)
    half = [(0.0, 0.047), (0.013, 0.046), (0.0195, 0.040), (0.0215, 0.027), (0.0195, 0.005), (0.0150, -0.022), (0.0130, -0.036), (0.0085, -0.042), (0.0, -0.043)]
    body = [(x, y) for x, y in half] + [(-x, y) for x, y in half[-2:0:-1]]
    m = g @ Matrix.Translation((0, 0, 0.0275)) @ Matrix.Rotation(-0.05, 4, "X")
    cabin.add_mesh(plate([body[::-1]], 0.0215, 0.0072, 4, True), m, KNOB, wear=0.5)
    front = m @ Matrix.Translation((0, 0, 0.0003))
    for k in range(6):
        y = 0.036 - k * 0.0036
        cabin.add_mesh(plate([box(-0.0095, y - 0.0008, 0.0095, y + 0.0008, 0.0007, 1)], 0.0004, 0.0001, 0), front, DARK)
    cabin.add_mesh(plate([box(-0.0030, -0.012, 0.0030, 0.006, 0.0022, 3)], 0.004, 0.001, 2), m @ Matrix.Translation((-0.0190, 0.006, -0.006)) @ Matrix.Rotation(-math.pi / 2, 4, "Y"), KNOB, wear=0.6)
    # The cord hangs down, swings to the left and goes up beside the pedestal.
    ends = [(0.0440, -0.508, 0.0165), (0.0430, -0.530, 0.018), (0.0250, -0.556, 0.021), (-0.0020, -0.562, 0.022), (-0.0300, -0.548, 0.020), (-0.0430, -0.515, 0.014), (-0.0450, -0.470, 0.004), (-0.0450, -0.300, -0.004), (-0.0420, -0.262, -0.010)]
    pts = [Vector(e) for e in ends]
    line = []
    for i in range(len(pts) - 1):
        a, b, c, d = pts[max(0, i - 1)], pts[i], pts[i + 1], pts[min(len(pts) - 1, i + 2)]
        for k in range(24):
            t = k / 24
            line.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3))
    total = sum((q - p).length for p, q in zip(line, line[1:]))
    coil, gone, turns = [], 0.0, 62
    side = Vector((1, 0, 0))
    for p, q in zip(line, line[1:]):
        d = (q - p).normalized()
        side = (side - d * side.dot(d)).normalized()
        other = d.cross(side)
        steps = max(1, round((q - p).length / total * turns * 9))
        for k in range(steps):
            s = gone + (q - p).length * k / steps
            angle = 2 * math.pi * turns * s / total
            grown = min(1, s / 0.012, (total - s) / 0.012)
            coil.append(f @ (p + (q - p) * (k / steps) + (side * math.cos(angle) + other * math.sin(angle)) * 0.0042 * max(0, grown)))
        gone += (q - p).length
    cord(cabin, coil, 0.00125, ((0.012, 0.012, 0.012), 0.6, PLASTIC), 0)


def compass(cabin, pivots):
    """The card floats and keeps its direction; the pilot reads the side that faces him."""
    g = Matrix.Translation((0, 0.424, 2.236))
    ring(cabin, [(0.0010, -0.056), (0.0150, -0.055), (0.0250, -0.048), (0.0315, -0.034), (0.0330, -0.018), (0.0330, -0.002), (0.0318, 0.0)][::-1], g, KNOB, sides=56, wear=0.4, smooth=0.9)
    window = box(-0.0205, -0.0095, 0.0205, 0.0095, 0.004)
    cabin.add_mesh(plate([circle(0, 0, 0.0322, 56), window], 0.004, 0.0012, 2), g @ Matrix.Translation((0, 0, 0.0015)), KNOB, wear=0.6)
    for x, y in ((-0.019, 0.0185), (0.019, 0.0185), (-0.019, -0.0185), (0.019, -0.0185)):
        screw(cabin, g @ Matrix.Translation((0, 0, 0.0016)), x, y, 0.0022, SCREW)
    r, tall, n = 0.0255, 0.0088, 72
    middle = Vector((0, 0.424, 2.236 - 0.0305))
    verts, faces, uv, normals = [], [], [], []
    for k in range(n + 1):
        a = 2 * math.pi * k / n
        for y in (-tall, tall):
            verts.append(middle + Vector((r * math.sin(a), y, -r * math.cos(a))))
    for k in range(n):
        lo, hi = 2 * k, 2 * k + 2
        for t in ((lo, lo + 1, hi + 1), (lo, hi + 1, hi)):
            faces.append(t)
            for i in t:
                a = 2 * math.pi * (i // 2) / n
                # The side toward the pilot shows the heading; it grows to the left.
                share = (0.5 if k < n // 2 else 1.5) - (i // 2) / n
                uv.append(cell_uv("compass", share, 0.98 if i % 2 else 0.02))
                normals.append(Vector((math.sin(a), 0, -math.cos(a))))
    cabin.add(verts, faces, ((1, 1, 1), 0.6, PRINT), "compass", uv, normals=normals)
    pivots["compass"] = {"at": list(middle), "axis": [0, 1, 0]}
    cabin.add_mesh(plate([box(-0.0003, -0.0093, 0.0003, 0.0093, 0.0001, 1)], 0.0003, 0.00005, 0), g @ Matrix.Translation((0, 0, -0.0035)), WHITE)
    cabin.lenses.append((g @ Matrix.Translation((0, 0, 0.0020)), 0.0225))


def right_side(cabin, pivots):
    upper_right(cabin, pivots)
    step(cabin)
    behind(cabin)
    lower_right(cabin, pivots)
    shelf_right(cabin, pivots)
    parking_brake(cabin, pivots)
    pedestal(cabin, pivots)
    compass(cabin, pivots)
