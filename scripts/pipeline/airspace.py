"""
Writes the airspace of a region: the volumes around airports in which controllers separate traffic
(classes B, C and D), and the restricted areas.

    python airspace.py --list src/data/map/bay.json --airspace <file> --out src/data/map/bay-airspace.json

`--list` is the file that relief.py writes; it names the edges of the region. The volumes come from the
Aeronautical Data Delivery Service of the FAA (adds-faa.opendata.arcgis.com, public domain), as one file
for the whole country with outlines simplified to about 50 m: `volumes` with name `n`, kind `k`, floor
and ceiling in feet `lo` and `hi`, `la` when the floor is the ground, and rings `g` of longitudes and
latitudes. For simulation only, not for real navigation.
"""

import argparse
import json
import math
import re
from pathlib import Path

KINDS = "BCDR"
NAMES = {
    "Metropolitan Oakland Airport": "Oakland",
    "San Jose Reid-Hillview Airport": "Reid-Hillview",
}


def edges(region):
    """West, east, south and north in degrees."""
    lat = lambda v: math.degrees(math.atan(math.sinh(v)))
    return (
        *(math.degrees(region[k]) for k in ("west", "east")),
        *(lat(region[k]) for k in ("south", "north")),
    )


def named(text):
    plain = re.sub(r" CLASS [BCD]$", "", text)
    if plain == text:
        return text
    plain = plain.title()
    return NAMES.get(plain, plain)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("list", "airspace", "out"):
        p.add_argument(f"--{name}", type=Path, required=True)
    a = p.parse_args()
    west, east, south, north = edges(json.loads(a.list.read_text("utf-8")))
    found = []
    for v in json.loads(a.airspace.read_text("utf-8"))["volumes"]:
        if v["k"] not in KINDS:
            continue
        for ring, *_ in v["g"]:
            lon, lat = ring[0::2], ring[1::2]
            if max(lon) < west or min(lon) > east or max(lat) < south or min(lat) > north:
                continue
            # The last point is the first one again.
            if ring[:2] == ring[-2:]:
                ring = ring[:-2]
            low = 0 if v.get("la") else v["lo"]
            found.append(
                {"name": named(v["n"]), "kind": v["k"], "lowFt": low, "highFt": v["hi"], "ring": ring}
            )
    found.sort(key=lambda s: (KINDS.index(s["kind"]), s["name"], s["lowFt"], s["ring"]))
    lines = ",\n  ".join(json.dumps(s, separators=(", ", ": ")) for s in found)
    a.out.write_text(f"[\n  {lines}\n]\n", "utf-8", newline="\n")
    print(f"{len(found)} volumes, {a.out.stat().st_size / 1000:.0f} kB")


if __name__ == "__main__":
    main()
