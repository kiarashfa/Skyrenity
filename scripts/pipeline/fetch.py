"""
Downloads what a region needs into a raw folder, one layer or all of them.

    python fetch.py --region bay.json --raw <folder> --layer pictures

    heights     ground heights
    rough       ground heights from 10 m files, only where the exact ones are missing so far
    pictures    aerial pictures
    infrared    near infrared of the same flights, which tells plants from everything else
    cover       kinds of land cover
    seafloor    depth of the sea
    airports    outlines of taxiways and aprons
    buildings   outlines and heights of buildings and their parts
    ways        roads, rails, bridges, piers and power lines
    trees       heights of trees

Files that are already there are kept, so an interrupted run continues where it stopped.
"""

import argparse
import concurrent.futures as cf
import io
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageFile
from scipy import ndimage

import shapes
from remote import Remote, read_window
from tilemath import HALF, bounds, detailed_box, leaves, lonlat, region_areas, required_tiles, tile_size

AGENT = {"User-Agent": "Mozilla/5.0 (compatible; data-fetch)"}
HEIGHTS = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
ROUGH = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current/{0}/USGS_13_{0}.tif"
PICTURES = "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile"
CATALOG = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
# Public servers for OpenStreetMap shapes, tried in this order.
SHAPES = ("https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter")
SEA_FLOOR = "https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_all/ImageServer/exportImage"
DETAIL = "https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad"

ROOT_ZOOM = 7
# Land cover has 10 m cells, so finer tiles share the cover of their ancestor at this level.
COVER_ZOOM = 13
# Infrared only decides between materials, and the sea floor only colors the water.
INFRARED_ZOOM = 14
SEA_FLOOR_ZOOM = 13
# The National Map serves 256 pixel tiles up to this zoom; finer pictures come from the detail source.
PICTURE_ZOOM_LIMIT = 16
# Heights are asked for in blocks: one request per block tile, sampled for the finest level inside.
CELLS = 128


def read_heights(data):
    """Blocks of open sea arrive a few hundred bytes short at the end; those samples are sea too."""
    try:
        return np.asarray(Image.open(io.BytesIO(data)), dtype=np.float32).copy()
    except OSError as e:
        short = re.search(r"\((\d+) bytes not processed\)", str(e))
        if not short or int(short[1]) > 1024:
            raise
        ImageFile.LOAD_TRUNCATED_IMAGES = True
        try:
            return np.asarray(Image.open(io.BytesIO(data)), dtype=np.float32).copy()
        finally:
            ImageFile.LOAD_TRUNCATED_IMAGES = False


def get(url, tries=5, timeout=40):
    for i in range(tries):
        try:
            with urllib.request.urlopen(
                urllib.request.Request(url, headers=AGENT), timeout=timeout
            ) as r:
                return r.read()
        except Exception as e:
            if i == tries - 1 or getattr(e, "code", 0) == 404:
                raise
            time.sleep(1.5 * (i + 1))


def height_blocks(tiles):
    """Groups tiles into requests of at most 2048 cells: (block zoom, x, y, sample zoom)."""
    out = set()
    for z in sorted({t[0] for t in tiles}):
        up = min(4, z - ROOT_ZOOM)
        for tz, x, y in tiles:
            if tz == z:
                out.add((z - up, x >> up, y >> up, z))
    return sorted(out)


def ask_heights(west, north, step, wide, high, tries=2):
    """A grid of heights. The server gives up on large requests when it is busy: those go in quarters."""
    query = urllib.parse.urlencode(
        {
            "bbox": f"{west},{north - high * step},{west + wide * step},{north}",
            "bboxSR": 3857,
            "imageSR": 3857,
            "size": f"{wide},{high}",
            "format": "tiff",
            "pixelType": "F32",
            "interpolation": "RSP_BilinearInterpolation",
            "f": "image",
        }
    )
    try:
        data = get(f"{HEIGHTS}?{query}", tries=5 if wide < 600 else tries, timeout=90)
        a = read_heights(data)
        assert a.shape == (high, wide), a.shape
        return a, len(data)
    except OSError:
        if wide < 600:
            raise
    x, y, size = wide // 2, high // 2, 0
    out = np.zeros((high, wide), np.float32)
    for left, w in ((0, x), (x, wide - x)):
        for top, h in ((0, y), (y, high - y)):
            out[top : top + h, left : left + w], n = ask_heights(west + left * step, north - top * step, step, w, h)
            size += n
    return out, size


