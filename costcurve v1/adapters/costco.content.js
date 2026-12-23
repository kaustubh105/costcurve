/**
 * costco.content.js — CostCurve Costco content script
 *
 * Runs on costco.com. Two jobs:
 *  1. Extract idToken + clientID from localStorage and report them to the
 *     background service worker (AUTH_TOKENS). This happens on load and every
 *     30 s so tokens stay fresh.
 *  2. When the background worker asks for receipts (FETCH_COSTCO_RECEIPTS),
 *     call Costco's GraphQL API directly from this page context (which already
 *     has the right cookies / auth headers) and return the raw receipt array.
 *
 * The background.js then calls CostcoAdapter.normalizeRecord() on each raw
 * receipt and persists the result via storage.js.
 */

(function () {
  "use strict";

  console.log("[CostCurve] Costco content script loaded");

  function extractAuthTokens() {
    try {
      const idToken  = localStorage.getItem("idToken");
      const clientID = localStorage.getItem("clientID");
      if (idToken && clientID) return { idToken, clientID };
      return null;
    } catch (err) {
      console.error("[CostCurve] Error extracting Costco tokens:", err);
      return null;
    }
  }

  function sendAuthTokens() {
    // Guard against extension context being invalidated after a reload
    try {
      if (!chrome.runtime || !chrome.runtime.id) return;
    } catch (e) { return; }

    const tokens = extractAuthTokens();
    if (!tokens) {
      console.log("[CostCurve] Costco: no auth tokens found (not logged in?)");
      return;
    }
    try {
      chrome.runtime.sendMessage(
        { type: "AUTH_TOKENS", data: { storeId: "costco", tokens } },
        (res) => {
          if (chrome.runtime.lastError) return;
          if (res && res.ok) console.log("[CostCurve] Costco: auth tokens sent.");
        }
      );
    } catch (e) {
      // Context invalidated — stop the interval
      clearInterval(window.__costcurve_interval);
    }
  }

  const GQL_QUERY = "query receiptsWithCounts($startDate: String!, $endDate: String!) { receiptsWithCounts(startDate: $startDate, endDate: $endDate) { receipts { warehouseName warehouseShortName warehouseNumber warehouseAddress1 warehouseAddress2 warehouseCity warehouseState warehouseCountry warehousePostalCode receiptType documentType transactionDateTime transactionDate companyNumber operatorNumber registerNumber transactionNumber transactionType transactionBarcode total subTotal taxes instantSavings invoiceNumber sequenceNumber membershipNumber totalItemCount itemArray { itemNumber itemDescription01 itemDescription02 itemIdentifier itemDepartmentNumber unit amount taxFlag itemUnitPriceAmount fuelUnitQuantity fuelGradeCode fuelGradeDescription fuelUomCode fuelUomDescription } tenderArray { tenderTypeCode tenderTypeName tenderDescription amountTender displayAccountNumber approvalNumber transactionID } subTaxes { tax1 tax2 tax3 tax4 aTaxPercent aTaxLegend aTaxAmount bTaxPercent bTaxLegend bTaxAmount cTaxPercent cTaxLegend cTaxAmount dTaxAmount } } } }";

  async function fetchReceiptsFromAPI(startDate, endDate) {
    const tokens = extractAuthTokens();
    if (!tokens) throw new Error("No auth tokens — please log in to Costco.com");

    if (!tokens.idToken || tokens.idToken === "null") {
      throw new Error("Costco idToken missing or invalid. Hard-refresh Costco.com and wait 30 s, then try again.");
    }
    if (!tokens.clientID || tokens.clientID === "null") {
      throw new Error("Costco clientID missing or invalid. Hard-refresh Costco.com and try again.");
    }

    const response = await fetch(
      "https://ecom-api.costco.com/ebusiness/order/v1/orders/graphql",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json-patch+json",
          "Costco.Env": "ecom",
          "Costco.Service": "restOrders",
          "Costco-X-Wcs-Clientid": tokens.clientID,
          "Client-Identifier": "481b1aec-aa3b-454b-b81b-48187e28f205",
          "Costco-X-Authorization": "Bearer " + tokens.idToken,
        },
        body: JSON.stringify({ query: GQL_QUERY, variables: { startDate, endDate } }),
      }
    );

    if (!response.ok) {
      if (response.status === 403) {
        throw new Error("Costco tokens expired (403). Hard-refresh Costco.com (Ctrl+Shift+R), wait 30 s, then try again.");
      }
      throw new Error("Costco API error: " + response.status);
    }

    const json = await response.json();
    const receipts = json.data && json.data.receiptsWithCounts && json.data.receiptsWithCounts.receipts;
    if (!receipts) throw new Error("Unexpected Costco API response shape.");
    return receipts;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "REQUEST_AUTH_TOKENS") {
      sendResponse({ ok: true, data: extractAuthTokens() });
      return true;
    }

    if (message.type === "FETCH_COSTCO_RECEIPTS") {
      const data = message.data || {};
      fetchReceiptsFromAPI(data.startDate, data.endDate)
        .then((receipts) => sendResponse({ ok: true, data: receipts }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }
  });

  function boot() {
    sendAuthTokens();
    window.__costcurve_interval = setInterval(sendAuthTokens, 30000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  window.addEventListener("popstate", function() { setTimeout(sendAuthTokens, 1000); });
})();
