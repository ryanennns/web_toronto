import type { VelocityBar } from "./velocity-history.ts";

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
  bars: VelocityBar[],
  maxSpeed: number,
  color: string,
) {
  const top = Math.max(maxSpeed, ...bars.map((bar) => bar.velocity ?? 0));
  const plotWidth = PLOT.right - PLOT.left;
  const plotHeight = PLOT.bottom - PLOT.top;
  const slot = plotWidth / bars.length;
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
        x: PLOT.right - (secondsAgo / bars.length) * plotWidth,
        y: HEIGHT - 6,
        "text-anchor":
          secondsAgo === 0 ? "end" : secondsAgo === 90 ? "start" : "middle",
        "font-size": 10,
      },
      secondsAgo === 0 ? "now" : `−${secondsAgo} s`,
    ),
  );

  const columns = bars.flatMap((bar, i) => {
    if (bar.velocity === null) return [];
    const rect = svg("rect", {
      class: "velocity-bar",
      x: PLOT.left + i * slot + slot * 0.1,
      y: y(bar.velocity),
      width: slot * 0.8,
      height: Math.max(0, PLOT.bottom - y(bar.velocity)),
      fill: color,
      "fill-opacity": bar.secondsAgo === 0 ? 1 : 0.75,
    });
    rect.append(
      svg(
        "title",
        {},
        `${bar.secondsAgo === 0 ? "this second" : `${bar.secondsAgo} s ago`}: ${bar.velocity.toFixed(1)} m/s`,
      ),
    );
    return [rect];
  });

  root.setAttribute("viewBox", `0 0 ${WIDTH} ${HEIGHT}`);
  root.replaceChildren(...grid, ...columns, ...labels);
}
