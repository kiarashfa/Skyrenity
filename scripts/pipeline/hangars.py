"""Hangars with their doors, and fuel points of small airfields:
    python hangars.py --pack <built>/bay --raw <raw>/bay --out src/data/airfields/bay.json [--only KSQL,KHAF]

Outlines are those of the city, so that the site can take its plain buildings away; which of them are hangars, and
the pavement before them, is from OpenStreetMap (ODbL). A wall gets doors where aircraft can roll up to it. The files
belong to the site, not to the region: how a hangar looks is a matter of taste.
"""
import argparse, json, math, struct
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from scipy import ndimage

import airfield
from terminals import area, simple

STEP = airfield.STEP
# The largest halls are landmarks of their own, square meters.
MOST, LEAST = 14000, 35
# Width of the place for one small aircraft, m.
UNIT = 12.4
# Where fuel is sold, if the map or a look at the airfield tells it: x, y, direction of the island (degrees).
FUEL = {}
NO_FUEL = ("KSFO", "KOAK", "KSJC", "KNUQ")


def turned_box(p):
    """The smallest rectangle around a ring: middle, direction of its long side, half length, half width."""
    best = None
    for a, b in zip(p, np.roll(p, -1, 0)):
        d = b - a
        n = np.hypot(*d)
        if n < 1:
            continue
        u = d / n
        v = np.array([-u[1], u[0]])
        s, t = p @ u, p @ v
        size = np.ptp(s) * np.ptp(t)
        if best is None or size < best[0] - 0.01:
            best = size, u, v, s, t
    size, u, v, s, t = best
    middle = u * (s.min() + s.max()) / 2 + v * (t.min() + t.max()) / 2
    l, w = np.ptp(s) / 2, np.ptp(t) / 2
    return (middle, u, l, w, size) if l >= w else (middle, v, w, l, size)


