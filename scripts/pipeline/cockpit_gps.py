"""The moving map: a unit under a hood on the shield, and the same one as a portable on the left yoke."""

import math

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

from cabin_tools import (
    BEZEL,
    KNOB,
    LOWER,
    P,
    PLASTIC,
    SCREEN,
    SHIELD,
    STEEL,
    box,
    finish,
    label,
    on_panel,
    plate,
    ring,
)
from cockpit_right import cord

# Shown picture of either unit, m.
WIDE, TALL = 0.0900, 0.0535
FRAME = ((0.030, 0.030, 0.031), 0.36, PLASTIC)
CORD = ((0.060, 0.058, 0.054), 0.40, PLASTIC)
# Everything of each unit, so that only the chosen one is loaded into a cabin.
UNITS = {
    "dash": ["gpsDash"],
    "yoke": ["gpsYoke", "gpsCord", "gpsKeyNear", "gpsKeyDirect", "gpsKeyPlan", "gpsKeyIn", "gpsKeyOut"],
}


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def sheet(cabin, frame, points, look, part, out, uv=None, near=None):
    """A smooth surface from rows of points in the axes of `frame`. `out` says which side is seen."""
    m = np.array(frame)
    p = np.asarray(points, float) @ m[:3, :3].T + m[:3, 3]
    n = np.cross(np.gradient(p, axis=0), np.gradient(p, axis=1))
    n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-12
    if (n @ (m[:3, :3] @ np.asarray(out, float))).mean() < 0:
        n = -n
    rows, across = p.shape[:2]
    verts, faces, normals, places = p.reshape(-1, 3), [], [], []
    for i in range(rows - 1):
        for j in range(across - 1):
            a, b = i * across + j, (i + 1) * across + j
            for t in ((a, b, b + 1), (a, b + 1, a + 1)):
                q = verts[list(t)]
                turn = np.cross(q[1] - q[0], q[2] - q[0])
                if np.linalg.norm(turn) < 1e-13:
                    continue
                own = n.reshape(-1, 3)[list(t)]
                if turn @ own.sum(0) < 0:
                    t = t[::-1]
                faces.append(t)
                normals += [n.reshape(-1, 3)[k] for k in t]
                if uv is not None:
                    places += [tuple(uv.reshape(-1, 2)[k]) for k in t]
    cabin.add([Vector(v) for v in verts], faces, look, part, places or None, near, normals=normals)


def rounded(w, h, r, k=6):
    """A rectangle with round corners, closed."""
    out = []
    for cx, cy, a in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 1), (-w / 2 + r, -h / 2 + r, 2), (w / 2 - r, -h / 2 + r, 3)):
        out += [(cx + r * math.cos((a + i / k) * math.pi / 2), cy + r * math.sin((a + i / k) * math.pi / 2)) for i in range(k + 1)]
    return np.array(out + out[:1])


def face(cabin, frame, part, edge):
    """The picture behind a frame with soft corners. `frame` lies on the picture and looks at the pilot."""
    at = lambda grow, up: np.column_stack([rounded(WIDE + 2 * grow, TALL + 2 * grow, max(0.002, 0.004 + grow)), np.full(4 * 7 + 1, up)])
    sheet(cabin, frame, [at(edge, -0.0022), at(edge, 0.0006), at(edge * 0.8, 0.0015), at(edge * 0.55, 0.0016)], FRAME, part, (0, 0, 1))
    sheet(cabin, frame, [at(edge * 0.55, 0.0016), at(0.0003, 0.0013), at(-0.0006, 0.0002)], BEZEL, part, (0, 0, 1))
    x, y = np.meshgrid(np.linspace(-WIDE / 2, WIDE / 2, 3), np.linspace(-TALL / 2, TALL / 2, 3))
    uv = np.stack([x / WIDE + 0.5, y / TALL + 0.5], -1)
    sheet(cabin, frame, np.stack([x, y, x * 0 + 0.0003], -1), ((1, 1, 1), 0.15, SCREEN), part, (0, 0, 1), uv)


def told(frame, body):
    """Where the picture lies, and how large the whole unit is, for the hand of the pilot."""
    r = frame.to_3x3()
    return {
        "at": list(frame.translation),
        "right": list((r @ Vector((1, 0, 0))).normalized()),
        "up": list((r @ Vector((0, 1, 0))).normalized()),
        "size": [WIDE, TALL],
        "body": body,
    }


