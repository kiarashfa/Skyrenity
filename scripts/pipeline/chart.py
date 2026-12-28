"""
Draws the region as a shaded map, for screens that show where a flight takes place.

    python chart.py --pack <folder of a finished pack>

It is made from the coarse maps of the pack (land.py, sea.py), has the same edges as they do, and holds no
names. `index.json` names it as `land.chart`.
"""

import argparse
import hashlib
import io
import json
import math
import struct
import zlib
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

from tilemath import HALF

SIDE = 1520
DEEP, SHALLOW, SHORE = (11, 27, 41), (33, 72, 92), (96, 140, 150)
LOW, HIGH = (92, 101, 86), (178, 165, 136)


def unpack(file, mark, planes):
    """The values of a coarse map, which are stored as differences along its rows."""
    data = file.read_bytes()
    assert data[:4] == mark
    columns, rows = struct.unpack_from("<II", data, 4)
    raw = np.frombuffer(zlib.decompress(data[12:], -15), np.uint8)
    return raw.reshape(planes, rows, columns)


def heights(file):
    low, high, _ = unpack(file, b"SKL1", 3)
    folded = low.astype(np.int32) | high.astype(np.int32) << 8
    step = np.where(folded & 1, -((folded + 1) >> 1), folded >> 1)
    # Each value is the difference to what its neighbors in the west and north suggest.
    return np.cumsum(np.cumsum(step, 0), 1).astype(np.float32) - 100


def mix(a, b, t):
    return np.asarray(a, np.float32) * (1 - t[..., None]) + np.asarray(b, np.float32) * t[..., None]


def draw(pack, land):
    high = heights(pack / land["file"])
    sea = np.cumsum(unpack(pack / land["sea"], b"SKS1", 4), 2, dtype=np.uint8)
    size = (SIDE, SIDE)
    big = lambda a, how=Image.BICUBIC: np.asarray(Image.fromarray(a.astype(np.float32)).resize(size, how))
    level = big(high, Image.BOX)
    depth, shore = (big(sea[k]) / 255 for k in (0, 1))
    middle = math.atan(math.sinh((land["south"] + land["north"]) / 2))
    cell = (land["east"] - land["west"]) / math.pi * HALF / SIDE * math.cos(middle)
    wet = np.clip((shore - 0.02) * 40, 0, 1)
    # Light from the northwest, as on printed maps, and a second one from above.
    relief = ndimage.gaussian_filter(level, 0.6) * 2.6
    south, east = np.gradient(relief, cell)
    n = np.stack([-east, south, np.ones_like(east)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    light = np.clip(n @ np.array([-0.52, 0.52, 0.68]), 0, 1)
    shade = 0.30 + 0.92 * light
    picture = np.asarray(Image.open(pack / land["color"]).convert("RGB").resize(size, Image.LANCZOS), np.float32)
    ground = mix(LOW, HIGH, np.clip(level / 900, 0, 1) ** 0.6) * 0.45 + ndimage.gaussian_filter(picture, (0.7, 0.7, 0)) * 0.50
    ground *= shade[..., None]
    water = mix(SHALLOW, DEEP, np.clip(depth * 1.9, 0, 1) ** 0.75)
    # A light edge along the coast.
    water = mix(water, SHORE, np.exp(-np.maximum(shore - 0.02, 0) * 16) * 0.55)
    out = ground * (1 - wet[..., None]) + water * wet[..., None]
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--pack", required=True)
    pack = Path(p.parse_args().pack)
    index = json.loads((pack / "index.json").read_text("utf-8"))
    buffer = io.BytesIO()
    draw(pack, index["land"]).save(buffer, "WEBP", quality=82, method=6)
    data = buffer.getvalue()
    for old in pack.glob("ground/chart.*.webp"):
        old.unlink()
    file = f"ground/chart.{hashlib.sha256(data).hexdigest()[:10]}.webp"
    (pack / file).write_bytes(data)
    index["land"]["chart"] = file
    (pack / "index.json").write_text(json.dumps(index, separators=(",", ":")), "utf-8")
    print(f"{file}: {len(data) / 1e3:.0f} KB")


if __name__ == "__main__":
    main()
