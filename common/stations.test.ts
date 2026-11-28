import { test } from "node:test";
import assert from "node:assert/strict";
import { toLocal } from "./coordinates.ts";
import { toTransitStation } from "./stations.ts";

test("toTransitStation adds the local point and keeps the location", () => {
  const location = { latitude: 43.78131, longitude: -79.415834 };
  const station = toTransitStation({
    id: "ttc-station-finch",
    name: "Finch Station",
    location,
  });
  assert.deepEqual(Object.keys(station), ["id", "name", "point", "location"]);
  assert.deepEqual(station.point, toLocal(location));
  assert.equal(station.location, location);
});

test("Union Station's point is the origin", () => {
  const { point } = toTransitStation({
    id: "ttc-station-union",
    name: "Union Station",
    location: { latitude: 43.645612, longitude: -79.380217 },
  });
  assert.ok(Math.abs(point.x) < 1e-9 && Math.abs(point.y) < 1e-9);
  assert.equal(point.z, 0);
});
