"""Reads parts of large picture files over the network, without loading the rest."""

import concurrent.futures as cf
import io
import struct
import urllib.request

import numpy as np
from PIL import Image


class Remote(io.RawIOBase):
    """A file on a web server that is read in pieces."""

    PIECE = 1 << 18

    def __init__(self, url):
        self.url, self.at, self.ready, self.loaded = url, 0, {}, 0
        with urllib.request.urlopen(urllib.request.Request(url, method="HEAD"), timeout=30) as r:
            self.size = int(r.headers["Content-Length"])

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.at

    def seek(self, to, whence=0):
        self.at = to + (0, self.at, self.size)[whence]
        return self.at

    def load(self, first, last):
        head = {"Range": f"bytes={first * self.PIECE}-{min(self.size, (last + 1) * self.PIECE) - 1}"}
        for again in range(4):
            try:
                with urllib.request.urlopen(urllib.request.Request(self.url, headers=head), timeout=60) as r:
                    data = r.read()
                break
            except OSError:
                if again == 3:
                    raise
        self.loaded += len(data)
        for k in range(first, last + 1):
            self.ready[k] = data[(k - first) * self.PIECE : (k - first + 1) * self.PIECE]

    def readinto(self, out):
        n = min(len(out), self.size - self.at)
        if n <= 0:
            return 0
        first, last = self.at // self.PIECE, (self.at + n - 1) // self.PIECE
        lost = [k for k in range(first, last + 1) if k not in self.ready]
        if lost:
            self.load(lost[0], lost[-1])
        data = b"".join(self.ready[k] for k in range(first, last + 1))
        start = self.at - first * self.PIECE
        out[:n] = data[start : start + n]
        self.at += n
        return n


def unpack(data, page):
    """One LZW tile of a page. Wrapped as a small file of its own, Pillow can read it."""
    wide, high, bits = page.tilewidth, page.tilelength, page.dtype.itemsize * 8
    kind = {"u": 1, "i": 2, "f": 3}[page.dtype.kind]
    tags = [(256, 4, wide), (257, 4, high), (258, 3, bits), (259, 3, 5), (262, 3, 1), (273, 4, 0), (277, 3, 1), (278, 4, high), (279, 4, len(data)), (317, 3, int(page.predictor)), (339, 3, kind)]
    start = 8 + 2 + 12 * len(tags) + 4
    head = b"II*\0" + struct.pack("<IH", 8, len(tags))
    for tag, size, value in tags:
        head += struct.pack("<HHII", tag, size, 1, start if tag == 273 else value)
    return np.asarray(Image.open(io.BytesIO(head + b"\0" * 4 + data)))


def read_window(remote, page, x0, y0, x1, y1):
    """Pixels x0 to x1 and y0 to y1 of one level of a tiled file."""
    side_x, side_y = page.tilewidth, page.tilelength
    across = -(-page.shape[1] // side_x)
    out = np.zeros((y1 - y0, x1 - x0), page.dtype)

    def fetch_row(row):
        """Tiles of a row lie next to each other in the file: one request brings them all."""
        n = row * across
        known = [k for k in range(n + x0 // side_x, n + (x1 - 1) // side_x + 1) if page.databytecounts[k]]
        if known:
            first = page.dataoffsets[known[0]] // remote.PIECE
            last = (page.dataoffsets[known[-1]] + page.databytecounts[known[-1]] - 1) // remote.PIECE
            if any(k not in remote.ready for k in range(first, last + 1)):
                remote.load(first, last)

    with cf.ThreadPoolExecutor(6) as pool:
        list(pool.map(fetch_row, range(y0 // side_y, (y1 - 1) // side_y + 1)))
    for row in range(y0 // side_y, (y1 - 1) // side_y + 1):
        for column in range(x0 // side_x, (x1 - 1) // side_x + 1):
            n = row * across + column
            if not page.databytecounts[n]:
                continue
            remote.seek(page.dataoffsets[n])
            tile = unpack(remote.read(page.databytecounts[n]), page)
            left, top = max(x0, column * side_x), max(y0, row * side_y)
            right, low = min(x1, (column + 1) * side_x), min(y1, (row + 1) * side_y)
            out[top - y0 : low - y0, left - x0 : right - x0] = tile[top - row * side_y : low - row * side_y, left - column * side_x : right - column * side_x]
    return out
