import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_RELIEF,
  decodeTerrain,
  sampleHeight,
  shadeRelief,
  tint,
  waterMask,
  type ReliefOptions,
  type Terrain,
  type TerrainMeta,
} from "./terrain.ts";

const meta = (width: number, height: number): TerrainMeta => ({
  width,
  height,
  cell: 20,
  west: -40,
  north: 40,
  base: 60,
  step: 0.005,
  nodata: 0,
  water_level: 74,
  elevation: { min: 74, p2: 74, p50: 100, p98: 150, max: 160 },
});

const grid = (width: number, height: number, at: (x: number, y: number) => number): Terrain => ({
  width,
  height,
  cell: 20,
  west: 0,
  north: 0,
  heights: Float32Array.from({ length: width * height }, (_, i) =>
    at(i % width, Math.floor(i / width)),
  ),
});

const options: ReliefOptions = {
  ...DEFAULT_RELIEF,
  low: 74,
  high: 200,
  waterLevel: 74,
  contourInterval: 0,
  // Off, so flat test ground isn't taken for a pond; see the waterMask test.
  flatTolerance: -1,
};

const pixel = (rgba: Uint8ClampedArray, width: number, x: number, y: number) =>
  [...rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
const brightness = (p: number[]) => p[0] + p[1] + p[2];

test("decodes heights, with 0 as no data", () => {
  const values = new Uint16Array([0, 1, 2800, 65535]);
  const terrain = decodeTerrain(meta(2, 2), new Uint8Array(values.buffer));
  assert.ok(Number.isNaN(terrain.heights[0]));
  assert.ok(Math.abs(terrain.heights[1] - 60.005) < 1e-4);
  assert.ok(Math.abs(terrain.heights[2] - 74) < 1e-4);
  assert.ok(Math.abs(terrain.heights[3] - 387.675) < 1e-3);
  assert.equal(terrain.west, -40);
  assert.throws(() => decodeTerrain(meta(3, 2), new Uint8Array(values.buffer)));
});

test("samples between cell centres, x east and y north", () => {
  // Rising 1 m per cell east, 10 m per cell north (rows run south).
  const terrain = { ...grid(4, 4, (x, y) => 100 + x - 10 * y), west: 0, north: 80 };
  // Cell (0, 0)'s centre is at x 10, y 70.
  assert.equal(sampleHeight(terrain, 10, 70), 100);
  assert.ok(Math.abs(sampleHeight(terrain, 20, 70) - 100.5) < 1e-9);
  assert.ok(Math.abs(sampleHeight(terrain, 10, 80) - 100) < 1e-9, "edge clamps");
  assert.ok(Math.abs(sampleHeight(terrain, 10, 60) - 95) < 1e-9);
  assert.ok(Number.isNaN(sampleHeight(terrain, -100, 70)));
});

test("leaves cells with no data out of the sample", () => {
  const terrain = { ...grid(2, 1, (x) => (x === 0 ? NaN : 120)), west: 0, north: 20 };
  assert.equal(sampleHeight(terrain, 20, 10), 120);
});

test("tints along the ramp, clamped at both ends", () => {
  const ramp = [
    [0, [0, 0, 0]],
    [1, [200, 100, 50]],
  ] as const;
  assert.deepEqual(tint(ramp, -1), [0, 0, 0]);
  assert.deepEqual(tint(ramp, 0.5), [100, 50, 25]);
  assert.deepEqual(tint(ramp, 2), [200, 100, 50]);
});

test("water is missing data, the lake's level, or hydro-flattened", () => {
  // Sloping ground at 100 m and up, a pond flattened to 150.000 m in its
  // middle, a cell near the lake's 74 m, and a lone cell in the lake.
  const terrain = grid(7, 7, (x, y) => {
    if (x === 0 && y === 6) return 74.08;
    if (x === 6 && y === 6) return 90;
    if (y === 6) return NaN;
    if (x >= 2 && x <= 4 && y >= 1 && y <= 3) return 150;
    return 100 + 3 * x + 2 * y;
  });
  const mask = waterMask(terrain, {
    waterLevel: 74,
    waterTolerance: 0.1,
    flatTolerance: 0.01,
  });
  const at = (x: number, y: number) => mask[y * 7 + x];
  assert.equal(at(3, 2), 1, "the pond's middle is flat all round");
  assert.equal(at(2, 1), 0, "its rim has ground beside it");
  assert.equal(at(0, 0), 0, "sloping ground");
  assert.equal(at(3, 6), 1, "no data");
  assert.equal(at(0, 6), 1, "near the lake's level");
  assert.equal(at(6, 6), 0, "has a neighbour (5, 5), so not spray");
  const spray = grid(3, 3, (x, y) => (x === 1 && y === 1 ? 80 : NaN));
  assert.equal(
    waterMask(spray, { waterLevel: 74, waterTolerance: 0.1, flatTolerance: 0.01 })[4],
    1,
    "a lone cell is spray",
  );
});

test("water and missing data are flat blue, and opaque", () => {
  const terrain = grid(3, 1, (x) => [NaN, 74.03, 120][x]);
  const rgba = shadeRelief(terrain, options);
  assert.deepEqual(pixel(rgba, 3, 0, 0), [...DEFAULT_RELIEF.water, 255]);
  assert.deepEqual(pixel(rgba, 3, 1, 0), [...DEFAULT_RELIEF.water, 255]);
  assert.notDeepEqual(pixel(rgba, 3, 2, 0).slice(0, 3), [...DEFAULT_RELIEF.water]);
  assert.equal(pixel(rgba, 3, 2, 0)[3], 255);
});

test("a slope facing the north-west light is brighter than one facing south-east", () => {
  // A ridge from the south-west corner to the north-east (rows run south,
  // so that's x + y = size - 1): one face looks north-west, one south-east.
  const size = 21;
  const ridge = grid(size, size, (x, y) => 150 - 2 * Math.abs(x + y - (size - 1)));
  const rgba = shadeRelief(ridge, options);
  const nwFace = pixel(rgba, size, 5, 5); // toward the north-west corner
  const seFace = pixel(rgba, size, 15, 15);
  assert.equal(ridge.heights[5 * size + 5], ridge.heights[15 * size + 15]);
  assert.ok(brightness(nwFace) > brightness(seFace) + 60, `${nwFace} vs ${seFace}`);
});

test("flat ground is the ramp's colour, lighter higher up", () => {
  const low = shadeRelief(grid(3, 3, () => 80), options);
  const high = shadeRelief(grid(3, 3, () => 190), options);
  const expected = tint(options.ramp, (80 - 74) / (200 - 74)).map(Math.round);
  assert.deepEqual(pixel(low, 3, 1, 1).slice(0, 3), expected);
  assert.ok(brightness(pixel(high, 3, 1, 1)) > brightness(pixel(low, 3, 1, 1)));
});

test("draws a contour where the height crosses a multiple of the interval", () => {
  // A gentle rise east, 1 m per cell from 105.5: crosses 110 between x 4 and 5.
  const terrain = grid(10, 3, (x) => 105.5 + x);
  const plain = shadeRelief(terrain, options);
  const lined = shadeRelief(terrain, { ...options, contourInterval: 10 });
  assert.ok(brightness(pixel(lined, 10, 4, 1)) < brightness(pixel(plain, 10, 4, 1)));
  assert.equal(brightness(pixel(lined, 10, 2, 1)), brightness(pixel(plain, 10, 2, 1)));
});
