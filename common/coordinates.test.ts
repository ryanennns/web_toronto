import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ORIGIN, toGeographic, toLocal } from "./coordinates.ts";
import type { TransitStation } from "./types.ts";

const stations: TransitStation[] = JSON.parse(
  readFileSync(new URL("./stations.json", import.meta.url), "utf8"),
).stations;
const station = (id: string) => stations.find((s) => s.id === id)!;

function ecef({ latitude, longitude }: TransitStation["location"]) {
  const a = 6378137;
  const e2 = (1 / 298.257223563) * (2 - 1 / 298.257223563);
  const lat = (latitude * Math.PI) / 180;
  const lon = (longitude * Math.PI) / 180;
  const n = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  return [
    n * Math.cos(lat) * Math.cos(lon),
    n * Math.cos(lat) * Math.sin(lon),
    n * (1 - e2) * Math.sin(lat),
  ];
}

test("Old City Hall is the origin", () => {
  assert.deepEqual(ORIGIN, { latitude: 43.652654, longitude: -79.382143 });
  const origin = toLocal(ORIGIN);
  assert.ok(Math.abs(origin.x) < 1e-9 && Math.abs(origin.y) < 1e-9);
  assert.equal(origin.z, 0);
});

test("Union Station is about 780 m south and 150 m east of Old City Hall", () => {
  const union = toLocal(station("ttc-station-union").location);
  assert.ok(union.y > -800 && union.y < -760, `y ${union.y}`);
  assert.ok(union.x > 140 && union.x < 170, `x ${union.x}`);
});

test("x points east, y points north", () => {
  const finch = toLocal(station("ttc-station-finch").location);
  const kennedy = toLocal(station("ttc-station-kennedy").location);
  const kipling = toLocal(station("ttc-station-kipling").location);
  assert.ok(finch.y > 14000 && Math.abs(finch.x) < 3000);
  assert.ok(kennedy.x > 9000);
  assert.ok(kipling.x < -12000);
});

test("altitude is z and does not move x or y", () => {
  const location = station("ttc-station-finch").location;
  const ground = toLocal(location);
  const below = toLocal(location, -25);
  assert.equal(below.z, -25);
  assert.equal(below.x, ground.x);
  assert.equal(below.y, ground.y);
});

const chord = (
  a: TransitStation["location"],
  b: TransitStation["location"],
) => {
  const p = ecef(a);
  const q = ecef(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

test("distances from the origin are within 1 cm per km for every station", () => {
  let worst = 0;
  for (const s of stations) {
    const expected = chord(ORIGIN, s.location);
    if (expected < 1000) continue;
    const local = toLocal(s.location);
    worst = Math.max(
      worst,
      Math.abs(Math.hypot(local.x, local.y) - expected) / expected,
    );
  }
  assert.ok(worst < 1e-5, `worst relative error ${worst}`);
});

test("distances between consecutive Line 1 stops are within 1 cm per km", () => {
  const line = JSON.parse(
    readFileSync(new URL("./transit-line.json", import.meta.url), "utf8"),
  );
  let worst = 0;
  for (let i = 0; i < line.stops.length - 1; i++) {
    const a = station(line.stops[i].station_id).location;
    const b = station(line.stops[i + 1].station_id).location;
    const p = toLocal(a);
    const q = toLocal(b);
    const expected = chord(a, b);
    worst = Math.max(
      worst,
      Math.abs(Math.hypot(p.x - q.x, p.y - q.y) - expected) / expected,
    );
  }
  assert.ok(worst < 1e-5, `worst relative error ${worst}`);
});

test("toGeographic inverts toLocal for every station", () => {
  let worst = 0;
  for (const s of stations) {
    const back = toGeographic(toLocal(s.location));
    worst = Math.max(
      worst,
      Math.abs(back.latitude - s.location.latitude),
      Math.abs(back.longitude - s.location.longitude),
    );
  }
  assert.ok(worst < 1e-9, `worst error ${worst} degrees`);
});
