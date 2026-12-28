# W17 step 7: official cash flow, balance sheet, share count and the ratios on them (shadow)

Data day 2026-12-19. Nothing in the daily run, the export or the boards reads this. Listing = one ticker; the official list has 1,602.

| File | Task |
| --- | --- |
| `lib/official-cash-balance.js` | One row per listing from the finished official parts; pure |
| `scripts/official-cash-balance.js` | Reads the parts, writes `official-cash-balance.json` beside `official-view.json` |
| `lib/official-sheet.js` | Rows of the printed balance sheet that the statement store did not take: financing, securities, leases, redeemable claims |
| `lib/official-dividends.js`, `configs/official-special-dividends.json` | Dividend per share of four quarters; special dividends a filing marks as such |
| `tests/official-dividends.test.js`, `tests/official-sheet.test.js` | Their rules |
| `tests/official-real-filings.test.js`, `tests/fixtures/official-real-filings.json` | The same rules on rows and amounts of 18 real filings: firms a rule is meant for, and firms it must leave alone |
| `tests/official-cash-balance.test.js` | Rules, bounds held equal to the Rule of 40 board, command line |

## Format `sec-official-cash-balance/v1`
Joined to the list by `ticker`, `cik` and `end`. A cell is `{value, unit, ...evidence}` or `{value: null, reason}`; every firm of the list has a row or stands under `without`.
`cash`: `operatingCashFlowTtm`, `mainCapexRowTtm`, `investmentsTtm`, `freeCashFlowTtm`. `balance`: eight lines at the newest report day. `shares`: `count`, `countDay`, `classes`, `everyClassPriced`.
`margins.freeCashFlow`, `ruleOf40`, `revenueGrowth3y`.

## Rules
- **Second reading of the printed sheet.** The statement store takes the rows it understands and is silent about the rest. The sheet of the same filing (data sets, then pages; the one whose total assets are those of the record) is read again by the words of its rows. A hit empties a figure and names the rows (`rows`: label, concept, amount); no amount found by a word is added or taken off.
  - `totalDebt` empty with `financing-row-not-counted`: a row of the liabilities names borrowed money and is not among the counted rows or their parts (rows that add up to a counted one, hold a loan and beside it only leases, redeemable stock or costs of the loan; inventory or supply chain financing, bank acceptances, structured payables, finance obligations, overdrafts, collateral to give back, notes, loans). This replaces the former hand list of six firms. `printed-rows-do-not-give-the-total`: the counted rows are not found on the sheet with that sum. `debt-row-not-understood`: a counted row is called "long-term obligations" under a concept of the firm's own that names no debt (INOD) or under other liabilities (HNI); such a row can be pensions. `printed-sheet-not-read`: no sheet with these total assets.
  - `shortTermInvestments` empty with `securities-row-not-counted`: the current assets name securities or time deposits that the store did not take, also when it took others (NVDA). `securities-row-of-unknown-term`: the same on a sheet that does not print current assets apart. Net debt is empty in both cases. "None on the statement" remains only where no row names any.
  - `cash` empty with `cash-together-with-restricted-cash` when the only row holds both, `cash-row-not-understood` when another row names cash, `printed-only-for-parts-of-the-firm` when only segments or consolidated funds have amounts in it; `not-on-statement` only where no row does.
