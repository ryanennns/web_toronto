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

// Track lengths bracket the published route lengths (38.7 km, 26.2 km and
// about 18.6-19 km).
for (const { dir, minTrack, maxTrack } of [
  { dir: "line-1", minTrack: 38000, maxTrack: 39500 },
  { dir: "line-2", minTrack: 26000, maxTrack: 26800 },
  { dir: "line-5", minTrack: 18500, maxTrack: 19000 },
  // Streetcars: the routed track's measured length, within 1 %.
  { dir: "streetcar-301", minTrack: 25950, maxTrack: 26450 },
  { dir: "streetcar-303", minTrack: 13690, maxTrack: 13970 },
  { dir: "streetcar-304", minTrack: 12830, maxTrack: 13090 },
  { dir: "streetcar-305", minTrack: 10650, maxTrack: 10860 },
  { dir: "streetcar-306", minTrack: 15320, maxTrack: 15630 },
  { dir: "streetcar-310", minTrack: 5320, maxTrack: 5440 },
]) {
  const line = read<TransitLine>(`./lines/${dir}/transit-line.json`);
  const geometry = read<TransitLineGeometry>(
    `./lines/${dir}/transit-line-geometry.json`,
  );

  test(`${dir}: geometry belongs to the line`, () => {
    assert.equal(geometry.line_id, line.id);
  });

  test(`${dir}: one segment per pair of consecutive stops, in order`, () => {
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

  test(`${dir}: each path starts and ends exactly at its stops' points`, () => {
    geometry.segments.forEach((segment, i) => {
      assert.deepEqual(segment.path[0], line.stops[i].point);
      assert.deepEqual(segment.path.at(-1), line.stops[i + 1].point);
    });
  });

  test(`${dir}: each stop is within 250 m of its station`, () => {
    for (const stop of line.stops) {
      const station = toLocal(stations.get(stop.station_id)!.location);
      const distance = gap(stop.point, station);
      assert.ok(distance < 250, `${stop.id} is ${distance} m from its station`);
    }
  });

  test(`${dir}: consecutive segments join`, () => {
    for (let i = 1; i < geometry.segments.length; i++) {
      assert.deepEqual(
        geometry.segments[i].path[0],
        geometry.segments[i - 1].path.at(-1),
      );
    }
  });

  test(`${dir}: paths follow the track, not straight lines`, () => {
    const track = geometry.segments.reduce((sum, s) => sum + length(s.path), 0);
    const straight = geometry.segments.reduce(
      (sum, s) => sum + gap(s.path[0], s.path.at(-1)!),
      0,
    );
    assert.ok(track > minTrack && track < maxTrack, `track length ${track} m`);
    assert.ok(
      track > straight,
      "track is longer than stop-to-stop straight lines",
    );
  });
}
