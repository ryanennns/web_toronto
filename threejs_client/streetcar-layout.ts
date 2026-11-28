// The TTC streetcar (Flexity Outlook 4425) in train order, as
// scripts/export-train.py exports it from
// ~/code/game/models/ttc_streetcar/gpt-6.2-sol_multiprompt/ttc_streetcar.blend:
// five modules, rear cab B, E, centre C, D and front cab A, joined by four
// gangways. Positions are build.py's, x = (plan pixel - 460) * 0.0367 m.
export const STREETCAR_SECTIONS = [
  [-15.3039, -8.2942],
  [-7.4134, -3.0094],
  [-2.202, 2.202],
  [3.0094, 7.3767],
  [8.2575, 15.3406],
] as const;

// Bogies under B, C and A; E and D are suspended between their neighbours.
export const STREETCAR_BOGIES = [-9.909, 0.1468, 10.2026] as const;

// Articulation pivots between consecutive modules (the armature's bones).
export const STREETCAR_JOINTS = [-7.8538, -2.6057, 2.6057, 7.8171] as const;

// Like the Flexity Freedom, each module is posed from two points on the
// track: the cabs from their bogie and inner joint, the other modules from
// their two joints. Neighbours share their joint, so they meet there on any
// curve. C's bogie is 15 cm from the midpoint of its joints.
export const STREETCAR_CARS = [
  { name: "Module B", trucks: [STREETCAR_BOGIES[0], STREETCAR_JOINTS[0]] },
  { name: "Module E", trucks: [STREETCAR_JOINTS[0], STREETCAR_JOINTS[1]] },
  { name: "Module C", trucks: [STREETCAR_JOINTS[1], STREETCAR_JOINTS[2]] },
  { name: "Module D", trucks: [STREETCAR_JOINTS[2], STREETCAR_JOINTS[3]] },
  { name: "Module A", trucks: [STREETCAR_JOINTS[3], STREETCAR_BOGIES[2]] },
] as const;
