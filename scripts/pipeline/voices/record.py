"""Records everything that can be said on the radio, piece by piece, and checks that it can be understood.

    node scripts/pipeline/radio-words.ts <words.json>
    python record.py --words <words.json> --model <folder of Kokoro> --sounds <folder of phonemizer>
                     --listen <folder of tinyasr> --out <takes> [--readers bella,emma] [--minutes 30]

Speech: Kokoro-82M (Apache 2.0). Each piece is spoken once; if a speech recognizer does not understand it, it is
spoken again in other ways, and the clearest take stays. Finished pieces are kept, so it can be stopped at any time.
"""
import argparse, hashlib, json, os, re, subprocess, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import onnxruntime as ort

HERE = Path(__file__).parent
RATE = 24000
# Two names are a mix of both, half and half.
READERS = {
    "bella": "af_bella", "heart": "af_heart", "sarah": "af_sarah", "michael": "am_michael", "fenrir": "am_fenrir",
    "nicole": "af_nicole+af_sarah", "adam": "am_adam", "puck": "am_puck", "emma": "bf_emma", "george": "bm_george",
}
# How a piece is put before the reader, and how fast: the first one is usual, the others help where it was unclear.
WAYS = ((lambda t, e: t + e, 1.18), (lambda t, e: t + e, 1.0), (lambda t, e: f"\u2026 {t} \u2026", 1.1), (lambda t, e: t + ".", 0.9))

SIGNS = dict(zip(';:,.!?"() ', (1, 2, 3, 4, 5, 6, 11, 12, 13, 16))) | {"\u2014": 9, "\u2026": 10}
for t in "A24 I25 O31 Q33 S35 T36 W39 Y41 a43 b44 c45 d46 e47 f48 h50 i51 j52 k53 l54 m55 n56 o57 p58 q59 r60 s61 t62 u63 v64 w65 x66 y67 z68".split():
    SIGNS[t[0]] = int(t[1:])
SIGNS |= {chr(int(k, 16)): v for k, v in {"251": 69, "250": 70, "252": 71, "e6": 72, "3b2": 75, "254": 76, "f0": 81, "2a4": 82, "259": 83, "25a": 85, "25b": 86, "25c": 87, "261": 92, "268": 101, "26a": 102, "14b": 112, "3b8": 119, "279": 123, "27e": 125, "283": 131, "2a7": 133, "28a": 135, "28c": 138, "292": 147, "294": 148, "2c8": 156, "2cc": 157, "2d0": 158, "1d7b": 177}.items()}


# Names that the dictionary gets wrong, by its own sounds.
NAMES = {
    "nˈɑːpə": "nˈæpə", "nˈoʊvətˌoʊ": "nəvˈɑːɾoʊ", "kəŋkˈoːɹd": "kˈɑːŋkɚd",
    "ˈʌps": "jˌuːpˌiːˈɛs", "kˈæntəz": "kwˈɑːntəs", "lʌfθˈænsə": "lˈʊfthˌɑːnzə", "lʌfθˈansə": "lˈʊfthˌanzə",
    "kˈæθeɪ": "kˌæθˈeɪ", "hoʊsˈeɪ": "hoʊzˈeɪ", "pˈɪlæɾəs": "pɪlˈɑːɾəs", "pˈɑːloʊ ˈæltoʊ": "pˈæloʊ ˈæltoʊ",
    "ɛmbɹˈɑːɹ": "ˌɛmbɹˈɛɹ", "ˈɛmᵻɹˌeɪts": "ˈɛmɚɹəts", "fˈɛd ˈɛks": "fˈɛdˌɛks", "nˈɔːɹ kˈæl": "nˈɔːɹkˌæl",
    "kwᵻbˈɛk": "kəbˈɛk", "kwɪbˈɛk": "kəbˈɛk",
}


