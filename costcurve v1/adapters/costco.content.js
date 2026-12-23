/**
 * costco.content.js — CostCurve Costco content script
 *
 * Runs on costco.com. When the background worker asks for receipts
 * (COSTCURVE_FETCH), reads the login token from localStorage, calls
 * Costco's GraphQL API from this page context and returns the raw receipt
 * array. The token is only used for that request; it is never stored or sent
 * to the rest of the extension.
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

  const GQL_QUERY = "query receiptsWithCounts($startDate: String!, $endDate: String!) { receiptsWithCounts(startDate: $startDate, endDate: $endDate) { receipts { warehouseName warehouseShortName warehouseNumber warehouseAddress1 warehouseAddress2 warehouseCity warehouseState warehouseCountry warehousePostalCode receiptType documentType transactionDateTime transactionDate companyNumber operatorNumber registerNumber transactionNumber transactionType transactionBarcode total subTotal taxes instantSavings invoiceNumber sequenceNumber membershipNumber totalItemCount itemArray { itemNumber itemDescription01 itemDescription02 itemIdentifier itemDepartmentNumber unit amount taxFlag itemUnitPriceAmount fuelUnitQuantity fuelGradeCode fuelGradeDescription fuelUomCode fuelUomDescription } tenderArray { tenderTypeCode tenderTypeName tenderDescription amountTender displayAccountNumber approvalNumber transactionID } subTaxes { tax1 tax2 tax3 tax4 aTaxPercent aTaxLegend aTaxAmount bTaxPercent bTaxLegend bTaxAmount cTaxPercent cTaxLegend cTaxAmount dTaxAmount } } } }";

  const formatDate = (d) =>
    d.toLocaleDateString("en-US", { year: "numeric", month: "2-digit", day: "2-digit" });

  // Costco itself decides how far back it answers, which can be less than asked
  async function fetchReceiptsFromAPI(yearsBack) {
    const now       = new Date();
    const endDate   = formatDate(now);
    const startDate = formatDate(new Date(now.getFullYear() - yearsBack, now.getMonth(), now.getDate()));

    const tokens = extractAuthTokens();
    if (!tokens) throw new Error("No auth tokens — please log in to Costco.com");

    if (!tokens.idToken || tokens.idToken === "null") {
      throw new Error("Costco idToken missing or invalid. Hard-refresh Costco.com, then try again.");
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
      if (response.status === 401 || response.status === 403) {
        throw new Error("Your Costco login has expired. Refresh Costco.com, sign in if asked, then try again.");
      }
      throw new Error("Costco API error: " + response.status);
    }

    const json = await response.json();
    const receipts = json.data && json.data.receiptsWithCounts && json.data.receiptsWithCounts.receipts;
    if (!receipts) throw new Error("Unexpected Costco API response shape.");
    return receipts;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "COSTCURVE_FETCH") {
      fetchReceiptsFromAPI(message.options.yearsBack)
        .then((receipts) => sendResponse({ ok: true, data: receipts }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }
  });

})();
