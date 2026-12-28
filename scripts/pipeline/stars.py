"""
Makes the list of stars for the night sky from the Bright Star Catalogue, 5th revised edition (Hoffleit and
Warren, 1991), in the text form that the Smithsonian Astrophysical Observatory keeps
(http://tdc-www.harvard.edu/catalogs/bsc5.html).

    python stars.py --catalog <bsc5.dat.gz> --out <built>/assets-core/scenery/sky

Output, little endian: the number of stars, then six bytes for each star, the brightest first:
right ascension (16 bits for the whole circle), declination (16 bits, signed, for 90 degrees),
magnitude ((V + 2) * 25), color index ((B-V + 0.5) * 100).
"""

import argparse
import gzip
import struct
from pathlib import Path

CREDIT = """# Sky

- **Stars:** Bright Star Catalogue, 5th Revised Ed. (Hoffleit D., Warren W.H. Jr., 1991), kept by the [Smithsonian Astrophysical Observatory](http://tdc-www.harvard.edu/catalogs/bsc5.html). Places, brightness and colors, packed.
"""


def number(text, otherwise=None):
    text = text.strip()
    return float(text) if text else otherwise


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--catalog", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    a = p.parse_args()
    stars = []
    with gzip.open(a.catalog, "rt", encoding="ascii", errors="replace") as f:
        for line in f:
            line = line.rstrip("\n").ljust(197)
            magnitude = number(line[102:107])
            # A few entries are no stars, or lost ones: they have no place.
            if magnitude is None or not line[75:77].strip():
                continue
            hours = float(line[75:77]) + float(line[77:79]) / 60 + float(line[79:83]) / 3600
            up = float(line[84:86]) + float(line[86:88]) / 60 + float(line[88:90]) / 3600
            stars.append((magnitude, hours / 24, -up if line[83] == "-" else up, number(line[109:114], 0.6)))
    if not 9000 < len(stars) < 9200:
        raise SystemExit(f"{len(stars)} stars: this is not the expected catalog")
    stars.sort()
    byte = lambda v: max(0, min(255, round(v)))
    out = struct.pack("<I", len(stars)) + b"".join(
        struct.pack("<HhBB", int(ra * 65536) % 65536, round(dec / 90 * 32767), byte((m + 2) * 25), byte((bv + 0.5) * 100))
        for m, ra, dec, bv in stars
    )
    a.out.mkdir(parents=True, exist_ok=True)
    (a.out / "stars.bin").write_bytes(out)
    (a.out / "SOURCES.md").write_text(CREDIT, encoding="utf-8")
    m, ra, dec, _ = stars[0]
    print(f"{len(stars)} stars, {len(out)} bytes; brightest: magnitude {m}, {ra * 24:.2f} h, {dec:.2f} degrees")


if __name__ == "__main__":
    main()
