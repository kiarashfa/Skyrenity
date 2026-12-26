"""
Downloads what a region needs into a raw folder: ground heights and aerial pictures.

    python fetch.py --region bay-sample.json --raw <folder>

Files that are already there are kept, so an interrupted run continues where it stopped.
"""

import argparse
import concurrent.futures as cf
import io
import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageFile

from tilemath import bounds, leaves, lonlat, required_tiles, tile_size

AGENT = {"User-Agent": "Mozilla/5.0 (compatible; data-fetch)"}
HEIGHTS = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
PICTURES = "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile"
CATALOG = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
DETAIL = "https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad"

ROOT_ZOOM = 7
# Land cover has 10 m cells, so finer tiles share the cover of their ancestor at this level.
COVER_ZOOM = 13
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


def fetch_heights(block, raw):
    bz, bx, by, z = block
    file = raw / "heights" / f"{z}_{bz}_{bx}_{by}.npy"
    if file.exists():
        return 0
    n = CELLS << (z - bz)
    step = tile_size(z) / CELLS
    west, south, east, north = bounds(bz, bx, by)
    # Samples sit on tile corners, plus one more on every side for slopes at the edge.
    pad = 1.5 * step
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
    data = get(f"{HEIGHTS}?{query}", timeout=90)
    a = read_heights(data)
    assert a.shape == (n + 3, n + 3), a.shape
    a[~np.isfinite(a) | (a < -500) | (a > 9000)] = 0
    np.save(file, a)
    return len(data)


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


def find_items(tiles, collection):
    """Newest files of a collection that touch the given tiles, with their outlines."""
    b = [bounds(*t) for t in tiles]
    w, s = lonlat(min(v[0] for v in b), min(v[1] for v in b))
    e, n = lonlat(max(v[2] for v in b), max(v[3] for v in b))
    url = f"{CATALOG}?collections={collection}&bbox={w},{s},{e},{n}&limit=100"
    found = json.loads(get(url))["features"]
    for f in found:
        f["properties"]["datetime"] = f["properties"]["datetime"] or f["properties"]["start_datetime"]
    newest = max(f["properties"]["datetime"][:4] for f in found)
    return [(f["id"], f["bbox"]) for f in found if f["properties"]["datetime"][:4] == newest]


def cover_tile(tile):
    """The land cover tile that contains a map tile."""
    z, x, y = tile
    up = max(0, z - COVER_ZOOM)
    return z - up, x >> up, y >> up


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
        raise RuntimeError("no aerial file covers this tile")
    im.save(file, compress_level=1)
    return size


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--region", required=True)
    p.add_argument("--raw", required=True)
    p.add_argument("--parallel", type=int, default=12)
    a = p.parse_args()
    region = json.loads(Path(a.region).read_text("utf-8"))
    raw = Path(a.raw)
    for kind in ("heights", "pictures", "cover"):
        (raw / kind).mkdir(parents=True, exist_ok=True)

    tiles = sorted(leaves(required_tiles(region["areas"], ROOT_ZOOM)))
    fine = [t for t in tiles if t[0] + 1 > PICTURE_ZOOM_LIMIT]
    items = find_items(fine, "naip") if fine else []
    covers = sorted({cover_tile(t) for t in tiles})
    cover_items = find_items(covers, "esa-worldcover")
    blocks = height_blocks(tiles)
    levels = {z: sum(t[0] == z for t in tiles) for z in sorted({t[0] for t in tiles})}
    print(f"{len(tiles)} tiles {levels}, {len(blocks)} height blocks, {len(items)} aerial files", flush=True)

    start, done, size, failed = time.time(), 0, 0, []
    with cf.ThreadPoolExecutor(a.parallel) as pool, cf.ThreadPoolExecutor(4) as slow:
        jobs = {slow.submit(fetch_heights, b, raw): ("heights", b) for b in blocks}
        for t in covers:
            jobs[pool.submit(fetch_cover, t, cover_items, raw)] = ("cover", t)
        for t in tiles:
            if t[0] + 1 > PICTURE_ZOOM_LIMIT:
                jobs[pool.submit(fetch_detail, t, items, raw)] = ("detail", t)
            else:
                jobs[pool.submit(fetch_picture, t, raw)] = ("picture", t)
        for f in cf.as_completed(jobs):
            done += 1
            try:
                size += f.result()
            except Exception as e:
                failed.append((jobs[f], repr(e)))
            if done % 200 == 0:
                print(f"{done}/{len(jobs)} {size / 1e6:.0f} MB {time.time() - start:.0f} s", flush=True)
    print(f"done {done}, {size / 1e6:.0f} MB, {time.time() - start:.0f} s, failed {len(failed)}")
    for job, why in failed[:20]:
        print("  failed", job, why)


if __name__ == "__main__":
    main()