def fetch_heights(block, raw):
    bz, bx, by, z = block
    file = raw / "heights" / f"{z}_{bz}_{bx}_{by}.npy"
    if file.exists():
        return 0
    n = CELLS << (z - bz)
    step = tile_size(z) / CELLS
    west, _, _, north = bounds(bz, bx, by)
    # Samples sit on tile corners, plus one more on every side for slopes at the edge.
    a, size = ask_heights(west - 1.5 * step, north + 1.5 * step, step, n + 3, n + 3)
    a[~np.isfinite(a) | (a < -500) | (a > 9000)] = 0
    np.save(file, a)
    return size


def fetch_rough(block, raw):
    """The samples of a height block from the USGS files of one degree each, for when the server is busy."""
    import tifffile

    bz, bx, by, z = block
    name = f"{z}_{bz}_{bx}_{by}"
    file = raw / "heights" / f"{name}.rough.npy"
    if file.exists() or (raw / "heights" / f"{name}.npy").exists():
        return 0
    n, step = (CELLS << (z - bz)) + 3, tile_size(z) / CELLS
    west, _, _, north = bounds(bz, bx, by)
    lon = (west + (np.arange(n) - 1) * step) / HALF * 180
    lat = np.degrees(np.arctan(np.sinh((north - (np.arange(n) - 1) * step) / HALF * np.pi)))
    out, size = np.zeros((n, n), np.float32), 0
    for top in range(int(np.ceil(lat[-1])), int(np.ceil(lat[0])) + 1):
        for left in range(int(np.floor(lon[0])), int(np.floor(lon[-1])) + 1):
            rows, columns = (lat <= top) & (lat > top - 1), (lon >= left) & (lon < left + 1)
            if not rows.any() or not columns.any():
                continue
            try:
                remote = Remote(ROUGH.format(f"n{top:02d}w{-left:03d}"))
            except urllib.error.HTTPError as e:
                # There are no files for the open sea.
                if e.code in (403, 404):
                    continue
                raise
            with tifffile.TiffFile(io.BufferedReader(remote, 1 << 16)) as t:
                first = t.pages[0]
                scale, (x, y) = first.tags["ModelPixelScaleTag"].value[0], first.tags["ModelTiepointTag"].value[3:5]
                # The coarsest level that is still as fine as the samples.
                steps = [scale * first.shape[1] / p.shape[1] for p in t.pages]
                level = max([k for k, s in enumerate(steps) if s <= (lon[1] - lon[0]) * 1.05] or [0])
                page, s = t.pages[level], steps[level]
                px, py = (lon[columns] - x) / s - 0.5, (y - lat[rows]) / s - 0.5
                x0, y0 = max(0, int(px[0])), max(0, int(py[0]))
                x1, y1 = min(page.shape[1], int(px[-1]) + 3), min(page.shape[0], int(py[-1]) + 3)
                a = read_window(remote, page, x0, y0, x1, y1)
            a = np.where((a < -500) | (a > 9000), 0, a)
            at = np.meshgrid(py - y0, px - x0, indexing="ij")
            out[np.ix_(rows, columns)] = ndimage.map_coordinates(a, at, order=1, mode="nearest")
            size += remote.loaded
    np.save(file, out)
    return size


def fetch_picture(tile, raw):
    """One 512 pixel tile from four 256 pixel tiles of the next level."""
    z, x, y = tile
    file = raw / "pictures" / f"{z}_{x}_{y}.png"
    if file.exists():
        return 0
    im, size = Image.new("RGB", (512, 512)), 0
    for i in (0, 1):
        for j in (0, 1):
            try:
                data = get(f"{PICTURES}/{z + 1}/{2 * y + j}/{2 * x + i}")
                size += len(data)
                im.paste(Image.open(io.BytesIO(data)).convert("RGB"), (256 * i, 256 * j))
            except Exception as e:
                if getattr(e, "code", 0) != 404:
                    raise
    im.save(file, compress_level=1)
    return size


