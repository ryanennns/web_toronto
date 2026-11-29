export interface TransitLine {
  id: string;
  name: string;
  short_name: string;
  mode: "subway" | "streetcar" | "light_rail" | "bus";
  color: string;
  max_active_vehicles: number | null;
  max_active_period: "am" | "pm" | null;
  stops: TransitStop[];
  vehicle_spec: TransitVehicleSpec;
  vehicles: TransitVehicle[];
}

export interface TransitVehicleSpec {
  max_speed: number;
  time_to_max_speed: number;
  time_from_max_speed_to_stop: number;
  stop_time: number;
}

export interface TransitStop {
  id: string;
  station_id: string;
  point: Vector3D;
}

export interface TransitStation {
  id: string;
  name: string;
  location: {
    latitude: number;
    longitude: number;
  };
}

export interface TransitVehicle {
  id: string;
  current_station: string;
  next_station: string;
  value: number;
  velocity: number;
  stop_time_remaining: number;
  direction: string;
}

// Metres from Union Station (common/coordinates.ts): x east, y north, and z
// up: the rail's elevation above Lake Ontario's surface (the terrain's
// water_level), from scripts/elevate-lines.ts. A streetcar's is the
// street's; a subway's or Line 5's its profile (TransitLineProfile).
export interface Vector3D {
  x: number;
  y: number;
  z: number;
}

export interface TransitSegment {
  stop_a_id: string;
  stop_b_id: string;
  path: Array<Vector3D>;
}

export interface TransitLineGeometry {
  line_id: string;
  segments: Array<TransitSegment>;
  // A subway's or Line 5's: what it runs in, from its profile
  // (TransitLineProfile's runs_in), metres along its segments' paths in plan
  // from its first stop. The server adds it; the files don't carry it.
  runs_in?: TransitLineProfile["runs_in"];
}

// A subway's or Line 5's vertical profile and where it comes from
// (scripts/elevate-lines.ts, common/subway-profile.ts): transit-line-profile.json.
export interface TransitLineProfile {
  line_id: string;
  about: string;
  terrain: { source: string; vertical_datum: string; water_level: number };
  structure: { source: string; relation_version: number; attribution: string };
  options: Record<string, number>;
  datum_blocks: Record<string, Record<string, unknown> & { solved: number }>;
  // Top of rail and lidar ground, metres (CGVD2013), every `spacing` metres
  // along the line's geometry from its first stop.
  spacing: number;
  length: number;
  rail: number[];
  ground: number[];
  // The highest the rail may be (null for no limit): a tunnel's cover.
  rail_max: Array<number | null>;
  runs_in: Array<{ from: number; to: number; value: "tunnel" | "bridge" | "open" | "cover" | "portal" }>;
  // Portals a design profile moved into a tunnel (its rail above the lidar
  // ground there): where OSM put them, metres along the line, and by how
  // many 10 m samples.
  portals_shifted: Array<{ portal: number; samples: number }>;
  confidence: Array<{ from: number; to: number; value: "A" | "B" | "C" | "D" | "E" }>;
  stations: Array<{
    stop_id: string;
    station_id: string;
    name: string;
    s: number;
    rail: number;
    ground: number;
    depth: number;
    runs_in: string;
    class: string;
    source: string;
  }>;
  controls: Array<{
    id: string;
    source: string;
    as_published: string;
    use: string;
    // Metres: a depth, or an elevation in the terrain's datum.
    value: number;
    datum: string | null;
    sigma: number;
    class: string;
    s: number;
    // The rail elevation asked for (for min_depth, the highest allowed),
    // what the profile gives, and the difference.
    target: number;
    rail: number;
    residual: number;
    note: string;
  }>;
  // Design sheets the profile was fitted to (Line 5's 2010 EPR), and how far
  // it strays from each.
  design: Array<{ sheet: string; source: string; from: number; to: number; targets: number; rms: number; worst: number }>;
  // How a design's stationing was fitted to the line (track charts).
  design_registration: {
    stations: number;
    scale: number;
    rms_m: number;
    // Printed portals and abutments matched to OSM's span ends, and how far
    // each moved the stations' fit.
    anchors: Array<{ sta: number; what: string; s: number; moved_m: number }>;
    stations_rms_after_m: number;
  } | null;
  solver: { iterations: number; converged: boolean; bound: number; graded: number; curved: number };
}

export interface State {
  transitLines: TransitLine[];
  transitLineGeometries: TransitLineGeometry[];
  transitStations: TransitStation[];
}
