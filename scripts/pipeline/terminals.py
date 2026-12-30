"""Outlines, heights and styles of airport terminals, for their fronts:
    python terminals.py --pack <built>/bay --raw <raw>/bay --out src/data/terminals/bay.json

Outlines from OpenStreetMap (ODbL). Where the city has a building at that place, its outline is taken, a little larger,
so that the front encloses it. The files belong to the site, not to the region: styles are a matter of taste.
"""
import argparse, json, math
from pathlib import Path

import numpy as np

import airfield

# Style and the color of its band, by airport and name. What is not named here gets one in turn.
STYLES = {
    "KSFO": {
        "International Boarding Area A": ("glass", 0), "International Boarding Area G": ("glass", 0),
        "Harvey Milk Terminal 1": ("panels", 1), "Boarding Area C": ("panels", 1),
        "Terminal 2": ("glass", 2), "Terminal 3": ("fins", 0),
    },
    "KOAK": {"Terminal 1": ("fins", 1), "Terminal 2": ("panels", 0)},
    "KSJC": {"Terminal A": ("fins", 2), "Terminal B": ("glass", 1), "International Terminal": ("panels", 2)},
}
# What stands in large letters above the gates.
TITLES = {"KSFO": "SAN FRANCISCO INTERNATIONAL", "KOAK": "OAKLAND INTERNATIONAL", "KSJC": "SAN JOSE INTERNATIONAL"}
LEAST = 2000  # square meters


def area(p):
    x, y = p.T
    return 0.5 * float(np.dot(x, np.roll(y, -1)) - np.dot(np.roll(x, -1), y))


def simple(p, off):
    """Leaves out points that lie closer than `off` to the line between their neighbors."""
    def part(a, b):
        if b <= a + 1:
            return []
        d = p[b] - p[a]
        n = np.hypot(*d)
        q = p[a + 1 : b] - p[a]
        far = np.abs(q[:, 0] * d[1] - q[:, 1] * d[0]) / n if n > 0.01 else np.hypot(*q.T)
        k = int(np.argmax(far))
        return part(a, a + 1 + k) + [a + 1 + k] + part(a + 1 + k, b) if far[k] > off else []

    half = int(np.argmax(np.hypot(*(p - p[0]).T)))
    p = np.vstack([p, p[:1]])
    keep = [0, *part(0, half), half, *part(half, len(p) - 1)]
    return p[keep]


def simple_line(p):
    """A line without its smallest bends."""
    keep = [p[0]]
    for q in p[1:-1]:
        if np.hypot(*(q - keep[-1])) > 2 and np.hypot(*(q - p[-1])) > 2:
            keep.append(q)
    return np.array([*keep, p[-1]])


def wider(p, by):
    """Moves every wall of a ring that runs to the left outward."""
    out = []
    for k in range(len(p)):
        a, b, c = p[k - 1], p[k], p[(k + 1) % len(p)]
        u, v = (b - a) / np.hypot(*(b - a)), (c - b) / np.hypot(*(c - b))
        m, n = np.array([u[1], -u[0]]), np.array([v[1], -v[0]])
        s = m + n
        # Very sharp corners would run away.
        out.append(b + s / max(np.dot(s, s) / 2, 0.35) * by)
    return np.array(out)


