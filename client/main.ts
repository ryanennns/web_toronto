import type { TransitLine } from "../common/types.ts";
import { toLocal } from "../common/coordinates.ts";
import stationSet from "../common/stations.json";
import lineGeometry from "../common/transit-line-geometry.json";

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
    lineGeometry.line_id === line.id
      ? lineGeometry.segments.map((segment) => segment.path)
      : [],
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
  paths: { x: number; y: number }[][],
) {
  const xs = [...points, ...paths.flat()].map((p) => p.x);
  const ys = [...points, ...paths.flat()].map((p) => p.y);
  const span = Math.max(
    Math.max(...xs) - Math.min(...xs),
    Math.max(...ys) - Math.min(...ys),
  );
  const margin = Math.max(span * 0.1, 300);
  const left = Math.min(...xs) - margin;
  const right = Math.max(...xs) + margin;
  const top = -(Math.max(...ys) + margin);
  const bottom = -(Math.min(...ys) - margin);
  const size = Math.max(right - left, bottom - top);
  const unit = size / 100;
  const tickSpacing =
    [500, 1000, 2000, 5000, 10000, 20000].find((s) => s >= size / 6) ?? 50000;
  const clamp = (v: number, lo: number, hi: number) =>
    Math.min(Math.max(v, lo), hi);
  const xAxis = clamp(0, top, bottom);
  const yAxis = clamp(0, left, right);
  const xLabelsBelow = xAxis + unit * 6 < bottom;
  const yLabelsRight = yAxis + unit * 9 < right;
  const yNameRight = yAxis + unit * 15 < right;
  const line = { "vector-effect": "non-scaling-stroke", stroke: "#999" };
  const km = (t: number) => `${t / 1000} km`;

  const ticks = [];
  for (
    let t = Math.ceil(left / tickSpacing) * tickSpacing;
    t < right - unit * 4;
    t += tickSpacing
  ) {
    if (t === 0 || t < left + unit * 4) continue;
    ticks.push(
      svg("line", {
        ...line,
        x1: t,
        y1: xAxis - unit,
        x2: t,
        y2: xAxis + unit,
      }),
      svg(
        "text",
        {
          x: t,
          y: xLabelsBelow ? xAxis + unit * 5 : xAxis - unit * 2,
          "font-size": unit * 2.2,
          "text-anchor": "middle",
        },
        km(t),
      ),
    );
  }
  for (
    let t = Math.ceil(-bottom / tickSpacing) * tickSpacing;
    t < -top - unit * 4;
    t += tickSpacing
  ) {
    if (t === 0 || t < -bottom + unit * 4) continue;
    ticks.push(
      svg("line", {
        ...line,
        x1: yAxis - unit,
        y1: -t,
        x2: yAxis + unit,
        y2: -t,
      }),
      svg(
        "text",
        {
          x: yLabelsRight ? yAxis + unit * 2 : yAxis - unit * 2,
          y: -t + unit,
          "font-size": unit * 2.2,
          "text-anchor": yLabelsRight ? "start" : "end",
        },
        km(t),
      ),
    );
  }

  chartEl.setAttribute(
    "viewBox",
    `${left} ${top} ${right - left} ${bottom - top}`,
  );
  chartEl.replaceChildren(
    svg("line", { ...line, x1: left, y1: xAxis, x2: right, y2: xAxis }),
    svg("line", { ...line, x1: yAxis, y1: top, x2: yAxis, y2: bottom }),
    ...ticks,
    svg(
      "text",
      {
        x: right - unit,
        y: xLabelsBelow ? xAxis + unit * 5 : xAxis - unit * 2,
        "font-size": unit * 2.6,
        "text-anchor": "end",
      },
      "x (east)",
    ),
    svg(
      "text",
      {
        x: yNameRight ? yAxis + unit * 2 : yAxis - unit * 2,
        y: top + unit * 4,
        "font-size": unit * 2.6,
        "text-anchor": yNameRight ? "start" : "end",
      },
      "y (north)",
    ),
    ...paths.map((path) =>
      svg("polyline", {
        ...line,
        points: path.map(({ x, y }) => `${x},${-y}`).join(" "),
        fill: "none",
        stroke: color,
        "stroke-width": 2.5,
        "stroke-linejoin": "round",
      }),
    ),
    ...points.map(({ label, x, y }) => {
      const dot = svg("circle", {
        cx: x,
        cy: -y,
        r: unit * 0.7,
        fill: color,
        stroke: "#333",
        "stroke-width": unit * 0.12,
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
