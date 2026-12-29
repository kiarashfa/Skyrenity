"""Two people for the front seats of a small aircraft, as they are seen through its windows. Own work."""

import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

SKIN = (0.50, 0.29, 0.20)
SKIN_TOO = (0.62, 0.40, 0.29)


def _mesh(verts, faces):
    me = bpy.data.meshes.new("m")
    me.from_pydata([tuple(v) for v in verts], [], faces)
    return me


def _limb(a, b, ra, rb, sides=14, rings=5):
    """A limb with round ends between two points."""
    a, b = Vector(a), Vector(b)
    way = (b - a).normalized()
    out = way.orthogonal().normalized()
    other = way.cross(out)
    rows = [(a - way * ra * math.cos(t), ra * math.sin(t)) for t in np.linspace(0.12, math.pi / 2, rings)]
    rows += [(b + way * rb * math.sin(t), rb * math.cos(t)) for t in np.linspace(0, math.pi / 2 - 0.12, rings)]
    verts = [p + (out * math.cos(k * math.tau / sides) + other * math.sin(k * math.tau / sides)) * r for p, r in rows for k in range(sides)]
    n = len(rows)
    faces = [(i * sides + k, i * sides + (k + 1) % sides, (i + 1) * sides + (k + 1) % sides, (i + 1) * sides + k) for i in range(n - 1) for k in range(sides)]
    faces += [tuple(range(sides))[::-1], tuple((n - 1) * sides + k for k in range(sides))]
    return _mesh(verts, faces)


def _ball(at, size, turn=0.0, level=3):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=level, radius=1)
    o = bpy.context.object
    me = o.data
    bpy.data.objects.remove(o)
    me.transform(Matrix.Translation(at) @ Matrix.Rotation(turn, 4, "X") @ Matrix.Diagonal((*size, 1)))
    return me


def _together(parts, voxel, smooth, share):
    """Melts shapes into one skin."""
    bpy.ops.object.select_all(action="DESELECT")
    made = []
    for me in parts:
        o = bpy.data.objects.new("p", me)
        bpy.context.collection.objects.link(o)
        made.append(o)
        o.select_set(True)
    bpy.context.view_layer.objects.active = made[0]
    bpy.ops.object.join()
    o = bpy.context.object
    for kind, settings in (
        ("REMESH", {"mode": "VOXEL", "voxel_size": voxel}),
        ("SMOOTH", {"factor": 0.5, "iterations": smooth}),
        ("DECIMATE", {"ratio": share}),
    ):
        m = o.modifiers.new(kind, kind)
        for k, v in settings.items():
            setattr(m, k, v)
    me = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(o)
    return me


def _triangles(me, color):
    """Corners, smooth normals and a color for each triangle. `color` takes a place or is one."""
    me.calc_loop_triangles()
    co = np.array([v.co for v in me.vertices])
    no = np.array([v.normal for v in me.vertices])
    at = np.array([t.vertices for t in me.loop_triangles])
    place, normal = co[at], no[at]
    if callable(color):
        # One color for a whole triangle: clothes end with an edge.
        tint = np.array([[color(tri.mean(0))] * 3 for tri in place])
    else:
        tint = np.broadcast_to(np.array(color, float), place.shape)
    return place, normal, np.array(tint)


def _tube(points, r, sides=8):
    parts = [_limb(a, b, r, r, sides, 3) for a, b in zip(points, points[1:])]
    return parts


def _cut(me, *planes):
    """Keeps what lies on the side of each plane that its normal points to, with a clean edge."""
    b = bmesh.new()
    b.from_mesh(me)
    for at, normal in planes:
        bmesh.ops.bisect_plane(b, geom=[*b.verts, *b.edges, *b.faces], plane_co=at, plane_no=normal, clear_inner=True)
    b.to_mesh(me)
    b.free()
    return me


def _hoop(at, way, r, thick, sides=18):
    """A ring of cloth: a collar or the end of a sleeve."""
    at, way = Vector(at), Vector(way).normalized()
    out = way.orthogonal().normalized()
    other = way.cross(out)
    points = [at + (out * math.cos(k * math.tau / sides) + other * math.sin(k * math.tau / sides)) * r for k in range(sides + 1)]
    return _tube(points, thick, 6)


