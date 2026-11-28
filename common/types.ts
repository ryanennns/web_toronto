export interface TransitLine {
  id: string;
  name: string;
  short_name: string;
  mode: "subway" | "streetcar" | "light_rail" | "bus";
  color: string;
  max_active_vehicles: number | null;
  max_active_period: "am" | "pm" | null;
  stops: TransitStation[];
  vehicles: TransitVehicle[];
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
  direction: string;
}

export interface LineGeometry {
  line_id: string;
  segments: TrackSegment[];
}

export interface TrackSegment {
  to: string;
  from: string;
  path: { latitude: number; longitude: number }[];
  speed_limit_mps?: number;
}

export interface VehicleProfile {
  max_speed_mps: number;
  acceleration_mps2: number;
  dwell_s: number;
}
