# World data

These scripts turn open data into the files that the simulator loads. A region is described by one file, such as [`bay.json`](bay.json); everything else is downloaded or worked out.

Needed: Python 3.13 with `numpy`, `scipy`, `pillow` and `pyarrow`, 16 GB of memory, and about 20 GB of free disk space for a region the size of the Bay.

## 1. Describe the region

Copy `bay.json` and change:

- `name` (one lowercase word, it names the folders) and `title` (what players read).
- `areas`: boxes in degrees with the level of detail inside. The first covers everything as far as the eye reaches, later ones are smaller and finer: 13 for the country, 15 for towns, 16 for a city center.
- `airports`, with `airportAreas` for the fine ground around them.
- `credits` for all sources.

Each level more takes four times the space. Build the coarse levels first and look at the size.

## 2. Download

```sh
python scripts/pipeline/fetch.py --region <region>.json --raw <raw>
python scripts/pipeline/runways.py --region <region>.json --raw <raw> --date 24_Dec_2026
python scripts/pipeline/stations.py --region <region>.json --raw <raw> --date 24_Dec_2026 --out src/data/stations/<region>.json
```

`stations.py` writes the radio stations and landing systems. They change every few weeks, so they belong to the site, not to the files of the region; name a new region in `src/data/stations/index.ts`.

An interrupted download goes on where it stopped. `--layer` takes single layers. The sources for heights, pictures, tree heights and runways cover the United States; a region elsewhere needs others.

## 3. Build

```sh
python scripts/pipeline/region.py --region <region>.json --raw <raw> --out <built>
```

One command runs all parts in the right order:

| Part | Needs | Bay, 16 GB of memory |
| --- | --- | --- |
| `build` | the raw folder | 70 min the first time, then 8 min |
| `roads` | `build` | 1.5 min |
| `city` | `roads` (buildings end below bridges) | 4 min |
| `landmarks` | `build` | a few seconds |
| `airfield`, `harbors`, `trees` | `city`, `roads` | side by side, about 12 min |
| `lamps` | `city`, `roads` | street lamps, red lamps on towers, course of far traffic; 4 min |
| `chart` | `build` | a few seconds |

The first build is slow because every picture is compressed. Finished pictures stay in `<raw>/encoded` and are used again, so keep that folder.

The map on which flights are planned belongs to the site. Make it when the region is finished:

```sh
python scripts/pipeline/relief.py --region <region>.json --raw <raw> --pack <built>/<region> --out public/map/<region> --list src/data/map/<region>.json
```

The airspace over that map comes from one file for the whole country; its head says where to get it:

```sh
python scripts/pipeline/airspace.py --list src/data/map/<region>.json --airspace <file> --out src/data/map/<region>-airspace.json
```

After a change only the parts from there on have to run: `--from roads`, for example. Single squares and airports can be done alone with `--only` of `trees.py` and `airfield.py`.

### Memory

`region.py` measures the free memory, starts as many processes as fit, and stops a part and goes on with half as many when it runs short. Start the parts through it, not by hand side by side. When a script is changed or a region is larger:

- **Never keep everything that was opened.** Pictures and height tiles go through a store that forgets the oldest ones (`keep` in `city.py`).
- **Work large maps in strips** (`strips` and `distance` in `airfield.py`). A large airport has more than 50 million cells of half a meter; one map of ordinary numbers for it takes 430 MB.
- **Start processes with `workers()`** from `tilemath.py`. It obeys the limit of `region.py` and keeps the math library from setting memory aside for every core in every process.
- **More processes are not always faster.** The buildings of the Bay took 4 minutes with four and 7 minutes with eight that filled the memory.
- Measure a new or changed part once and write its need into `NEEDS` in `region.py`.

## Terminals

```sh
python scripts/pipeline/terminals.py --pack <built>/<region> --raw <raw>/<region> --out src/data/terminals/<region>.json
```

