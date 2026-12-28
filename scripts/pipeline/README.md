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
```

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
| `chart` | `build` | a few seconds |

The first build is slow because every picture is compressed. Finished pictures stay in `<raw>/encoded` and are used again, so keep that folder.

After a change only the parts from there on have to run: `--from roads`, for example. Single squares and airports can be done alone with `--only` of `trees.py` and `airfield.py`.

### Memory

`region.py` measures the free memory, starts as many processes as fit, and stops a part and goes on with half as many when it runs short. Start the parts through it, not by hand side by side. When a script is changed or a region is larger:

- **Never keep everything that was opened.** Pictures and height tiles go through a store that forgets the oldest ones (`keep` in `city.py`).
- **Work large maps in strips** (`strips` and `distance` in `airfield.py`). A large airport has more than 50 million cells of half a meter; one map of ordinary numbers for it takes 430 MB.
- **Start processes with `workers()`** from `tilemath.py`. It obeys the limit of `region.py` and keeps the math library from setting memory aside for every core in every process.
- **More processes are not always faster.** The buildings of the Bay took 4 minutes with four and 7 minutes with eight that filled the memory.
- Measure a new or changed part once and write its need into `NEEDS` in `region.py`.

## 4. Look at it

Numbers do not show a road that ends in the air. Before publishing, look at every airport, every large bridge, some freeway junctions, harbors and shores, and at a hundred places by chance from 60 to 500 m above the ground.

## 5. Publish

```sh
python scripts/pipeline/publish.py --pack <built>/<name> --out <clone of the data repository> --manifest src/platform/packs.json
```

Every published file carries a mark of its content in its name and never changes, so the data has to be online before the site that asks for it. Each file stays below 24 MB and a repository below 900 MB.