def hooded(cabin):
    """A soft mound on the shield, in its leather, with a visor over the screen."""
    x0, y0, z0, lean = -0.118, 0.2245, 1.970, 0.20
    # Across, up, and away from the pilot.
    f = Matrix(((1, 0, 0, x0), (0, 1, 0, y0), (0, 0, -1, z0), (0, 0, 0, 1)))
    # A thin skin around the foot takes the soft shadow that the hood casts on the shield.
    tree = BVHTree.FromPolygons(cabin.verts, cabin.faces)
    grid = []
    for d in np.linspace(-0.016, 0.070, 12):
        row = []
        for a in np.linspace(-0.128, 0.128, 25):
            hit = tree.ray_cast(Vector((x0 + a, 0.34, z0 - d)), Vector((0, -1, 0)))[0]
            row.append((a, (hit.y if hit else y0 - 0.02) - y0 + 0.0005, d))
        grid.append(row)
    sheet(cabin, f, grid, SHIELD, "gpsDash", (0, 1, 0))
    high = lambda u: 0.0740 * np.exp(-((np.abs(u) / 0.0840) ** 4)) + 0.0005
    back = lambda h: np.maximum(h, 0) * math.tan(lean)
    r = 0.0045
    u = np.linspace(-0.112, 0.112, 65)
    v, step = high(u), 1e-4
    slope = (high(u + step) - high(u - step)) / (2 * step)
    side = np.stack([-slope, np.ones(len(u))], 1)
    side /= np.linalg.norm(side, axis=1, keepdims=True)
    q = np.stack([u, v], 1) - side * r
    front = [np.stack([q[:, 0], q[:, 1] * t - 0.012 * (1 - t), back(q[:, 1] * t)], 1) for t in (0, 0.15, 0.4, 0.7, 1)]
    sheet(cabin, f, front, SHIELD, "gpsDash", (0, 0.3, -1))
    lip = [np.stack([q[:, 0] + side[:, 0] * r * math.sin(a), q[:, 1] + side[:, 1] * r * math.sin(a), back(q[:, 1]) + r * (1 - math.cos(a))], 1) for a in np.linspace(0, math.pi / 2, 5)]
    top = [np.stack([u, v * (1 - 0.8 * t**1.5) - 0.0096 * t**1.5, back(v) + r + 0.085 * t], 1) for t in np.linspace(0.08, 1, 8)]
    sheet(cabin, f, lip + top, SHIELD, "gpsDash", (0, 1, -0.2))
    # The visor stands out over the screen and throws a shadow onto it.
    u = np.linspace(-0.0635, 0.0635, 41)
    v, k = high(u), 1 - smooth(0.046, 0.0635, np.abs(u))
    rows = [
        np.stack([u, v + dv * k, back(v) + (o * k if o < 0 else o)], 1)
        for o, dv in ((0.004, 0.0004), (-0.012, 0.0010), (-0.0185, 0.0006), (-0.0200, -0.0010), (-0.0185, -0.0028), (-0.010, -0.0034), (0.003, -0.0040))
    ]
    sheet(cabin, f, rows[:4], SHIELD, "gpsDash", (0, 1, -0.4))
    sheet(cabin, f, rows[3:], SHIELD, "gpsDash", (0, -1, -0.2))
    mid = 0.0330
    c, s = math.cos(lean), math.sin(lean)
    at = Vector((x0, y0 + mid, z0 - mid * math.tan(lean)))
    screen = Matrix(((1, 0, 0, at.x), (0, c, s, at.y), (0, -s, c, at.z), (0, 0, 0, 1))) @ Matrix.Translation((0, 0, 0.0006))
    face(cabin, screen, "gpsDash", 0.0035)
    return {"part": "gpsDash", **told(screen, [WIDE + 0.007, TALL + 0.007])}


