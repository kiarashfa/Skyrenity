"""
Buildings, ways and tree heights: files of others that are far larger than a region. Each of them is
opened over the network, and only the parts that touch the region are read.
"""

import concurrent.futures as cf
import io
import re

import numpy as np

from remote import Remote, read_window

OVERTURE = "overturemaps-us-west-2/release/2026-12-16.0/"
KINDS = {
    "buildings": (
        "theme=buildings/type=building",
        ["id", "height", "min_height", "num_floors", "subtype", "class", "is_underground", "facade_color", "facade_material", "roof_material", "roof_shape", "roof_direction", "roof_orientation", "roof_color", "roof_height", "has_parts", "sources", "geometry", "bbox"],
    ),
    "parts": (
        "theme=buildings/type=building_part",
        ["id", "building_id", "height", "min_height", "num_floors", "is_underground", "facade_color", "facade_material", "roof_material", "roof_shape", "roof_direction", "roof_orientation", "roof_color", "roof_height", "sources", "geometry", "bbox"],
    ),
    "ways": (
        "theme=transportation/type=segment",
        ["id", "names", "subtype", "class", "subclass", "road_surface", "road_flags", "rail_flags", "width_rules", "level_rules", "sources", "geometry", "bbox"],
    ),
    "structures": (
        "theme=base/type=infrastructure",
        ["id", "names", "subtype", "class", "height", "surface", "sources", "geometry", "bbox"],
    ),
}
TREES = "https://ctrees-tree-height-ca-2020.s3.us-west-2.amazonaws.com/"
# Level of the tree height files that is read: 0.6 m doubled twice.
TREE_LEVEL = 2


def fetch_kind(kind, box, raw):
    """One table with everything of a kind that touches the box, in the order of the source."""
    import pyarrow.compute as pc
    import pyarrow.fs as fs
    import pyarrow.parquet as pq

    file = raw / "shapes" / f"{kind}.parquet"
    if file.exists():
        return 0
    west, south, east, north = box
    store = fs.S3FileSystem(anonymous=True, region="us-west-2")
    path, columns = KINDS[kind]
    names = [f.path for f in store.get_file_info(fs.FileSelector(OVERTURE + path)) if f.path.endswith(".parquet")]

    def groups(name):
        """Blocks of a file that can hold something inside the box, from its table of contents."""
        meta = pq.read_metadata(name, filesystem=store)
        column = {meta.schema.column(i).path: i for i in range(meta.num_columns)}
        edge = lambda g, key: meta.row_group(g).column(column[f"bbox.{key}"]).statistics
        hit = []
        for g in range(meta.num_row_groups):
            if edge(g, "xmin").min <= east and edge(g, "xmax").max >= west and edge(g, "ymin").min <= north and edge(g, "ymax").max >= south:
                hit.append(g)
        return name, hit

    def read(job):
        name, group = job
        t = pq.ParquetFile(name, filesystem=store).read_row_group(group, columns=columns)
        b = t["bbox"].combine_chunks()
        inside = pc.and_(
            pc.and_(pc.less_equal(b.field("xmin"), east), pc.greater_equal(b.field("xmax"), west)),
            pc.and_(pc.less_equal(b.field("ymin"), north), pc.greater_equal(b.field("ymax"), south)),
        )
        return t.filter(inside)

    file.parent.mkdir(parents=True, exist_ok=True)
    part, count = file.with_suffix(".part"), 0
    with cf.ThreadPoolExecutor(32) as many, cf.ThreadPoolExecutor(6) as few:
        jobs = [(name, g) for name, hit in many.map(groups, names) for g in hit]
        print(f"  {kind}: {len(jobs)} blocks in {len(names)} files", flush=True)
        writer = None
        for t in few.map(read, jobs):
            writer = writer or pq.ParquetWriter(part, t.schema, compression="zstd")
            if t.num_rows:
                writer.write_table(t)
                count += t.num_rows
        writer.close()
    part.replace(file)
    print(f"  {kind}: {count} entries", flush=True)
    return file.stat().st_size


def tree_files(items, get):
    """Names of the tree height files for the aerial files of the same flights."""
    wanted = {m[1] for i, _ in items if (m := re.search(r"(m_\d{7}_[ns][ew]_\d\d)_", i))}
    out = []
    for block in sorted({w[:7] for w in wanted}):
        listing = get(f"{TREES}?list-type=2&max-keys=1000&prefix=v1/{block}").decode()
        out += [k for k in re.findall(r"<Key>([^<]+\.tif)</Key>", listing) if k[3:].rsplit("_", 4)[0] in wanted]
    return sorted(out)


def fetch_trees(key, raw):
    """Tree heights in meters on a 2.4 m grid, with the place of the upper left corner in UTM."""
    import tifffile

    file = raw / "trees" / (key[3:].split("_tree_height")[0] + ".npz")
    if file.exists():
        return 0
    remote = Remote(TREES + key)
    with tifffile.TiffFile(io.BufferedReader(remote, 1 << 16)) as t:
        first, page = t.pages[0], t.pages[TREE_LEVEL]
        a = read_window(remote, page, 0, 0, page.shape[1], page.shape[0])
        step = first.tags["ModelPixelScaleTag"].value[0] * first.shape[1] / page.shape[1]
        x, y = first.tags["ModelTiepointTag"].value[3:5]
    a = np.where(a == 255, 0, a).astype(np.uint8)
    np.savez_compressed(file, height=a, corner=np.array([x, y]), step=step, zone=int(key.split("_")[3]))
    return remote.loaded
