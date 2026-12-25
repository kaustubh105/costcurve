/**
 * charts.js - draws the chart types an adapter can ask for
 *
 * createChart(definition, container, symbol) adds a chart block to the container and
 * returns { update(records), resize() }. Definitions are documented in
 * adapters/adapter.interface.js. To add a chart type, add it to RENDERERS.
 */

import { getTopItems } from "./storage.js";

/* global Chart */

const MUTED = "#8891a8";
const GRID  = "#2d3148";

// Fixed colour per series slot, checked for colour-blind safety on --bg-card
const SERIES_COLORS = [
  "#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263",
];

const ITEM_COLORS = [
  "#6c8cff", "#ff6c8c", "#6cffc8", "#ffc66c", "#c86cff",
  "#6ce0ff", "#ff9a6c", "#a8ff6c", "#ff6cf0", "#6cffe4",
  "#ffde6c", "#6c9fff", "#ff6c6c", "#6cffa8", "#de6cff",
];

// Formats amounts with the store's currency symbol
const money = (symbol) => ({
  full: (v) => symbol + v.toFixed(2),
  tick: (v) => symbol + Number(v.toFixed(2)), // drops float noise like 7.500000000000002
});
const day     = (record) => record.date.slice(0, 10); // YYYY-MM-DD

// ---------- Shared pieces ----------

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

function addSelect(parent, label, options, selected, onChange) {
  const wrap   = element("label", "chart-control", label);
  const select = element("select");
  options.forEach(([value, text]) => select.add(new Option(text, value, false, value === selected)));
  select.addEventListener("change", () => onChange(select.value));
  wrap.append(select);
  parent.append(wrap);
}

function lineOptions({ formatTick, formatPoint, legend, beginAtZero }) {
  return {
    responsive: true,
    interaction: { mode: "nearest", intersect: false },
    plugins: {
      legend: {
        display: legend,
        position: "bottom",
        labels: { color: MUTED, font: { size: 11 }, boxWidth: 12, padding: 12 },
      },
      tooltip: { callbacks: { label: formatPoint } },
    },
    scales: {
      x: { ticks: { color: MUTED, maxTicksLimit: 8, font: { size: 11 } }, grid: { color: GRID } },
      y: { ticks: { color: MUTED, font: { size: 11 }, callback: formatTick }, grid: { color: GRID }, beginAtZero },
    },
  };
}

// ---------- Chart types ----------
// Each takes (definition, block, redraw, currency) and returns a function that turns
// records into { labels, datasets, options, subtitle }, or null when empty.

function spending(_definition, _block, _redraw, currency) {
  return (records) => {
    const byDay = {};
    for (const r of records) byDay[day(r)] = (byDay[day(r)] || 0) + r.total;
    const labels = Object.keys(byDay).sort();
    if (labels.length === 0) return null;
    const values = labels.map((d) => byDay[d]);
    return {
      labels,
      subtitle: "Total: " + currency.full(values.reduce((s, v) => s + v, 0)),
      datasets: [{
        label: "Spend",
        data: values,
        fill: true,
        cubicInterpolationMode: "monotone", // never curves past the real values
        pointRadius: values.length < 30 ? 3 : 0,
        pointHoverRadius: 5,
        borderColor: "#6c8cff",
        backgroundColor: "rgba(108, 140, 255, 0.12)",
        borderWidth: 2,
      }],
      options: lineOptions({
        formatTick: currency.tick,
        formatPoint: (ctx) => " " + currency.full(ctx.parsed.y),
        legend: false,
        beginAtZero: true,
      }),
    };
  };
}

