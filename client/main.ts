import type { LineSnapshot } from "../common/types.ts";

const requestsPerSecond = 20;
const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/line`;

const statusEl = document.querySelector<HTMLElement>("#status")!;
const stateEl = document.querySelector<HTMLElement>("#state")!;

let connected = false;
let received = 0;
let lastRaw: string | undefined;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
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

function render({ line, stations }: LineSnapshot) {
  const stationsById = new Map(stations.map((station) => [station.id, station]));
  const title = el("h1");
  const swatch = el("span");
  swatch.className = "swatch";
  swatch.style.background = line.color;
  title.append(swatch, `${line.name} `, el("small", line.id));

  const details = el("dl");
  const peak = line.max_active_vehicles === null
    ? "none"
    : `${line.max_active_vehicles} (${line.max_active_period} peak)`;
  for (const [term, value] of [
    ["Short name", line.short_name],
    ["Mode", line.mode],
    ["Color", line.color],
    ["Max active vehicles", peak],
  ]) {
    details.append(el("dt", term), el("dd", value));
  }

  stateEl.replaceChildren(
    title,
    details,
    el("h2", `Stops (${line.stops.length})`),
    table(
      ["#", "Stop ID", "Station ID", "Name", "Latitude", "Longitude"],
      line.stops.map((stop, i) => {
        const station = stationsById.get(stop.station_id);
        return [
          String(i + 1),
          stop.id,
          stop.station_id,
          station?.name ?? "(unknown station)",
          String(station?.location.latitude ?? ""),
          String(station?.location.longitude ?? ""),
        ];
      }),
    ),
    el("h2", `Vehicles (${line.vehicles.length})`),
    table(
      ["ID", "Direction", "Current station", "Next station", "Value"],
      line.vehicles.map((vehicle) => [
        vehicle.id,
        vehicle.direction,
        vehicle.current_station,
        vehicle.next_station,
        vehicle.value.toFixed(3),
      ]),
    ),
  );
}

function connect() {
  const socket = new WebSocket(url);
  let timer: ReturnType<typeof setInterval> | undefined;

  socket.addEventListener("open", () => {
    connected = true;
    timer = setInterval(() => socket.send("get"), 1000 / requestsPerSecond);
  });

  socket.addEventListener("message", (event) => {
    received++;
    const raw = String(event.data);
    if (raw === lastRaw) return;
    lastRaw = raw;
    render(JSON.parse(raw) as LineSnapshot);
  });

  socket.addEventListener("close", () => {
    connected = false;
    clearInterval(timer);
    setTimeout(connect, 1000);
  });
}

setInterval(() => {
  statusEl.textContent = connected
    ? `Connected to ${url} · ${received} responses in the last second`
    : `Disconnected from ${url}, retrying…`;
  statusEl.className = connected ? "ok" : "error";
  received = 0;
}, 1000);

connect();
