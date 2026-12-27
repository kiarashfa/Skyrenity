"""
Turns scanned ground (Poly Haven, CC0) into two tall pictures, one square for each material.

    python materials.py --raw <folder with the scans> --out <folder>

color.webp:   color divided by the average color of the material, stored as the square root of a
              quarter: 0.5 means "as the average". The aerial picture gives the average itself.
surface.webp: slope to the right, slope upward, height.
index.json:   edge length of each square on the ground in meters.
"""

import argparse
import json
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

SIZE = 1024
# Name, scan, edge length of the scan in meters, edge length of the result in meters, share of its own
# colors that a material keeps (moss and red leaves do not fit here), and the average color that the
# material has around the Bay, linear. Small scans are laid many times, turned at random, so that a
# larger square does not show its pattern.
MATERIALS = (
    ("dry grass", "withered_grass", 2.0, 8.0, 1.0, (0.30, 0.225, 0.125)),
    ("green grass", "grass_ground", 2.51, 8.0, 1.0, (0.115, 0.135, 0.048)),
    ("forest floor", "forest_leaves_02", 3.0, 9.0, 0.3, (0.085, 0.088, 0.042)),
    ("soil", "dry_ground_rocks", 4.0, 10.0, 1.0, (0.24, 0.175, 0.105)),
    ("sand", "aerial_beach_01", 30.0, 24.0, 1.0, (0.33, 0.275, 0.195)),
    ("rock", "aerial_rocks_02", 50.0, 34.0, 0.25, (0.20, 0.18, 0.14)),
    ("asphalt", "aerial_asphalt_01", 30.0, 22.0, 1.0, (0.115, 0.112, 0.108)),
    ("concrete", "gravel_concrete", 2.12, 9.0, 1.0, (0.30, 0.285, 0.26)),
)


def load(folder, name):
    file = next(folder.glob(f"{name}.*"))
    im = Image.open(file)
    a = np.asarray(im).astype(np.float32)
    return a / (65535 if a.max() > 255 else 255)


def linear(a):
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def stamp(image, scan_m, out_m, seed):
    """Many round pieces of a scan, each turned at random, on a square that repeats without a seam."""
    random = np.random.default_rng(seed)
    pixel = out_m / SIZE
    # The scan at the pixel size of the result; it repeats by itself.
    n = max(8, round(scan_m / pixel))
    small = np.stack([np.asarray(Image.fromarray(image[..., k]).resize((n, n), Image.BOX)) for k in range(image.shape[2])], -1)
    radius = min(scan_m * 0.55, out_m * 0.3) / pixel
    out = np.zeros((SIZE, SIZE, image.shape[2]), np.float32)
    r = int(radius) + 1
    y, x = np.mgrid[-r : r + 1, -r : r + 1].astype(np.float32)
    count = int(7 * (SIZE / radius) ** 2 / np.pi)
    for turn in range(count):
        # The first pieces lie on a grid, so that no hole stays open.
        side = int(np.ceil(SIZE / radius))
        middle = np.array([turn % side, turn // side]) * radius if turn < side * side else random.random(2) * SIZE
        a = random.random() * 2 * np.pi
        c, s = np.cos(a), np.sin(a)
        u, v = (c * x + s * y + random.random() * n) % n, (-s * x + c * y + random.random() * n) % n
        piece = np.stack([ndimage.map_coordinates(small[..., k], [v, u], order=1, mode="wrap") for k in range(small.shape[2])], -1)
        # Slopes turn with the piece. Pictures run downward, slopes count upward.
        sx, sy = piece[..., 3].copy(), piece[..., 4].copy()
        piece[..., 3], piece[..., 4] = c * sx + s * sy, -s * sx + c * sy
        soft = np.clip((radius - np.hypot(x, y)) / (radius * 0.35), 0, 1)[..., None]
        rows, columns = np.arange(-r, r + 1) + int(middle[1]), np.arange(-r, r + 1) + int(middle[0])
        at = np.ix_(rows % SIZE, columns % SIZE)
        out[at] = out[at] * (1 - soft) + piece * soft
    return out


def prepare(job):
    raw, number, (_, scan, scan_m, out_m, own, _) = job
    folder = raw / scan
    normal = load(folder, "normal")
    height = load(folder, "height")
    height = height[..., 0] if height.ndim == 3 else height
    up = np.maximum(normal[..., 2] * 2 - 1, 0.2)
    parts = [linear(load(folder, "color")[..., :3]), ((normal[..., :2] * 2 - 1) / up[..., None]), height[..., None]]
    image = np.concatenate([p.astype(np.float32) for p in parts], -1)
    if out_m > scan_m * 1.5:
        image = stamp(image, scan_m, out_m, number)
    elif image.shape[0] != SIZE:
        image = np.stack([np.asarray(Image.fromarray(image[..., k]).resize((SIZE, SIZE), Image.BOX)) for k in range(6)], -1)
    color = image[..., :3]
    mean = color.mean((0, 1))
    # Large light and dark patches would show the repetition from above: most of them goes.
    broad = np.stack([ndimage.gaussian_filter(color[..., k], SIZE / 10, mode="wrap") for k in range(3)], -1)
    ratio = color / (broad**0.75 * mean**0.25)
    gray = ratio @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    ratio = gray[..., None] + (ratio - gray[..., None]) * own
    ratio /= ratio.mean((0, 1))
    low, high = np.quantile(image[..., 5], [0.01, 0.99])
    rise = np.clip((image[..., 5] - low) / max(1e-4, high - low), 0, 1)
    surface = np.stack([image[..., 3] * 0.5 + 0.5, image[..., 4] * 0.5 + 0.5, rise], -1)
    return np.sqrt(np.clip(ratio, 0, 4) / 4), np.clip(surface, 0, 1)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--raw", required=True)
    p.add_argument("--out", required=True)
    a = p.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    colors, surfaces, index = [], [], []
    with ProcessPoolExecutor(8) as pool:
        done = list(pool.map(prepare, [(Path(a.raw), n, m) for n, m in enumerate(MATERIALS)]))
    for (name, _, _, out_m, _, mean), (color, surface) in zip(MATERIALS, done):
        colors.append(color)
        surfaces.append(surface)
        index.append({"name": name, "meters": out_m, "color": mean})
    for name, parts, quality in (("color", colors, 85), ("surface", surfaces, 90)):
        image = Image.fromarray((np.concatenate(parts) * 255 + 0.5).astype(np.uint8))
        image.save(out / f"{name}.webp", quality=quality, method=5)
        print(f"{name}.webp {(out / f'{name}.webp').stat().st_size / 1e6:.1f} MB")
    (out / "index.json").write_text(json.dumps({"size": SIZE, "materials": index}), "utf-8")


if __name__ == "__main__":
    main()
