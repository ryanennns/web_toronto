import type { State, TransitLine, TransitVehicle } from "../common/types.ts";
import { TICKS_PER_SECOND, type ServerMessage } from "../common/protocol.ts";
import { vehiclePosition } from "../common/geometry.ts";
import { createTransitMap, type VehicleMarker } from "./transit-map.ts";
import { decodeStreets, type StreetClass, type StreetsMeta } from "../common/streets.ts";
import streetsBin from "../threejs_client/public/streets.bin?url";
import streetsJson from "../threejs_client/public/streets.json?url";
import { createVelocityHistory } from "./velocity-history.ts";
import { drawVelocityChart } from "./velocity-chart.ts";

const historySeconds = 90;

const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/line`;

const statusEl = document.querySelector<HTMLElement>("#status")!;
const stateEl = document.querySelector<HTMLElement>("#state")!;
const map = createTransitMap(document.querySelector<SVGSVGElement>("#chart")!);

// Toronto's streets under the lines, from the City's Toronto Centreline
// (scripts/build-streets.ts): the lesser ones only when zoomed in (the view
// this many metres across or less). Muted, so no line's colour (Line 1's
// yellow) passes for a street's.
const STREET_STYLE: Record<StreetClass, { color: string; width: number; until: number }> = {
  expressway: { color: "#d8a585", width: 2.5, until: Infinity },
  major: { color: "#e2cca6", width: 2, until: Infinity },
  minor: { color: "#e6dcc6", width: 1.5, until: 40_000 },
  collector: { color: "#c4c4c4", width: 1.2, until: 16_000 },
  local: { color: "#d4d4d4", width: 0.8, until: 6_000 },
  laneway: { color: "#e2e2e2", width: 0.6, until: 2_500 },
};
const streetsInfo = document.querySelector<HTMLElement>("#streets-info")!;
Promise.all([
  fetch(streetsJson).then((r) => r.json() as Promise<StreetsMeta>),
  fetch(streetsBin).then(async (r) => new Uint8Array(await r.arrayBuffer())),
]).then(
  ([meta, bytes]) => {
    const streets = decodeStreets(meta, bytes);
    map.setStreets(
      streets.classes.map(({ name, polylines }) => ({ name, polylines, ...STREET_STYLE[name] })),
      `Streets: ${meta.source} (${meta.fetched}). ${meta.attribution}`,
    );
    streetsInfo.textContent = `Streets: ${meta.source}, ${meta.fetched}. ${meta.attribution}`;
  },
  (error) => {
    console.error(error);
    streetsInfo.textContent = `Streets failed to load: ${error}`;
  },
);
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

const lineSelect = document.querySelector<HTMLSelectElement>("#line")!;
const vehicleSelect = document.querySelector<HTMLSelectElement>("#vehicle")!;
const zoomVehicle = document.querySelector<HTMLButtonElement>("#zoom-vehicle")!;
const vehicleInfo = document.querySelector<HTMLElement>("#vehicle-info")!;
const hashParams = new URLSearchParams(location.hash.slice(1));
let selectedVehicleId = hashParams.get("vehicle");
// Vehicle ids are "<line id>:vehicle-NN", so a vehicle link implies its line.
let selectedLineId =
  hashParams.get("line") ?? selectedVehicleId?.split(":")[0] ?? "ttc-line-1";
let selectedMarker: VehicleMarker | undefined;

const velocityHistory = createVelocityHistory(historySeconds, TICKS_PER_SECOND);
const vehiclePanel = document.querySelector<HTMLElement>("#vehicle-panel")!;
const vehiclePanelTitle = document.querySelector<HTMLElement>(
  "#vehicle-panel-title",
)!;
const velocityChart = document.querySelector<SVGSVGElement>("#velocity-chart")!;
const velocitySummary =
  document.querySelector<HTMLElement>("#velocity-summary")!;

function renderVehiclePanel(line: TransitLine, vehicle?: TransitVehicle) {
  vehiclePanel.hidden = !vehicle;
  if (!vehicle) return;
  vehiclePanelTitle.textContent = `${shortId(vehicle)} velocity, last ${historySeconds} s`;
  const speeds = velocityHistory.samples(vehicle.id);
  drawVelocityChart(
    velocityChart,
    speeds,
    velocityHistory.secondsPerSample,
    historySeconds,
    line.vehicle_spec.max_speed,
    line.color,
  );
  const recorded = velocityHistory.recordedSeconds(vehicle.id);
  const average = speeds.length
    ? speeds.reduce((sum, v) => sum + v, 0) / speeds.length
    : 0;
  velocitySummary.textContent =
    `Now ${vehicle.velocity.toFixed(1)} m/s · average ${average.toFixed(1)} m/s` +
    (recorded < historySeconds
      ? ` · ${Math.floor(recorded)} of ${historySeconds} s recorded since the page connected`
      : "");
}

function writeHash() {
  const params = new URLSearchParams({ line: selectedLineId });
  if (selectedVehicleId) params.set("vehicle", selectedVehicleId);
  history.replaceState(null, "", `#${params}`);
}

function selectVehicle(id: string | null) {
  selectedVehicleId = id || null;
  vehicleSelect.value = selectedVehicleId ?? "";
  writeHash();
  render();
}