def find_items(tiles, collection, year=None):
    """Files of a collection that touch the given tiles, with their outlines: one year, or the newest."""
    b = [bounds(*t) for t in tiles]
    w, s = lonlat(min(v[0] for v in b), min(v[1] for v in b))
    e, n = lonlat(max(v[2] for v in b), max(v[3] for v in b))
    url = f"{CATALOG}?collections={collection}&bbox={w},{s},{e},{n}&limit=250"
    if year:
        url += f"&datetime={year}-01-01T00:00:00Z/{year}-12-31T23:59:59Z"
    found = []
    while url:
        page = json.loads(get(url))
        found += page["features"]
        url = next((k["href"] for k in page["links"] if k["rel"] == "next"), None)
    for f in found:
        f["properties"]["datetime"] = f["properties"]["datetime"] or f["properties"]["start_datetime"]
    newest = max(f["properties"]["datetime"][:4] for f in found)
    return sorted((f["id"], f["bbox"]) for f in found if f["properties"]["datetime"][:4] == newest)


def ancestor(tile, zoom):
    """The tile that contains a map tile at this level, or the tile itself if it is coarser."""
    z, x, y = tile
    up = max(0, z - zoom)
    return z - up, x >> up, y >> up


def cover_tile(tile):
    """The land cover tile that contains a map tile."""
    return ancestor(tile, COVER_ZOOM)


def fetch_cover(tile, items, raw):
    """Land cover classes of one tile; 0 where nothing is known, which is the open sea here."""
    z, x, y = tile
    file = raw / "cover" / f"{z}_{x}_{y}.png"
    if file.exists():
        return 0
    mw, ms, me, mn = bounds(z, x, y)
    (w, s), (e, n) = lonlat(mw, ms), lonlat(me, mn)
    out, size = np.zeros((512, 512), np.uint8), 0
    for item, box in items:
        if box[0] > e or box[2] < w or box[1] > n or box[3] < s:
            continue
        url = f"{DETAIL}/{z}/{x}/{y}@2x?collection=esa-worldcover&item={item}&assets=map&asset_bidx=map%7C1&format=png&resampling=nearest"
        try:
            data = get(url, tries=3)
        except Exception as ex:
            if getattr(ex, "code", 0) in (404, 424):
                continue
            raise
        size += len(data)
        a = np.asarray(Image.open(io.BytesIO(data)).convert("LA"))
        out = np.where(a[..., 1] > 0, a[..., 0], out)
    Image.fromarray(out).save(file)
    return size


def fetch_detail(tile, items, raw):
    z, x, y = tile
    file = raw / "pictures" / f"{z}_{x}_{y}.png"
    if file.exists():
        return 0
    mw, ms, me, mn = bounds(z, x, y)
    (w, s), (e, n) = lonlat(mw, ms), lonlat(me, mn)
    im, size = Image.new("RGB", (512, 512)), 0
    for item, box in items:
        if box[0] > e or box[2] < w or box[1] > n or box[3] < s:
            continue
        url = f"{DETAIL}/{z}/{x}/{y}@2x?collection=naip&item={item}&assets=image&asset_bidx=image%7C1%2C2%2C3&format=png"
        try:
            data = get(url, tries=3)
        except Exception as ex:
            # The outline of a file is a little larger than its pixels.
            if getattr(ex, "code", 0) in (404, 424):
                continue
            raise
        size += len(data)
        part = Image.open(io.BytesIO(data)).convert("RGBA")
        im.paste(part.convert("RGB"), (0, 0), part.getchannel("A"))
    if size == 0:
        if z > PICTURE_ZOOM_LIMIT:
            raise RuntimeError("no aerial file covers this tile")
        # Open sea, mostly: the plain picture at half the detail will do.
        try:
            data = get(f"{PICTURES}/{z}/{y}/{x}")
            size, im = len(data), Image.open(io.BytesIO(data)).convert("RGB").resize((512, 512), Image.LANCZOS)
        except urllib.error.HTTPError as ex:
            # Far out at sea there is no picture at all: it stays black, and build.py gives it a color.
            if ex.code != 404:
                raise
    im.save(file, compress_level=1)
    return size


