import { test } from "node:test";
import assert from "node:assert/strict";
import { carAnchor } from "./rocket-layout.ts";
import { T1_CARS, T1_JOINTS } from "./t1-layout.ts";

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

test("six T1 cars, 22.787 m apart, centred on the train", () => {
  assert.deepEqual(
    T1_CARS.map((car) => car.name),
    ["5064", "5065", "5066", "5067", "5068", "5069"],
  );
  for (let i = 1; i < T1_CARS.length; i++) {
    const pitch = carAnchor(T1_CARS[i]) - carAnchor(T1_CARS[i - 1]);
    assert.ok(near(pitch, 22.787), `car ${i} pitch ${pitch}`);
  }
  assert.ok(near(carAnchor(T1_CARS[0]), -carAnchor(T1_CARS.at(-1)!)));
});

test("each T1 car's trucks are 3.164 m in from its ends", () => {
  T1_CARS.forEach((car, i) => {
    const start = -68.361 + i * 22.787;
    assert.ok(near(car.trucks[0], start + 3.164), car.name);
    assert.ok(near(car.trucks[1], start + 22.787 - 3.164), car.name);
  });
});

test("each T1 coupling is midway between its cars", () => {
  T1_JOINTS.forEach((joint, i) => {
    const between = (T1_CARS[i].trucks[1] + T1_CARS[i + 1].trucks[0]) / 2;
    assert.ok(near(joint, between), `joint ${i}`);
  });
});
