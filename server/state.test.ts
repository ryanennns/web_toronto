import { test } from "node:test";
import assert from "node:assert/strict";
import { toLocal } from "../common/coordinates.ts";
import { loadState, validateState, type State } from "./state.ts";

const state = loadState();
const copy = (): State => structuredClone(state);

test("state holds Lines 1, 2 and 5, their geometry and every station", () => {
  assert.deepEqual(
    state.transitLines.map((line) => line.id),
    ["ttc-line-1", "ttc-line-2", "ttc-line-5"],
  );
  assert.deepEqual(
    state.transitLineGeometries.map((geometry) => geometry.line_id),
    ["ttc-line-1", "ttc-line-2", "ttc-line-5"],
  );
  assert.equal(state.transitStations.length, 5342);
});

test("Line 2 runs westbound to Kipling and eastbound to Kennedy", () => {
  const line2 = state.transitLines[1];
  assert.equal(line2.stops[0].station_id, "ttc-station-kennedy");
  assert.equal(line2.stops.at(-1)!.station_id, "ttc-station-kipling");
  const directions = line2.vehicles.map((vehicle) => vehicle.direction);
  assert.equal(directions.filter((d) => d === "westbound").length, 22);
  assert.equal(directions.filter((d) => d === "eastbound").length, 23);
});

test("Line 5 runs westbound to Mount Dennis and eastbound to Kennedy", () => {
  const line5 = state.transitLines[2];
  assert.equal(line5.stops[0].station_id, "ttc-station-kennedy");
  assert.equal(line5.stops.at(-1)!.station_id, "ttc-station-mount-dennis");
  const directions = line5.vehicles.map((vehicle) => vehicle.direction);
  assert.equal(directions.filter((d) => d === "westbound").length, 14);
  assert.equal(directions.filter((d) => d === "eastbound").length, 14);
});

test("stations hold only an id, a name and an approximate location", () => {
  for (const station of state.transitStations) {
    assert.deepEqual(Object.keys(station), ["id", "name", "location"]);
  }
});

test("every stop has its own point, near its station", () => {
  const stations = new Map(state.transitStations.map((s) => [s.id, s]));
  for (const stop of state.transitLines.flatMap((line) => line.stops)) {
    const station = toLocal(stations.get(stop.station_id)!.location);
    const gap = Math.hypot(
      stop.point.x - station.x,
      stop.point.y - station.y,
      stop.point.z - station.z,
    );
    assert.ok(gap < 250, `${stop.id} is ${gap.toFixed(0)} m from its station`);
  }
});

test("rejects a stop without a point", () => {
  const broken = copy();
  delete (broken.transitLines[0].stops[4] as { point?: unknown }).point;
  assert.throws(
    () => validateState(broken),
    /stop finch-west needs a point with finite x, y and z/,
  );
});

test("rejects geometry that does not end at its stops' points", () => {
  const broken = copy();
  broken.transitLines[0].stops[6].point.x += 1;
  assert.throws(
    () => validateState(broken),
    /segment 5 \(downsview-park -> sheppard-west\) does not start and end at its stops' points/,
  );
});

test("every vehicle starts at rest", () => {
  const vehicles = state.transitLines.flatMap((line) => line.vehicles);
  assert.equal(vehicles.length, 65 + 45 + 28);
  for (const vehicle of vehicles) assert.equal(vehicle.velocity, 0);
});

test("rejects a vehicle without a velocity", () => {
  const broken = copy();
  delete (broken.transitLines[0].vehicles[2] as { velocity?: number }).velocity;
  assert.throws(
    () => validateState(broken),
    /ttc-line-1:vehicle-03 velocity must be a number/,
  );
});

// Line 5's spec is a placeholder copy of Line 1's until there are real
// LRT figures.
test("Lines 1, 2 and 5 vehicles share a spec", () => {
  for (const line of state.transitLines) {
    assert.deepEqual(line.vehicle_spec, {
      max_speed: 20,
      time_to_max_speed: 20,
      time_from_max_speed_to_stop: 12,
      stop_time: 10,
    });
  }
});

test("rejects a vehicle_spec without a positive max_speed", () => {
  const broken = copy();
  broken.transitLines[0].vehicle_spec.max_speed = 0;
  assert.throws(() => validateState(broken), /vehicle_spec needs/);
});

test("rejects a vehicle_spec without a positive time_from_max_speed_to_stop", () => {
  const broken = copy();
  broken.transitLines[0].vehicle_spec.time_from_max_speed_to_stop = 0;
  assert.throws(() => validateState(broken), /vehicle_spec needs/);
});

test("rejects a vehicle that is not between adjacent stops in its direction", () => {
  const broken = copy();
  broken.transitLines[0].vehicles[0].direction = "southbound";
  assert.throws(
    () => validateState(broken),
    /vehicle-01 runs vaughan-metropolitan-centre -> highway-407, which is not the next southbound stop/,
  );
});

test("rejects a stop that references an unknown station", () => {
  const broken = copy();
  broken.transitLines[0].stops[3].station_id = "ttc-station-nowhere";
  assert.throws(
    () => validateState(broken),
    /unknown station ttc-station-nowhere/,
  );
});

test("rejects geometry that does not match its line's stops", () => {
  const broken = copy();
  broken.transitLineGeometries[0].segments[5].stop_b_id = "union";
  assert.throws(() => validateState(broken), /segment 5 joins/);
});

test("rejects duplicate stations", () => {
  const broken = copy();
  broken.transitStations.push(broken.transitStations[0]);
  assert.throws(() => validateState(broken), /duplicate station/);
});
