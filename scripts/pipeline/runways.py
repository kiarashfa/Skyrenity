"""
Fills in the runways of a region's airports from the FAA airport data (U.S. public domain).

    python runways.py --region bay.json --raw <folder> --date 24_Dec_2026

Position, size, thresholds and kind of markings come from the FAA and are written anew each time.
What the FAA data does not hold is kept when it was set by hand: a bar across the threshold, paved
overruns, edge lines and aiming points. New runways start with what is usual for their kind.
"""

import argparse
import csv
import io
import json
import zipfile
from pathlib import Path

from fetch import get

ADDRESS = "https://nfdc.faa.gov/webContent/28DaySub/extra/{}_APT_CSV.zip"
MARKINGS = {"PIR": "precision", "NPI": "nonprecision", "BSC": "basic"}
SURFACES = {"ASPH": "asphalt", "CONC": "concrete", "ASPH-CONC": "asphalt"}
# Instrument runways of at least this length have aiming points.
AIMING_FROM_FT = 4200


def table(archive, name):
    return csv.DictReader(io.TextIOWrapper(archive.open(name), "latin1"))


def runway(row, ends, before):
    known = {e["name"]: e for r in before for e in r["ends"]}
    out, precise = [], False
    for e in ends:
        # Single digits are painted without a zero in the United States.
        name = e["RWY_END_ID"].lstrip("0")
        old = known.get(name, {})
        displaced = int(e["DISPLACED_THR_LEN"] or 0)
        markings = MARKINGS.get(e["RWY_MARKING_TYPE_CODE"], "basic")
        precise = precise or markings == "precision"
        out.append(
            {
                "name": name,
                "lat": float(e["LAT_DECIMAL"]),
                "lon": float(e["LONG_DECIMAL"]),
                "elevationFt": float(e["RWY_END_ELEV"]),
                "displacedFt": displaced,
                "markings": markings,
                "bar": old.get("bar", displaced > 0),
                "overrunFt": old.get("overrunFt", 0),
            }
        )
    names = {e["name"] for e in out}
    old = next((r for r in before if {e["name"] for e in r["ends"]} == names), {})
    plain = all(e["markings"] == "basic" for e in out)
    return {
        "widthFt": int(row["RWY_WIDTH"]),
        "surface": SURFACES.get(row["SURFACE_TYPE_CODE"], "asphalt"),
        "ends": out,
        "edgeLines": old.get("edgeLines", precise),
        "aimingPoints": old.get("aimingPoints", precise or (not plain and int(row["RWY_LEN"]) >= AIMING_FROM_FT)),
    }


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--region", required=True)
    p.add_argument("--raw", required=True)
    p.add_argument("--date", required=True, help="first day of a 28 day cycle, such as 24_Dec_2026")
    a = p.parse_args()
    file = Path(a.raw) / "runways" / f"{a.date}.zip"
    if not file.exists():
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(get(ADDRESS.format(a.date)))
    region = json.loads(Path(a.region).read_text("utf-8"))
    wanted = {f["ident"]: f for f in region["airports"]}
    with zipfile.ZipFile(file) as z:
        sites = {b["SITE_NO"]: wanted[b["ICAO_ID"]] for b in table(z, "APT_BASE.csv") if b["ICAO_ID"] in wanted}
        ends = {}
        for e in table(z, "APT_RWY_END.csv"):
            if e["SITE_NO"] in sites:
                ends.setdefault((e["SITE_NO"], e["RWY_ID"]), []).append(e)
        found = {}
        for r in table(z, "APT_RWY.csv"):
            # Helicopter pads have one end only.
            pair = ends.get((r["SITE_NO"], r["RWY_ID"]), [])
            if len(pair) == 2:
                airport = sites[r["SITE_NO"]]
                found.setdefault(airport["ident"], []).append(runway(r, pair, airport.get("runways", [])))
    missing = set(wanted) - set(found)
    assert not missing, f"not in the FAA data: {missing}"
    for ident, runways in found.items():
        wanted[ident]["runways"] = runways
        print(ident, ", ".join("/".join(e["name"] for e in r["ends"]) for r in runways))
    Path(a.region).write_text(json.dumps(region, indent=2, ensure_ascii=False) + "\n", "utf-8")


if __name__ == "__main__":
    main()