def fetch_infrared(tile, items, raw):
    """Near infrared of one tile; 0 where nothing is known."""
    z, x, y = tile
    file = raw / "infrared" / f"{z}_{x}_{y}.png"
    if file.exists():
        return 0
    mw, ms, me, mn = bounds(z, x, y)
    (w, s), (e, n) = lonlat(mw, ms), lonlat(me, mn)
    im, size = Image.new("L", (512, 512)), 0
    for item, box in items:
        if box[0] > e or box[2] < w or box[1] > n or box[3] < s:
            continue
        url = f"{DETAIL}/{z}/{x}/{y}@2x?collection=naip&item={item}&assets=image&asset_bidx=image%7C4&format=png"
        try:
            data = get(url, tries=3)
        except Exception as ex:
            if getattr(ex, "code", 0) in (404, 424):
                continue
            raise
        size += len(data)
        part = Image.open(io.BytesIO(data)).convert("LA")
        im.paste(part.getchannel("L"), (0, 0), part.getchannel("A"))
    im.save(file)
    return size


def fetch_sea_floor(block, raw):
    """Heights of land and sea floor together, in the same blocks and samples as the ground heights."""
    bz, bx, by, z = block
    file = raw / "seafloor" / f"{z}_{bz}_{bx}_{by}.npy"
    if file.exists():
        return 0
    n = CELLS << (z - bz)
    west, south, east, north = bounds(bz, bx, by)
    pad = 1.5 * tile_size(z) / CELLS
    query = urllib.parse.urlencode(
        {
            "bbox": f"{west - pad},{south - pad},{east + pad},{north + pad}",
            "bboxSR": 3857,
            "imageSR": 3857,
            "size": f"{n + 3},{n + 3}",
            "format": "tiff",
            "pixelType": "F32",
            "interpolation": "RSP_BilinearInterpolation",
            "f": "image",
        }
    )
    data = get(f"{SEA_FLOOR}?{query}", timeout=120)
    a = read_heights(data)
    assert a.shape == (n + 3, n + 3), a.shape
    a[~np.isfinite(a) | (a < -12000) | (a > 9000)] = 0
    np.save(file, a)
    return len(data)


def map_part(south, west, north, east, depth=0):
    """Everything in an area from the main OpenStreetMap server. It refuses large ones: those go in quarters."""
    try:
        return json.loads(get(f"https://api.openstreetmap.org/api/0.6/map.json?bbox={west},{south},{east},{north}", tries=1))["elements"]
    except urllib.error.HTTPError as e:
        if e.code != 400 or depth == 3:
            raise
    lat, lon = (south + north) / 2, (west + east) / 2
    boxes = ((south, west, lat, lon), (south, lon, lat, east), (lat, west, north, lon), (lat, lon, north, east))
    return [e for b in boxes for e in map_part(*b, depth + 1)]


def plain_map(south, west, north, east):
    """The same shapes from the main OpenStreetMap server."""
    elements = {(e["type"], e["id"]): e for e in map_part(south, west, north, east)}.values()
    nodes = {e["id"]: {"lat": e["lat"], "lon": e["lon"]} for e in elements if e["type"] == "node"}
    ways = {e["id"]: e for e in elements if e["type"] == "way"}
    line = lambda way: [nodes[n] for n in way["nodes"] if n in nodes]
    out = []
    for e in elements:
        if "aeroway" not in e.get("tags", {}):
            continue
        if e["type"] == "way":
            out.append({"type": "way", "id": e["id"], "tags": e["tags"], "geometry": line(e)})
        elif e["type"] == "relation":
            members = [{"role": m["role"], "geometry": line(ways[m["ref"]])} for m in e["members"] if m["ref"] in ways]
            out.append({"type": "relation", "id": e["id"], "tags": e["tags"], "members": members})
    return json.dumps({"elements": out}).encode()


def fetch_airport(airport, raw):
    """Outlines of runways, taxiways and aprons from OpenStreetMap."""
    file = raw / "airports" / f"{airport['ident']}.json"
    if file.exists():
        return 0
    ends = [e for r in airport["runways"] for e in r["ends"]]
    south, north = min(e["lat"] for e in ends) - 0.012, max(e["lat"] for e in ends) + 0.012
    west, east = min(e["lon"] for e in ends) - 0.012, max(e["lon"] for e in ends) + 0.012
    box = f"({south},{west},{north},{east})"
    query = f'[out:json][timeout:60];(way["aeroway"]{box};relation["aeroway"]{box};);out geom;'
    for n, server in enumerate(SHAPES):
        try:
            data = get(f"{server}?{urllib.parse.urlencode({'data': query})}", tries=1, timeout=35)
            break
        except Exception:
            if n == len(SHAPES) - 1:
                data = plain_map(south, west, north, east)
    assert json.loads(data)["elements"], "no shapes"
    file.write_bytes(data)
    return len(data)