def main():
    p = argparse.ArgumentParser()
    for name in ("pack", "raw", "out"):
        p.add_argument(f"--{name}", required=True)
    p.add_argument("--around", help="also writes the outlines of all buildings close to gates, for yards.ts")
    a = p.parse_args()
    pack, raw = Path(a.pack), Path(a.raw)
    airfield.begin(pack, raw)
    _, _, ground, lists, _ = airfield.state
    fields, around = [], {}
    for e in json.loads((pack / "airports/index.json").read_text("utf-8")):
        ident = e["ident"]
        if ident not in STYLES:
            continue
        f = airfield.Field(e, pack, raw, ground, lists)
        halls = []
        for t in json.loads((raw / "airports" / f"{ident}.json").read_text("utf-8"))["elements"]:
            tags = t.get("tags", {})
            if tags.get("aeroway") != "terminal" or "Main Hall" in tags.get("name", ""):
                continue
            for g in [t["geometry"]] if "geometry" in t else [m["geometry"] for m in t["members"] if m["role"] == "outer"]:
                ring = f.frame.to([v["lat"] for v in g], [v["lon"] for v in g])
                ring = ring[:-1] if np.allclose(ring[0], ring[-1], atol=0.05) else ring
                if len(ring) < 4 or abs(area(ring)) < LEAST:
                    continue
                im = f.blank()
                f.fill(im, ring)
                own = np.asarray(im)
                tops, whole = [], None
                for pts, foot, high, _ in f.houses:
                    if (pts.max(0) < ring.min(0)).any() or (pts.min(0) > ring.max(0)).any():
                        continue
                    b = f.blank()
                    f.fill(b, pts)
                    b = np.asarray(b)
                    shared = (b & own).sum()
                    if shared > 0.5 * own.sum():
                        whole = pts, foot + high
                    if shared > 0.15 * own.sum():
                        tops.append(foot + high)
                halls.append((tags.get("name", ""), ring, whole, max(tops, default=None), float(tags.get("height", 0)), abs(area(ring))))
        # A pier that is mapped twice counts once: the smaller outline that lies within a larger one goes.
        out = []
        for name, ring, whole, top, tall, size in halls:
            middle = ring.mean(0)
            if any(o is not ring and s > size * 0.8 and s != size and np.hypot(*(o.mean(0) - middle)) < 25 for _, o, _, _, _, s in halls if o is not ring):
                continue
            p_ = simple(whole[0] if whole else ring, 0.45)
            p_ = p_ if area(p_) > 0 else p_[::-1]
            p_ = simple(wider(p_, 0.8), 0.15)
            z = f.height(p_)
            floor = float(np.median(z))
            top = max(top + 1.2 if top else 0, floor + (tall or 11) * (0 if top else 1), floor + 11.2)
            style, band = STYLES[ident].get(name, ("panels", 0))
            out.append({"name": name, "style": style, "band": band, "floor": round(floor, 1), "foot": round(float(z.min()) - 1, 1), "top": round(top, 1), "ring": [round(float(v) * 10) for q in p_ for v in q]})
            print(ident, name, style, len(p_), "corners", round(area(p_)), "m2, floor", round(floor, 1), "top", round(top, 1), "from the city" if whole else "from the map")
        # Jet bridges from the wall outward: height of the ground, then their points.
        bridges = []
        walls = np.concatenate([np.array(h["ring"]).reshape(-1, 2) / 10 for h in out])
        for tags, q in f.map:
            if tags.get("aeroway") != "jet_bridge" or len(q) < 2:
                continue
            near = [np.hypot(*(walls - e).T).min() for e in (q[0], q[-1])]
            q = simple_line(q[::-1] if near[0] > near[1] else q)
            z = float(f.height(q[-1:])[0])
            bridges.append([round(z * 10), *(round(float(v) * 10) for e in q for v in e)])
        print(ident, len(bridges), "bridges")
        stops = np.array([q[-1] for tags, q in f.map if tags.get("aeroway") == "parking_position"])
        around[ident] = [[round(float(v) * 10) for q in pts for v in q] for pts, *_ in f.houses if np.hypot(*(stops[:, None] - pts[None]).transpose(2, 0, 1)).min() < 90]
        fields.append({"ident": ident, "title": TITLES[ident], "at": [f.head["lat"], f.head["lon"], f.head["headingDeg"]], "halls": out, "bridges": bridges})
    Path(a.out).write_text("[\n" + ",\n".join(json.dumps(v, separators=(",", ":")) for v in fields) + "\n]\n", "utf-8", newline="\n")
    if a.around:
        Path(a.around).write_text(json.dumps(around), "utf-8")


if __name__ == "__main__":
    main()