function topItems(_definition, block, redraw, currency) {
  let count = 10;
  addSelect(block.header, "Show top", [5, 10, 15, 20].map((n) => [String(n), String(n)]), "10", (value) => {
    count = parseInt(value, 10);
    redraw();
  });

  function describe(ctx) {
    if (ctx.parsed.y == null) return null;
    const point = ctx.dataset.points[ctx.dataIndex];
    const price = ` ${ctx.dataset.label}: ${currency.full(ctx.parsed.y)}`;
    if (point.unit === "lb") {
      return `${price}/lb (${point.qty.toFixed(2)} lb = ${currency.full(point.lineTotal)})`;
    }
    return point.qty > 1 ? `${price} x ${point.qty} = ${currency.full(point.lineTotal)}` : price;
  }

  return (records) => {
    const items = getTopItems(records, count);
    if (items.length === 0) return null;
    const labels = [...new Set(items.flatMap((item) => item.dataPoints.map(day)))].sort();
    return {
      labels,
      datasets: items.map((item, i) => {
        const byDay  = Object.fromEntries(item.dataPoints.map((p) => [day(p), p])); // last wins
        const points = labels.map((d) => byDay[d] || null);
        return {
          label: item.name,
          data: points.map((p) => (p ? p.price : null)),
          points,
          spanGaps: true,
          cubicInterpolationMode: "monotone",
          pointRadius: 3,
          pointHoverRadius: 5,
          borderColor: ITEM_COLORS[i % ITEM_COLORS.length],
          backgroundColor: "transparent",
          borderWidth: 1.8,
        };
      }),
      options: lineOptions({ formatTick: currency.tick, formatPoint: describe, legend: true, beginAtZero: false }),
    };
  };
}

function series(definition, block, redraw) {
  const { series: lines, metrics, xLabel = day } = definition;
  let metric = metrics[0];
  if (metrics.length > 1) {
    addSelect(block.header, "Show", metrics.map((m, i) => [String(i), m.label]), "0", (value) => {
      metric = metrics[Number(value)];
      redraw();
    });
  }

  return (records) => {
    const used   = records.filter((r) => lines.some((line) => line.match(r)));
    const labels = [...new Set(used.map(xLabel))].sort();
    const datasets = lines.map((line) => {
      const byLabel = Object.fromEntries(used.filter(line.match).map((r) => [xLabel(r), metric.value(r)]));
      return {
        label: line.name,
        data: labels.map((l) => byLabel[l] ?? null),
        spanGaps: true,
        cubicInterpolationMode: "monotone",
        pointRadius: 4,
        pointHoverRadius: 6,
        borderColor: SERIES_COLORS[line.slot],
        backgroundColor: SERIES_COLORS[line.slot],
        borderWidth: 2,
      };
    }).filter((set) => set.data.some((v) => v != null));
    if (datasets.length === 0) return null;

    const sum = datasets.flatMap((set) => set.data).reduce((s, v) => s + (v || 0), 0);
    return {
      labels,
      datasets,
      subtitle: metric.showTotal ? "Total: " + metric.format(sum) : "",
      options: lineOptions({
        formatTick: (v) => metric.format(v),
        formatPoint: (ctx) => (ctx.parsed.y == null ? null : ` ${ctx.dataset.label}: ${metric.format(ctx.parsed.y)}`),
        legend: datasets.length > 1,
        beginAtZero: true,
      }),
    };
  };
}

const RENDERERS = { spending, topItems, series };

// ---------- Chart block ----------

export function createChart(definition, container, symbol) {
  const root     = element("div", "chart-block");
  const header   = element("div", "chart-header");
  const subtitle = element("span", "chart-subtitle");
  const canvas   = element("canvas");
  const empty    = element("div", "empty-state hidden", "No data for this period");
  root.dataset.chart = definition.title;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", definition.title + " chart");
  header.append(element("span", "chart-title", definition.title), subtitle);
  root.append(header, canvas, empty);
  container.append(root);

  let records = [];
  let chart   = null;

  function draw() {
    if (chart) { chart.destroy(); chart = null; }
    const view = build(records);
    empty.classList.toggle("hidden", !!view);
    canvas.classList.toggle("hidden", !view);
    subtitle.textContent = (view && view.subtitle) || "";
    if (!view) return;
    chart = new Chart(canvas, {
      type: "line",
      data: { labels: view.labels, datasets: view.datasets },
      options: view.options,
    });
  }

  const build = RENDERERS[definition.type](definition, { header }, draw, money(symbol));

  return {
    update(newRecords) { records = newRecords; draw(); },
    resize() { if (chart) chart.resize(); },
  };
}
