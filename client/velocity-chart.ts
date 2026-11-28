const WIDTH = 400;
const HEIGHT = 150;
const PLOT = { left: 44, right: WIDTH - 6, top: 8, bottom: HEIGHT - 20 };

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

export function drawVelocityChart(
  root: SVGSVGElement,
  velocities: number[],
  secondsPerSample: number,
  windowSeconds: number,
  maxSpeed: number,
  color: string,
) {
  const top = Math.max(maxSpeed, ...velocities);
  const plotWidth = PLOT.right - PLOT.left;
  const plotHeight = PLOT.bottom - PLOT.top;
  const x = (secondsAgo: number) =>
    PLOT.right - (secondsAgo / windowSeconds) * plotWidth;
  const y = (velocity: number) => PLOT.bottom - (velocity / top) * plotHeight;

  const grid = [0, top / 2, top].flatMap((velocity) => [
    svg("line", {
      x1: PLOT.left,
      x2: PLOT.right,
      y1: y(velocity),
      y2: y(velocity),
      stroke: velocity === 0 ? "#999" : "#e3e3e3",
    }),
    svg(
      "text",
      {
        x: PLOT.left - 4,
        y: y(velocity) + 3.5,
        "text-anchor": "end",
        "font-size": 10,
      },
      `${+velocity.toFixed(1)} m/s`,
    ),
  ]);

  const labels = [90, 60, 30, 0].map((secondsAgo) =>
    svg(
      "text",
      {
        x: x(secondsAgo),
        y: HEIGHT - 6,
        "text-anchor":
          secondsAgo === 0 ? "end" : secondsAgo === 90 ? "start" : "middle",
        "font-size": 10,
      },
      secondsAgo === 0 ? "now" : `−${secondsAgo} s`,
    ),
  );

  const points = velocities.map((velocity, i) => ({
    x: x((velocities.length - 1 - i) * secondsPerSample),
    y: y(velocity),
  }));
  const line = points.map((p) => `${p.x},${p.y}`).join(" ");
  const shapes = points.length
    ? [
        svg("polygon", {
          points: `${points[0].x},${PLOT.bottom} ${line} ${points.at(-1)!.x},${PLOT.bottom}`,
          fill: color,
          "fill-opacity": 0.2,
        }),
        svg("polyline", {
          class: "velocity-line",
          points: line,
          fill: "none",
          stroke: color,
          "stroke-width": 2,
          "stroke-linejoin": "round",
        }),
        svg("circle", {
          cx: points.at(-1)!.x,
          cy: points.at(-1)!.y,
          r: 3,
          fill: color,
          stroke: "#333",
          "stroke-width": 1,
        }),
      ]
    : [];

  root.setAttribute("viewBox", `0 0 ${WIDTH} ${HEIGHT}`);
  root.replaceChildren(...grid, ...shapes, ...labels);
}
