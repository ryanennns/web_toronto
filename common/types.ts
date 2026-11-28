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
}

export interface TransitStation {
  id: string;
  name: string;
  point: Vector3D;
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
}

export interface State {
  transitLines: TransitLine[];
  transitLineGeometries: TransitLineGeometry[];
  transitStations: TransitStation[];
}
