import type { State, TransitLine } from "./types.ts";

export type ServerMessage =
  | { kind: "state"; state: State }
  | { kind: "lines"; transitLines: TransitLine[] };