def portable(cabin, pivots):
    """The same screen in a case of its own, with keys, clamped to the yoke and fed from the lighter."""
    lean, w, h = 0.42, 0.1260, 0.0720
    c, s = math.cos(lean), math.sin(lean)
    at = Vector((-0.305, 0.0135, 2.0760))
    f = Matrix(((1, 0, 0, at.x), (0, c, s, at.y), (0, -s, c, at.z), (0, 0, 0, 1)))
    case = ((0.017, 0.0175, 0.0185), 0.5, PLASTIC)
    cabin.add_mesh(plate([box(-w / 2, -h / 2, w / 2, h / 2, 0.009, 7)], 0.021, 0.0038, 4, True), f, case, "gpsYoke", wear=0.7)
    screen = f @ Matrix.Translation((-0.0120, 0, 0.0010))
    face(cabin, screen, "gpsYoke", 0.0030)
    axis = list((f.to_3x3() @ Vector((0, 0, 1))).normalized())
    for k, (part, name) in enumerate((("gpsKeyNear", "NRST"), ("gpsKeyDirect", "gps direct"), ("gpsKeyPlan", "PLAN"), ("gpsKeyIn", "gps in"), ("gpsKeyOut", "gps out"))):
        g = f @ Matrix.Translation((0.0480, 0.0254 - k * 0.0127, 0))
        cabin.add_mesh(plate([box(-0.0085, -0.0045, 0.0085, 0.0045, 0.0018, 3)], 0.0034, 0.0007, 2), g @ Matrix.Translation((0, 0, 0.0018)), KNOB, part, wear=0.8)
        label(cabin, name, g, 0, 0, 0.0128, 0.00195, part)
        pivots[part] = {"at": list(g.translation), "axis": axis}
    # The arm and the clamp on the hub.
    arm = Matrix.Translation((at.x, -0.024, 2.0560))
    ring(cabin, [(0.0130, 0), (0.0125, 0.006), (0.0085, 0.009), (0.0075, 0.020), (0.0075, 0.034)], arm @ Matrix.Rotation(-math.pi / 2, 4, "X"), KNOB, "gpsYoke", 28, wear=0.6)
    ring(cabin, [(0.0060, -0.012), (0.0060, 0.012), (0.0045, 0.014), (0.0001, 0.0145)], arm @ Matrix.Translation((0.014, 0.012, 0)) @ Matrix.Rotation(math.pi / 2, 4, "Y"), STEEL, "gpsYoke", 20, wear=0.5)
    for part in ("gpsYoke", "gpsCord"):
        pivots[part] = pivots["yokeLeft"]
    curly(cabin, f @ Vector((0.0475, -h / 2 + 0.002, -0.0110)))
    return {"part": "gpsYoke", **told(screen, [w, h])}


def curly(cabin, start):
    """A coiled cord as old telephones had it, from the unit down behind the yoke to the lighter."""
    plug = on_panel(LOWER) @ Matrix.Translation((0.0090, -0.3730, 0))
    ring(cabin, [(0.0112, 0.0024), (0.0112, 0.0190), (0.0098, 0.0225), (0.0074, 0.0300), (0.0052, 0.0360), (0.0036, 0.0470), (0.0001, 0.0475)], plug, CORD, "gpsCord", 28, wear=0.3)
    ring(cabin, [(0.0115, 0.0140), (0.0119, 0.0147), (0.0119, 0.0162), (0.0115, 0.0169)], plug, STEEL, "gpsCord", 28, wear=0.3)
    end = plug @ Vector((0, 0, 0.0465))
    ways = [start, Vector((-0.2480, -0.0560, 2.0480)), Vector((-0.2220, -0.1150, 2.0400)), Vector((-0.1900, -0.2000, 2.0420)), Vector((-0.1620, -0.2950, 2.0500)), Vector((-0.1180, -0.3800, 2.0560)), Vector((-0.0580, -0.4130, 2.0480)), Vector((-0.0100, -0.3930, 2.0160)), end]
    line = []
    for i in range(len(ways) - 1):
        a, b, c, d = ways[max(0, i - 1)], ways[i], ways[i + 1], ways[min(len(ways) - 1, i + 2)]
        for k in range(20):
            t = k / 20
            line.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3))
    line.append(end)
    total = sum((q - p).length for p, q in zip(line, line[1:]))
    turns = round(total / 0.0040)
    coil, gone, side = [], 0.0, Vector((1, 0, 0))
    for p, q in zip(line, line[1:]):
        d = (q - p).normalized()
        side = (side - d * side.dot(d)).normalized()
        other = d.cross(side)
        steps = max(1, round((q - p).length / total * turns * 10))
        for k in range(steps):
            t = gone + (q - p).length * k / steps
            a = 2 * math.pi * turns * t / total
            # Both ends run straight for a finger's width.
            wide = 0.0052 * float(smooth(0.016, 0.034, t) * smooth(0.012, 0.030, total - t))
            coil.append(p + (q - p) * (k / steps) + (side * math.cos(a) + other * math.sin(a)) * wide)
        gone += (q - p).length
    first = len(cabin.rows)
    cord(cabin, [*coil, end], 0.00145, CORD, 0, "gpsCord")
    # Its upper end goes with the yoke, its lower one stays in the socket.
    low, high = -0.300, start.y
    corners = [v for f in cabin.faces[-(len(cabin.rows) - first) // 3 :] for v in f]
    for k, v in enumerate(corners):
        row = cabin.rows[first + k]
        stay = 1 - float(smooth(low, high - 0.02, cabin.verts[v][1]))
        cabin.rows[first + k] = (*row[:12], stay)
    # The plug itself never moves.
    for k in range(first):
        if cabin.rows[k][4] == P["gpsCord"]:
            cabin.rows[k] = (*cabin.rows[k][:12], 1.0)