- `investmentsTtm` is what free cash flow subtracts (also software, patents); `mainCapexRowTtm` is the main row only and does not add up to it in every firm.
- Free cash flow margin: free cash flow over `twelveMonths.revenue` of the list, only when first and last day are equal. Empty above 100 %, beyond 200 % either way, and when its sign differs from the newest year with a figure: the bounds of `lib/fcf-ttm.js`.
- Rule of 40 as on the board: growth of the newest quarter against the same quarter a year before, plus that margin. Empty for the industry codes 6000 to 6799 and when the quarter a year before is under a quarter of the average quarter. **Difference to the board:** growth is not clamped to the 1st and 99th percentile of all firms, and the board's data-suspicion marks, which read vendor fields, are not applied.
- Three-year growth: newest printed year against the year three years before, both from annual reports, a yearly rate. The older year mostly stands only in an older report; both reports have to share a year whose revenue differs by at most 1 %, otherwise a sold or restated business lies between them.
- Margin and Rule of 40 carry `netIncomeHoldsSoldBusiness` of the list: free cash flow is that of the whole firm, revenue may be without a sold business. `null` = the list does not say.
- Rule of 40 compares only quarters whose lengths differ by at most 3 days (`quarters-of-different-length`), so no 14 weeks against 13; the bound is that of the official list, which is on another branch, so no test holds the two equal yet.
- Share count: sum of all classes on the cover on its day. A member equal to the sum of all others is their total: it is left out and named in `totalOnTheCover`, and no market value may be formed. Two equal members count once when one is the common stock as a whole, otherwise the count is empty. A count day more than 200 days from the balance sheet empties it (`count-day-far-from-the-balance-sheet`). Any doubt about the count itself (split or merger after it, class missing) empties it. `everyClassPriced` says whether a market value may be formed; a class without a listing or shares issued after the count forbid it. A count more than 10 % above the basic average of the quarter whose excess is the treasury shares of the sheet still holds them and is empty (`count-holds-treasury-shares`, ACN). Units of a partnership beside classes of shares are no shares and empty it (`count-holds-partnership-units`, QSR).
- `netDebt`: total debt minus cash minus short-term securities of the newest report day; negative = more cash than debt. No row of short-term securities on the sheet: nothing to take off, and the cell says so. Restricted cash and long-term securities are not taken off. Preferred stock and minorities are not in it, so an enterprise value from it is too low for firms that have them.
  - Finance leases printed apart are not in it; `financeLeasesNotCounted` names their amount. Where adding them would turn net cash into net debt the figure is empty (`finance-leases-turn-the-sign`). Leases that only the notes give are not seen.
  - `redeemableNotCounted` names redeemable minorities and other temporary equity on the sheet.
  - Empty for the industry codes 6000 to 6499 (`not-meant-for-banks-brokers-and-insurers`) and without a code (`industry-code-missing`). Real estate keeps it. A row of bank deposits empties it under every code (`bank-deposits-on-the-sheet`: WEX, HOG, PBI); deposits of customers, tenants or subscribers alone do not.
- `dividends`, dollars per common share, last four fiscal quarters: `declaredTtm` (board decision in the quarter) and `paidTtm` are two figures and never replace each other. A quarter is printed or the difference of cumulative figures that adjoin; one missing quarter empties the sum. Two amounts for one period, a sum that does not add up, or a jump of the average shares by more than 18 % (split) empty it too. `paidTtm` is empty with `each-quarter-shows-the-declared-year` when two or more quarters each show the whole declared year: the firm tags its yearly rate on every quarter (AAON).
- Some firms attach the rate of one quarter to the cumulative period (V, FIS, GVA, HP). A cumulative figure equal to the printed quarter of the same end is left out; one that did not grow is no proof of a quarter without a dividend (`cumulative-figure-did-not-grow`) unless it already held more than one payment. A remainder below half of the quarters on both sides is not used (LZB, whose tagged year does not fit its quarters).
- `regularTtm` is given only when no amount of the four quarters is followed by a lower one, the newest quarter rises by at most 25 %, and a rise in it does not come from a firm whose dividend fell in one of the up to 13 quarters read (year-end specials), or when a filing marks the special dividend (`specialTtm`). Otherwise both are empty with `special-not-excluded` and the total stays. A firm the config marks as paying a base and a variable part has neither (`part-of-the-dividend-is-variable`, FCX). For a yield use `regularTtm`.

## Result
**The counts in this section are those of head dd7c62db.** The rules of the third round (securities beside counted ones, bank deposits, unproven debt rows, treasury shares and partnership units in the share count, yearly and variable dividends) only empty cells; the file was not yet built again with them.
Of 1,602 listings: operating cash flow 1,432, free cash flow 997, cash 1,531, total debt 931, equity 1,475, share count 1,512 (every class priced 1,276), free cash flow margin 876, Rule of 40 773, three-year growth 1,437, net debt 819, declared dividend 440, regular dividend 408, paid dividend 164, marked special dividend 1.
Main gaps: investment rows that cannot be split 122, only long-term debt on the sheet 261, no debt row 205, basis changed between reports 36 (three-year growth), sign rule of the margin 64.

