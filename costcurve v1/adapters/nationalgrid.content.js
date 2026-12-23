/**
 * nationalgrid.content.js - selectors for National Grid's billing history page
 *
 * To update them, open your billing history, find the elements in DevTools and
 * edit the list below. bills.content.js does the reading.
 */

costcurveReadBills({
  billRow:     "[class*='bill-row'], [class*='history-row'], tr[class*='billing']",
  billDate:    "td:nth-child(1), [class*='bill-date'], [class*='date']",
  billTotal:   "td:nth-child(3), td:last-child, [class*='total'], [class*='amount']",
  chargeRow:   "[class*='charge'], [class*='line-item'], tr[class*='detail']",
  chargeName:  "td:nth-child(1), [class*='desc'], [class*='description']",
  chargePrice: "td:last-child, [class*='amount']",
});
