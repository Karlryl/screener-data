# W17 step 7: official cash flow, balance sheet, share count and the ratios on them (shadow)

Data day 2026-12-19. Nothing in the daily run, the export or the boards reads this. Listing = one ticker; the official list has 1,602.

| File | Task |
| --- | --- |
| `lib/official-cash-balance.js` | One row per listing from the finished official parts; pure |
| `scripts/official-cash-balance.js` | Reads the parts, writes `official-cash-balance.json` beside `official-view.json` |
| `configs/official-debt-held.json` | Six firms whose total debt stays empty, see below |
| `lib/official-dividends.js`, `configs/official-special-dividends.json` | Dividend per share of four quarters; special dividends a filing marks as such |
| `tests/official-dividends.test.js` | Its rules |
| `tests/official-cash-balance.test.js` | Rules, bounds held equal to the Rule of 40 board, command line |

## Format `sec-official-cash-balance/v1`
Joined to the list by `ticker`, `cik` and `end`. A cell is `{value, unit, ...evidence}` or `{value: null, reason}`; every firm of the list has a row or stands under `without`.
`cash`: `operatingCashFlowTtm`, `mainCapexRowTtm`, `investmentsTtm`, `freeCashFlowTtm`. `balance`: eight lines at the newest report day. `shares`: `count`, `countDay`, `classes`, `everyClassPriced`.
`margins.freeCashFlow`, `ruleOf40`, `revenueGrowth3y`.

## Rules
- `investmentsTtm` is what free cash flow subtracts (also software, patents); `mainCapexRowTtm` is the main row only and does not add up to it in every firm.
- Free cash flow margin: free cash flow over `twelveMonths.revenue` of the list, only when first and last day are equal. Empty above 100 %, beyond 200 % either way, and when its sign differs from the newest year with a figure: the bounds of `lib/fcf-ttm.js`.
- Rule of 40 as on the board: growth of the newest quarter against the same quarter a year before, plus that margin. Empty for the industry codes 6000 to 6799 and when the quarter a year before is under a quarter of the average quarter. **Difference to the board:** growth is not clamped to the 1st and 99th percentile of all firms, and the board's data-suspicion marks, which read vendor fields, are not applied.
- Three-year growth: newest printed year against the year three years before, both from annual reports, a yearly rate. The older year mostly stands only in an older report; both reports have to share a year whose revenue differs by at most 1 %, otherwise a sold or restated business lies between them.
- Share count: sum of all classes on the cover on its day. Any doubt about the count itself (split or merger after it, class missing) empties it. `everyClassPriced` says whether a market value may be formed; a class without a listing or shares issued after the count forbid it.
- `netDebt`: total debt minus cash minus short-term securities of the newest report day; negative = more cash than debt. No row of short-term securities on the sheet: nothing to take off, and the cell says so. Restricted cash and long-term securities are not taken off. Preferred stock and minorities are not in it, so an enterprise value from it is too low for firms that have them.
- `dividends`, dollars per common share, last four fiscal quarters: `declaredTtm` (board decision in the quarter) and `paidTtm` are two figures and never replace each other. A quarter is printed or the difference of cumulative figures that adjoin; one missing quarter empties the sum. Two amounts for one period, a sum that does not add up, or a jump of the average shares by more than 18 % (split) empty it too.
- Some firms attach the rate of one quarter to the cumulative period (V, FIS, GVA, HP). A cumulative figure equal to the printed quarter of the same end is left out; one that did not grow is no proof of a quarter without a dividend (`cumulative-figure-did-not-grow`) unless it already held more than one payment. A remainder below half of the quarters on both sides is not used (LZB, whose tagged year does not fit its quarters).
- `regularTtm` is given only when no amount is followed by a lower one and the newest quarter rises by at most 25 %, or when a filing marks the special dividend (`specialTtm`). Otherwise both are empty with `special-not-excluded` and the total stays. For a yield use `regularTtm`.

## Result
Of 1,602 listings: operating cash flow 1,432, free cash flow 997, cash 1,531, total debt 948, equity 1,475, share count 1,513 (every class priced 1,276), free cash flow margin 876, Rule of 40 787, three-year growth 1,437, net debt 902, declared dividend 440, regular dividend 413, paid dividend 164, marked special dividend 1.
Main gaps: investment rows that cannot be split 122, only long-term debt on the sheet 261, no debt row 205, basis changed between reports 36 (three-year growth), sign rule of the margin 64.

## Blind readings of filings and company releases
36 firms with usable figures in two samples of this step (2026-12-25), equal wherever both sides had a figure: operating cash flow 12, free cash flow 11, growth of the newest quarter 11, Rule of 40 8, share count 8, net debt 17, declared dividend 14, regular dividend 9. Three-year growth 11 of 14: twice the reader took the older year as first reported, once (AEO) the release and the 10-K give different revenue. Three firms with `special-not-excluded` did have a special or supplemental dividend (DRH, NOV, KRG).

## Known limits
- 766 listings have no declared dividend in companyfacts. That is not proof of a dividend of 0: some tag only the paid amount or an own word.
- A firm may declare two dividends in one quarter and none in the next; the four quarters can then hold three or five payments (RTX).
- The marks come from the quarterly SEC data sets up to 2026q3; newer reports are not in them.
- Six firms (GOLD, CDW, PARR, NSIT, VST, VSTM) print a financing liability that the store leaves out of total debt; held empty by firm. Found by a word search over the printed sheets of all firms with a total debt; unusual wording can be missed. The rule belongs into the store.
- `no-debt-on-statement` is not 0. Whether a sheet without any debt row proves 0 is open.
- The sign rule of the margin was made for vendor data. With official figures a real turn from one year to the next twelve months is emptied too.
