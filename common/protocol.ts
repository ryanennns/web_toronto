import type { State, TransitLine } from "./types.ts";

export type ClientMessage = "state" | "lines";

export type ServerMessage =
  | { kind: "state"; state: State }
  | { kind: "lines"; transitLines: TransitLine[] };
