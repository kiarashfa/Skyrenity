"""
Builds a whole region: runs all scripts of the pipeline in their order, side by side where they do not
need each other, with as many processes as the free memory allows.

    python region.py --region bay.json --raw <folder> --out <folder> [--from city] [--processes 12]

Keeps an eye on the memory. When it runs short, the running parts are stopped and started again one
after the other with half as many processes. --from leaves out what is finished already.
"""

import argparse
import ctypes
import json
import os
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).parent
# Parts in one row run at the same time. Roads come before the city: buildings end below their decks.
ROWS = (("build",), ("roads",), ("city",), ("landmarks",), ("airfield", "harbors", "trees"), ("lamps",), ("chart",))
# Memory in GB of the script itself, and of each process that it starts.
NEEDS = {"build": (5.0, 0.6), "roads": (4.0, 0.2), "city": (4.5, 0.3), "airfield": (0.2, 1.8), "harbors": (0.5, 0), "trees": (0.2, 0.25), "lamps": (2.5, 0)}
# Parts that write their place into the list of the pack.
NAMED = ("city", "roads", "trees", "harbors", "lamps")
# Always left to the rest of the computer, GB.
SPARE_FREE, SPARE_PROMISED = 1.5, 2.2


def memory():
    """GB of memory that are free now, and GB that can still be promised to programs."""
    if os.name == "nt":

        class Status(ctypes.Structure):
            _fields_ = [("size", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
                (k, ctypes.c_ulonglong) for k in ("total", "free", "all_total", "all_free", "own_total", "own_free", "more")
            ]

        s = Status()
        s.size = ctypes.sizeof(Status)
        ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(s))
        return s.free / 1e9, s.all_free / 1e9
    lines = dict(line.split(":") for line in Path("/proc/meminfo").read_text().splitlines())
    free = int(lines["MemAvailable"].split()[0]) / 1e6
    return free, free + int(lines["SwapFree"].split()[0]) / 1e6


def share_out(row, most):
    """How many processes each part of a row gets."""
    room = memory()[1] - SPARE_PROMISED - 1.0 - sum(NEEDS.get(p, (0.5, 0))[0] for p in row)
    counts = {p: 1 for p in row}
    # One after the other gets one more, as long as there is room.
    room -= sum(NEEDS.get(p, (0, 0))[1] for p in row)
    grown = True
    while grown and sum(counts.values()) < most + len(row) - 1:
        grown = False
        for p in row:
            need = NEEDS.get(p, (0, 0))[1]
            if need and room > need and counts[p] < most and sum(counts.values()) < most + len(row) - 1:
                counts[p], room, grown = counts[p] + 1, room - need, True
    return counts


def stop(process):
    if os.name == "nt":
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(process.pid)], capture_output=True)
    else:
        process.kill()
    process.wait()


def run(row, counts, a, pack):
    """Runs parts at the same time. Gives those that had to be stopped."""
    running, start = {}, time.time()
    for part in row:
        command = [sys.executable, "-u", str(HERE / f"{part}.py")]
        if part == "build":
            command += ["--region", a.region, "--raw", a.raw, "--out", a.out]
        else:
            command += ["--pack", str(pack)] + ([] if part == "chart" else ["--raw", a.raw])
        low = {"creationflags": subprocess.BELOW_NORMAL_PRIORITY_CLASS} if os.name == "nt" else {}
        running[part] = subprocess.Popen(command, env={**os.environ, "PIPELINE_WORKERS": str(counts[part]), "PYTHONDONTWRITEBYTECODE": "1", "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"}, **low)
    print(f"== {' + '.join(f'{p} ({counts[p]})' for p in row)} {time.strftime('%H:%M:%S')}", flush=True)
    least = memory()
    while running:
        time.sleep(0.4)
        now = memory()
        least = tuple(map(min, least, now))
        if now[0] < SPARE_FREE or now[1] < SPARE_PROMISED:
            for p in running.values():
                stop(p)
            print(f"   memory ran short ({now[0]:.1f} GB free, {now[1]:.1f} GB to promise): {', '.join(running)} stopped", flush=True)
            return list(running)
        for part, p in list(running.items()):
            if p.poll() is not None:
                del running[part]
                print(f"   {part}: {time.time() - start:.0f} s, least memory {least[0]:.1f} GB free, {least[1]:.1f} GB to promise", flush=True)
                if p.returncode:
                    for other in running.values():
                        stop(other)
                    sys.exit(f"{part} failed")
    return []


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--region", required=True)
    parser.add_argument("--raw", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--from", dest="first", choices=[p for row in ROWS for p in row], default="build")
    parser.add_argument("--processes", type=int, default=max(4, (os.cpu_count() or 8) * 3 // 5))
    a = parser.parse_args()
    pack, start = Path(a.out) / json.loads(Path(a.region).read_text("utf-8"))["name"], time.time()
    first = next(k for k, row in enumerate(ROWS) if a.first in row)
    for k, row in enumerate(ROWS[first:]):
        if not k:
            row = row[row.index(a.first) :]
        counts = share_out(row, a.processes)
        for part in run(row, counts, a, pack):
            n = counts[part]
            while run((part,), {part: n}, a, pack):
                if n == 1:
                    sys.exit(f"{part} does not fit into the memory: close some programs and go on with --from {part}")
                n = max(1, n // 2)
                time.sleep(5)
    # Parts that ended at the same moment could have overwritten each other's line.
    index = json.loads((pack / "index.json").read_text("utf-8"))
    for name in NAMED:
        if index.get(name) != f"{name}/index.json":
            index[name] = f"{name}/index.json"
            (pack / "index.json").write_text(json.dumps(index, separators=(",", ":")), "utf-8")
    print(f"== done after {(time.time() - start) / 60:.0f} min", flush=True)


if __name__ == "__main__":
    main()
