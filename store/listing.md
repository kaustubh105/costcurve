# Chrome Web Store submission

Upload `dist/costcurve-1.1.0.zip` (built with `npm run package`), then copy these into the dashboard.

## Store listing

**Title and summary:** taken from the manifest.

**Description**

> CostCurve turns the order and billing history you already have into simple charts.
>
> Open a supported site where you are signed in, click CostCurve, then click refresh. You will see:
>
> - Your spending over time, from the last day to the last five years
> - The price history of the items you buy most often, so you can spot increases
> - For utilities, your monthly bills, how much you used and what you paid per unit
>
> CostCurve works with a small number of shopping and utility websites in the US and India. Open it on any page to see which ones are supported.
>
> Your data stays in your browser. CostCurve has no server, no account, no ads and no tracking. You can export your data as a file or clear it at any time.
>
> How far back the charts go depends on what each site provides. If a site changes its pages, CostCurve may stop reading it until an update.
>
> CostCurve is an independent project. It is not affiliated with or endorsed by any of the companies whose sites it supports.

Do not list the supported sites in the description or the manifest summary: version 1.0.0 was rejected for "keyword spam" because of that list.

**Category:** Shopping. **Language:** English (United States).

**Images** (in `store/images`): icon `costcurve v1/icons/icon128.png`, screenshots `1-spending.png`, `2-prices.png`, `3-utilities.png` (1280 x 800), small promo tile `promo-tile.png` (440 x 280).

## Privacy practices

**Single purpose**

> Chart the user's own purchase and utility bill history from the supported sites.

**Permission justifications**

- `storage`

  > Saves the user's purchase and bill history, and the popup width, in the browser so charts can be shown without fetching everything again. Nothing is sent elsewhere.

- `scripting`

  > When the user clicks refresh, runs a script packaged with the extension in the supported site's open tab to read that user's own order or bill history. Nothing runs before the user clicks refresh.

- Host permissions

  > Each site listed is one whose order or billing history the extension charts. Access is used to recognise the site when the popup is opened, and to read the user's own history from it when they click refresh.

**Remote code:** No. All code, including Chart.js, is in the package.

**Data usage.** Tick these. The data stays on the user's computer, but the extension does handle it:

- Financial and payment information (purchase and bill history)
- Authentication information (the site's login token is used to request the history, and not saved)
- Website content

Then tick all three certifications: no selling or transferring data, no unrelated use, and no use for creditworthiness or lending.

**Privacy policy URL:** https://github.com/kaustubh105/costcurve/blob/main/store/privacy-policy.md

## Distribution

**Visibility:** Public. **Regions:** United States and India. **Price:** free.

## Test instructions for the reviewer

> CostCurve needs a signed-in account with order history on a supported site. No account is supplied, because these are real retail and utility accounts.
>
> 1. Sign in at www.amazon.com, www.target.com or another supported site.
> 2. Click the CostCurve icon. It names the site.
> 3. Click the refresh button. Charts appear when the history has loaded.
> 4. If nothing shows, choose a longer period, such as 1Y.
>
> On any other site, CostCurve only shows the list of supported sites.
