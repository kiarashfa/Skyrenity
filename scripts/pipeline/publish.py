"""
Puts a finished pack into the repository that serves it.

    python publish.py --pack <built>/bay --out <clone of Skyrenity-region-california> --manifest <src/platform/packs.json>
    python publish.py --pack <built>/assets-core --out <clone of Skyrenity-assets-core> --manifest <...>

Published files never change: each one carries a mark of its content in its name. Files that have none yet
(lists, models) get it here. The table of contents comes last, and its name goes into the manifest of the
site, so an edition of the site always finds the data that belongs to it.

Every file is compared with what the lists say about it, and nothing is written when something is wrong. In the
repository only the folder of the pack is changed. Commit and push are left to a person.
"""

import argparse
import hashlib
import json
import re
import shutil
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

LARGEST_FILE = 24_000_000
LARGEST_REPOSITORY = 900_000_000
MARK = re.compile(r"\.([0-9a-f]{10})\.\w+$")
LISTS = ("airports", "city", "roads", "trees", "harbors", "lamps")
# Names of folders on somebody's computer have no place in public files.
PRIVATE = re.compile(rb"[A-Z]:[\\/]+Users|/home/[a-z]|/Users/[A-Z]", re.I)

GROUND_SOURCES = """# Ground

- **Heights:** U.S. Geological Survey, 3D Elevation Program. U.S. public domain.
- **Depth of the sea:** NOAA National Centers for Environmental Information, DEM mosaic. U.S. public domain.
- **Pictures:** USDA National Agriculture Imagery Program; far around the region U.S. Geological Survey, The National Map. U.S. public domain.
- **Water and kinds of ground:** (c) ESA WorldCover project, contains modified Copernicus Sentinel data (2021) processed by the ESA WorldCover consortium, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Reduced to maps of water and of ground kinds, corrected with the heights.
- **Runways:** Federal Aviation Administration. U.S. public domain.
"""
LANDMARK_SOURCES = """# Landmarks

Own models, built from published dimensions.
"""
REGION_CREDITS = """# Third-party material

Map data for [Skyrenity](https://kiarashfa.github.io/Skyrenity/). Each folder names its sources in detail in a `SOURCES.md`.

| Name | Used for | Terms |
| --- | --- | --- |
| U.S. Geological Survey, 3D Elevation Program | Ground heights | U.S. public domain |
| NOAA National Centers for Environmental Information | Depth of the sea | U.S. public domain |
| U.S. Geological Survey, The National Map | Aerial pictures far around the region | U.S. public domain |
| USDA National Agriculture Imagery Program | Aerial pictures, colors of roofs | U.S. public domain |
| ESA WorldCover 10 m 2021 v200 | Water and kinds of ground | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); © ESA WorldCover project, contains modified Copernicus Sentinel data (2021) processed by the ESA WorldCover consortium; modified |
| Federal Aviation Administration | Runways and their lights | U.S. public domain |
| OpenStreetMap | Taxiways, aprons, stands | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/); © OpenStreetMap contributors |
| Overture Maps | Buildings, roads, railways, bridges, piers, places of street lamps | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/); © OpenStreetMap contributors, Overture Maps Foundation, Microsoft, Esri |
| CTrees, tree heights of California 2020 | Trees | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); single trees worked out from the height map |

The files in `airports`, `city`, `harbors`, `lamps` and `roads` are databases derived from OpenStreetMap and Overture Maps. They are offered under the Open Database License 1.0.
"""
ASSETS_CREDITS = """# Third-party material

Models, pictures and voices for [Skyrenity](https://kiarashfa.github.io/Skyrenity/).

| Folder | Name | Terms |
| --- | --- | --- |
| `aircraft/cessna-177b` | ["Cessna 177 Cardinal"](https://sketchfab.com/3d-models/rainy-night-cessna-177-cardinal-0e04e712643041c3be6cdae51d1e3bba) by Escou | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); modified: scene removed, simplified, resized, split into moving parts, repainted; panel, instruments and radios built new |
| `aircraft/cessna-177b/people` | [Microsoft Rocketbox avatars](https://github.com/microsoft/Microsoft-Rocketbox), Copyright (c) 2020 Microsoft | MIT, text below; modified: seated, heads and clothes taken apart, reduced, resized; headsets and glasses built new |
| `scenery/ground` | [Poly Haven](https://polyhaven.com): Withered Grass, Grass Ground, Forest Leaves 02, Dry Ground Rocks, Aerial Beach 01, Aerial Rocks 02, Aerial Asphalt 01, Gravel Concrete | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/); recolored and joined into larger pieces |
| `scenery/sky` | [Bright Star Catalogue, 5th Revised Ed.](http://tdc-www.harvard.edu/catalogs/bsc5.html) (Hoffleit and Warren, 1991) | Places, brightness and colors of the stars, packed |
| `airports` | ["Passenger Boarding Bridge"](https://tevy.dev) by tevy.dev | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/); taken apart into moving parts, pictures replaced by plain colors |
| `gear` | ["Baggage Tractor and Carts", "Aircraft Pushback Tug", "Aircraft Fuel Truck", "Passenger Stairs Truck", "Road Worker"](https://tevy.dev) by tevy.dev | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/); joined into one file, reduced, partly rebuilt; belt loaders, power units, light towers and cones built new |
| `voices` | Voices of [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) by hexgrad | [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0); phrases of the radio, spoken by a computer with this model, cut and evened out |
| `listening` | [tinyasr](https://github.com/dkaraush/tinyasr) by dkaraush, with [Silero VAD](https://github.com/snakers4/silero-vad), Copyright (c) 2020-present Silero Team (MIT, text below) | [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0); unchanged, the large model in two pieces. Its models were trained mainly on [YODAS v3](https://huggingface.co/datasets/espnet/yodas3) (ESPnet, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)) |

The folders `aircraft/parked`, `scenery/trees` and `vehicles` are own work of the project. The [license of Skyrenity](https://github.com/kiarashfa/Skyrenity/blob/main/LICENSE) applies to them.

## Microsoft Rocketbox avatars

MIT License

Copyright (c) 2020 Microsoft

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
"""
WORKFLOW = """name: Deploy to GitHub Pages

on:
  push:
    branches: [main]
  workflow_dispatch:

# One deployment at a time. A running deploy finishes, so Pages is never left half-published.
concurrency:
  group: pages-${{ github.ref }}
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pages: write
      id-token: write
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - uses: actions/checkout@v7

      - uses: actions/upload-pages-artifact@v5
        with:
          path: .

      - id: deployment
        uses: actions/deploy-pages@v5
"""


