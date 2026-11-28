// The TTC streetcar's five sections in train order, as
// scripts/export-sectioned-vehicle.py exports them from ttc_streetcar.blend:
// a 30.2 m car from x = -15.1 m, cabs 7.05 m, three 4.5 m middle sections
// and four 0.65 m bellows. Like the Flexity Freedom, only the two cabs and
// the centre section ride on a bogie, so each section is posed the same way:
// the cabs from their bogie and their inner joint, the middle sections from
// their two joints (the bellows centres), and neighbours share their joint.
export const STREETCAR_SECTIONS = [
  [-15.1, -8.05],
  [-7.4, -2.9],
  [-2.25, 2.25],
  [2.9, 7.4],
  [8.05, 15.1],
] as const;

// Bogie centres, 5.3 m in from each end and under the centre section.
export const STREETCAR_BOGIES = [-9.8, 0, 9.8] as const;

// Bellows centres between consecutive sections.
export const STREETCAR_JOINTS = [-7.725, -2.575, 2.575, 7.725] as const;

export const STREETCAR_CARS = [
  { name: "Cab A", trucks: [STREETCAR_BOGIES[0], STREETCAR_JOINTS[0]] },
  { name: "Section 2", trucks: [STREETCAR_JOINTS[0], STREETCAR_JOINTS[1]] },
  { name: "Section 3", trucks: [STREETCAR_JOINTS[1], STREETCAR_JOINTS[2]] },
  { name: "Section 4", trucks: [STREETCAR_JOINTS[2], STREETCAR_JOINTS[3]] },
  { name: "Cab B", trucks: [STREETCAR_JOINTS[3], STREETCAR_BOGIES[2]] },
] as const;