def main_one(job):
    entry, pack, raw = job
    airfield.begin(pack, raw)
    _, _, ground, lists, _ = airfield.state
    f = airfield.Field(entry, pack, raw, ground, lists)
    paved = f.apron | f.rolled
    marked = []
    for tags, p in f.map:
        if len(p) > 3 and (tags.get("aeroway") == "hangar" or tags.get("building") == "hangar"):
            marked.append(p[:-1] if np.allclose(p[0], p[-1], atol=0.05) else p)
    zone = f.blank()
    for p in marked:
        f.fill(zone, p)
    zone = np.asarray(zone)
    halls, used = [], np.zeros_like(zone)
    houses = sorted(((abs(area(q[0])), k) for k, q in enumerate(f.houses)), reverse=True)
    hidden = []
    for size, k in houses:
        pts, foot, high, _ = f.houses[k]
        c = pts.mean(0)
        if not (f.low < c).all() or size < LEAST or size > MOST:
            continue
        im = f.blank()
        f.fill(im, pts)
        (i0, j0), (i1, j1) = (np.clip(((v - f.low) / STEP).astype(int) + k_, 0, (f.w, f.h)) for v, k_ in ((pts.min(0), 0), (pts.max(0), 2)))
        own = np.asarray(im)[j0:j1, i0:i1]
        if not own.sum() or zone[j0:j1, i0:i1][own].mean() < 0.55:
            continue
        # Some are there twice.
        if used[j0:j1, i0:i1][own].mean() > 0.4:
            hidden.append(c)
            continue
        used[j0:j1, i0:i1] |= own
        hidden.append(c)
        ring = simple(pts, 0.35)
        ring = ring if area(ring) > 0 else ring[::-1]
        middle, u, l, w, box = turned_box(ring)
        halls.append({"ring": ring, "foot": foot, "high": high, "size": size, "whole": size / box, "middle": middle, "u": u, "l": l, "w": w})

    def rolls(p, out):
        """Whether an aircraft can stand before a place on a wall."""
        good = 0
        for far in (3, 7, 11):
            x, y = p + out * far
            good += f.look(paved, x, y) and not f.look(f.built, x, y, True)
        return good >= 2

    out = []
    for h in sorted(halls, key=lambda h: (round(h["middle"][0] / 40), h["middle"][1])):
        ring, high = h["ring"], h["high"]
        eave = high - (min(h["w"] * 0.16, 1.9) if h["whole"] > 0.93 else 0.3)
        # Rows are long and low, or have many corners; others are halls.
        row = high < 9 and (h["l"] / h["w"] > 2.1 and h["w"] < 13.5 or (h["whole"] < 0.8 and h["size"] > 500))
        single = h["size"] < 190
        im = f.blank()
        f.fill(im, ring)
        own_ = np.asarray(im)
        walls = []
        for k, a in enumerate(ring):
            b = ring[(k + 1) % len(ring)]
            n = float(np.hypot(*(b - a)))
            if n < 7:
                continue
            along = (b - a) / n
            side = np.array([along[1], -along[0]])
            s = np.arange(0.5, n, 1.0)
            free = np.array([rolls(a + along * v, side) for v in s])
            walls.append((k, n, a, along, side, free))
        doors = []

        def door(k, a, along, side, s0, s1, tall, kind):
            z = f.height([a + along * v + side * 0.8 for v in (s0, (s0 + s1) / 2, s1)])
            front = float(z.max())
            # The floor behind it rises as far as the ground does, so that no grass comes through.
            rear = front
            deep = 11 if not kind else 42
            for d in range(4, deep + 1, 2):
                q = [a + along * v - side * d for v in np.linspace(s0, s1, 5)]
                q = [p for p in q if f.look(own_, *p)]
                if q:
                    rear = max(rear, front + (float(f.height(q).max()) + 0.04 - front) / d * deep)
            doors.append([k, round(s0 * 10), round(s1 * 10), round(front * 100), round(tall * 10), kind, round((rear - front) / deep * 1e4)])

        if single:
            # Where the map has no pavement the door looks at the closest way, as long as nothing stands before it.
            def worth(q):
                k, n, a, along, side, free = q
                p = a + along * n / 2 + side * 6
                way = min(np.hypot(*(l - p).T).min() for l, _, _ in f.lines)
                return free.mean() * 60 + min(n, 13) * 3 - way - (99 if f.look(f.built, *p, True) else 0)

            best = max((q for q in walls if q[1] > 8), key=worth, default=None)
            if best is not None and worth(best) > -60:
                k, n, a, along, side, _ = best
                door(k, a, along, side, max(0.35, n / 2 - 6), min(n - 0.35, n / 2 + 6), min(eave - 0.5, 3.4), 0)
        elif row:
            for k, n, a, along, side, free in walls:
                if n < 10 or (h["whole"] > 0.8 and abs(float(along @ h["u"])) < 0.7):
                    continue
                many = max(1, round(n / UNIT))
                wide = n / many
                if wide < 10:
                    continue
                for i in range(many):
                    part = free[int(i * wide) : int((i + 1) * wide)]
                    if len(part) and part.mean() > 0.6:
                        door(k, a, along, side, i * wide + 0.45, (i + 1) * wide - 0.45, min(eave - 0.45, 3.5), 0)
        else:
            # The best walls: the one toward the pavement, and the opposite one of deep halls.
            ranked = sorted(walls, key=lambda q: -(q[5].mean() * (1 + min(q[1], 40) / 80)))
            for k, n, a, along, side, free in ranked[: 2 if h["size"] > 2600 else 1]:
                if free.mean() < 0.5 or n < 9:
                    continue
                tall = min(eave - 0.9, 4.6 + min(n, 45) * 0.09)
                many = max(1, round(n / 34))
                wide = n / many
                for i in range(many):
                    gap = max(1.2, wide * 0.11)
                    if free[int(i * wide) : int((i + 1) * wide)].mean() > 0.6:
                        door(k, a, along, side, i * wide + gap, (i + 1) * wide - gap, tall, 1)
        z = f.height(ring)
        gable = [round(float(v) * 10) for v in (*h["middle"], h["l"], h["w"])] + [round(math.degrees(math.atan2(h["u"][1], h["u"][0])) * 10)] if h["whole"] > 0.93 else []
        out.append({"ring": [round(float(v) * 10) for q in ring for v in q], "foot": round(float(min(z.min(), h["foot"])) - 0.6, 1), "floor": round(float(np.median(z)), 1), "top": round(h["foot"] + high, 1), "gable": gable, "kind": 0 if single else 1 if row else 2, "doors": doors})

    # A place for the fuel point: on the apron, out of the way, close to buildings and to a way for aircraft.
    fuel = []
    ident = f.ident
    if ident not in NO_FUEL:
        for tags, p in f.map:
            if tags.get("aeroway") == "fuel":
                fuel = [*p.mean(0), 0.0]
                for q in f.houses:
                    if abs(area(q[0])) < 120 and np.hypot(*(q[0].mean(0) - fuel[:2])) < 25:
                        hidden.append(q[0].mean(0))
        d = (pack / "airports" / entry["things"]).read_bytes()
        n = struct.unpack_from("<I", d, 4)[0]
        head = json.loads(d[8 : 8 + n])
        a_ = math.radians(f.head["headingDeg"])
        busy = np.ones_like(paved)
        for kind, e, _, s, *_ in head["aircraft"]:
            x, y = e * math.sin(a_) - s * math.cos(a_), -e * math.cos(a_) - s * math.sin(a_)
            i, j = ((np.array([x, y]) - f.low) / STEP).astype(int)
            if 0 <= i < f.w and 0 <= j < f.h:
                busy[j, i] = False
        far = ndimage.distance_transform_edt(busy) * STEP
        built = ndimage.distance_transform_edt(~f.built) * STEP
        lanes = f.blank()
        for pts, _, kind in f.lines:
            f.stroke(lanes, pts, 1)
        lane = ndimage.distance_transform_edt(~np.asarray(lanes)) * STEP
        edge = ndimage.distance_transform_edt(f.apron) * STEP
        if not fuel or ident in FUEL:
            good = (far > 15) & (built > 9) & (built < 60) & (lane > 14) & (lane < 45) & (edge > 6)
            score = np.where(good, -np.abs(built - 14) * 0.6 - np.abs(lane - 18) - np.abs(edge - 8) * 0.5, -1e9)
            j, i = np.unravel_index(int(np.argmax(score)), score.shape)
            if score[j, i] > -1e8:
                fuel = [f.low[0] + (i + 0.5) * STEP, f.low[1] + (j + 0.5) * STEP, 0.0]
        if ident in FUEL:
            fuel = list(FUEL[ident])
        if fuel:
            # The island runs along the nearest way.
            x, y = fuel[:2]
            near = min(((np.hypot(*(p - (x, y)).T).min(), p) for p, _, _ in f.lines), key=lambda q: q[0])[1]
            k = int(np.argmin(np.hypot(*(near - (x, y)).T)))
            k = min(k, len(near) - 2)
            way = near[k + 1] - near[k]
            turn = math.degrees(math.atan2(way[1], way[0]))
            # Its front looks at the way.
            left = way[0] * (near[k][1] - y) - way[1] * (near[k][0] - x)
            turn = turn if left > 0 else turn + 180
            i, j = ((np.array([x, y]) - f.low) / STEP).astype(int)
            note = [round(float(v[j, i]), 1) for v in (far, built, lane, edge)]
            fuel = [round(x * 10), round(y * 10), round(turn % 360 * 10), round(float(f.height([(x, y)])[0]) * 100)]
            print(ident, "fuel", *f.frame.back(np.array([x]), np.array([y])), "aircraft, buildings, way, edge:", note)
    lat, lon = f.frame.back(np.array([c[0] for c in hidden]), np.array([c[1] for c in hidden])) if hidden else ([], [])
    kinds = [sum(h["kind"] == k for h in out) for k in range(3)]
    print(ident, len(marked), "marked,", len(out), "halls: single, row, large", kinds, "with doors", sum(bool(h["doors"]) for h in out), "doors", sum(len(h["doors"]) for h in out), "buildings away", len(hidden), flush=True)
    return {"ident": ident, "at": [f.head["lat"], f.head["lon"], f.head["headingDeg"]], "away": [round(float(v), 7) for q in zip(lat, lon) for v in q], "halls": out, "fuel": fuel}


def main():
    p = argparse.ArgumentParser()
    for name in ("pack", "raw", "out"):
        p.add_argument(f"--{name}", required=True)
    p.add_argument("--only")
    a = p.parse_args()
    pack, raw, out = Path(a.pack), Path(a.raw), Path(a.out)
    entries = json.loads((pack / "airports/index.json").read_text("utf-8"))
    wanted = [e for e in entries if not a.only or e["ident"] in a.only.split(",")]
    old = {v["ident"]: v for v in json.loads(out.read_text("utf-8"))} if out.exists() else {}
    with ProcessPoolExecutor(min(3, len(wanted)), max_tasks_per_child=1) as pool:
        for v in pool.map(main_one, [(e, pack, raw) for e in wanted]):
            old[v["ident"]] = v
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("[\n" + ",\n".join(json.dumps(old[e["ident"]], separators=(",", ":")) for e in entries if e["ident"] in old) + "\n]\n", "utf-8", newline="\n")


if __name__ == "__main__":
    main()
