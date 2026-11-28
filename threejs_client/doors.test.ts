import { test } from "node:test";
import assert from "node:assert/strict";
import { loadState } from "../server/state.ts";
import { createVehicleControl } from "../server/vehicle-control.ts";
import { TICKS_PER_SECOND } from "../common/protocol.ts";
import {
  DOOR_MOTION_SECONDS,
  DOORS_CLOSED_BEFORE_DEPARTURE,
  doorOpening,
} from "./doors.ts";

test("doors stay shut while a train is running", () => {
  assert.equal(doorOpening(0, 10), 0);
});

test("doors start opening the moment the train stops, then close just before it leaves", () => {
  const stop = 10;
  assert.equal(doorOpening(stop, stop), 0);
  assert.ok(doorOpening(stop - 0.1, stop) > 0);
  assert.equal(doorOpening(stop - DOOR_MOTION_SECONDS, stop), 1);
  assert.equal(doorOpening(stop / 2, stop), 1);
  assert.equal(
    doorOpening(DOORS_CLOSED_BEFORE_DEPARTURE + DOOR_MOTION_SECONDS, stop),
    1,
  );
  assert.ok(doorOpening(DOORS_CLOSED_BEFORE_DEPARTURE + 0.1, stop) > 0);
  assert.equal(doorOpening(DOORS_CLOSED_BEFORE_DEPARTURE, stop), 0);
  assert.equal(doorOpening(0.1, stop), 0);
});

test("doors move smoothly one way, then the other", () => {
  const stop = 10;
  let previous = 0;
  let closing = false;
  for (let remaining = stop; remaining >= 0; remaining -= 0.01) {
    const opening = doorOpening(remaining, stop);
    assert.ok(opening >= 0 && opening <= 1);
    assert.ok(Math.abs(opening - previous) < 0.01);
    if (opening < previous) closing = true;
    if (closing) assert.ok(opening <= previous);
    previous = opening;
  }
});

test("short stops still open and close the doors in time", () => {
  for (const stop of [1.5, 3, 4]) {
    let widest = 0;
    for (let remaining = stop; remaining > 0; remaining -= 0.01) {
      widest = Math.max(widest, doorOpening(remaining, stop));
    }
    assert.ok(widest > 0.99, `stop of ${stop} s opens to ${widest}`);
    assert.equal(doorOpening(DOORS_CLOSED_BEFORE_DEPARTURE, stop), 0);
  }
});

test("on Line 1, doors only open on stopped trains and are shut before every departure", () => {
  const state = loadState();
  const line = state.transitLines[0];
  const control = createVehicleControl(state);
  const dt = 1 / TICKS_PER_SECOND;
  const stopTime = line.vehicle_spec.stop_time;
  const closedFor = new Map<string, number>();
  const widest = new Map<string, number>();
  let departures = 0;
  for (let tick = 0; tick < 600 * TICKS_PER_SECOND; tick++) {
    const before = new Map(
      line.vehicles.map((v) => [v.id, `${v.current_station}|${v.value}`]),
    );
    control(dt);
    for (const vehicle of line.vehicles) {
      const opening = doorOpening(vehicle.stop_time_remaining, stopTime);
      const moved =
        before.get(vehicle.id) !==
        `${vehicle.current_station}|${vehicle.value}`;
      const arrived = vehicle.stop_time_remaining === stopTime;
      if (opening > 0) {
        assert.equal(vehicle.velocity, 0, `${vehicle.id} doors open at speed`);
        assert.ok(!moved || arrived, `${vehicle.id} doors open while moving`);
        widest.set(vehicle.id, Math.max(widest.get(vehicle.id) ?? 0, opening));
        closedFor.set(vehicle.id, 0);
      } else {
        closedFor.set(vehicle.id, (closedFor.get(vehicle.id) ?? Infinity) + dt);
      }
      if (moved && !arrived && vehicle.value > 0 && widest.has(vehicle.id)) {
        const shut = closedFor.get(vehicle.id)!;
        if (shut < 1) {
          departures++;
          assert.ok(
            shut >= DOORS_CLOSED_BEFORE_DEPARTURE - dt - 1e-9,
            `${vehicle.id} left ${shut} s after its doors shut`,
          );
          assert.ok(widest.get(vehicle.id)! > 0.99);
          widest.delete(vehicle.id);
        }
      }
    }
  }
  console.log(`Checked ${departures} departures from Line 1 stations`);
  assert.ok(departures > 100);
});
