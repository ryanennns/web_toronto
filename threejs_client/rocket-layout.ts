export const ROCKET_CARS = [
  { name: "6016", trucks: [-66.04, -49.58] },
  { name: "6015", trucks: [-43.015, -26.555] },
  { name: "6014", trucks: [-19.825, -3.365] },
  { name: "6013", trucks: [3.365, 19.825] },
  { name: "6012", trucks: [26.555, 43.015] },
  { name: "6011", trucks: [49.58, 66.04] },
] as const;

export const ROCKET_JOINTS = [-46.38, -23.19, 0, 23.19, 46.38] as const;

export interface CarLayout {
  name: string;
  trucks: readonly [number, number];
}

export const carAnchor = (car: CarLayout) =>
  (car.trucks[0] + car.trucks[1]) / 2;
