import type { TransitLine } from "../common/types.ts";
import { toLocal } from "../common/coordinates.ts";
import stationSet from "../common/stations.json";

const stationPositions = new Map(
  stationSet.stations.map((station) => [station.id, station.location]),
);

const requestsPerSecond = 20;
const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/line`;

const statusEl = document.querySelector<HTMLElement>("#status")!;
const stateEl = document.querySelector<HTMLElement>("#state")!;
const chartEl = document.querySelector<SVGSVGElement>("#chart")!;

let connected = false;
let received = 0;
let lastRaw: string | undefined;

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

function render(line: TransitLine) {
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
  ]) {
    details.append(el("dt", term), el("dd", value));
  }

  const stops = line.stops.map((stop) => {
    const position = stationPositions.get(stop.station_id);
    return { stop, point: position ? toLocal(position) : undefined };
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

  renderChart(
    line.color,
    stops.flatMap(({ stop, point }) =>
      point ? [{ label: `${stop.id} (${stop.station_id})`, ...point }] : [],
    ),
  );
}

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | number>,
  text?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, String(value));
  }
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderChart(
  color: string,
  points: { label: string; x: number; y: number }[],
) {
  const tickSpacing = 5000;
  const farthest = Math.max(
    ...points.flatMap(({ x, y }) => [Math.abs(x), Math.abs(y)]),
  );
  const extent = Math.ceil((farthest * 1.1) / tickSpacing) * tickSpacing;
  const unit = extent / 100;
  const line = { "vector-effect": "non-scaling-stroke" };

  const ticks = [];
  for (let t = tickSpacing - extent; t < extent; t += tickSpacing) {
    if (t === 0) continue;
    const label = `${t / 1000} km`;
    ticks.push(
      svg("line", {
        ...line,
        x1: t,
        y1: -unit,
        x2: t,
        y2: unit,
        stroke: "#999",
      }),
      svg("line", {
        ...line,
        x1: -unit,
        y1: -t,
        x2: unit,
        y2: -t,
        stroke: "#999",
      }),
      svg(
        "text",
        { x: t, y: unit * 5, "font-size": unit * 3, "text-anchor": "middle" },
        label,
      ),
      svg("text", { x: unit * 2, y: -t + unit, "font-size": unit * 3 }, label),
    );
  }

  chartEl.setAttribute(
    "viewBox",
    `${-extent} ${-extent} ${extent * 2} ${extent * 2}`,
  );
  chartEl.replaceChildren(
    svg("line", {
      ...line,
      x1: -extent,
      y1: 0,
      x2: extent,
      y2: 0,
      stroke: "#999",
    }),
    svg("line", {
      ...line,
      x1: 0,
      y1: -extent,
      x2: 0,
      y2: extent,
      stroke: "#999",
    }),
    ...ticks,
    svg(
      "text",
      {
        x: extent - unit,
        y: -unit * 2,
        "font-size": unit * 3.5,
        "text-anchor": "end",
      },
      "x (east)",
    ),
    svg(
      "text",
      { x: unit * 2, y: -extent + unit * 4, "font-size": unit * 3.5 },
      "y (north)",
    ),
    svg("polyline", {
      ...line,
      points: points.map(({ x, y }) => `${x},${-y}`).join(" "),
      fill: "none",
      stroke: color,
      "stroke-opacity": 0.35,
      "stroke-width": 2,
    }),
    ...points.map(({ label, x, y }) => {
      const dot = svg("circle", {
        cx: x,
        cy: -y,
        r: unit * 0.9,
        fill: color,
        stroke: "#333",
        "stroke-width": unit * 0.15,
      });
      dot.append(
        svg("title", {}, `${label}: x ${x.toFixed(1)} m, y ${y.toFixed(1)} m`),
      );
      return dot;
    }),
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
    render(JSON.parse(raw) as TransitLine);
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