def needs_detail(tile, region):
    """Whether a picture comes from the aerial files themselves and not from the ready-made map."""
    return tile[0] >= region.get("pictures", {}).get("from", PICTURE_ZOOM_LIMIT)


def layer_jobs(layer, region, raw):
    """What has to be done for a layer, and how much of it at the same time."""
    tiles = sorted(leaves(required_tiles(region_areas(region), ROOT_ZOOM)))
    fine = [t for t in tiles if needs_detail(t, region)]
    year = region.get("pictures", {}).get("year")
    if layer == "heights":
        return 3, [(fetch_heights, b, raw) for b in height_blocks(tiles)]
    if layer == "rough":
        return 4, [(fetch_rough, b, raw) for b in height_blocks(tiles)]
    if layer == "pictures":
        items = find_items(fine, "naip", year) if fine else []
        rest = [(fetch_picture, t, raw) for t in tiles if not needs_detail(t, region)]
        return 12, rest + [(fetch_detail, t, items, raw) for t in fine]
    if layer == "infrared":
        return 12, [(fetch_infrared, t, items, raw) for items in [find_items(fine, "naip", year)] for t in sorted({ancestor(t, INFRARED_ZOOM) for t in fine})]
    if layer == "cover":
        covers = sorted({cover_tile(t) for t in tiles})
        items = find_items(covers, "esa-worldcover")
        return 12, [(fetch_cover, t, items, raw) for t in covers]
    if layer == "seafloor":
        return 3, [(fetch_sea_floor, b, raw) for b in height_blocks(sorted({ancestor(t, SEA_FLOOR_ZOOM) for t in tiles}))]
    if layer == "airports":
        return 2, [(fetch_airport, a, raw) for a in region.get("airports", [])]
    if layer in ("buildings", "ways"):
        box = detailed_box(region)
        kinds = ("buildings", "parts") if layer == "buildings" else ("ways", "structures")
        return 1, [(shapes.fetch_kind, k, box, raw) for k in kinds]
    items = find_items(fine, "naip", 2020)
    return 6, [(shapes.fetch_trees, k, raw) for k in shapes.tree_files(items, get)]


LAYERS = ("heights", "rough", "pictures", "infrared", "cover", "seafloor", "airports", "buildings", "ways", "trees")
FOLDERS = {"rough": "heights", "buildings": "shapes", "ways": "shapes"}


def run_layer(layer, region, raw):
    (raw / FOLDERS.get(layer, layer)).mkdir(parents=True, exist_ok=True)
    start, size, failed = time.time(), 0, []
    parallel, work = layer_jobs(layer, region, raw)
    print(f"{layer}: {len(work)} parts", flush=True)
    with cf.ThreadPoolExecutor(parallel) as pool:
        jobs = {pool.submit(f, *args): args[0] for f, *args in work}
        for done, f in enumerate(cf.as_completed(jobs), 1):
            try:
                size += f.result()
            except Exception as e:
                failed.append((jobs[f], repr(e)))
            if done % 500 == 0:
                print(f"{layer}: {done}/{len(jobs)}, {size / 1e6:.0f} MB, {time.time() - start:.0f} s", flush=True)
    print(f"{layer}: done, {size / 1e6:.0f} MB, {time.time() - start:.0f} s, failed {len(failed)}", flush=True)
    for part, why in failed[:20]:
        print("  failed", part, why, flush=True)
    return not failed


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--region", required=True)
    p.add_argument("--raw", required=True)
    p.add_argument("--layer", nargs="+", choices=LAYERS, default=[k for k in LAYERS if k != "rough"])
    a = p.parse_args()
    region = json.loads(Path(a.region).read_text("utf-8"))
    good = [run_layer(layer, region, Path(a.raw)) for layer in a.layer]
    raise SystemExit(0 if all(good) else 1)


if __name__ == "__main__":
    main()
