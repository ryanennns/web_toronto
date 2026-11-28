import { test } from "node:test";
import assert from "node:assert/strict";
import type {
  TransitLine,
  TransitVehicle,
  TransitVehicleSpec,
} from "../common/types.ts";
import { loadState } from "./state.ts";
import {
  createVehicleControl,
  pathLength,
  stepVehicle,
} from "./vehicle-control.ts";

const dt = 1 / 20;

function makeLine(spec: Partial<TransitVehicleSpec> = {}): TransitLine {
  return {
    id: "test-line",
    name: "Test",
    short_name: "T",
    mode: "subway",
    color: "#000",
    max_active_vehicles: null,
    max_active_period: null,
    stops: ["a", "b", "c"].map((id) => ({ id, station_id: `station-${id}` })),
    vehicle_spec: {
      max_speed: 20,
      time_to_max_speed: 20,
      time_from_max_speed_to_stop: 20,
      stop_time: 10,
      ...spec,
    },
    vehicles: [],
  };
}

function makeVehicle(overrides: Partial<TransitVehicle> = {}): TransitVehicle {
  return {
    id: "test-vehicle",
    current_station: "a",
    next_station: "b",
    value: 0,
    velocity: 0,
    stop_time_remaining: 0,
    direction: "northbound",
    ...overrides,
  };
}

function runToNextStop(
  vehicle: TransitVehicle,
  line: TransitLine,
  length: number,
) {
  const samples: { time: number; distance: number; velocity: number }[] = [];
  const from = vehicle.current_station;
  for (let tick = 1; vehicle.current_station === from; tick++) {
    stepVehicle(vehicle, line, length, dt);
    samples.push({
      time: tick * dt,
      distance:
        vehicle.current_station === from ? vehicle.value * length : length,
      velocity: vehicle.velocity,
    });
    assert.ok(tick < 100_000, "vehicle never arrived");
  }
  return samples;
}

const atMax = (s: { velocity: number }) => s.velocity > 20 - 1e-6;

function assertRates(
  samples: { velocity: number }[],
  acceleration: number,
  braking: number,
) {
  for (let i = 1; i < samples.length; i++) {
    const change = samples[i].velocity - samples[i - 1].velocity;
    assert.ok(
      change <= acceleration * dt + 1e-9,
      `sped up ${change} m/s in one tick`,
    );
    assert.ok(
      -change <= braking * dt + 1e-9,
      `slowed ${-change} m/s in one tick`,
    );
  }
}

test("pathLength adds up every piece of the path", () => {
  assert.equal(
    pathLength([
      { x: 0, y: 0, z: 0 },
      { x: 3, y: 4, z: 0 },
      { x: 3, y: 4, z: 12 },
    ]),
    17,
  );
});

test("accelerates over the first 200 m, holds max speed, brakes over the last 200 m", () => {
  const line = makeLine();
  const samples = runToNextStop(makeVehicle(), line, 1000);

  const reachesMax = samples.find(atMax)!;
  assert.ok(Math.abs(reachesMax.distance - 200) < 1, `${reachesMax.distance}`);
  assert.ok(Math.abs(reachesMax.time - 20) < dt);

  const cruising = samples.filter((s) => s.distance > 201 && s.distance < 799);
  assert.ok(cruising.length > 0);
  for (const s of cruising) assert.ok(atMax(s), `${s.velocity}`);

  const lastAtMax = samples.findLast(atMax)!;
  assert.ok(Math.abs(lastAtMax.distance - 800) < 1, `${lastAtMax.distance}`);

  assert.ok(
    Math.abs(samples.at(-1)!.time - 70) < 0.2,
    `${samples.at(-1)!.time}`,
  );
  assertRates(samples, 1, 1);
});

