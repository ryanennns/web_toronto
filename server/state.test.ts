import { test } from "node:test";
import assert from "node:assert/strict";
import { toLocal } from "../common/coordinates.ts";
import { loadState, validateState, type State } from "./state.ts";

const state = loadState();
const copy = (): State => structuredClone(state);

// Night streetcar routes: their first and last stops, which way their
// vehicles run from the first stop, and how many run each way.
const streetcars = [
  {
    id: "ttc-streetcar-301",
    first: "Queen St East at Neville Park Blvd",
    last: "Long Branch Loop - Long Branch GO Station",
    forward: "westbound",
    backward: "eastbound",
    forwardCount: 12,
    backwardCount: 13,
  },
  {
    id: "ttc-streetcar-303",
    first: "Bingham Loop",
    last: "Dufferin Gate Loop",
    forward: "westbound",
    backward: "eastbound",
    forwardCount: 0,
    backwardCount: 0,
  },
  // TTC lists 304's stops from Dundas West; they're reversed here so that
  // westbound runs toward higher stop indexes, as on every other line.
  {
    id: "ttc-streetcar-304",
    first: "Broadview Station",
    last: "Dundas West Station",
    forward: "westbound",
    backward: "eastbound",
    forwardCount: 9,
    backwardCount: 10,
  },
  {
    id: "ttc-streetcar-305",
    first: "Broadview Station",
    last: "Dundas West Station",
    forward: "westbound",
    backward: "eastbound",
    forwardCount: 15,
    backwardCount: 16,
  },
  {
    id: "ttc-streetcar-306",
    first: "Main Street Station",
    last: "High Park Loop",
    forward: "westbound",
    backward: "eastbound",
    forwardCount: 10,
    backwardCount: 11,
  },
  {
    id: "ttc-streetcar-310",
    first: "Union Station",
    last: "Spadina Station",
    forward: "northbound",
    backward: "southbound",
    forwardCount: 7,
    backwardCount: 7,
  },
];
const lineIds = [
  "ttc-line-1",
  "ttc-line-2",
  "ttc-line-5",
  ...streetcars.map((s) => s.id),
];

test("state holds the subway, LRT and streetcar lines, their geometry and every station", () => {
  assert.deepEqual(
    state.transitLines.map((line) => line.id),
    lineIds,
  );
  assert.deepEqual(
    state.transitLineGeometries.map((geometry) => geometry.line_id),
    lineIds,
  );
  assert.equal(state.transitStations.length, 5342);
});

for (const {
  id,
  first,
  last,
  forward,
  backward,
  forwardCount,
  backwardCount,
} of streetcars) {
  test(`${id} runs ${forward} from ${first} and ${backward} back`, () => {
    const line = state.transitLines.find((l) => l.id === id)!;
    const name = (stationId: string) =>
      state.transitStations.find((s) => s.id === stationId)!.name;
    assert.equal(line.mode, "streetcar");
    assert.equal(name(line.stops[0].station_id), first);
    assert.equal(name(line.stops.at(-1)!.station_id), last);
    const directions = line.vehicles.map((vehicle) => vehicle.direction);
    assert.equal(directions.filter((d) => d === forward).length, forwardCount);
    assert.equal(
      directions.filter((d) => d === backward).length,
      backwardCount,
    );
  });
}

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
    // Over the ground: the stop's z is its rail's elevation, the station's
    // location has none.
    const gap = Math.hypot(stop.point.x - station.x, stop.point.y - station.y);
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
  assert.equal(
    vehicles.length,
    65 +
      45 +
      28 +
      streetcars.reduce((sum, s) => sum + s.forwardCount + s.backwardCount, 0),
  );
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
// LRT figures. The streetcar spec is an estimate too: 50 km/h, about
// 1.3 m/s^2 either way and 15 s at each stop.
test("subway and LRT vehicles share a spec, and streetcars another", () => {
  for (const line of state.transitLines) {
    assert.deepEqual(
      line.vehicle_spec,
      line.mode === "streetcar"
        ? {
            max_speed: 14,
            time_to_max_speed: 11,
            time_from_max_speed_to_stop: 11,
            stop_time: 15,
          }
        : {
            max_speed: 20,
            time_to_max_speed: 20,
            time_from_max_speed_to_stop: 12,
            stop_time: 10,
          },
      line.id,
    );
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
