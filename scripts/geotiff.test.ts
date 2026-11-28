import { test } from "node:test";
import assert from "node:assert/strict";
import { readGeoTiff, sampleGeoGrid } from "./geotiff.ts";

// A little-endian Float32 GeoTIFF as exportImage writes one: tiled, or in
// strips, with a pixel scale and a tiepoint at the north-west corner.
function tiff(
  width: number,
  height: number,
  values: number[],
  layout: { tile?: number; rowsPerStrip?: number },
  west: number,
  north: number,
  pixel: number,
) {
  const blockW = layout.tile ?? width;
  const blockH = layout.tile ?? layout.rowsPerStrip ?? height;
  const across = Math.ceil(width / blockW);
  const blocks = across * Math.ceil(height / blockH);
  const blockBytes = blockW * blockH * 4;
  const tags: Array<[number, number, number[]]> = [
    [256, 4, [width]],
    [257, 4, [height]],
    [258, 3, [32]],
    [259, 3, [1]],
    [277, 3, [1]],
    [339, 3, [3]],
    ...(layout.tile
      ? ([
          [322, 4, [blockW]],
          [323, 4, [blockH]],
          [324, 4, []],
        ] as Array<[number, number, number[]]>)
      : ([
          [273, 4, []],
          [278, 4, [blockH]],
        ] as Array<[number, number, number[]]>)),
    [33550, 12, [pixel, pixel, 0]],
    [33922, 12, [0, 0, 0, west, north, 0]],
  ];
  tags.sort((a, b) => a[0] - b[0]);
  const ifd = 8;
  let extra = ifd + 2 + tags.length * 12 + 4;
  const extras: Array<{ at: number; type: number; values: number[] }> = [];
  const offsetsTag = tags.find(([t]) => t === 324 || t === 273)!;
  const dataStart = 4096;
  offsetsTag[2] = Array.from({ length: blocks }, (_, k) => dataStart + k * blockBytes);
  const bytes = new Uint8Array(dataStart + blocks * blockBytes);
  const view = new DataView(bytes.buffer);
  bytes.set([0x49, 0x49]);
  view.setUint16(2, 42, true);
  view.setUint32(4, ifd, true);
  view.setUint16(ifd, tags.length, true);
  tags.forEach(([tag, type, values], i) => {
    const entry = ifd + 2 + i * 12;
    view.setUint16(entry, tag, true);
    view.setUint16(entry + 2, type, true);
    view.setUint32(entry + 4, values.length, true);
    const size = (type === 12 ? 8 : type === 3 ? 2 : 4) * values.length;
    if (size <= 4) {
      if (type === 3) view.setUint16(entry + 8, values[0], true);
      else view.setUint32(entry + 8, values[0], true);
    } else {
      view.setUint32(entry + 8, extra, true);
      extras.push({ at: extra, type, values });
      extra += size;
    }
  });
  for (const { at, type, values } of extras)
    values.forEach((v, k) =>
      type === 12
        ? view.setFloat64(at + 8 * k, v, true)
        : view.setUint32(at + 4 * k, v, true),
    );
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const block = Math.floor(y / blockH) * across + Math.floor(x / blockW);
      const at =
        dataStart + block * blockBytes + ((y % blockH) * blockW + (x % blockW)) * 4;
      view.setFloat32(at, values[y * width + x], true);
    }
  return bytes;
}

const NODATA = 3.4028234663852886e38;
const values = Array.from({ length: 5 * 3 }, (_, i) => 100 + i);
values[7] = NODATA;

for (const layout of [{ tile: 2 }, { rowsPerStrip: 2 }]) {
  test(`reads a ${layout.tile ? "tiled" : "stripped"} Float32 GeoTIFF`, () => {
    const grid = readGeoTiff(tiff(5, 3, values, layout, -79.5, 43.8, 0.01));
    assert.equal(grid.width, 5);
    assert.equal(grid.height, 3);
    assert.equal(grid.west, -79.5);
    assert.equal(grid.north, 43.8);
    assert.equal(grid.dx, 0.01);
    assert.equal(grid.dy, 0.01);
    assert.equal(grid.values[0], 100);
    assert.equal(grid.values[14], 114);
    assert.ok(Number.isNaN(grid.values[7]), "nodata becomes NaN");
  });
}

test("samples bilinearly between pixel centres, skipping nodata", () => {
  const grid = readGeoTiff(tiff(5, 3, values, { tile: 2 }, -79.5, 43.8, 0.01));
  // The centre of pixel (0, 0), then half-way to (1, 0).
  assert.equal(sampleGeoGrid(grid, -79.495, 43.795), 100);
  assert.ok(Math.abs(sampleGeoGrid(grid, -79.49, 43.795) - 100.5) < 1e-4);
  // Pixel (2, 1) has no data: its neighbours are used without it.
  const nearHole = sampleGeoGrid(grid, -79.47, 43.78);
  assert.ok(!Number.isNaN(nearHole));
  assert.ok(Number.isNaN(sampleGeoGrid(grid, -80, 43.8)), "outside is NaN");
});

test("rejects an error page with a 200", () => {
  assert.throws(
    () => readGeoTiff(new TextEncoder().encode('{"error":{"code":400}}')),
    /not a TIFF/,
  );
});