test("time_from_max_speed_to_stop sets the braking rate separately", () => {
  const line = makeLine({ time_from_max_speed_to_stop: 10 });
  const samples = runToNextStop(makeVehicle(), line, 1000);

  const reachesMax = samples.find(atMax)!;
  assert.ok(Math.abs(reachesMax.time - 20) < dt);
  assert.ok(Math.abs(reachesMax.distance - 200) < 1, `${reachesMax.distance}`);

  const lastAtMax = samples.findLast(atMax)!;
  assert.ok(Math.abs(lastAtMax.distance - 900) < 1, `${lastAtMax.distance}`);
  const brakingTime = samples.at(-1)!.time - lastAtMax.time;
  assert.ok(Math.abs(brakingTime - 10) < 0.2, `${brakingTime}`);

  assert.ok(
    Math.abs(samples.at(-1)!.time - 65) < 0.2,
    `${samples.at(-1)!.time}`,
  );
  assertRates(samples, 1, 2);
});

test("time_to_max_speed sets the acceleration rate", () => {
  const line = makeLine({ time_to_max_speed: 40 });
  const samples = runToNextStop(makeVehicle(), line, 1000);
  const reachesMax = samples.find(atMax)!;
  assert.ok(Math.abs(reachesMax.time - 40) < dt);
  assert.ok(Math.abs(reachesMax.distance - 400) < 1, `${reachesMax.distance}`);
  assertRates(samples, 0.5, 1);
});

test("a segment shorter than 400 m peaks below max speed", () => {
  const samples = runToNextStop(makeVehicle(), makeLine(), 349);
  const peak = Math.max(...samples.map((s) => s.velocity));
  assert.ok(peak < 20);
  assert.ok(Math.abs(peak - Math.sqrt(349)) < 0.1, `${peak}`);
  assertRates(samples, 1, 1);
});

test("arrives at rest, waits stop_time at the stop, then departs", () => {
  const line = makeLine();
  const vehicle = makeVehicle();
  runToNextStop(vehicle, line, 1000);
  assert.deepEqual(
    {
      current: vehicle.current_station,
      next: vehicle.next_station,
      value: vehicle.value,
      velocity: vehicle.velocity,
      waiting: vehicle.stop_time_remaining,
    },
    { current: "b", next: "c", value: 0, velocity: 0, waiting: 10 },
  );

  for (let tick = 0; tick < 200; tick++) {
    stepVehicle(vehicle, line, 1000, dt);
    assert.equal(vehicle.value, 0);
    assert.equal(vehicle.velocity, 0);
  }
  assert.ok(vehicle.stop_time_remaining < 1e-9);

  stepVehicle(vehicle, line, 1000, dt);
  assert.ok(vehicle.velocity > 0);
  assert.ok(vehicle.value > 0);
});

test("turns around at the end of the line", () => {
  const line = makeLine();
  const vehicle = makeVehicle({ current_station: "b", next_station: "c" });
  runToNextStop(vehicle, line, 500);
  assert.equal(vehicle.current_station, "c");
  assert.equal(vehicle.next_station, "b");
  assert.equal(vehicle.direction, "southbound");

  const back = makeVehicle({
    current_station: "b",
    next_station: "a",
    direction: "southbound",
  });
  runToNextStop(back, line, 500);
  assert.equal(back.next_station, "b");
  assert.equal(back.direction, "northbound");
});

test("an hour of Line 1 keeps every vehicle on the track and under max speed", () => {
  const state = loadState();
  const line = state.transitLines[0];
  const stopIds = line.stops.map((stop) => stop.id);
  const start = line.vehicles.map((v) => v.current_station);
  const control = createVehicleControl(state);

  for (let tick = 0; tick < 60 * 60 * 20; tick++) control(dt);

  let moved = 0;
  line.vehicles.forEach((vehicle, i) => {
    assert.ok(vehicle.value >= 0 && vehicle.value <= 1, vehicle.id);
    assert.ok(vehicle.velocity >= 0 && vehicle.velocity <= 20, vehicle.id);
    const from = stopIds.indexOf(vehicle.current_station);
    const step = vehicle.direction === "northbound" ? 1 : -1;
    assert.equal(stopIds[from + step], vehicle.next_station, vehicle.id);
    if (vehicle.current_station !== start[i]) moved++;
  });
  assert.equal(moved, line.vehicles.length);
});