def head(look):
    """Head with hair or cap, glasses and headset. The origin is the middle of the head, the nose points to -z."""
    skin, hair = look["skin"], look["hair"]
    face = _together(
        [
            _ball((0, 0.020, 0.012), (0.077, 0.094, 0.098)),
            _ball((0, -0.040, -0.020), (0.060, 0.070, 0.070)),
            _ball((0, -0.088, -0.050), (0.034, 0.024, 0.032)),
            _ball((0, -0.012, -0.094), (0.012, 0.022, 0.018), 0.3),
            _ball((0, 0.018, -0.080), (0.055, 0.014, 0.016)),
            _limb((0, -0.07, 0.030), (0, -0.175, 0.045), 0.052, 0.056),
        ],
        0.0075, 3, 0.22,
    )  # fmt: skip

    def of(p):
        x, y, z = p
        # Lips are a little darker.
        if z < -0.07 and abs(x) < 0.024 and -0.072 < y < -0.056:
            return tuple(c * 0.62 for c in skin)
        return skin

    out = [_triangles(face, of)]
    # Hair: the upper and rear part of a slightly larger head.
    shell = _ball((0, 0.026, 0.017), (0.083, 0.096, 0.103), 0, 3)
    back = shell.copy()
    out.append(_triangles(_cut(shell, ((0, 0.052, 0), (0, 1, 0.12))), hair))
    out.append(_triangles(_cut(back, ((0, 0, 0.012), (0, 0, 1)), ((0, look["hair_low"], 0), (0, 1, 0)), ((0, 0.052, 0), (0, -1, -0.12))), hair))
    if look.get("cap"):
        dome = _ball((0, 0.045, 0.010), (0.088, 0.084, 0.106), 0, 3)
        out.append(_triangles(_cut(dome, ((0, 0.052, 0), (0, 1, 0))), look["cap"]))
        brim = _ball((0, 0.056, -0.118), (0.070, 0.007, 0.062), 0.16, 2)
        out.append(_triangles(brim, look["cap"]))
    # Dark glasses.
    for s in (-1, 1):
        out.append(_triangles(_ball((s * 0.032, 0.012, -0.090), (0.027, 0.020, 0.010), 0, 2), (0.012, 0.012, 0.014)))
        for me in _tube([(s * 0.056, 0.016, -0.080), (s * 0.080, 0.016, -0.005)], 0.0022, 6):
            out.append(_triangles(me, (0.02, 0.02, 0.02)))
    # Headset: cups, cushions, the band over the head, the microphone in front of the mouth.
    top = 0.142 if look.get("cap") else 0.134
    for s in (-1, 1):
        out.append(_triangles(_limb((s * 0.078, 0.0, 0.012), (s * 0.088, 0.0, 0.012), 0.033, 0.033, 18, 3), (0.015, 0.015, 0.016)))
        out.append(_triangles(_ball((s * 0.101, 0.0, 0.012), (0.018, 0.041, 0.031), 0, 2), look["set"]))
    arc = [(0.105 * math.cos(a), 0.018 + (top - 0.018) * math.sin(a), 0.012) for a in np.linspace(0, math.pi, 15)]
    for me in _tube(arc, 0.0065, 8):
        out.append(_triangles(me, (0.02, 0.02, 0.022)))
    for me in _tube([(-0.106, -0.018, 0.0), (-0.092, -0.050, -0.060), (-0.050, -0.068, -0.105), (-0.012, -0.067, -0.114)], 0.0026, 6):
        out.append(_triangles(me, (0.02, 0.02, 0.022)))
    out.append(_triangles(_ball((-0.006, -0.066, -0.114), (0.013, 0.010, 0.009), 0, 1), (0.01, 0.01, 0.011)))
    return [np.concatenate(v) for v in zip(*out)]