Outlines and heights of the terminals at large airports, and the lines of their jet bridges. Style, color and title of each are chosen in the script. Run it again after the city or the airports of the region have changed.

The bridge itself comes from a free model of [tevy.dev](https://tevy.dev) (CC0):

```sh
node scripts/pipeline/bridge.mjs <folder of the model> <built>/assets-core/airports
```

Vehicles, small gear and people around the gates come from free models of the same place, cones, belt loaders, power units and light towers from shapes of our own:

```sh
node scripts/pipeline/gear.mjs <folder of the models> <built>/assets-core/gear
```

Where the vehicles wait is chosen once for each gate, so that they get to every usual type of aircraft and back without touching anything. Run it again after the terminals, the stands or the sizes in `src/world/service.ts` have changed; it takes about four minutes. `terminals.py --around <around.json>` writes the outlines of the buildings that it needs.

```sh
npx rolldown scripts/pipeline/yards.ts --platform node --file <yards.mjs>
node <yards.mjs> <around.json> <built>/assets-core/aircraft/parked/index.json <part.json> <airport> <part/parts> <built>/<region>/airports/<airport>.<hash>.lamps
node <yards.mjs> <around.json> <built>/assets-core/aircraft/parked/index.json src/data/terminals/yards.json join <part.json>...
```

## Hangars

```sh
python scripts/pipeline/hangars.py --pack <built>/<region> --raw <raw>/<region> --out src/data/airfields/<region>.json
```

Outlines, floors and doors of all hangars that OpenStreetMap knows, and a place for the fuel point of each small airfield. The site takes the plain buildings of the city away there. Which doors are open, colors and what stands inside is decided by the site. Run it again after the city or the airports of the region have changed; it takes about three minutes.

## Voices on the radio

All that can be said is listed by the site itself, spoken once by each reader, checked by a speech recognizer and packed into one file per reader. After a change of the phrases, airlines or airports only what is new is spoken.

```sh
node scripts/pipeline/radio-words.ts <words.json>
python scripts/pipeline/voices/record.py --words <words.json> --model <Kokoro> --sounds <phonemizer> --listen <tinyasr> --out <takes>
python scripts/pipeline/voices/pack.py --takes <takes> --words <words.json> --out <built>/assets-core/voices
```

Needed as well: `onnxruntime`, `ffmpeg` with `libopus`, [Kokoro-82M](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) (`model.onnx` and `voices`), the npm package `phonemizer`, and tinyasr with its English model. Ten readers take about two hours; it can be stopped at any time.

## 4. Look at it

Numbers do not show a road that ends in the air. Before publishing, look at every airport, every large bridge, some freeway junctions, harbors and shores, and at a hundred places by chance from 60 to 500 m above the ground.

## 5. Keep the folders tidy

A region is sorted by kind, and nothing but its table of contents lies loose at the top:

```
<region>/
  index.<mark>.json
  ground/      squares by level, coarse maps, map picture
  airports/  city/  harbors/  lamps/  landmarks/  roads/  trees/
```

Shared files follow the same rule: `aircraft/<model>`, `scenery/<kind>`, `vehicles/<kind>`. A new kind of file gets a folder of its own with a `SOURCES.md`, never a place beside the others. Names of folders are plain words in lowercase. Decide this before the first publication: every file that moves later has to be downloaded again.

## 6. Publish

```sh
python scripts/pipeline/publish.py --pack <built>/<name> --out <clone of the data repository> --manifest src/platform/packs.json
```

Every published file carries a mark of its content in its name (`index.0c7513ac52.json`) and never changes. Browsers may therefore keep it for good, and a new edition can never be mixed up with an old one. The manifest of the site names the table of contents, so the data has to be online before the site that asks for it. Each file stays below 24 MB and a repository below 900 MB. The English model of the recognizer is larger and lies there in two pieces, which the site joins again: `split -n 2 --numeric-suffixes=1 -a 1 --additional-suffix=.bin english.bin english-`.
