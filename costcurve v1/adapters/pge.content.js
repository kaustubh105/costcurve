/**
 * pge.content.js - selectors for PG&E's billing history page
 *
 * To update them, open your billing history, find the elements in DevTools and
 * edit the list below. bills.content.js does the reading.
 */

costcurveReadBills({
  // Billing history table rows
  billRow:     "tr[class*='bill'], tr[class*='history'], .bill-history-row, [class*='billRow']",
  billDate:    "td:nth-child(1), [class*='bill-date'], [class*='billDate']",
  billTotal:   "td:nth-child(3), [class*='bill-amount'], [class*='billAmount'], [class*='total']",
  // Charge line items within a bill detail section
  chargeRow:   "tr[class*='charge'], [class*='chargeRow'], [class*='line-item']",
  chargeName:  "td:nth-child(1), [class*='charge-desc'], [class*='description']",
  chargePrice: "td:nth-child(2), [class*='charge-amount'], [class*='amount']",
});