### What the second blind reading changed (2026-12-26, same inputs)
No figure was newly filled. Three values changed, all share counts that held the total of the classes twice: GCT 35,624,024, KNSA 78,571,705, ZETA 255,458,977.
- Total debt, 17 newly empty (financing row): AAOI, COIN, CURLF, DK, HUM, KDP, LQDA, LSTR, MHO, MOS, PEG, PLUG, TRLV, USFD, WCN, WEST, WTRG. CDW, GOLD, NSIT, PARR, VST and VSTM stay empty, now by the rule.
- Net debt, 83 newly empty: 45 banks, brokers, insurers and firms the SEC files with them (also crypto miners such as CIFR, CLSK, IREN, MARA, RIOT, and the health insurers), 6 without an industry code (ARCC, BXSL, FSK, HTGC, MAIN, MFIC), 14 by the financing row, 11 by securities among the current assets (ANDG, ANIP, BBAI, BH-A, HALO, INTU, JAZZ, NHC, UROY, V, WYNN), 6 by securities of unknown term (ARE, CBL, IEP, IIPR, JOE, WLFC), NUTX because its leases turn the sign.
- 78 net debt cells name finance leases beside the figure, 123 redeemable claims.
- Rule of 40, 14 newly empty (13 against 14 weeks): AMTM, ARMK, AVT, BLBD, DE, DIS, SANM, SNDK, SONO, STX, SWKS, VIAV, VSTS, WDC. 38 margins and 37 Rule of 40 figures carry the mark of a sold business.
- Regular dividend, 5 newly empty: BCC, NSSC, OUT, WOR, WPC. Share count, 1 newly empty: SAH.
- Cash: 43 empty cells now say that the row holds restricted cash too, 2 (GBDC, STT) that the row was not understood.

## Blind readings of filings and company releases
36 firms with usable figures in two samples of this step (2026-12-25), equal wherever both sides had a figure: operating cash flow 12, free cash flow 11, growth of the newest quarter 11, Rule of 40 8, share count 8, net debt 17, declared dividend 14, regular dividend 9. Three-year growth 11 of 14: twice the reader took the older year as first reported, once (AEO) the release and the 10-K give different revenue. Three firms with `special-not-excluded` did have a special or supplemental dividend (DRH, NOV, KRG).

## Known limits
- 766 listings have no declared dividend in companyfacts. That is not proof of a dividend of 0: some tag only the paid amount or an own word.
- A firm may declare two dividends in one quarter and none in the next; the four quarters can then hold three or five payments (RTX).
- The marks come from the quarterly SEC data sets up to 2026q3; newer reports are not in them.
- The rules for printed rows know words. A financing row with a name none of them holds is still missed, and one that only the notes give is never seen. There is no lower bound: a row of 0.4 million empties the figure as one of a billion does.
- The rule for securities covers sheets that print no current assets apart as well. There it errs to the empty side: the rows of ARE, IIPR and JOE are probably long-term.
- A dividend that rises in the newest quarter in a firm that once cut it is emptied like a special until the next quarter confirms it (WPC).
- LAMR adds 100 shares of a subsidiary to its count. BH-A, GTBIF, TRLV and V add classes with unequal economic rights.
- QSR: until this change the count was 451,277,010, of which 102,926,279 are partnership units that can be exchanged for shares; 348,350,731 are shares. As a number of shares that was wrong by 29.5 %, so the rule empties it. The share report also gives the units the title and symbol of the common shares; that error is still there and belongs to the share report.
- `everyClassPriced` can be true for firms with partnership units outside the cover (BX, CNH, DEI, UDR, VNO, PECO, UE, BFS, LINE).
- An empty total debt is read a second time only when its reason is `no-debt-on-statement`. INIO and URGN show no total debt and no net debt with `only-long-term-debt-on-statement`, although obligations under supplier finance of 192.4 and factoring of 28.9 million (INIO) and a prepaid forward obligation of 125.0 million (URGN) stand beside. The reason is untrue, no figure is wrong.
- HNI: until this change total debt was 1,369.2 million and held 14.7 million of "current maturities of other long-term obligations", which the firm files under other liabilities. If they are no borrowings the figure was 1.1 % too high; total debt and net debt are empty now.
- FCX: until this change the regular dividend was 0.60, equal to all that was declared. A reader names a payout of a base and a variable part; then 0.60 is not the regular one. No stored filing shows the split, so the mark in the config is not checked, and other firms with such a payout and equal quarters are not marked.
- Treasury shares printed in thousands or millions (PBI, WEX) are not read from the label; without the number in companyfacts a cover count that holds them stays.
- `no-debt-on-statement` is not 0. Whether a sheet without any debt row proves 0 is open.
- The sign rule of the margin was made for vendor data. With official figures a real turn from one year to the next twelve months is emptied too.