function selectLine(id: string) {
  selectedLineId = id;
  if (!selectedVehicleId?.startsWith(`${id}:`)) selectedVehicleId = null;
  writeHash();
  render();
}

lineSelect.addEventListener("change", () => selectLine(lineSelect.value));
vehicleSelect.addEventListener("change", () =>
  selectVehicle(vehicleSelect.value),
);
zoomVehicle.addEventListener("click", () => {
  if (selectedMarker) map.focus(selectedMarker);
});
stateEl.addEventListener("pointerdown", (event) => {
  const row = (event.target as Element).closest<HTMLElement>(
    "tr[data-vehicle]",
  );
  if (row) selectVehicle(row.dataset.vehicle!);
});

const shortId = (vehicle: TransitVehicle) =>
  vehicle.id.split(":").at(-1) ?? vehicle.id;

function syncLineOptions(lines: TransitLine[]) {
  const ids = lines.map((line) => line.id);
  const current = [...lineSelect.options].map((o) => o.value);
  if (current.join() !== ids.join()) {
    lineSelect.replaceChildren(
      ...lines.map((line) => new Option(line.name, line.id)),
    );
  }
  lineSelect.value = selectedLineId;
}

function syncVehicleOptions(line: TransitLine) {
  const ids = line.vehicles.map((vehicle) => vehicle.id);
  const current = [...vehicleSelect.options].slice(1).map((o) => o.value);
  if (current.join() !== ids.join()) {
    vehicleSelect.replaceChildren(
      new Option("None", ""),
      ...line.vehicles.map(
        (vehicle) => new Option(shortId(vehicle), vehicle.id),
      ),
    );
  }
  if (selectedVehicleId && !ids.includes(selectedVehicleId)) {
    selectedVehicleId = null;
  }
  vehicleSelect.value = selectedVehicleId ?? "";
}

function describe(vehicle: TransitVehicle) {
  const where =
    vehicle.stop_time_remaining > 0
      ? `stopped at ${vehicle.current_station}, leaving in ${vehicle.stop_time_remaining.toFixed(1)} s`
      : `${(vehicle.value * 100).toFixed(0)}% from ${vehicle.current_station} to ${vehicle.next_station}`;
  return `${vehicle.direction}, ${where}, ${vehicle.velocity.toFixed(1)} m/s (${(vehicle.velocity * 3.6).toFixed(0)} km/h)`;
}

let connected = false;
let received = 0;
let state: State | undefined;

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

  syncLineOptions(state.transitLines);
  const line = state.transitLines.find((l) => l.id === selectedLineId);
  if (!line) {
    stateEl.textContent = `The server holds no line ${selectedLineId}.`;
    return;
  }
  const geometry = state.transitLineGeometries.find(
    (g) => g.line_id === line.id,
  );

  syncVehicleOptions(line);
  const selected = line.vehicles.find((v) => v.id === selectedVehicleId);
  const position =
    selected && geometry ? vehiclePosition(geometry, selected) : undefined;
  selectedMarker =
    selected && position
      ? {
          x: position.point.x,
          y: position.point.y,
          heading: position.heading,
          label: shortId(selected),
        }
      : undefined;
  zoomVehicle.disabled = !selectedMarker;
  renderVehiclePanel(line, selected);
  vehicleInfo.textContent = selected
    ? position
      ? describe(selected)
      : `${shortId(selected)} is not on any segment of ${line.id}`
    : "";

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

  const vehicleTable = table(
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
  );
  line.vehicles.forEach((vehicle, i) => {
    const row = vehicleTable.tBodies[0].rows[i];
    row.dataset.vehicle = vehicle.id;
    row.classList.toggle("selected", vehicle.id === selectedVehicleId);
  });

  stateEl.replaceChildren(
    title,
    details,
    el("h2", `Stops (${line.stops.length})`),
    table(
      ["#", "Stop ID", "Station ID", "x (m)", "y (m)", "z (m)"],
      line.stops.map(({ id, station_id, point }, i) => [
        String(i + 1),
        id,
        station_id,
        point.x.toFixed(1),
        point.y.toFixed(1),
        point.z.toFixed(1),
      ]),
    ),
    el("h2", `Vehicles (${line.vehicles.length})`),
    vehicleTable,
  );

  map.setData(
    state.transitLines.map((l) => ({
      color: l.color,
      stops: l.stops.map(({ id, station_id, point }) => ({
        label: `${l.short_name} ${id} (${station_id})`,
        ...point,
      })),
      paths:
        state!.transitLineGeometries
          .find((g) => g.line_id === l.id)
          ?.segments.map((segment) => segment.path) ?? [],
    })),
    selectedMarker,
  );
}

function connect() {
  const socket = new WebSocket(url);

  socket.addEventListener("open", () => {
    connected = true;
  });

  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as ServerMessage;
    if (message.kind === "state") {
      velocityHistory.clear();
      receiveState(message.state);
      return;
    }
    received++;
    if (!state) return;
    state.transitLines = message.transitLines;
    velocityHistory.record(message.transitLines.flatMap((l) => l.vehicles));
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
