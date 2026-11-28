export interface TransitLine {
  id: string;
  name: string;
  short_name: string;
  mode: "subway" | "streetcar" | "light_rail" | "bus";
  color: string;
  max_active_vehicles: number | null;
  max_active_period: "am" | "pm" | null;
  stops: TransitStop[];
  vehicles: TransitVehicle[];
}

export interface TransitStop {
  id: string;
  station_id: string;
}

export interface TransitStation {
  id: string;
  name: string;
  location: {
    latitude: number;
    longitude: number;
  };
}

export interface TransitStationSet {
  description: string;
  rules: Record<string, string>;
  generated_at: string;
  count: number;
  stations: TransitStation[];
}

export interface LineSnapshot {
  line: TransitLine;
  stations: TransitStation[];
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
