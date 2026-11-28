// The T1 cars in train order, as scripts/export-train.py exports them from
// ttc_t1.blend: six 22.787 m cars from x = -68.361 m, each with its trucks
// 3.164 m in from its ends. Every second car is turned around, which doesn't
// move its trucks.
export const T1_CARS = [
  { name: "5064", trucks: [-65.197, -48.738] },
  { name: "5065", trucks: [-42.41, -25.951] },
  { name: "5066", trucks: [-19.623, -3.164] },
  { name: "5067", trucks: [3.164, 19.623] },
  { name: "5068", trucks: [25.951, 42.41] },
  { name: "5069", trucks: [48.738, 65.197] },
] as const;

// Coupling centres between consecutive cars.
export const T1_JOINTS = [-45.574, -22.787, 0, 22.787, 45.574] as const;
