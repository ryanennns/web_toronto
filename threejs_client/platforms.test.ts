import { test } from "node:test";
import assert from "node:assert/strict";
import { loadState } from "../server/state.ts";
import {
  articulate,
  createLineTrack,
  createTrack,
  offsetLineGeometry,
  platformEdges,
  smoothLineGeometry,
  stationDistances,
  trackPoint,
  vehicleTrackPosition,
} from "../common/geometry.ts";
import type { TransitVehicle, Vector3D } from "../common/types.ts";
import { ROCKET_CARS, carAnchor } from "./rocket-layout.ts";

const ROCKET_LENGTH = 139.117;
const flat = (a: Vector3D, b: Vector3D) => Math.hypot(a.x - b.x, a.y - b.y);

test("a platform on straight track is a rectangle of the train's length beside it", () => {
  const track = createTrack([
    { x: 0, y: 0, z: 0 },
    { x: 1000, y: 0, z: 0 },
  ]);
  const right = platformEdges(track, 500, ROCKET_LENGTH, 1.6, 5.6);
  assert.ok(Math.abs(right[0].inner.x - (500 - ROCKET_LENGTH / 2)) < 1e-9);
  assert.ok(Math.abs(right.at(-1)!.inner.x - (500 + ROCKET_LENGTH / 2)) < 1e-9);
  for (const { inner, outer } of right) {
    assert.ok(Math.abs(inner.y + 1.6) < 1e-9);
    assert.ok(Math.abs(outer.y + 5.6) < 1e-9);
  }
  const left = platformEdges(track, 500, ROCKET_LENGTH, -1.6, -5.6);
  for (const { inner, outer } of left) {
    assert.ok(Math.abs(inner.y - 1.6) < 1e-9);
    assert.ok(Math.abs(outer.y - 5.6) < 1e-9);
  }
});

test("a platform on a curve keeps its width and follows the track", () => {
  const radius = 200;
  const arc: Vector3D[] = [];
  for (let i = 0; i <= 1000; i++) {
    const angle = (i / 1000) * Math.PI;
    arc.push({
      x: radius * Math.cos(angle),
      y: radius * Math.sin(angle),
      z: 0,
    });
  }
  const track = createTrack(arc);
  for (const { inner, outer } of platformEdges(
    track,
    track.length / 2,
    ROCKET_LENGTH,
    1.6,
    5.6,
  )) {
    assert.ok(Math.abs(Math.hypot(inner.x, inner.y) - (radius + 1.6)) < 0.01);
    assert.ok(Math.abs(Math.hypot(outer.x, outer.y) - (radius + 5.6)) < 0.01);
  }
});

const state = loadState();
const line = state.transitLines[0];
const smooth = smoothLineGeometry(state.transitLineGeometries[0]);
const centreline = createLineTrack(smooth);
const tracks = [
  { side: 1, lineTrack: createLineTrack(offsetLineGeometry(smooth, 2.25)) },
  { side: -1, lineTrack: createLineTrack(offsetLineGeometry(smooth, -2.25)) },
] as const;
const platform = (
  side: number,
  track: (typeof tracks)[number]["lineTrack"],
  station: number,
) => platformEdges(track.track, station, ROCKET_LENGTH, side * 1.6, side * 5.6);

test("every Line 1 station has a platform on each side, outside its track", () => {
  const centres = stationDistances(centreline);
  assert.equal(centres.length, line.stops.length);
  for (const { side, lineTrack } of tracks) {
    const stations = stationDistances(lineTrack);
    assert.equal(stations.length, line.stops.length);
    for (const [i, station] of stations.entries()) {
      const edges = platform(side, lineTrack, station);
      const middle = edges[Math.floor(edges.length / 2)];
      const trackAtStation = trackPoint(lineTrack.track, station);
      const lineAtStation = trackPoint(centreline.track, centres[i]);
      assert.ok(Math.abs(flat(middle.inner, trackAtStation) - 1.6) < 0.01);
      assert.ok(Math.abs(flat(middle.outer, trackAtStation) - 5.6) < 0.01);
      assert.ok(
        flat(middle.inner, lineAtStation) > flat(trackAtStation, lineAtStation),
        `${line.stops[i].id} platform is not outside its track`,
      );
    }
  }
});

test("a train stopped at a station lines up with its platform, end to end", () => {
  let worst = 0;
  for (const vehicle of line.vehicles) {
    const stopped = { ...vehicle, value: 0 } as TransitVehicle;
    const forward = vehicleTrackPosition(smooth, tracks[0].lineTrack, stopped)!;
    const { side, lineTrack } = forward.direction === 1 ? tracks[0] : tracks[1];
    const at = vehicleTrackPosition(smooth, lineTrack, stopped)!;
    const i = line.stops.findIndex((s) => s.id === vehicle.current_station);
    const edges = platform(side, lineTrack, stationDistances(lineTrack)[i]);
    const poses = articulate(
      lineTrack.track,
      at.distance,
      at.direction,
      ROCKET_CARS,
    );
    const platformEnds = [edges[0].inner, edges.at(-1)!.inner];
    for (const [k, pose] of [poses[0], poses.at(-1)!].entries()) {
      const car = k === 0 ? ROCKET_CARS[0] : ROCKET_CARS.at(-1)!;
      const reach =
        (k === 0 ? -ROCKET_LENGTH / 2 : ROCKET_LENGTH / 2) - carAnchor(car);
      const end = {
        x: pose.point.x + pose.heading.x * reach,
        y: pose.point.y + pose.heading.y * reach,
      };
      const gap = Math.min(
        ...platformEnds.map((p) =>
          Math.abs(
            (p.x - end.x) * pose.heading.x + (p.y - end.y) * pose.heading.y,
          ),
        ),
      );
      worst = Math.max(worst, gap);
      assert.ok(
        gap < 0.2,
        `${vehicle.id} overhangs its platform at ${vehicle.current_station} by ${gap} m`,
      );
    }
  }
  console.log(
    `Stopped trains end within ${worst.toFixed(3)} m of their platform ends`,
  );
});
