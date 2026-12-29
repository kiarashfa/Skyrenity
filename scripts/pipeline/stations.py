"""
Radio stations and landing systems of a region from the FAA data (U.S. public domain).

    python stations.py --region bay.json --raw <folder> --date 24_Dec_2026 --out ../../src/data/stations/bay.json

The FAA gives new data every 28 days. Stations change more often than the ground does, so this list
belongs to the site and not to the region's files. For simulation only, not for real navigation.
"""

import argparse
import csv
import io
import json
import math
import zipfile
from pathlib import Path

from fetch import get

ADDRESS = "https://nfdc.faa.gov/webContent/28DaySub/extra/{}_{}_CSV.zip"
FOOT = 0.3048
# The earth of WGS84: half of its width, and how flat it is.
WIDE, FLAT = 6378137, 6.69437999014e-3
# How far each class of station is meant to reach, nautical miles.
REACH = {"T": 25, "L": 40, "H": 130, "VL": 70, "VH": 130}
# The beam of a localizer is made so wide that it covers this much on each side of the threshold.
SIDE = 350 * FOOT


def table(raw, date, kind, name):
    file = raw / "stations" / f"{date}_{kind}_CSV.zip"
    if not file.exists():
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(get(ADDRESS.format(date, kind)))
    with zipfile.ZipFile(file) as z:
        return list(csv.DictReader(io.TextIOWrapper(z.open(name), "latin1")))


def place(row, before=""):
    """Latitude, longitude (degrees) and height (m)."""
    height = row.get("SITE_ELEVATION") or row.get("ELEV") or 0
    return [round(float(row[f"{before}LAT_DECIMAL"]), 7), round(float(row[f"{before}LONG_DECIMAL"]), 7), round(float(height) * FOOT, 1)]


def east(value, side):
    return float(value or 0) * (-1 if side == "W" else 1)


def way(a, b):
    """Direction (degrees) and distance (m) between close places."""
    lat = math.radians((a[0] + b[0]) / 2)
    bent = 1 - FLAT * math.sin(lat) ** 2
    north = math.radians(b[0] - a[0]) * WIDE * (1 - FLAT) / bent**1.5
    right = math.radians(b[1] - a[1]) * WIDE / bent**0.5 * math.cos(lat)
    return math.degrees(math.atan2(right, north)) % 360, math.hypot(north, right)


def threshold(end, other):
    """Where landing begins: behind the displaced part."""
    _, length = way((end["lat"], end["lon"]), (other["lat"], other["lon"]))
    k = end["displacedFt"] * FOOT / length
    return end["lat"] + (other["lat"] - end["lat"]) * k, end["lon"] + (other["lon"] - end["lon"]) * k


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--region", required=True)
    p.add_argument("--raw", required=True)
    p.add_argument("--date", required=True, help="first day of a 28 day cycle, such as 24_Dec_2026")
    p.add_argument("--out", required=True)
    a = p.parse_args()
    raw = Path(a.raw)
    region = json.loads(Path(a.region).read_text("utf-8"))
    box = region["areas"][0]

    vors = []
    for r in table(raw, a.date, "NAV", "NAV_BASE.csv"):
        if r["NAV_TYPE"] not in ("VOR", "VOR/DME", "VORTAC") or r["NAV_STATUS"] == "SHUTDOWN":
            continue
        lat, lon, _ = at = place(r)
        if not (box["south"] < lat < box["north"] and box["west"] < lon < box["east"]):
            continue
        vors.append(
            {
                "id": r["NAV_ID"],
                "name": r["NAME"].title(),
                "khz": round(float(r["FREQ"]) * 1000),
                "at": at,
                # The station was turned to magnetic north once; the field has moved on since.
                "variation": east(r["MAG_VARN"], r["MAG_VARN_HEMIS"]),
                "reachNm": REACH.get(r["ALT_CODE"], 40),
                "dme": r["NAV_TYPE"] != "VOR",
            }
        )

    # Airports outside of Alaska and Hawaii have the letter K before their local name.
    fields = {f["ident"].removeprefix("K"): f for f in region["airports"]}
    part = {k: {} for k in ("GS", "DME")}
    for kind, found in part.items():
        for r in table(raw, a.date, "ILS", f"ILS_{kind}.csv"):
            if r["ARPT_ID"] in fields and r["COMPONENT_STATUS"].startswith("OPERATIONAL"):
                found[r["ARPT_ID"], r["RWY_END_ID"]] = r
    ils = []
    for r in table(raw, a.date, "ILS", "ILS_BASE.csv"):
        field = fields.get(r["ARPT_ID"])
        if not field or not r["COMPONENT_STATUS"].startswith("OPERATIONAL"):
            continue
        name = r["RWY_END_ID"].lstrip("0")
        runway = next(w for w in field["runways"] if name in [e["name"] for e in w["ends"]])
        end, other = sorted(runway["ends"], key=lambda e: e["name"] != name)
        at = place(r)
        course = (float(r["APCH_BEAR"]) + east(r["MAG_VAR"], r["MAG_VAR_HEMIS"])) % 360
        exact, far = way(threshold(end, other), at)
        off = (exact - course + 180) % 360 - 180
        # Most antennas stand on the line of the runway: then the line is the more exact number.
        if abs(off) < 0.6:
            course = exact
        half = min(3.0, math.degrees(math.atan(SIDE / far)))
        one = {
            "id": r["ILS_LOC_ID"],
            "airport": field["ident"],
            "runway": name,
            "khz": round(float(r["LOC_FREQ"]) * 1000),
            "at": at,
            "course": round(course, 3),
            "half": round(half, 3),
            "back": r["BK_COURSE_STATUS_CODE"] == "Y",
        }
        key = r["ARPT_ID"], r["RWY_END_ID"]
        if g := part["GS"].get(key):
            one["glide"] = {"at": place(g), "angle": float(g["G_S_ANGLE"])}
        if d := part["DME"].get(key):
            one["dme"] = place(d)
        ils.append(one)
        print(one["airport"], name, one["id"], one["khz"], f"course {course:.2f}, off the runway by {off:.2f}, {far:.0f} m, half {half:.2f}", "glide" if g else "")

    airports = []
    for f in region["airports"]:
        ends = [e for r in f["runways"] for e in r["ends"]]
        middle = [sum(e[k] for e in ends) / len(ends) for k in ("lat", "lon")]
        runways = [
            {
                "names": [e["name"] for e in r["ends"]],
                "ends": [[round(e["lat"], 6), round(e["lon"], 6)] for e in r["ends"]],
                "feet": round(way(*[(e["lat"], e["lon"]) for e in r["ends"]])[1] / FOOT),
            }
            for r in f["runways"]
        ]
        height = round(sum(e["elevationFt"] for e in ends) / len(ends) * FOOT, 1)
        airports.append({"id": f["ident"], "name": f["name"], "at": [round(middle[0], 6), round(middle[1], 6), height], "runways": runways})

    # One line for each entry keeps later changes easy to read.
    lines = lambda rows: ",\n".join("    " + json.dumps(r, ensure_ascii=False) for r in rows)
    parts = [f'  "date": "{a.date}"'] + [f'  "{k}": [\n{lines(v)}\n  ]' for k, v in (("vors", vors), ("ils", ils), ("airports", airports))]
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("{\n" + ",\n".join(parts) + "\n}\n", "utf-8")
    print(len(vors), "stations", len(ils), "landing systems", len(airports), "airports", out.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
