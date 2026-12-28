"""
Finishes the models of boats.py and cars.py: direction of each surface, how much of the sky it sees, and
one file for all of them.

<name>.mesh: for all kinds together first the corners, one kind of value after the other: place in meters
             (ahead, up, right; 3 numbers of 4 bytes), color (4 bytes; the last one tells what the shader
             draws there), direction of the surface and how open the sky is above it (4 bytes, 127 is
             one), then the triangles (4 bytes for each corner).
"""

import json

import numpy as np
from numba import njit, prange


@njit(parallel=True, cache=False)
def open_share(spots, normals, corners, reach, rays):
    """Share of the sky over each spot that is not hidden by a triangle within `reach`."""
    out = np.zeros(len(spots))
    a, e1, e2 = corners[:, 0], corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]
    middle = (corners[:, 0] + corners[:, 1] + corners[:, 2]) / 3
    size = np.zeros(len(corners))
    for t in range(len(corners)):
        for k in range(3):
            size[t] = max(size[t], np.sqrt(((corners[t, k] - middle[t]) ** 2).sum()))
    for i in prange(len(spots)):
        o, n = spots[i], normals[i]
        near = np.empty(len(corners), np.int64)
        count = 0
        for t in range(len(corners)):
            d = middle[t] - o
            if np.sqrt((d**2).sum()) > reach + size[t]:
                continue
            for k in range(3):
                c = corners[t, k]
                if (c[0] - o[0]) * n[0] + (c[1] - o[1]) * n[1] + (c[2] - o[2]) * n[2] > 0.01:
                    near[count] = t
                    count += 1
                    break
        s, u = np.zeros(3), np.zeros(3)
        if abs(n[2]) < 0.9:
            s[0], s[1] = n[1], -n[0]
        else:
            s[1], s[2] = n[2], -n[1]
        s /= np.sqrt((s**2).sum())
        u[0], u[1], u[2] = n[1] * s[2] - n[2] * s[1], n[2] * s[0] - n[0] * s[2], n[0] * s[1] - n[1] * s[0]
        free = 0.0
        for q in range(len(rays)):
            d = rays[q, 0] * s + rays[q, 1] * u + rays[q, 2] * n
            hit = 0.0
            for c in range(count):
                t = near[c]
                px, py, pz = d[1] * e2[t, 2] - d[2] * e2[t, 1], d[2] * e2[t, 0] - d[0] * e2[t, 2], d[0] * e2[t, 1] - d[1] * e2[t, 0]
                det = e1[t, 0] * px + e1[t, 1] * py + e1[t, 2] * pz
                if abs(det) < 1e-9:
                    continue
                tx, ty, tz = o[0] - a[t, 0], o[1] - a[t, 1], o[2] - a[t, 2]
                x = (tx * px + ty * py + tz * pz) / det
                if x < 0 or x > 1:
                    continue
                qx, qy, qz = ty * e1[t, 2] - tz * e1[t, 1], tz * e1[t, 0] - tx * e1[t, 2], tx * e1[t, 1] - ty * e1[t, 0]
                y = (d[0] * qx + d[1] * qy + d[2] * qz) / det
                if y < 0 or x + y > 1:
                    continue
                far = (e2[t, 0] * qx + e2[t, 1] * qy + e2[t, 2] * qz) / det
                if 0 < far < reach:
                    hit = max(hit, 1 - far / reach)
                    if hit > 0.95:
                        break
            free += 1 - hit
        out[i] = free / len(rays)
    return out


def finish(m, long, airy=(), ground=False):
    """
    Corners with their own normal and how open the sky is there. Corners on a round surface share one.
    `airy` are kinds of surfaces that hide nothing; `ground` puts a floor below the model.
    """
    q, faces, colors = np.array(m.points, float), np.array(m.faces), np.array(m.colors, np.uint8)
    corners = q[faces]
    flat = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    area = np.linalg.norm(flat, axis=1)
    keep = area > 1e-7
    faces, corners, flat = faces[keep], corners[keep], flat[keep] / area[keep, None]
    area = area[keep]
    place = np.unique(np.round(q, 3), axis=0, return_inverse=True)[1].ravel()
    those = place[faces].ravel()
    owner = np.repeat(np.arange(len(faces)), 3)
    order = np.argsort(those, kind="stable")
    normal = np.zeros((len(those), 3))
    cuts = np.flatnonzero(np.diff(those[order])) + 1
    for group in np.split(order, cuts):
        n = flat[owner[group]]
        close = (n @ n.T > 0.77) * area[owner[group]]
        normal[group] = close @ n
    normal /= np.linalg.norm(normal, axis=1)[:, None]
    # One corner for all faces that agree in everything.
    key = np.concatenate([faces.reshape(-1, 1), np.round(normal * 50).astype(int)], 1)
    _, first, back = np.unique(key, axis=0, return_index=True, return_inverse=True)
    back = back.ravel()
    middle = corners.mean(1)[owner]
    pulled = np.zeros((len(first), 3))
    np.add.at(pulled, back, middle)
    pulled /= np.bincount(back)[:, None]
    spot, n = q[faces.ravel()[first]], normal[first]
    away_ = pulled - spot
    way = np.linalg.norm(away_, axis=1)[:, None]
    small = 0.0025 * long**0.8
    inside = spot + away_ / np.maximum(way, 1e-6) * np.minimum(way * 0.3, 4 * small)
    u, v = (np.arange(40) + 0.5) / 40, np.arange(40) * 0.618034 % 1
    rays = np.stack([np.sqrt(u) * np.cos(2 * np.pi * v), np.sqrt(u) * np.sin(2 * np.pi * v), np.sqrt(1 - u)], 1)
    solid = corners[~np.isin(colors[faces[:, 0], 3], airy)]
    if ground:
        a = long * 1.5
        solid = np.concatenate([solid, np.array([[(-a, -a, 0), (a, -a, 0), (a, a, 0)], [(-a, -a, 0), (a, a, 0), (-a, a, 0)]], float)])
    reach = 0.09 * long + 0.8
    share = np.maximum(*(open_share(inside + s * n * small, s * n, solid, reach, rays) for s in (1.0, -1.0)))
    picked = faces.ravel()[first]
    return q[picked], colors[picked], n, share, back.reshape(-1, 3)


def pack(out, file, parts, more):
    """Writes the models and index.json with the name of each, its triangles, and what `more` says of it."""
    places, colors, normals, faces, kinds, corners, count = [], [], [], [], [], 0, 0
    for (name, (q, color, n, share, f)), extra in zip(parts, more):
        places.append(np.stack([q[:, 0], q[:, 2], -q[:, 1]], 1))
        colors.append(color)
        normals.append(np.round(np.stack([n[:, 0], n[:, 2], -n[:, 1], share], 1) * 127).astype(np.int8))
        faces.append(f + corners)
        kinds.append({"name": name, "from": count, "triangles": len(f), **extra})
        corners, count = corners + len(q), count + len(f)
        print(name, len(f), "triangles", len(q), "corners, open", round(float(share.mean()), 2), flush=True)
    data = b"".join((np.concatenate(places).astype("<f4").tobytes(), np.concatenate(colors).tobytes(), np.concatenate(normals).tobytes(), np.concatenate(faces).astype("<u4").tobytes()))
    (out / file).write_bytes(data)
    (out / "index.json").write_text(json.dumps({"corners": corners, "kinds": kinds}), "utf-8")
    print(f"{file} {len(data) / 1e6:.2f} MB")
