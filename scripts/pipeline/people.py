"""Seats people in the aircraft: heads and outfits that can be combined, from the Microsoft Rocketbox avatars (MIT).

    blender -b --factory-startup --python scripts/pipeline/people.py -- <avatar folder> <out folder> [names]

All figures of one gender share their joints and the edge of the neck, so every head fits every outfit. The pose is
baked in: an outfit comes twice, for the left seat with hands on the yoke and for the right one with hands in the lap.

Out come `<name>.glb` and `<name>.webp` for each head and outfit. Axes: x right, y up, z back, as the aircraft.
"""

import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import aircraft as base  # noqa: E402

# Name here, figure, material of the head. Those with caps keep them off.
HEADS = {
    "w1": "Female_Adult_01", "w2": "Business_Female_01", "w3": "Female_Adult_15", "w4": "Female_Adult_04", "w5": "Pilot_Female_01", "w6": "Pilot_Female_02",
    "m1": "Male_Adult_08", "m2": "Male_Adult_12", "m3": "Male_Adult_13", "m4": "Male_Adult_05", "m5": "Male_Adult_03", "m6": "Business_Male_05",
}  # fmt: skip
OUTFITS = {
    "w-pilot": "Pilot_Female_02", "w-pilot-long": "Pilot_Female_01", "w-leather": "Female_Adult_04", "w-shirt": "Female_Adult_15", "w-suit": "Business_Female_01",
    "m-pilot": "Pilot_Male_03", "m-captain": "Pilot_Male_01", "m-shirt": "Male_Adult_08", "m-denim": "Male_Adult_12", "m-vest": "Male_Adult_05", "m-pullover": "Male_Adult_13", "m-jacket": "Male_Adult_03",
}  # fmt: skip
CREDIT = "Microsoft Rocketbox avatars, Copyright (c) 2020 Microsoft, MIT License, modified"
# Seats: middle, hands and elbows of the left and the right one, in the axes of the aircraft; which way the hands point,
# where the palms look, and how far the fingers close.
SEATS = (
    {"x": -0.255, "wrists": ((-0.428, -0.078, 2.180), (-0.182, -0.078, 2.180)), "elbows": ((-0.500, -0.130, 2.46), (-0.090, -0.140, 2.46)),
     "ways": ((0.05, 0.25, -1), (-0.05, 0.25, -1)), "palms": ((1, 0, 0), (-1, 0, 0)), "close": 1.0},
    {"x": 0.250, "wrists": ((0.130, -0.150, 2.400), (0.370, -0.150, 2.400)), "elbows": ((0.000, -0.080, 2.60), (0.500, -0.080, 2.60)),
     "ways": ((0.35, -0.12, -1), (-0.35, -0.12, -1)), "palms": ((0, -1, 0), (0, -1, 0)), "close": 0.35},
)  # fmt: skip
# Where the joint of the hips is, how far the back leans, and the size against that of the figure: the ceiling is low.
HIPS = {"w": (-0.286, 2.590), "m": (-0.368, 2.570)}
LEAN = {"w": 0.24, "m": 0.33}
TALL = {"w": 0.975, "m": 0.955}
BODY, HEAD, PLAIN = range(3)
SIZE = 1024

# Aircraft to figure: x to the left of the figure, z up, y to its back. The same matrix leads back, up to order.
fig = lambda v: Vector((-v[0], v[2], v[1]))
air = lambda a: np.stack([-a[..., 0], a[..., 2], a[..., 1]], -1)


def load(folder, name):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=os.path.join(folder, name, name + ".fbx"))
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    return arm, next(o for o in bpy.data.objects if o.type == "MESH")


