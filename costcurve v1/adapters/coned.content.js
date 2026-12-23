/**
 * coned.content.js - selectors for Con Edison's billing history page
 *
 * To update them, open your billing history, find the elements in DevTools and
 * edit the list below. bills.content.js does the reading.
 */

costcurveReadBills({
  billRow:     ".billing-history__row, [class*='billRow'], tr[class*='bill']",
  billDate:    ".billing-history__date, [class*='billDate'], td:nth-child(1)",
  billTotal:   ".billing-history__amount, [class*='billAmount'], td:nth-child(2)",
  chargeRow:   "[class*='charge-detail'], [class*='chargeRow'], tr[class*='charge']",
  chargeName:  "td:nth-child(1), [class*='description']",
  chargePrice: "td:last-child, [class*='amount']",
});
