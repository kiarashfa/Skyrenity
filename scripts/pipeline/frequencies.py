"""
Whom one can call at each airport, from the FAA data (U.S. public domain).

    python frequencies.py --region bay.json --raw <folder> --date 24_Dec_2026 --out ../../src/data/radio/bay.json

For simulation only, not for real navigation. Frequencies in kHz; of several the one for most aircraft.
"""

import argparse
import json
from pathlib import Path

from stations import table

# How the areas of the approach controllers are called on the radio.
AREAS = {"NORCAL": "NorCal Approach", "TRAVIS": "Travis Approach", "OAKLAND ARTCC": "Oakland Center"}
# Approach frequencies differ by direction. These are used for small aircraft where the file has several.
AREA_KHZ = {"KSFO": 135_100, "KOAK": 135_100}


def khz(text):
    try:
        v = round(float(text) * 1000)
    except ValueError:
        return None
    return v if 118_000 <= v <= 136_975 else None


def main():
    p = argparse.ArgumentParser()
    for name in ("region", "raw", "date", "out"):
        p.add_argument(f"--{name}", required=True)
    a = p.parse_args()
    airports = json.loads((Path(__file__).parent / a.region).read_text("utf-8"))["airports"]
    rows = table(Path(a.raw), a.date, "FRQ", "FRQ.csv")
    out = []
    for f in airports:
        own = [(r, k) for r in rows if r["SERVICED_FACILITY"] == f["ident"][1:] and r["SERVICED_STATE"] == "CA" and (k := khz(r["FREQ"]))]

        def of(*uses, where=lambda r: True):
            for use in uses:
                for r, k in own:
                    if r["FREQ_USE"].startswith(use) and where(r):
                        return k
            return None

        towered = any("ATCT" in r["FACILITY_TYPE"] and "NON" not in r["FACILITY_TYPE"] for r, _ in own if r["FREQ_USE"].startswith("LCL"))
        call = next((r["TOWER_OR_COMM_CALL"].title() for r, _ in own if r["TOWER_OR_COMM_CALL"]), f["name"]) if towered else f["name"]
        area = next((AREAS[r["PRIMARY_APPROACH_RADIO_CALL"]] for r, _ in own if r["PRIMARY_APPROACH_RADIO_CALL"] in AREAS), None)
        # Oakland has a tower frequency for its long runway and one for the others.
        tower = {}
        for use, name in (("LCL/P", "tower"), ("GND/P", "ground")):
            by = {r["SECTORIZATION"].removeprefix("RWY ").strip(): k for r, k in own if r["FREQ_USE"].startswith(use) and "RCAG" not in r["FACILITY_TYPE"]}
            tower[name] = by if len(by) > 1 else {"": k for k in by.values()}
            # Of several without a runway, the one for the first call.
            first = [k for r, k in own if r["FREQ_USE"] == f"{use} IC" and not r["SECTORIZATION"]]
            if first and len(by) == 1:
                tower[name] = {"": first[0]}
        entry = {
            "ident": f["ident"],
            "name": f["name"],
            "call": call,
            "towered": towered,
            "weather": of("ATIS", "D-ATIS", f"{f['ident'][1:]} AWOS"),
            "ground": tower["ground"] if towered else {},
            "tower": tower["tower"] if towered else {},
            "common": of("CTAF"),
            "area": {"call": area, "khz": AREA_KHZ.get(f["ident"]) or of("APCH/P DEP/P", "APCH/P", "CLASS", "MOUNT")},
        }
        out.append(entry)
        print(entry)
    path = Path(a.out)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"date": a.date, "fields": out}, indent=1) + "\n", "utf-8", newline="\n")


if __name__ == "__main__":
    main()