def mark(data):
    return hashlib.sha256(data).hexdigest()[:10]


def packed(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode()


def named(name, data):
    """`city/index.json` becomes `city/index.<mark>.json`."""
    stem, end = name.rsplit(".", 1)
    return f"{stem}.{mark(data)}.{end}"


def region_files(pack):
    """All files of a region: those that are copied, with their sizes, and those that are written anew."""
    index = json.loads((pack / "index.json").read_text("utf-8"))
    copied, written = {f"ground/{z}/{x}/{y}.{tag}.tile": size for z, x, y, tag, size, *_ in index["tiles"]}, {"ground/SOURCES.md": GROUND_SOURCES.encode(), "landmarks/SOURCES.md": LANDMARK_SOURCES.encode()}
    land = index["land"]
    for key in ("file", "sea", "color", "chart"):
        copied[land[key]] = land["bytes"] if key == "file" else None
    copied[index["landmarks"]["file"]] = index["landmarks"]["bytes"]
    first = [land[key] for key in ("file", "sea", "color", "chart")] + [index["landmarks"]["file"]]
    for kind in LISTS:
        own = json.loads((pack / kind / "index.json").read_text("utf-8"))
        add = lambda list_, name, end: copied.update({f"{kind}/{name}{x}_{y}.{tag}.{end}": size for x, y, tag, size in list_})
        if kind == "airports":
            for e in own:
                copied[f"airports/{e['file']}"] = e["bytes"]
                copied[f"airports/{e['things']}"] = e["thingsBytes"]
                copied[f"airports/{e['lamps']}"] = e["lampsBytes"]
        elif kind == "city":
            add(own["tiles"], "", "city"), add(own["blocks"], "block_", "city"), add(own["tall"], "tall_", "city")
        elif kind == "roads":
            add(own["tiles"], "", "roads"), add(own["bridges"], "bridge_", "roads")
        else:
            add(own["tiles"], "", {"trees": "trees", "lamps": "lamps"}.get(kind, "things"))
        data = packed(own)
        index[kind] = named(f"{kind}/index.json", data)
        written[index[kind]] = data
        written[f"{kind}/SOURCES.md"] = (pack / kind / "SOURCES.md").read_bytes()
        first.append(index[kind])
    data = packed(index)
    top = named("index.json", data)
    written[top] = data
    return copied, written, top, [*first, top]


def shared_files(pack):
    """Models and pictures have plain names; a table leads from those to the published ones."""
    written, table = {}, {}
    for f in sorted(p for p in pack.rglob("*") if p.is_file()):
        name, data = f.relative_to(pack).as_posix(), f.read_bytes()
        table[name] = named(name, data)
        written[table[name]] = data
    data = packed({"format": 1, "files": table})
    top = named("index.json", data)
    written[top] = data
    # Of the people on board only those who were chosen are loaded, voices when they speak, and
    # the recognizer when somebody wants to talk. Nobody waits for the vehicles at the gates.
    return {}, written, top, [n for n in written if "/people/" not in n and not n.startswith(("voices/", "listening/", "gear/"))]


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--pack", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--manifest", required=True)
    a = p.parse_args()
    pack, out, start = Path(a.pack), Path(a.out), time.time()
    manifest = json.loads(Path(a.manifest).read_text("utf-8"))
    entry = manifest[pack.name]
    region = entry["kind"] == "region"
    if not (out / ".git").exists():
        raise SystemExit(f"{out} is no clone of a repository")
    # The address of the pack ends with its folder in the repository, if it has one.
    parts = entry["address"].strip("/").split("/")
    if out.name != parts[0]:
        raise SystemExit(f"{pack.name} belongs into {parts[0]}, not into {out.name}")
    target = out.joinpath(*parts[1:])
    copied, written, top, first = (region_files if region else shared_files)(pack)

    def check(item):
        name, size = item
        data = (pack / name).read_bytes()
        found = MARK.search(name)
        if size is not None and size != len(data):
            return f"{name}: {len(data)} bytes instead of {size}"
        if not found or found[1] != mark(data):
            return f"{name}: the mark in its name does not fit"
        if len(data) > LARGEST_FILE:
            return f"{name}: too large"
        return len(data)

    with ThreadPoolExecutor(8) as pool:
        result = list(pool.map(check, copied.items(), chunksize=64))
    wrong = [r for r in result if isinstance(r, str)]
    wrong += [f"{n}: too large" for n, d in written.items() if len(d) > LARGEST_FILE]
    wrong += [f"{n}: names a folder of a computer" for n, d in written.items() if PRIVATE.search(d)]
    total = sum(r for r in result if isinstance(r, int)) + sum(map(len, written.values()))
    if total > LARGEST_REPOSITORY:
        wrong.append(f"{total / 1e6:.0f} MB are too much for one repository")
    if wrong:
        raise SystemExit("\n".join([f"{len(wrong)} faults, nothing written:", *wrong[:20]]))
    print(f"{len(copied) + len(written)} files, {total / 1e6:.1f} MB, all as their lists say, {time.time() - start:.0f} s", flush=True)

    # Files of an older edition go; everything else in the folder of this pack must be ours.
    keep = {*copied, *written}
    have = {f.relative_to(target).as_posix() for f in target.rglob("*") if f.is_file() and ".git" not in f.relative_to(target).parts}
    if not region:
        # Shared files lie beside those that belong to the repository itself.
        have = {n for n in have if MARK.search(n)}
    strange = [n for n in have - keep if not MARK.search(n) and Path(n).name != "SOURCES.md"]
    if strange:
        raise SystemExit("Files that no edition wrote:\n" + "\n".join(strange[:20]))
    for name in have - keep:
        (target / name).unlink()
    for folder in sorted({f for n in have - keep for f in (target / n).parents if target in f.parents}, reverse=True):
        if not any(folder.iterdir()):
            folder.rmdir()
    for folder in {(target / n).parent for n in keep}:
        folder.mkdir(parents=True, exist_ok=True)

    def copy(name):
        to = target / name
        if not to.exists() or to.stat().st_size != (pack / name).stat().st_size:
            shutil.copyfile(pack / name, to)

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(copy, copied, chunksize=64))
    for name, data in written.items():
        (target / name).write_bytes(data)
    (out / "THIRD_PARTY.md").write_text(REGION_CREDITS if region else ASSETS_CREDITS, "utf-8", newline="\n")
    # Git must not touch line ends: every byte counts for the marks.
    (out / ".gitattributes").write_text("* -text\n", "utf-8", newline="\n")
    (out / ".nojekyll").write_bytes(b"")
    flow = out / ".github" / "workflows"
    flow.mkdir(parents=True, exist_ok=True)
    (flow / "deploy.yml").write_text(WORKFLOW, "utf-8", newline="\n")

    size = {n: len(d) for n, d in written.items()}
    entry |= {"index": top, "bytes": total, "first": sum(size.get(n) or (pack / n).stat().st_size for n in first)}
    Path(a.manifest).write_text(json.dumps(manifest, indent=2) + "\n", "utf-8", newline="\n")
    print(f"{target}: {len(have - keep)} old files removed, contents {top}, {time.time() - start:.0f} s")


if __name__ == "__main__":
    main()
