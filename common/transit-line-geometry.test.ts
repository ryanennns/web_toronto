import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { toLocal } from "./coordinates.ts";
import type {
  TransitLine,
  TransitLineGeometry,
  TransitStation,
  Vector3D,
} from "./types.ts";

const read = <T>(file: string): T =>
  JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
const line = read<TransitLine>("./lines/line-1/transit-line.json");
const geometry = read<TransitLineGeometry>(
  "./lines/line-1/transit-line-geometry.json",
);
const stations = new Map(
  read<{ stations: TransitStation[] }>("./stations.json").stations.map((s) => [
    s.id,
    s,
  ]),
);
const gap = (a: Vector3D, b: Vector3D) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const length = (path: Vector3D[]) =>
  path.slice(1).reduce((sum, p, i) => sum + gap(p, path[i]), 0);

test("geometry belongs to the line", () => {
  assert.equal(geometry.line_id, line.id);
});

test("one segment per pair of consecutive stops, in order", () => {
  assert.equal(geometry.segments.length, line.stops.length - 1);
  geometry.segments.forEach((segment, i) => {
    assert.equal(segment.stop_a_id, line.stops[i].id);
    assert.equal(segment.stop_b_id, line.stops[i + 1].id);
    assert.ok(
      segment.path.length >= 2,
      `${segment.stop_a_id} path has ${segment.path.length} points`,
    );
  });
});

test("each path starts and ends exactly at its stops' points", () => {
  geometry.segments.forEach((segment, i) => {
    assert.deepEqual(segment.path[0], line.stops[i].point);
    assert.deepEqual(segment.path.at(-1), line.stops[i + 1].point);
  });
});

test("each stop is within 250 m of its station", () => {
  for (const stop of line.stops) {
    const station = toLocal(stations.get(stop.station_id)!.location);
    const distance = gap(stop.point, station);
    assert.ok(distance < 250, `${stop.id} is ${distance} m from its station`);
  }
});

test("consecutive segments join", () => {
  for (let i = 1; i < geometry.segments.length; i++) {
    assert.deepEqual(
      geometry.segments[i].path[0],
      geometry.segments[i - 1].path.at(-1),
    );
  }
});

test("paths follow the track, not straight lines", () => {
  const track = geometry.segments.reduce((sum, s) => sum + length(s.path), 0);
  const straight = geometry.segments.reduce(
    (sum, s) => sum + gap(s.path[0], s.path.at(-1)!),
    0,
  );
  assert.ok(track > 38000 && track < 39500, `track length ${track} m`);
  assert.ok(
    track > straight,
    "track is longer than stop-to-stop straight lines",
  );
});