def sounds(texts, lang, folder):
    """The sounds of each text, with its punctuation."""
    parts = [re.split(r"([,.;:!?\u2026]+)", t) for t in texts]
    silent = lambda p: re.match(r"[,.;:!?\u2026]", p)
    words = [p for ps in parts for p in ps if p.strip() and not silent(p)]
    r = subprocess.run(["node", str(HERE / "sounds.mjs"), folder], input=json.dumps([{"text": w, "lang": lang} for w in words]), capture_output=True, text=True, encoding="utf-8", check=True)
    said = iter(json.loads(r.stdout))
    out = []
    for ps in parts:
        s = "".join(p[0] + " " if silent(p) else next(said).strip() if p.strip() else "" for p in ps).strip()
        for a, b in (("\u02b2", "j"), ("r", "\u0279"), ("x", "k"), ("\u026c", "l"), ("n\u02c8a\u026anti", "n\u02c8a\u026andi")):
            s = s.replace(a, b)
        for a, b in NAMES.items():
            s = s.replace(a, b)
        out.append(s)
    return out


ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = dict(zip("twenty thirty forty fifty sixty seventy eighty ninety".split(), range(2, 10)))
SAME = {"sessna": "cessna", "alpha": "alfa", "juliet": "juliett", "juliette": "juliett", "niner": "nine", "whisky": "whiskey", "xray": "x-ray", "centre": "center", "won": "one", "to": "two", "too": "two", "for": "four", "brava": "bravo",
        # Names that are said well and written as they sound.
        "conquered": "concord", "nevado": "novato", "luftanza": "lufthansa", "knap": "nap", "siris": "cirrus", "sitabria": "citabria", "setabria": "citabria"}


def plain(text):
    """As written by somebody who only counts what is heard: figures for numbers, no spaces."""
    words = [SAME.get(w, w) for w in re.findall(r"[a-z0-9]+(?:[-'][a-z]+)?", text.lower().replace(",000", " thousand").replace(".", " "))]
    out = ""
    for k, w in enumerate(words):
        after = words[k + 1] if k + 1 < len(words) else ""
        if w in ONES: out += str(ONES.index(w))
        elif w in TENS: out += str(TENS[w]) + ("" if after in ONES[1:10] else "0")
        elif w == "hundred": out += "00"
        elif w == "thousand": out += "000"
        elif w != "point": out += w
    return re.sub(r"[-']", "", out)


def apart(a, b):
    """Letters that differ between two texts."""
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        old, row = row, [i] + [0] * len(b)
        for j, y in enumerate(b, 1):
            row[j] = min(old[j] + 1, row[j - 1] + 1, old[j - 1] + (x != y))
    return row[-1]


def trim(a, floor=0.02, keep=0.03):
    loud = np.flatnonzero(np.abs(a) > floor * np.abs(a).max() / 0.5)
    k = int(keep * RATE)
    return a[max(0, loud[0] - k): loud[-1] + k] if len(loud) else a


def level(a):
    """All pieces equally loud, soft at both ends."""
    loud = np.abs(a) > 0.1 * np.abs(a).max()
    a = a * (0.11 / max(1e-4, float(np.sqrt(np.mean(a[loud] ** 2)))))
    a = a / max(1.0, np.abs(a).max() / 0.97)
    k = int(0.006 * RATE)
    a[:k] *= np.linspace(0, 1, k)
    a[-k:] *= np.linspace(1, 0, k)
    return a.astype(np.float32)