def body(x0, look, hands, elbows):
    """Somebody who sits: hips on the seat, back at the rest, hands where they are asked to be."""
    side = lambda s, x, y, z: (x0 + s * x, y, z)
    shoulder = [side(s, 0.165, 0.150, 2.705) for s in (-1, 1)]
    trunk = [
        _ball((x0, -0.215, 2.640), (0.175, 0.115, 0.135)),
        _ball((x0, -0.090, 2.665), (0.150, 0.150, 0.112)),
        _ball((x0, 0.045, 2.690), (0.168, 0.145, 0.112)),
        _ball((x0, 0.140, 2.700), (0.150, 0.070, 0.085)),
        _limb((x0, 0.17, 2.700), (x0, 0.245, 2.690), 0.062, 0.054),
    ]
    legs = []
    for s in (-1, 1):
        hip, knee, foot = side(s, 0.085, -0.225, 2.58), side(s, 0.130, -0.225, 2.14), side(s, 0.110, -0.600, 1.96)
        legs += [_limb(hip, knee, 0.088, 0.062), _limb(knee, foot, 0.060, 0.046), _limb(foot, side(s, 0.115, -0.635, 1.80), 0.046, 0.036)]
    arms = []
    for k in (0, 1):
        a, e, h = Vector(shoulder[k]), Vector(elbows[k]), Vector(hands[k])
        arms += [_limb(a, e, 0.060, 0.043), _limb(e, h, 0.042, 0.028), _ball(tuple(h + (h - e).normalized() * 0.035), (0.040, 0.034, 0.048))]
    me = _together(trunk + legs + arms, 0.0110, 5, 0.24)
    lines = [(np.array(elbows[k]), np.array(hands[k]), np.array(shoulder[k])) for k in (0, 1)]

    def near(p, a, b):
        t = np.clip((p - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1.4)
        return np.linalg.norm(p - a - (b - a) * t), t

    def of(p):
        p = np.array(p)
        for e, h, s in lines:
            fore, t = near(p, e, h)
            upper, u = near(p, s, e)
            if fore < 0.062 and t > (0.84 if look["sleeves"] else 0.02) and fore <= upper + 0.004:
                return look["skin"]
            if not look["sleeves"] and upper < 0.060 and u > 0.62:
                return look["skin"]
        if p[1] > 0.226:
            return look["skin"]
        if p[1] < -0.52:
            return (0.02, 0.018, 0.016)
        if p[1] < -0.165 or p[2] < 2.50:
            return look["trousers"]
        return look["shirt"]

    out = [_triangles(me, of)]
    # Collar and hems cover the edges between cloth and skin.
    for m in _hoop((x0, 0.224, 2.694), (0, 1, -0.25), 0.058, 0.0125):
        out.append(_triangles(m, look["collar"]))
    for e, h, s in lines:
        a, b, u, r = (e, h, 0.84, 0.032) if look["sleeves"] else (s, e, 0.62, 0.0475)
        for m in _hoop(a + (b - a) * u, b - a, r, 0.0075):
            out.append(_triangles(m, look["shirt"]))
    # The strap runs from one shoulder to the other hip, over whatever is there.
    tree = BVHTree.FromPolygons([v.co for v in me.vertices], [p.vertices for p in me.polygons])
    line = [(x0 + look["strap"] * x, y) for x, y in zip(np.linspace(-0.105, 0.125, 13), np.linspace(0.205, -0.170, 13))]
    rows = []
    for x, y in line:
        row = []
        for d in (-0.021, 0.0, 0.021):
            hit = tree.ray_cast(Vector((x + d * 0.86, y + d * 0.5 * look["strap"], 2.0)), Vector((0, 0, 1)))[0]
            row.append(tuple((hit or Vector((x, y, 2.6))) - Vector((0, 0, 0.006))))
        rows.append(row)
    n = len(rows)
    strap = _mesh([v for r in rows for v in r], [(3 * i + k, 3 * i + k + 1, 3 * i + k + 4, 3 * i + k + 3) for i in range(n - 1) for k in (0, 1)])
    p, q, t = _triangles(strap, (0.030, 0.030, 0.033))
    if q[..., 2].mean() > 0:
        p, q = p[:, ::-1], -q
    out.append((p, q, t))
    return [np.concatenate(v) for v in zip(*out)]


PILOT = {
    "skin": SKIN, "hair": (0.018, 0.013, 0.010), "hair_low": -0.055, "collar": (0.60, 0.62, 0.64),
    "shirt": (0.56, 0.59, 0.63), "trousers": (0.020, 0.024, 0.040), "sleeves": False, "strap": 1, "set": (0.035, 0.10, 0.045),
}  # fmt: skip
CO_PILOT = {
    "skin": SKIN_TOO, "hair": (0.085, 0.042, 0.020), "hair_low": -0.100, "collar": (0.045, 0.060, 0.085),
    "shirt": (0.045, 0.060, 0.085), "trousers": (0.16, 0.13, 0.09), "sleeves": True, "strap": -1, "set": (0.05, 0.05, 0.055),
    "cap": (0.30, 0.055, 0.035),
}  # fmt: skip
# Where the heads turn, and the eyes of the pilot a little ahead of that.
HEADS = {"headPilot": (-0.255, 0.392, 2.672), "headCoPilot": (0.245, 0.385, 2.680)}


def crew():
    """Name of the part, corners, normals and linear colors of everybody on board."""
    yoke = [(-0.425, -0.050, 2.175), (-0.190, -0.050, 2.175)]
    lap = [(0.170, -0.120, 2.360), (0.320, -0.125, 2.350)]
    out = [
        ("airframe", *body(-0.250, PILOT, yoke, [(-0.485, -0.090, 2.520), (-0.060, -0.100, 2.510)])),
        ("airframe", *body(0.245, CO_PILOT, lap, [(0.035, -0.085, 2.600), (0.470, -0.090, 2.600)])),
    ]
    for (name, at), look in zip(HEADS.items(), (PILOT, CO_PILOT)):
        p, n, t = head(look)
        out.append((name, p + np.array(at), n, t))
    return out
