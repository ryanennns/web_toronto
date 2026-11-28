// The Flexity Freedom's five sections in train order, as
// scripts/export-train.py exports them from ttc_flexity_freedom.blend: a
// 31.242 m vehicle from x = -15.621 m. Only the cab sections A and E and the
// centre section C ride on a bogie; B and D are suspended between their
// neighbours. articulate() poses each section from two points on the track,
// so a section's "trucks" here are its bogie where it has one and its
// articulation joints otherwise: A rides its bogie and the A-B joint, B, C
// and D hang between their two joints, and E rides the D-E joint and its
// bogie. Neighbouring sections share their joint, so they meet there on any
// curve; the real joints sit slightly inside the track on curves.
export const FLEXITY_BOGIES = [-12.35075, -0.03175, 12.319] as const;

// Articulation joints between consecutive sections (the A-B to D-E pivots).
export const FLEXITY_JOINTS = [-8.683625, -2.270125, 2.19075, 8.60425] as const;

export const FLEXITY_CARS = [
  { name: "Section A", trucks: [FLEXITY_BOGIES[0], FLEXITY_JOINTS[0]] },
  { name: "Section B", trucks: [FLEXITY_JOINTS[0], FLEXITY_JOINTS[1]] },
  { name: "Section C", trucks: [FLEXITY_JOINTS[1], FLEXITY_JOINTS[2]] },
  { name: "Section D", trucks: [FLEXITY_JOINTS[2], FLEXITY_JOINTS[3]] },
  { name: "Section E", trucks: [FLEXITY_JOINTS[3], FLEXITY_BOGIES[2]] },
] as const;
