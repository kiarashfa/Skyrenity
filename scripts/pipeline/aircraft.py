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
    "gearRight", "wheelRight", "cabinSkin",
]  # fmt: skip
P = {name: k for k, name in enumerate(PARTS)}
# What a surface is: how it is colored and lit.
PLAIN, SIDE, TOP, CABIN_KIND, RED, GREEN, WHITE, BEACON = range(8)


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
        place, normal, uv = corners(groups[name], 0.35 if name in CABIN else 1)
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
        if name in CABIN:
            tint[..., :3] *= sample(ao[..., None], inner)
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
                if name != "Carlingue" and max(size) > 0.5 and metal[own].mean() < 0.3 and share[own].mean() < 1:
                    # Outer shells are painted all over, whatever dirt the old picture shows.
                    near = off[own].copy()
                    painted[own] |= np.median(near) < 0.13
                flat = name == "Ailes" or q in (P["tailplane"], P["tab"])
                kind[own] = np.where(painted[own], TOP if flat else SIDE, PLAIN)
                if q in (P["blades"], P["spinner"]):
                    kind[own] = PLAIN
                if name == "Ailes" and max(size) < 0.03 and abs(x) > 5.3:
                    kind[own] = RED if x < 0 else GREEN
                if name == "Part_01" and y > 1.1 and max(size) < 0.06:
                    kind[own] = WHITE if q == P["rudder"] else BEACON
        for key, v in zip(store, (place, normal, uv, tint, part, kind, np.full(n, SHEETS.get(name, 3)), metal)):
            store[key].append(v)
        print("GROUP", name, n)
    place, normal, uv, tint, part, kind, sheet, metal = (np.concatenate(v) for v in store.values())
    hinge = hinges(place, part)
    level_tail(place, normal, part, hinge)

    # Moving parts uncover what lies behind them, so they hide nothing and are kept whole.
    still = part == 0
    keep = seen(place, normal, still, still)
    print("SEEN", {int(s): (int(keep[sheet == s].sum()), int((sheet == s).sum())) for s in np.unique(sheet)})
    place, normal, uv, tint, part, kind, sheet, metal = (
        v[keep] for v in (place, normal, uv, tint, part, kind, sheet, metal)
    )
    # The blades are a little short in the source; the handbook gives 76 inches across.
    blades = part == P["blades"]
    reach = np.abs(place[blades][..., 0]).max()
    place[blades, :, 0] *= 0.9652 / reach
    painted = np.isin(kind, (SIDE, TOP))
    metal[painted] = 0
    metal = (metal * 4).round() / 4
    tint = even(place, normal, tint, painted)
    # The skin around the cabin can be left out when the pilot looks from inside.
    around = (part == 0) & (sheet == 0) & (place[..., 2].min(1) > np.where(np.abs(place[..., 0]).max(1) > 0.5, 1.45, 1.75))
    around &= place[..., 2].max(1) < 5.0
    # The top of the cowling in front of the windshield stays.
    around &= (place[..., 2].min(1) > 2.0) | (normal[..., 1].mean(1) < 0.35) | (np.abs(place[..., 0]).max(1) > 0.5)
    part = np.where(around & (place[..., 1].max(1) < 0.75), P["cabinSkin"], part)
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
