type Point = { x: number; y: number };
type Stop = Point & { label: string };
export type VehicleMarker = Point & { label: string; heading: Point };
export type MapLine = { color: string; stops: Stop[]; paths: Point[][] };
type View = { left: number; top: number; width: number; height: number };
// Streets under the lines (common/streets.ts): each class's polylines, x, y
// pairs, its colour and width in pixels, and the widest view (metres) it's
// drawn in: the lesser classes only closer in.
export type MapStreets = Array<{
  name: string;
  polylines: ArrayLike<number>[];
  color: string;
  width: number;
  until: number;
}>;

const TICK_SPACINGS = [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000];
const MIN_WIDTH = 200;
const MAX_ZOOM_OUT = 4;

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(Math.max(v, lo), hi);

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

export function createTransitMap(root: SVGSVGElement) {
  // The streets are drawn once, into a group that stays put; everything
  // else is redrawn into `layer` (every tick).
  const streetGroup = svg("g", { class: "streets" });
  const layer = svg("g", {});
  root.replaceChildren(streetGroup, layer);
  let streetPaths: Array<{ path: SVGPathElement; until: number }> = [];
  let lines: MapLine[] = [];
  let vertices: Point[] = [];
  let vehicle: VehicleMarker | undefined;
  let showJoints = false;
  let fit: View | undefined;
  let view: View | undefined;
  let moved = false;
  let frame = 0;

  function setData(mapLines: MapLine[], selectedVehicle?: VehicleMarker) {
    lines = mapLines;
    vehicle = selectedVehicle;
    vertices = [
      ...new Map(
        lines.flatMap((l) => l.paths.flat()).map((p) => [`${p.x},${p.y}`, p]),
      ).values(),
    ];
    fit = fitView();
    if (!moved || !view) view = { ...fit };
    draw();
  }

  function fitView(): View {
    const all = lines.flatMap((l) => [...l.stops, ...l.paths.flat()]);
    const xs = all.map((p) => p.x);
    const ys = all.map((p) => -p.y);
    const span = Math.max(
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
    );
    const margin = Math.max(span * 0.1, 300);
    return {
      left: Math.min(...xs) - margin,
      top: Math.min(...ys) - margin,
      width: Math.max(...xs) - Math.min(...xs) + margin * 2,
      height: Math.max(...ys) - Math.min(...ys) + margin * 2,
    };
  }

  function requestDraw() {
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        draw();
      });
    }
  }

  function draw() {
    if (!view) return;
    const { left, top, width, height } = view;
    const right = left + width;
    const bottom = top + height;
    const unit = Math.max(width, height) / 100;
    const tickSpacing =
      TICK_SPACINGS.find((s) => s >= Math.max(width, height) / 6) ?? 100000;
    const xAxis = clamp(0, top, bottom);
    const yAxis = clamp(0, left, right);
    const xLabelsBelow = xAxis + unit * 6 < bottom;
    const yLabelsRight = yAxis + unit * 9 < right;
    const yNameRight = yAxis + unit * 15 < right;
    const line = { "vector-effect": "non-scaling-stroke", stroke: "#999" };
    const km = (t: number) => `${+(t / 1000).toFixed(1)} km`;

    const ticks = [];
    for (
      let t = Math.ceil((left + unit * 4) / tickSpacing) * tickSpacing;
      t < right - unit * 4;
      t += tickSpacing
    ) {
      if (t === 0) continue;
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
      let t = Math.ceil((-bottom + unit * 4) / tickSpacing) * tickSpacing;
      t < -top - unit * 4;
      t += tickSpacing
    ) {
      if (t === 0) continue;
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

    root.setAttribute("viewBox", `${left} ${top} ${width} ${height}`);
    const across = Math.max(width, height);
    for (const { path, until } of streetPaths)
      path.setAttribute("display", across <= until ? "inline" : "none");
    layer.replaceChildren(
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
      ...lines.flatMap(({ color, paths }) =>
        paths.map((path) =>
          svg("polyline", {
            ...line,
            points: path.map(({ x, y }) => `${x},${-y}`).join(" "),
            fill: "none",
            stroke: color,
            "stroke-width": 2.5,
            "stroke-linejoin": "round",
          }),
        ),
      ),
      ...(showJoints ? vertices : []).map(({ x, y }) =>
        svg("circle", {
          class: "vertex",
          cx: x,
          cy: -y,
          r: unit * 0.25,
          fill: "#888",
          "fill-opacity": 0.5,
        }),
      ),
      ...lines.flatMap(({ color, stops }) =>
        stops.map(({ label, x, y }) => {
          const dot = svg("circle", {
            cx: x,
            cy: -y,
            r: unit * 0.7,
            fill: color,
            stroke: "#333",
            "stroke-width": unit * 0.12,
          });
          dot.append(
            svg(
              "title",
              {},
              `${label}: x ${x.toFixed(1)} m, y ${y.toFixed(1)} m`,
            ),
          );
          return dot;
        }),
      ),
      ...(vehicle ? drawVehicle(vehicle, unit) : []),
    );
  }

  function drawVehicle(marker: VehicleMarker, unit: number) {
    const size = unit * 1.6;
    const { x, y, heading } = marker;
    const h = Math.hypot(heading.x, heading.y) ? heading : { x: 1, y: 0 };
    const side = { x: -h.y, y: h.x };
    const corner = (along: number, across: number) =>
      `${x + h.x * along + side.x * across},${-(y + h.y * along + side.y * across)}`;
    const arrow = svg("polygon", {
      class: "vehicle",
      points: [
        corner(size, 0),
        corner(-size * 0.7, size * 0.7),
        corner(-size * 0.3, 0),
        corner(-size * 0.7, -size * 0.7),
      ].join(" "),
      fill: "#d62828",
      stroke: "#fff",
      "stroke-width": unit * 0.2,
      "stroke-linejoin": "round",
    });
    arrow.append(
      svg(
        "title",
        {},
        `${marker.label}: x ${x.toFixed(1)} m, y ${y.toFixed(1)} m`,
      ),
    );
    const ring = svg("circle", {
      cx: x,
      cy: -y,
      r: size * 2,
      fill: "none",
      stroke: "#d62828",
      "stroke-width": unit * 0.15,
      "stroke-opacity": 0.6,
    });
    const labelLeft = !!view && x > view.left + view.width / 2;
    const label = svg(
      "text",
      {
        class: "vehicle-label",
        x: labelLeft ? x - size * 2.4 : x + size * 2.4,
        y: -y + unit * 0.8,
        "text-anchor": labelLeft ? "end" : "start",
        "font-size": unit * 2.4,
        stroke: "#fff",
        "stroke-width": unit * 0.5,
        "paint-order": "stroke",
      },
      marker.label,
    );
    return [ring, arrow, label];
  }

  function toChart(clientX: number, clientY: number): Point {
    const ctm = root.getScreenCTM();
    if (!ctm) return centre();
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }

  function centre(): Point {
    return view
      ? { x: view.left + view.width / 2, y: view.top + view.height / 2 }
      : { x: 0, y: 0 };
  }

  function metresPerPixel() {
    const ctm = root.getScreenCTM();
    return ctm && ctm.a ? 1 / ctm.a : 0;
  }

  function zoom(factor: number, at: Point = centre()) {
    if (!view || !fit) return;
    const width = clamp(
      view.width * factor,
      MIN_WIDTH,
      fit.width * MAX_ZOOM_OUT,
    );
    const f = width / view.width;
    view = {
      left: at.x - (at.x - view.left) * f,
      top: at.y - (at.y - view.top) * f,
      width,
      height: view.height * f,
    };
    moved = true;
    requestDraw();
  }

  function pan(dx: number, dy: number) {
    if (!view) return;
    view = { ...view, left: view.left - dx, top: view.top - dy };
    moved = true;
    requestDraw();
  }

  function focus(at: Point, width = 3000) {
    if (!view) return;
    const w = clamp(width, MIN_WIDTH, view.width);
    const h = (view.height / view.width) * w;
    view = { left: at.x - w / 2, top: -at.y - h / 2, width: w, height: h };
    moved = true;
    requestDraw();
  }

  function reset() {
    if (!fit) return;
    view = { ...fit };
    moved = false;
    requestDraw();
  }

  root.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const lines =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
      const speed = event.ctrlKey ? 0.01 : 0.002;
      zoom(
        Math.exp(event.deltaY * lines * speed),
        toChart(event.clientX, event.clientY),
      );
    },
    { passive: false },
  );

  const pointers = new Map<number, { x: number; y: number }>();
  root.addEventListener("pointerdown", (event) => {
    root.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    root.classList.add("dragging");
  });
  root.addEventListener("pointermove", (event) => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const before = [...pointers.values()];
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const after = [...pointers.values()];
    const scale = metresPerPixel();
    if (after.length === 1) {
      pan(
        (event.clientX - previous.x) * scale,
        (event.clientY - previous.y) * scale,
      );
    } else if (after.length === 2) {
      const mid = (a: Point, b: Point) => ({
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
      });
      const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const m0 = mid(before[0], before[1]);
      const m1 = mid(after[0], after[1]);
      pan((m1.x - m0.x) * scale, (m1.y - m0.y) * scale);
      zoom(
        gap(before[0], before[1]) / gap(after[0], after[1]),
        toChart(m1.x, m1.y),
      );
    }
  });
  const release = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
    if (!pointers.size) root.classList.remove("dragging");
  };
  root.addEventListener("pointerup", release);
  root.addEventListener("pointercancel", release);

  root.addEventListener("dblclick", (event) => {
    zoom(event.shiftKey ? 2 : 0.5, toChart(event.clientX, event.clientY));
  });

  root.addEventListener("keydown", (event) => {
    if (!view) return;
    const step = 0.1;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => pan(view!.width * step, 0),
      ArrowRight: () => pan(-view!.width * step, 0),
      ArrowUp: () => pan(0, view!.height * step),
      ArrowDown: () => pan(0, -view!.height * step),
      "+": () => zoom(1 / 1.5),
      "=": () => zoom(1 / 1.5),
      "-": () => zoom(1.5),
      "0": () => reset(),
    };
    const action = actions[event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  });

  function setStreets(streets: MapStreets, attribution: string) {
    streetPaths = streets.map(({ name, polylines, color, width, until }) => {
      let d = "";
      for (const p of polylines) {
        for (let i = 0; i < p.length; i += 2)
          d += `${i ? "L" : "M"}${p[i].toFixed(1)} ${(-p[i + 1]).toFixed(1)}`;
      }
      const path = svg("path", {
        class: `street ${name}`,
        d,
        fill: "none",
        stroke: color,
        "stroke-width": width,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "vector-effect": "non-scaling-stroke",
      });
      return { path, until };
    });
    const title = svg("title", {}, attribution);
    // The bigger classes over the smaller.
    streetGroup.replaceChildren(title, ...streetPaths.map((s) => s.path).reverse());
    requestDraw();
  }

  function setShowJoints(show: boolean) {
    showJoints = show;
    requestDraw();
  }

  return { setData, setStreets, zoom, focus, reset, setShowJoints };
}