class Pose:
    """Turns joints of a figure in the axes of the world."""

    def __init__(self, arm):
        self.arm = arm
        self.world = arm.matrix_world.copy()
        bpy.context.view_layer.update()

    def at(self, bone):
        return (self.world @ self.arm.pose.bones["Bip01 " + bone].matrix).translation

    def turn(self, bone, rotation):
        """Turns a bone and all that hangs on it about its joint. `rotation` is a matrix or an axis with an angle."""
        if isinstance(rotation, tuple):
            rotation = Matrix.Rotation(rotation[1], 3, rotation[0])
        b = self.arm.pose.bones["Bip01 " + bone]
        m = self.world @ b.matrix
        p = Matrix.Translation(m.translation)
        b.matrix = self.world.inverted() @ (p @ rotation.to_4x4() @ p.inverted() @ m)
        bpy.context.view_layer.update()

    def swing(self, bone, child, goal):
        """Points the way from a joint to the next one at a place."""
        a = self.at(bone)
        self.turn(bone, (self.at(child) - a).rotation_difference(Vector(goal) - a).to_matrix())

    def reach(self, upper, lower, end, goal, bend):
        """Shoulder, elbow, wrist, or hip, knee, foot: brings the end to a place, bent toward another."""
        s, goal, bend = self.at(upper), Vector(goal), Vector(bend)
        a, b = (self.at(lower) - s).length, (self.at(end) - self.at(lower)).length
        way = goal - s
        far = min(way.length, (a + b) * 0.995)
        way.normalize()
        along = (a * a - b * b + far * far) / (2 * far)
        side = bend - s
        side = (side - way * side.dot(way)).normalized()
        self.swing(upper, lower, s + way * along + side * math.sqrt(max(0, a * a - along * along)))
        self.swing(lower, end, s + way * far)


def frame(way, palm):
    """Axes of a hand from where it points and where its palm looks."""
    f = Vector(way).normalized()
    p = Vector(palm)
    p = (p - f * p.dot(f)).normalized()
    return Matrix((f, p, f.cross(p))).transposed()


def seat(arm, gender, place):
    """Sits a figure on one of the seats."""
    pose = Pose(arm)
    y, z = HIPS[gender]
    pose.world = Matrix.Scale(TALL[gender], 4) @ pose.world
    pose.world = Matrix.Translation(fig((place["x"], y, z)) - pose.at("Pelvis")) @ pose.world
    arm.matrix_world = pose.world
    bpy.context.view_layer.update()
    lean = LEAN[gender]
    pose.turn("Pelvis", ("X", -lean))
    pose.turn("Spine1", ("X", lean * 0.15))
    pose.turn("Spine2", ("X", lean * 0.20))
    pose.turn("Neck", ("X", lean * 0.40))
    pose.turn("Head", ("X", lean * 0.25))
    for k, s in enumerate("LR"):
        side = -1 if s == "L" else 1
        knee_, foot = (place["x"] + side * 0.115, -0.60, 2.02), (place["x"] + side * 0.10, 0.4, 1.7)
        pose.reach(f"{s} Thigh", f"{s} Calf", f"{s} Foot", fig(knee_), fig(foot))
        # The shoulder goes along with an arm that reaches forward.
        pose.turn(f"{s} Clavicle", ("Z", side * 0.14))
        pose.reach(f"{s} UpperArm", f"{s} Forearm", f"{s} Hand", fig(place["wrists"][k]), fig(place["elbows"][k]))
        w = pose.at(f"{s} Hand")
        way = pose.at(f"{s} Finger2") - w
        across = pose.at(f"{s} Finger1") - pose.at(f"{s} Finger4")
        palm = way.cross(across) * (1 if s == "L" else -1)
        want = frame(fig(place["ways"][k]), fig(place["palms"][k]))
        rotation = want @ frame(way, palm).transposed()
        # Half of the twist happens between elbow and wrist.
        axis = (w - pose.at(f"{s} Forearm")).normalized()
        q = rotation.to_quaternion()
        twist = 2 * math.atan2(Vector((q.x, q.y, q.z)).dot(axis), q.w)
        twist = math.remainder(twist, math.tau)
        pose.turn(f"{s} Forearm", (axis, twist * 0.55))
        way = pose.at(f"{s} Finger2") - w
        across = pose.at(f"{s} Finger1") - pose.at(f"{s} Finger4")
        palm = way.cross(across) * (1 if s == "L" else -1)
        pose.turn(f"{s} Hand", want @ frame(way, palm).transposed())
        curl = want.col[0].cross(want.col[1])
        for finger in "1234":
            for joint, angle in (("", 0.85), ("1", 1.15), ("2", 0.7)):
                pose.turn(f"{s} Finger{finger}{joint}", (curl, angle * place["close"]))
        pose.turn(f"{s} Finger0", (curl, 0.45 * place["close"]))
        pose.turn(f"{s} Finger01", (curl, 0.45 * place["close"]))
    return pose