def main():
    p = argparse.ArgumentParser()
    for name in ("words", "model", "sounds", "listen", "out"):
        p.add_argument(f"--{name}", required=True)
    p.add_argument("--readers", default=",".join(READERS))
    p.add_argument("--minutes", type=float, default=600)
    p.add_argument("--threads", type=int, default=6)
    p.add_argument("--only", type=int, default=0)
    a = p.parse_args()
    start = time.time()
    words = json.loads(Path(a.words).read_text("utf-8"))
    o = ort.SessionOptions()
    o.intra_op_num_threads = a.threads
    # Threads that wait give the processor back; so two runs side by side get more done.
    o.add_session_config_entry("session.intra_op.allow_spinning", "0")
    model = ort.InferenceSession(str(Path(a.model) / "model.onnx"), o, providers=["CPUExecutionProvider"])
    names = [i.name for i in model.get_inputs()]
    ear = subprocess.Popen(["node", str(HERE / "listen.mjs"), a.listen], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8", bufsize=1)
    for reader in a.readers.split(","):
        voice, uk = READERS[reader], reader in ("emma", "george")
        out = Path(a.out) / reader
        out.mkdir(parents=True, exist_ok=True)
        note = out / "notes.json"
        notes = json.loads(note.read_text("utf-8")) if note.exists() else {}
        todo = [w for w in words["uk" if uk else "us"] if w not in notes]
        if a.only:
            todo = todo[:: max(1, len(todo) // a.only)][: a.only]
        style = np.mean([np.fromfile(Path(a.model) / f"voices/{v}.bin", np.float32) for v in voice.split("+")], axis=0, dtype=np.float32).reshape(-1, 1, 256)
        tries = [[how(w.rstrip("."), "." if w.endswith(".") else ",") for how, _ in WAYS] for w in todo]
        flat = iter(sounds([t for row in tries for t in row], "en-gb" if uk else "en-us", a.sounds))
        phones = {w: [next(flat) for _ in WAYS] for w in todo}
        tmp, begun, spoken = out / f"ear-{os.getpid()}", time.time(), 0

        def speak(w, k):
            ids = [SIGNS[c] for c in phones[w][k] if c in SIGNS]
            sound = model.run(None, dict(zip(names, (np.array([[0, *ids, 0]], np.int64), style[len(ids)], np.array([WAYS[k][1]], np.float32)))))[0]
            return level(trim(sound.reshape(-1)))

        def judge(w, k, sound):
            """How much of it was misunderstood: 0 is nothing."""
            # The recognizer wants 16 kHz: two of three samples, after a soft low pass.
            soft = np.convolve(sound, np.hanning(5) / np.hanning(5).sum(), "same")
            at = np.arange(int(len(sound) * 2 / 3)) * 1.5
            np.interp(at, np.arange(len(soft)), soft).astype(np.float32).tofile(tmp)
            ear.stdin.write(f"{tmp}\n")
            ear.stdin.flush()
            heard, want = ear.stdout.readline().strip(), plain(w)
            # What is very short is played twice to the recognizer.
            if heard.startswith("2:"): heard, want = heard[2:], want * 2
            wrong = apart(want, plain(heard)) / len(want)
            if not 0.03 < len(sound) / RATE / (len(w) + 3) < 0.16: wrong += 0.3
            return wrong, k, heard, sound

        for first in range(0, len(todo), 40):
            best, left = {}, todo[first: first + 40]
            for k in range(len(WAYS)):
                # While one piece is spoken, the one before is listened to.
                with ThreadPoolExecutor(1) as listener:
                    results = {w: listener.submit(judge, w, k, speak(w, k)) for w in left}
                    spoken += len(left)
                    for w, r in results.items():
                        r = r.result()
                        if w not in best or r[0] < best[w][0] - 0.02: best[w] = r
                left = [w for w in left if best[w][0] >= 0.09]
            for w, (wrong, k, heard, sound) in best.items():
                name = hashlib.sha256(w.encode()).hexdigest()[:12]
                (sound * 32767).astype("<i2").tofile(out / f"{name}.s16")
                notes[w] = [name, round(wrong, 3), k, heard, round(len(sound) / RATE, 3)]
            note.write_text(json.dumps(notes, ensure_ascii=False, indent=0), "utf-8")
            if time.time() - start > a.minutes * 60:
                print(reader, len(notes), "pieces, time is up")
                return ear.stdin.close()
        tmp.unlink(missing_ok=True)
        poor = [w for w in notes if notes[w][1] >= 0.35]
        print(f"{reader}: {len(notes)} pieces, {len(todo)} new with {spoken} takes in {time.time() - begun:.0f} s, {len(poor)} unclear", flush=True)
    ear.stdin.close()


if __name__ == "__main__":
    main()
