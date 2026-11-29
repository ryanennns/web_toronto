import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  STREET_CLASSES,
  decodeStreets,
  encodeStreets,
  polylineLength,
  type Streets,
  type StreetsMeta,
} from "./streets.ts";
import type { TransitLineGeometry } from "./types.ts";

test("streets survive encoding and decoding", () => {
  const streets: Streets = {
    classes: STREET_CLASSES.map((name, i) => ({
      name,
      polylines: i % 2 ? [] : [Float32Array.from([i, -i, i + 1.5, 2]), Float32Array.from([0, 0, 3, 4, 6, 8])],
    })),
  };
  const { counts, bytes } = encodeStreets(streets);
  const meta = { classes: STREET_CLASSES.map((name, i) => ({ name, counts: counts[i], length_km: 0 })) } as StreetsMeta;
  // Through a buffer at an odd offset, as a fetched one may be.
  const shifted = new Uint8Array(bytes.byteLength + 1).subarray(1);
  shifted.set(bytes);
  assert.deepEqual(decodeStreets(meta, shifted), streets);
  assert.equal(polylineLength(Float32Array.from([0, 0, 3, 4, 6, 8])), 10);
  assert.throws(() => decodeStreets(meta, bytes.subarray(8)));
});

// The baked streets (scripts/build-streets.ts), from the City's centreline.
const dir = new URL("../threejs_client/public/", import.meta.url);
const meta = JSON.parse(readFileSync(new URL("streets.json", dir), "utf8")) as StreetsMeta;
const streets = decodeStreets(meta, new Uint8Array(readFileSync(new URL("streets.bin", dir))));

// Every street piece, bucketed on a 50 m grid, for the nearest street to a point.
const CELL = 50;
const buckets = new Map<string, Array<{ name: string; s: [number, number, number, number] }>>();
for (const { name, polylines } of streets.classes)
  for (const p of polylines)
    for (let i = 2; i < p.length; i += 2) {
      const s: [number, number, number, number] = [p[i - 2], p[i - 1], p[i], p[i + 1]];
      for (let gx = Math.floor(Math.min(s[0], s[2]) / CELL); gx <= Math.floor(Math.max(s[0], s[2]) / CELL); gx++)
        for (let gy = Math.floor(Math.min(s[1], s[3]) / CELL); gy <= Math.floor(Math.max(s[1], s[3]) / CELL); gy++) {
          const key = `${gx},${gy}`;
          if (!buckets.get(key)?.push({ name, s })) buckets.set(key, [{ name, s }]);
        }
    }
function nearest(x: number, y: number, classes?: string[]) {
  let best = Infinity;
  const [gx, gy] = [Math.floor(x / CELL), Math.floor(y / CELL)];
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++)
      for (const { name, s } of buckets.get(`${gx + i},${gy + j}`) ?? []) {
        if (classes && !classes.includes(name)) continue;
        const [dx, dy] = [s[2] - s[0], s[3] - s[1]];
        const t = Math.max(0, Math.min(1, ((x - s[0]) * dx + (y - s[1]) * dy) / (dx * dx + dy * dy || 1)));
        best = Math.min(best, Math.hypot(s[0] + dx * t - x, s[1] + dy * t - y));
      }
  return best;
}

test("Toronto's streets are all there, by class", () => {
  const km = Object.fromEntries(meta.classes.map((c) => [c.name, c.length_km]));
  // The City has some 5,600 km of roads and 300 km of laneways; expressways
  // and their ramps count each carriageway.
  const roads = Object.values(km).reduce((a, b) => a + b, 0);
  assert.ok(roads > 5500 && roads < 7500, `${roads} km`);
  assert.ok(km.laneway > 250 && km.laneway < 450);
  assert.ok(km.expressway > 400);
  // All of it in the city: Etobicoke Creek to the Rouge, the lake to Steeles.
  for (const { polylines } of streets.classes)
    for (const p of polylines)
      for (let i = 0; i < p.length; i += 2) {
        assert.ok(p[i] > -22_000 && p[i] < 22_000, `x ${p[i]}`);
        assert.ok(p[i + 1] > -8_000 && p[i + 1] < 24_000, `y ${p[i + 1]}`);
      }
});

test("the streetcars, mapped in OpenStreetMap, run down the City's arterials' centrelines", () => {
  for (const line of ["streetcar-301", "streetcar-304", "streetcar-305", "streetcar-306", "streetcar-310"]) {
    const geometry = JSON.parse(
      readFileSync(new URL(`lines/${line}/transit-line-geometry.json`, import.meta.url), "utf8"),
    ) as TransitLineGeometry;
    const gaps = geometry.segments
      .flatMap((s) => s.path)
      // Queen, King, Dundas, Carlton, Spadina, Kingston Rd: all arterials.
      .map((p) => nearest(p.x, p.y, ["major", "minor"]))
      .sort((a, b) => a - b);
    const at = (q: number) => gaps[Math.floor(q * (gaps.length - 1))];
    // A track is a metre or two off its street's centre; the few far off
    // are its loops, off the street.
    assert.ok(at(0.5) < 3, `${line}: median ${at(0.5).toFixed(2)} m off the nearest arterial`);
    assert.ok(at(0.85) < 5, `${line}: 85th percentile ${at(0.85).toFixed(2)} m off`);
  }
});
