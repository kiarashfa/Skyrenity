"""Web map tile arithmetic shared by the pipeline scripts."""

import math
import os

HALF = 20037508.342789244


def workers(most):
    """Number of processes to start. PIPELINE_WORKERS keeps it small on computers with little free memory."""
    # Each process does one thing at a time: without this the math library sets memory aside for all cores in each.
    for name in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ.setdefault(name, "1")
    return max(1, min(most, int(os.environ.get("PIPELINE_WORKERS", most))))


def tile_of(lon, lat, z):
    """Tile that contains a point given in degrees."""
    n = 2**z
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return int(x), int(y)


def tile_size(z):
    """Edge length of a tile in map meters."""
    return 2 * HALF / 2**z


def bounds(z, x, y):
    """West, south, east, north in map meters."""
    s = tile_size(z)
    return -HALF + x * s, HALF - (y + 1) * s, -HALF + (x + 1) * s, HALF - y * s


def lonlat(mx, my):
    """Degrees of a point in map meters."""
    return mx / HALF * 180, math.degrees(math.atan(math.sinh(my / HALF * math.pi)))


def required_tiles(areas, root_zoom):
    """
    All tiles a pack needs. A tile is only ever replaced by all four of its children, so every
    tile brings its three siblings and all of its ancestors.
    """
    out = set()
    for a in areas:
        z = a["zoom"]
        x0, y0 = tile_of(a["west"], a["north"], z)
        x1, y1 = tile_of(a["east"], a["south"], z)
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                out.add((z, x, y))
    todo = list(out)
    while todo:
        z, x, y = todo.pop()
        if z <= root_zoom:
            continue
        px, py = x // 2, y // 2
        for t in [(z - 1, px, py)] + [(z, 2 * px + i, 2 * py + j) for i in (0, 1) for j in (0, 1)]:
            if t not in out:
                out.add(t)
                todo.append(t)
    return out


def leaves(tiles):
    """Tiles without children. Coarser tiles are built from these, so that levels agree."""
    return {t for t in tiles if (t[0] + 1, 2 * t[1], 2 * t[2]) not in tiles}


def region_areas(region):
    """The areas a region lists, plus the detailed squares around the runways of its airports."""
    out = list(region["areas"])
    for ring in region.get("airportAreas", []):
        for airport in region.get("airports", []):
            ends = [e for r in airport["runways"] for e in r["ends"]]
            lats, lons = [e["lat"] for e in ends], [e["lon"] for e in ends]
            up = ring["marginKm"] / 111.1
            side = up / math.cos(math.radians(lats[0]))
            out.append(
                {
                    "zoom": ring["zoom"],
                    "west": min(lons) - side,
                    "south": min(lats) - up,
                    "east": max(lons) + side,
                    "north": max(lats) + up,
                }
            )
    return out


def detailed_box(region, zoom=13):
    """West, south, east, north in degrees of everything listed at this zoom or finer."""
    a = [v for v in region_areas(region) if v["zoom"] >= zoom]
    return min(v["west"] for v in a), min(v["south"] for v in a), max(v["east"] for v in a), max(v["north"] for v in a)
