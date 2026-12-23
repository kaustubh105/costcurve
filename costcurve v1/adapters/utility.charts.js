/**
 * utility.charts.js - chart definitions shared by utility adapters
 *
 * A utility is a series entry: { name, slot, match(record) }.
 */

/** Cost of each bill, one line per utility. */
export const billChart = (utilities, xLabel) => ({
  type: "series",
  title: "Monthly Bill",
  series: utilities,
  xLabel,
  metrics: [{ label: "Cost ($)", value: (r) => r.total, format: (v) => "$" + v.toFixed(2), showTotal: true }],
});

/** Usage and unit rate for one utility, as a switch on a single chart. */
export const usageChart = (utility, usageKey, unit, xLabel) => ({
  type: "series",
  title: utility.name,
  series: [utility],
  xLabel,
  metrics: [
    { label: "Usage (" + unit + ")", value: (r) => r.metadata[usageKey], format: (v) => v + " " + unit },
    {
      label: "Rate ($/" + unit + ")",
      value: (r) => (r.total > 0 && r.metadata[usageKey] > 0 ? r.total / r.metadata[usageKey] : null),
      format: (v) => "$" + v.toFixed(3),
    },
  ],
});
