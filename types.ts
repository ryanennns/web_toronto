/**
 * The complete state of one transit line.
 *
 * `stops` is in route order. Each entry in `vehicles` is one moving unit: a
 * whole train on subway/LRT lines (not an individual subway car), or one
 * streetcar or bus. A vehicle's `value` is the fraction of the way from
 * `current_station` to `next_station`: `0.0` means the vehicle is stopped at
 * `current_station`, and `0.999` means it is almost at `next_station`. When it
 * arrives, the vehicle rolls onto the next pair with `value: 0.0`.
 *
 * The same shape is used for every TTC mode: subway, light rail, streetcar and
 * bus. `mode` identifies the service, while `direction` is a human-readable
 * label appropriate to the route (for example "northbound", "eastbound", or
 * "to Finch Station").
 *
 * This is the shape of `transit-line.json` and every file in `instances/`; the
 * JSON Schema in `transit-line.schema.json` mirrors it.
 */
export interface TransitLine {
  /** Stable line identifier, e.g. "ttc-line-1" or "ttc-bus-97". */
  id: string;

  /** Display name, e.g. "Line 1 Yonge–University" or "Queen". */
  name: string;

  /** Route number shown on the vehicle/map, e.g. "1", "501", "97". */
  short_name: string;

  /** Service mode for this line. */
  mode: "subway" | "streetcar" | "light_rail" | "bus";

  /** Route colour as a six-digit hex string, e.g. "#F8C300". */
  color: string;

  /**
   * Official maximum weekday peak-period service vehicles for the route,
   * from the TTC Service Summary. Subway and LRT lines count trains;
   * streetcar and bus routes count vehicles. Fractional values are official
   * where vehicles are shared between branches/routes. `null` means the
   * Service Summary has no weekday peak service (suspended, seasonal or
   * overnight).
   */
  max_active_vehicles: number | null;

  /**
   * The peak period (`am` or `pm`) in which `max_active_vehicles` occurs.
   * `null` when there is no official peak count.
   */
  max_active_period: "am" | "pm" | null;

  /**
   * All stops in route order, from the first terminal (index 0) to the last.
   * A forward-moving vehicle travels toward higher indices.
   */
  stops: TransitStation[];

  /**
   * The vehicles on the line (trains for subway/LRT; streetcars or buses
   * otherwise). In the data files, when `max_active_vehicles` is set there are
   * exactly ceil(max_active_vehicles) of them: the full official peak fleet,
   * spread evenly around the round trip. Lines with no official count keep a
   * small sample.
   */
  vehicles: TransitVehicle[];
}

/** One stop on a line. */
export interface TransitStation {
  /** Stable, URL-safe station/stop id referenced by vehicles. */
  id: string;

  /** Human-readable station or stop name. */
  name: string;

  /** WGS84 coordinates of the stop. */
  location: {
    latitude: number;
    longitude: number;
  };
}

/** One whole train, streetcar or bus on a line. */
export interface TransitVehicle {
  /** Stable vehicle id, e.g. "vehicle-07". */
  id: string;

  /**
   * The station the vehicle is stopped at, or the station it most recently
   * left. This is the origin of the current segment, so `value: 0.0`
   * always means the vehicle is at this station.
   */
  current_station: string;

  /** The next station in the direction of travel. */
  next_station: string;

  /**
   * Progress from `current_station` to `next_station`.
   * Inclusive range: 0.0 through 0.999.
   */
  value: number;

  /**
   * Human-readable label for the vehicle's travel direction. Examples:
   * "northbound" (Line 1), "eastbound" (Line 2), "to Finch Station" (a bus).
   */
  direction: string;
}