def corners(mesh, material):
    """Places, normals and picture places of all triangles with a material, and which points they use."""
    o = mesh.evaluated_get(bpy.context.evaluated_depsgraph_get())
    me = o.data
    me.calc_loop_triangles()
    slot = next((k for k, m in enumerate(mesh.data.materials) if m.name.split(".")[0].endswith(material)), None)
    if slot is None:
        return None
    tris = [t for t in me.loop_triangles if t.material_index == slot]
    m = np.array(o.matrix_world)
    co = np.array([v.co for v in me.vertices]) @ m[:3, :3].T + m[:3, 3]
    turn = np.linalg.inv(m[:3, :3])
    verts = np.array([t.vertices for t in tris])
    loops = np.array([t.loops for t in tris])
    normals = np.array([n.vector for n in me.corner_normals]) @ turn
    normals /= np.linalg.norm(normals, axis=1, keepdims=True) + 1e-9
    uv = np.empty(len(me.loops) * 2, np.float32)
    me.uv_layers[0].uv.foreach_get("vector", uv)
    return air(co[verts]), air(normals[loops]), uv.reshape(-1, 2)[loops].astype(float), verts


def weights(mesh, bones):
    """How much of each point hangs on some bones."""
    own = {mesh.vertex_groups["Bip01 " + b].index for b in bones if "Bip01 " + b in mesh.vertex_groups}
    return np.array([sum(g.weight for g in v.groups if g.group in own) for v in mesh.data.vertices])


