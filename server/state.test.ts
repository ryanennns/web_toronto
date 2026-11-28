import { test } from "node:test";
import assert from "node:assert/strict";
import { toLocal } from "../common/coordinates.ts";
import { loadState, validateState, type State } from "./state.ts";

const state = loadState();
const copy = (): State => structuredClone(state);

test("state holds Line 1, its geometry and every station", () => {
  assert.deepEqual(
    state.transitLines.map((line) => line.id),
    ["ttc-line-1"],
  );
  assert.deepEqual(
    state.transitLineGeometries.map((geometry) => geometry.line_id),
    ["ttc-line-1"],
  );
  assert.equal(state.transitStations.length, 5342);
});

test("every station has a point built from its location", () => {
  for (const station of state.transitStations) {
    assert.deepEqual(Object.keys(station), ["id", "name", "point", "location"]);
    assert.deepEqual(station.point, toLocal(station.location));
  }
});

test("every vehicle starts at rest", () => {
  const vehicles = state.transitLines.flatMap((line) => line.vehicles);
  assert.equal(vehicles.length, 65);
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
