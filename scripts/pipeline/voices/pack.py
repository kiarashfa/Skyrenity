"""Puts the recordings of each reader into one small file for the shared pack.

    python pack.py --takes <takes> --words <words.json> --out <built>/assets-core/voices [--readers bella,emma]

The file: length of the list (4 bytes, little end first), the list as JSON {text: [start, bytes]}, then the recordings,
each one an Ogg file. Needs ffmpeg with libopus.
"""
import argparse, json, struct, subprocess, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

# The radio lets only a narrow band through, so little is needed.
CODEC = ["-c:a", "libopus", "-b:a", "16k", "-vbr", "on", "-application", "voip", "-frame_duration", "60", "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact"]


def encode(file):
    """The packed take. It is kept beside the take, as long as that does not change."""
    done = file.with_suffix(".ogg")
    if not done.exists() or done.stat().st_mtime < file.stat().st_mtime:
        r = subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", str(file), *CODEC, "-f", "ogg", "-"], capture_output=True, check=True)
        done.write_bytes(r.stdout)
    return done.read_bytes()


def main():
    p = argparse.ArgumentParser()
    for name in ("takes", "words", "out"):
        p.add_argument(f"--{name}", required=True)
    p.add_argument("--readers", default="")
    a = p.parse_args()
    words, out, start = json.loads(Path(a.words).read_text("utf-8")), Path(a.out), time.time()
    out.mkdir(parents=True, exist_ok=True)
    for reader in a.readers.split(",") if a.readers else sorted(f.name for f in Path(a.takes).iterdir()):
        folder = Path(a.takes) / reader
        notes = json.loads((folder / "notes.json").read_text("utf-8"))
        # Takes of an older list stay in the folder, but are not packed.
        want = words["uk" if reader in ("emma", "george") else "us"]
        have = [w for w in want if w in notes]
        with ThreadPoolExecutor(4) as pool:
            files = list(pool.map(lambda w: encode(folder / f"{notes[w][0]}.s16"), have))
        table, at = {}, 0
        for w, data in zip(have, files):
            table[w] = [at, len(data)]
            at += len(data)
        head = json.dumps(table, separators=(",", ":")).encode()
        (out / f"{reader}.bin").write_bytes(struct.pack("<I", len(head)) + head + b"".join(files))
        seconds = sum(notes[w][4] for w in have)
        print(f"{reader}: {len(have)} of {len(want)} pieces, {seconds / 60:.1f} minutes, {(4 + len(head) + at) / 1e6:.2f} MB, {time.time() - start:.0f} s", flush=True)


if __name__ == "__main__":
    main()