def picture(folder, name, kind):
    """A color picture as an array, rows from below, in the size we keep."""
    path = next((os.path.join(folder, name, f) for f in os.listdir(os.path.join(folder, name)) if f.endswith(f"_{kind}_color.tga")), None)
    if not path:
        return None
    im = bpy.data.images.load(path)
    w, h = im.size
    a = np.empty(w * h * 4, np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    a = a.reshape(h, w, 4)
    for axis, long in ((0, h), (1, w)):
        if long > SIZE:
            a = np.moveaxis(a, axis, 0)
            a = np.moveaxis(a.reshape(SIZE, long // SIZE, *a.shape[1:]).mean(1), 0, axis)
        elif long < SIZE:
            a = np.repeat(a, SIZE // long, axis)
    return a


def save(a, path):
    h, w = a.shape[:2]
    im = bpy.data.images.new("p", w, h, alpha=True)
    im.colorspace_settings.name = "Non-Color"
    im.alpha_mode = "CHANNEL_PACKED"
    im.pixels.foreach_set(a.astype(np.float32).ravel())
    s = bpy.context.scene
    s.view_settings.view_transform = "Raw"
    s.render.image_settings.file_format = "WEBP"
    s.render.image_settings.color_mode = "RGBA"
    s.render.image_settings.quality = 86
    im.update()
    im.save_render(path, scene=s)


def touched(uv, shape, grow=3):
    """The pixels that some triangles use, grown a little."""
    h, w = shape
    out = np.zeros(shape, bool)
    for t in uv:
        p = (t - np.floor(t.mean(0))) * (w, h)
        lo, hi = np.floor(p.min(0)).astype(int) - 1, np.ceil(p.max(0)).astype(int) + 1
        x, y = np.meshgrid(np.arange(max(0, lo[0]), min(w, hi[0])), np.arange(max(0, lo[1]), min(h, hi[1])))
        d = (p[1, 0] - p[0, 0]) * (p[2, 1] - p[0, 1]) - (p[2, 0] - p[0, 0]) * (p[1, 1] - p[0, 1])
        if abs(d) < 1e-9 or not x.size:
            continue
        a = ((x + 0.5 - p[0, 0]) * (p[2, 1] - p[0, 1]) - (p[2, 0] - p[0, 0]) * (y + 0.5 - p[0, 1])) / d
        b = ((p[1, 0] - p[0, 0]) * (y + 0.5 - p[0, 1]) - (x + 0.5 - p[0, 0]) * (p[1, 1] - p[0, 1])) / d
        out[y, x] |= (a >= -0.02) & (b >= -0.02) & (a + b <= 1.02)
    for _ in range(grow):
        out[1:] |= out[:-1]
        out[:-1] |= out[1:]
        out[:, 1:] |= out[:, :-1]
        out[:, :-1] |= out[:, 1:]
    return out


def tone(a, where):
    """The usual color of some pixels, without dark lines and shine; screen values."""
    c = a[where][:, :3]
    light = c.mean(1)
    lo, hi = np.quantile(light, (0.35, 0.85))
    return np.median(c[(light >= lo) & (light <= hi)], 0)


def tube(points, r, sides=8):
    out = [base.rod(a, b, r, r, sides) for a, b in zip(points, points[1:])]
    return np.concatenate([o[0] for o in out]), np.concatenate([o[1] for o in out])


def disc(at, r, thick, side, sides=20):
    """The shell of a headset: a round box with a soft edge, open to nobody."""
    rows = [(r * 0.92, 0), (r, thick * 0.25), (r, thick * 0.65), (r * 0.80, thick * 0.95), (0.0, thick)]
    ring = lambda q, up: [np.array(at) + (side * up, q * 1.18 * math.sin(k * math.tau / sides), q * math.cos(k * math.tau / sides)) for k in range(sides)]
    p = []
    for (a, u), (b, v) in zip(rows, rows[1:]):
        low, top = ring(a, u), ring(b, v)
        for k in range(sides):
            j = (k + 1) % sides
            p += [[low[k], low[j], top[j]], [low[k], top[j], top[k]]]
    p = np.array(p)
    n = p - (np.array(at) - (side * thick * 0.6, 0, 0))
    n *= (1.0, 0.6, 0.6)
    return p, n / (np.linalg.norm(n, axis=-1, keepdims=True) + 1e-9)


def glued(shape, color, extra=0):
    """Own parts carry their color in the points. Every triangle turns the way its normals say."""
    p, n = shape
    wrong = (np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]) * n.sum(1)).sum(1) < 0
    p, n = p.copy(), n.copy()
    p[wrong], n[wrong] = p[wrong][:, ::-1], n[wrong][:, ::-1]
    count = len(p)
    return p, n, np.zeros((count, 3, 2)), np.broadcast_to(np.array((*color, 0.0)), (count, 3, 4)), np.full(count, PLAIN), np.full((count, 3), 1.0), np.full(count, extra)


def gear(place, eyes):
    """Headset and dark glasses, made to measure. `eyes` lie left and right."""
    x0 = (eyes[0][0] + eyes[1][0]) / 2
    y, z = eyes[0][1], eyes[0][2]
    a = place.reshape(-1, 3) - (x0, 0, 0)
    # Ears: the widest place behind the eyes, a little below them.
    ear = a[(np.abs(a[:, 1] - (y - 0.025)) < 0.035) & (a[:, 2] > z + 0.055) & (a[:, 2] < z + 0.125)]
    wide = np.quantile(np.abs(ear[:, 0]), 0.985)
    back = float(np.median(ear[np.abs(ear[:, 0]) > wide * 0.95][:, 2]))
    top = a[(np.abs(a[:, 2] - back) < 0.03) & (np.abs(a[:, 0]) < 0.05)][:, 1].max() + 0.005
    low = y - 0.022
    black, soft, shell = (0.018, 0.018, 0.020), (0.012, 0.012, 0.013), (0.050, 0.055, 0.060)
    out = []
    for s in (-1, 1):
        out.append(glued(disc((x0 + s * (wide - 0.024), low, back), 0.036, 0.034, s), soft))
        out.append(glued(disc((x0 + s * (wide + 0.008), low, back), 0.032, 0.026, s), shell))
    reach, rise = wide + 0.022, top - low
    arc = [(x0 + reach * math.cos(t) * (1 - 0.10 * math.sin(t) ** 2), low + rise * math.sin(t) ** 0.85, back) for t in np.linspace(0.02, math.pi - 0.02, 17)]
    out.append(glued(tube(arc, 0.0070), black))
    # The boom ends in front of the lips.
    front = a[(np.abs(a[:, 0]) < 0.02) & (np.abs(a[:, 1] - (y - 0.075)) < 0.012)][:, 2].min()
    boom = [(x0 - reach + 0.004, low - 0.012, back - 0.02), (x0 - wide - 0.004, low - 0.045, back - 0.055), (x0 - 0.050, y - 0.078, front + 0.012), (x0 - 0.014, y - 0.080, front - 0.016)]
    out.append(glued(tube(boom, 0.0025, 6), black))
    p, n = base.dome((0, 0, 0), (0.011, 0.009, 0.009), 10, 4)
    q, m = base.dome((0, 0, 0), (0.011, -0.009, 0.009), 10, 4)
    out.append(glued((np.concatenate([p, q]) + boom[-1], np.concatenate([n, m])), soft))
    # Glasses: two curved lenses, bridge and arms.
    for s in (-1, 1):
        ex = eyes[0 if s < 0 else 1][0]
        us, vs = np.linspace(-1, 1, 9), np.linspace(-1, 1, 7)
        grid = np.empty((9, 7, 3))
        for i, u in enumerate(us):
            for j, v in enumerate(vs):
                r = max(abs(u), abs(v)) / (math.hypot(u, v) + 1e-9)
                du, dv = (u * r, v * r) if u or v else (0, 0)
                grid[i, j] = (ex + s * 0.002 + 0.0270 * du, y - 0.003 + 0.0215 * dv - 0.004 * s * du, z - 0.029 + 0.010 * (s * du * 0.7 + 0.3) ** 2)
        quads = [(grid[i, j], grid[i + 1, j], grid[i + 1, j + 1], grid[i, j + 1]) for i in range(8) for j in range(6)]
        p = np.array([t for c in quads for t in ((c[0], c[1], c[2]), (c[0], c[2], c[3]))])
        n = np.tile(np.array((0.0, 0.15, -1.0)) / 1.0112, (len(p), 3, 1))
        n[..., 0] = (p[..., 0] - ex) * 12
        n /= np.linalg.norm(n, axis=-1, keepdims=True)
        # Dark from behind as well.
        out += [glued((p, n), (0.010, 0.010, 0.012), 1), glued((p + (0, 0, 0.001), -n), (0.010, 0.010, 0.012), 1)]
        arm = [(ex + s * 0.029, y + 0.004, z - 0.016), (x0 + s * (wide - 0.006), y + 0.002, z + 0.050), (x0 + s * (wide - 0.002), y - 0.006, back)]
        out.append(glued(tube(arm, 0.0016, 6), (0.30, 0.24, 0.12), 1))
    bridge = [(eyes[0][0] + 0.024, y + 0.006, z - 0.028), (x0, y + 0.010, z - 0.033), (eyes[1][0] - 0.024, y + 0.006, z - 0.028)]
    out.append(glued(tube(bridge, 0.0014, 6), (0.30, 0.24, 0.12), 1))
    return out


def longer_neck(p, n, uv, verts, pivot):
    """The open edge of a neck goes on under the collar: some clothes leave more of it free than others."""
    # Points on seams of the picture lie at one place but count twice.
    _, same = np.unique((p.reshape(-1, 3) * 2e4).round().astype(int), axis=0, return_inverse=True)
    same = same.reshape(-1, 3)
    edges = {}
    for t in range(len(p)):
        for k in range(3):
            a, b = same[t, k], same[t, (k + 1) % 3]
            edges.setdefault((min(a, b), max(a, b)), []).append((t, k))
    out = []
    for own in edges.values():
        if len(own) != 1:
            continue
        t, k = own[0]
        j = (k + 1) % 3
        a, b = p[t, k], p[t, j]
        # Only the ring at the lower end; eyes and mouth have open edges too.
        if max(a[1], b[1]) > pivot[1] - 0.02:
            continue
        rows = [(a, b)]
        for down, close in ((0.022, 0.97), (0.055, 0.90)):
            rows.append(tuple(np.array((pivot[0] + (q[0] - pivot[0]) * close, q[1] - down, pivot[2] + (q[2] - pivot[2]) * close)) for q in (a, b)))
        for (a0, b0), (a1, b1) in zip(rows, rows[1:]):
            for tri, pick in (((b0, a0, a1), (j, k, k)), ((b0, a1, b1), (j, k, j))):
                out.append((np.array(tri), n[t][list(pick)], uv[t][list(pick)]))
    return [np.array(v) for v in zip(*out)] if out else None


def write(path, pieces, extras):
    """Joins pieces into one shape; what can be left out comes last."""
    place, normal, uv, tint, sheet, follow, extra = (np.concatenate(v) for v in zip(*pieces))
    order = np.argsort(extra, kind="stable")
    place, normal, uv, tint, sheet, follow, extra = (v[order] for v in (place, normal, uv, tint, sheet, follow, extra))
    info = np.stack([np.repeat(sheet[:, None], 3, 1), follow * 255, np.repeat(extra[:, None], 3, 1), follow * 0], -1)
    # The picture places are stored from above; `columns` turns them.
    shape = base.pack(base.columns(place, normal, uv, tint, info.round()))
    extras = {"credit": CREDIT, "always": int((extra == 0).sum()) * 3, **extras}
    base.glb(path, {"person": shape}, extras)
    return len(place)


def linear(c):
    return [round(float(v), 4) for v in base.linear(np.asarray(c, float))]


def head(folder, out, name, figure):
    gender = name[0]
    arm, mesh = load(folder, figure)
    follow = weights(mesh, ("Head", "REye", "LEye", "MJaw", *[b.name[6:] for b in arm.data.bones if any(w in b.name for w in ("Mouth", "Lip", "lip", "Cheek", "Masseter", "Caninus", "Blink", "Eyebrow", "Nose", "Tongue"))]))
    own = face_tone(folder, figure)
    arm, mesh = load(folder, figure)
    skin = picture(folder, figure, "head")
    hair = picture(folder, figure, "opacity")
    pose = seat(arm, gender, {**SEATS[0], "x": 0.0})
    pieces = []
    p, n, uv, verts = corners(mesh, "_head")
    uv = uv - np.floor(uv.mean(1, keepdims=True))
    sheet = np.ones((SIZE, SIZE * 2, 4), np.float32)
    sheet[:, :SIZE, :3] = skin[..., :3]
    white = lambda count: np.ones((count, 3, 4))
    pieces.append((p, n, uv.clip(0, 1) * (0.5, 1), white(len(p)), np.full(len(p), HEAD), follow[verts], np.zeros(len(p), int)))
    more = longer_neck(p, n, uv, verts, air(np.array(pose.at("Head"))))
    if more:
        q, m, t = more
        wrong = (np.cross(q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]) * m.sum(1)).sum(1) < 0
        q[wrong], m[wrong], t[wrong] = q[wrong][:, ::-1], m[wrong][:, ::-1], t[wrong][:, ::-1]
        pieces.append((q, m, t.clip(0, 1) * (0.5, 1), white(len(q)), np.full(len(q), HEAD), np.zeros((len(q), 3)), np.zeros(len(q), int)))
    cards = corners(mesh, "_opacity")
    if cards and hair is not None:
        hp, hn, huv, hv = cards
        huv = huv - np.floor(huv.mean(1, keepdims=True))
        sheet[:, SIZE:] = hair
        # Hair is seen from both sides.
        for side in (1, -1):
            q, m, t, v = (a if side > 0 else a[:, ::-1] for a in (hp, hn * side, huv, hv))
            pieces.append((q, m, t.clip(0, 1) * (0.5, 1) + (0.5, 0), white(len(q)), np.full(len(q), HEAD), follow[v], np.zeros(len(q), int)))
    joint = lambda b: air(np.array(pose.at(b)))
    eyes = sorted((joint("LEye"), joint("REye")), key=lambda e: e[0])
    every = np.concatenate([p] + ([cards[0]] if cards else []))
    pieces += gear(every if not cards else p, eyes)
    pivot = joint("Head") - np.array((0, 0.01, 0))
    count = write(os.path.join(out, f"{name}.glb"), pieces, {"tone": linear(own), "pivot": [round(float(v), 4) for v in pivot]})
    save(sheet, os.path.join(out, f"{name}.webp"))
    print("HEAD", name, figure, count, "neck", len(more[0]) if more else 0, "tone", linear(own), "eyes", eyes[0].round(3).tolist(), "top", every[..., 1].max().round(3))


def face_tone(folder, figure):
    """Color of somebody's face, linear. An outfit is measured by the head it came with."""
    arm, mesh = load(folder, figure)
    face = weights(mesh, ("RCheek", "LCheek", "RMasseter", "LMasseter", "MNose"))
    skin = picture(folder, figure, "head")
    _, _, uv, verts = corners(mesh, "_head")
    uv = uv - np.floor(uv.mean(1, keepdims=True))
    on = face[verts].mean(1)
    return tone(skin, touched(uv[on > np.quantile(on, 0.90)], skin.shape[:2], 0))


def outfit(folder, out, name, figure):
    gender = name[0]
    face = face_tone(folder, figure)
    cloth = picture(folder, figure, "body")
    pieces, own = [], None
    for k, place in enumerate(SEATS):
        arm, mesh = load(folder, figure)
        hand = weights(mesh, [b.name[6:] for b in arm.data.bones if "Finger" in b.name or b.name.endswith("Hand")])
        bare = weights(mesh, [b.name[6:] for b in arm.data.bones if any(w in b.name for w in ("Finger", "Hand", "Forearm", "UpperArm", "Neck", "Clavicle", "Spine2"))])
        seat(arm, gender, place)
        p, n, uv, verts = corners(mesh, "_body")
        uv = uv - np.floor(uv.mean(1, keepdims=True))
        if not k:
            hands = touched(uv[hand[verts].mean(1) > 0.8], cloth.shape[:2], 0)
            own = tone(cloth, hands)
            # Skin is what looks like that of the hands, on arms and at the neck.
            c = cloth[..., :3] + 1e-3
            chroma = lambda a: a / a.sum(-1, keepdims=True)
            off = np.linalg.norm(chroma(c) - chroma(own), axis=-1)
            light = c.mean(-1) / own.mean()
            like = np.clip((0.050 - off) / 0.020, 0, 1) * np.clip((light - 0.35) / 0.15, 0, 1) * np.clip((1.75 - light) / 0.2, 0, 1)
            region = touched(uv[bare[verts].mean(1) > 0.6], cloth.shape[:2], 2)
            mask = np.where(touched(uv[hand[verts].mean(1) > 0.8], cloth.shape[:2], 1), np.maximum(like, 0.0), like * region)
            for _ in range(2):
                mask = (mask + np.roll(mask, 1, 0) + np.roll(mask, -1, 0) + np.roll(mask, 1, 1) + np.roll(mask, -1, 1)) / 5
            # Alpha 1 is cloth, 0.5 is skin: a file with real holes would lose the colors in them.
            sheet = cloth.copy()
            sheet[..., 3] = 1 - 0.5 * mask
        # Nobody sees what is below the knees.
        keep = p[..., 1].max(1) > -0.46
        count = int(keep.sum())
        pieces.append((p[keep], n[keep], uv[keep].clip(0, 1), np.ones((count, 3, 4)), np.full(count, BODY), np.zeros((count, 3)), np.full(count, k)))
    write(os.path.join(out, f"{name}.glb"), pieces, {"tone": linear(face)})
    save(sheet, os.path.join(out, f"{name}.webp"))
    print("OUTFIT", name, figure, [len(q[0]) for q in pieces], "tone", linear(own), "skin", round(float(mask.mean()), 3))


def main():
    args = sys.argv[sys.argv.index("--") + 1 :]
    folder, out = map(os.path.abspath, args[:2])
    os.makedirs(out, exist_ok=True)
    for table, build in ((HEADS, head), (OUTFITS, outfit)):
        for name, figure in table.items():
            if not args[2:] or name in args[2:]:
                build(folder, out, name, figure)


if __name__ == "__main__":
    main()
