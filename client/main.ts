import type { State, TransitStation } from "../common/types.ts";
import type { ServerMessage } from "../common/protocol.ts";
import { createTransitMap } from "./transit-map.ts";

const lineId = "ttc-line-1";
const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/line`;

const statusEl = document.querySelector<HTMLElement>("#status")!;
const stateEl = document.querySelector<HTMLElement>("#state")!;
const map = createTransitMap(document.querySelector<SVGSVGElement>("#chart")!);
document
  .querySelector("#zoom-in")!
  .addEventListener("click", () => map.zoom(1 / 1.5));
document
  .querySelector("#zoom-out")!
  .addEventListener("click", () => map.zoom(1.5));
document
  .querySelector("#zoom-fit")!
  .addEventListener("click", () => map.reset());
const showJoints = document.querySelector<HTMLInputElement>("#show-joints")!;
map.setShowJoints(showJoints.checked);
showJoints.addEventListener("change", () =>
  map.setShowJoints(showJoints.checked),
);

let connected = false;
let received = 0;
let lastLinesRaw: string | undefined;
let state: State | undefined;
let stationsById = new Map<string, TransitStation>();

function jsonBlock(title: string, value: () => unknown) {
  const details = el("details");
  const summary = el("summary", title);
  const pre = el("pre");
  let filled = false;
  const fill = () => {
    pre.textContent = JSON.stringify(value(), null, 2);
    filled = true;
  };
  details.addEventListener("toggle", () => {
    if (details.open && !filled) fill();
  });
  details.append(summary, pre);
  return {
    details,
    title: (text: string) => (summary.textContent = text),
    refresh: () => {
      filled = false;
      if (details.open) fill();
    },
  };
}

const linesJson = jsonBlock(
  "transitLines (waiting for the server)",
  () => state?.transitLines,
);
const geometriesJson = jsonBlock(
  "transitLineGeometries (waiting for the server)",
  () => state?.transitLineGeometries,
);
const stationsJson = jsonBlock(
  "transitStations (waiting for the server)",
  () => state?.transitStations,
);
document
  .querySelector("#json")!
  .replaceChildren(
    el("h2", "Server state"),
    linesJson.details,
    geometriesJson.details,
    stationsJson.details,
  );

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function table(headers: string[], rows: string[][]): HTMLTableElement {
  const t = el("table");
  const head = t.createTHead().insertRow();
  for (const h of headers) head.append(el("th", h));
  const body = t.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const value of row) tr.append(el("td", value));
  }
  return t;
}

function receiveState(received: State) {
  state = received;
  stationsById = new Map(state.transitStations.map((s) => [s.id, s]));
  geometriesJson.title(
    `transitLineGeometries: ${state.transitLineGeometries
      .map((g) => `${g.line_id} (${g.segments.length} segments)`)
      .join(", ")}`,
  );
  geometriesJson.refresh();
  stationsJson.title(
    `transitStations: ${state.transitStations.length} TransitStations`,
  );
  stationsJson.refresh();
  render();
}

function render() {
  if (!state) return;
  linesJson.title(
    `transitLines: ${state.transitLines
      .map(
        (l) =>
          `${l.id} (${l.stops.length} stops, ${l.vehicles.length} vehicles)`,
      )
      .join(", ")}`,
  );
  linesJson.refresh();

  const line = state.transitLines.find((l) => l.id === lineId);
  if (!line) {
    stateEl.textContent = `The server holds no line ${lineId}.`;
    return;
  }
  const geometry = state.transitLineGeometries.find(
    (g) => g.line_id === line.id,
  );

  const title = el("h1");
  const swatch = el("span");
  swatch.className = "swatch";
  swatch.style.background = line.color;
  title.append(swatch, `${line.name} `, el("small", line.id));

  const details = el("dl");
  const peak =
    line.max_active_vehicles === null
      ? "none"
      : `${line.max_active_vehicles} (${line.max_active_period} peak)`;
  for (const [term, value] of [
    ["Short name", line.short_name],
    ["Mode", line.mode],
    ["Color", line.color],
    ["Max active vehicles", peak],
    ["Max speed", `${line.vehicle_spec.max_speed} m/s`],
    ["Time to max speed", `${line.vehicle_spec.time_to_max_speed} s`],
    [
      "Time from max speed to stop",
      `${line.vehicle_spec.time_from_max_speed_to_stop} s`,
    ],
    ["Stop time", `${line.vehicle_spec.stop_time} s`],
  ]) {
    details.append(el("dt", term), el("dd", value));
  }

  const stops = line.stops.map((stop) => {
    return { stop, point: stationsById.get(stop.station_id)?.point };
  });

  stateEl.replaceChildren(
    title,
    details,
    el("h2", `Stops (${line.stops.length})`),
    table(
      ["#", "Stop ID", "Station ID", "x (m)", "y (m)", "z (m)"],
      stops.map(({ stop, point }, i) => [
        String(i + 1),
        stop.id,
        stop.station_id,
        point?.x.toFixed(1) ?? "?",
        point?.y.toFixed(1) ?? "?",
        point?.z.toFixed(1) ?? "?",
      ]),
    ),
    el("h2", `Vehicles (${line.vehicles.length})`),
    table(
      [
        "ID",
        "Direction",
        "Current station",
        "Next station",
        "Value",
        "Velocity (m/s)",
        "Stop time left (s)",
      ],
      line.vehicles.map((vehicle) => [
        vehicle.id,
        vehicle.direction,
        vehicle.current_station,
        vehicle.next_station,
        vehicle.value.toFixed(3),
        vehicle.velocity.toFixed(1),
        vehicle.stop_time_remaining.toFixed(1),
      ]),
    ),
  );

  map.setData(
    line.color,
    stops.flatMap(({ stop, point }) =>
      point ? [{ label: `${stop.id} (${stop.station_id})`, ...point }] : [],
    ),
    geometry?.segments.map((segment) => segment.path) ?? [],
  );
}

function connect() {
  const socket = new WebSocket(url);

  socket.addEventListener("open", () => {
    connected = true;
  });

  socket.addEventListener("message", (event) => {
    const raw = String(event.data);
    const message = JSON.parse(raw) as ServerMessage;
    if (message.kind === "state") {
      lastLinesRaw = undefined;
      receiveState(message.state);
      return;
    }
    received++;
    if (!state || raw === lastLinesRaw) return;
    lastLinesRaw = raw;
    state.transitLines = message.transitLines;
    render();
  });

  socket.addEventListener("close", () => {
    connected = false;
    setTimeout(connect, 1000);
  });
}

setInterval(() => {
  statusEl.textContent = connected
    ? `Connected to ${url} · ${received} ticks in the last second`
    : `Disconnected from ${url}, retrying…`;
  statusEl.className = connected ? "ok" : "error";
  received = 0;
}, 1000);

connect();
