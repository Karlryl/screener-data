# W17 step 2d: the list of firms with official figures only (`v1/sec/official-view.json`)

Status 2026-12-25: draft on top of #256 (f6cd5110, which contains #241 dd19e36f). Not reviewed by the other AI, not merged, not live. Karl asked for this view on 2026-12-24, in the strict version: **a company appears only if every company figure shown there comes from an official report.** No vendor figure stands beside it (no price, market value, sector or description), no score and no rank. No board reads the file.

## Who stands in it
The rule reads only `v1/sec/quarters/` (`docs/w17/firmenreihen.md`). A US listing has a row when all three figures come from a filing:
1. revenue of the newest quarter,
2. net income of the newest quarter (the parent's share),
3. revenue of the quarter a year before (its last day 357 to 378 days earlier).

Operating income and gross profit may be empty; the cell then carries its reason. Every other listing stands in `without` with a reason. A firm whose newest report still covers a business that has left has no quarters at all, so it cannot get in.

## Format
```json
{ "schema": "sec-official-view/v1", "asOf": "", "generatedAt": "", "indexedThrough": "last filing day known",
  "counts": { "listings": 0, "rows": 0, "firms": 0, "withGrowth": 0, "without": {} }, "rows": [], "without": [ { "ticker": "", "reason": "", "detail": "" } ] }
```
**Withdrawal.** `{"schema":"sec-official-view/v1","withdrawn":true,"asOf":"YYYY-MM-DD","generatedAt":"ISO time"}` instead of the list (the time tells findash which of two files of one day is the later one): a check refused the content of the list or of the quarters it is made from, in `sec-latest` or in the deploy job. The list published before could carry the same wrong figures, so findash empties its copy. No withdrawal when nothing arrived, too few firms have a series or figures (a lost cache, a reader that no longer understands the pages), or the data is too old: that says nothing against a figure, the list is missing, and findash keeps the last good one with its date and a warning. Which messages mean "too little" stands in `TOO_LITTLE` (`lib/sec-quarter-series.js`); every other message, also a new one, withdraws. A firm that does not pass its own check withdraws nothing: it is left out when the folder is written and stands in `without` as `series-check-failed` (none of 2,168 firms on 2026-12-18). If so many fail that the folder or the list falls below half only because of them, the program is the likely cause, and the list is withdrawn. A refused cell in a finished folder means that the files were changed after they were written, so it withdraws too. **It stands until a good list replaces it:** on a day without a list the deploy job hands on the withdrawal published before, unchanged, with its own day and time. Not covered: a withdrawal that is lost between the two jobs on its first day, or a published file that cannot be fetched. Written by `settle` in `scripts/write-sec-official-view.js`; the checks end with 3 for refused content and 1 for too little.

| Field of a row | Content |
| --- | --- |
| `ticker`, `cik` | As in `v1/sec/quarters/index.json` |
| `name` | Name of the firm in SEC's own list, spelled as there (some in capitals) |
| `file` | The firm's file in `v1/sec/quarters/`, for all eight quarters |
| `currency` | ISO code, that of the newest report; holds for all amounts, in whole units |
| `start`, `end` | First and last day of the newest quarter |
| `startYearBefore`, `endYearBefore` | The same of the quarter a year before |
| `newestFiled`, `newestUrl` | Filing day and address of the newest report |
| `revenue`, `revenueYearBefore`, `netIncome` | Always with a figure |
| `operatingIncome`, `grossProfit` | Figure, or `{ "value": null, "reason": "" }` |
| `revenueGrowth` | `{ "value": 12.3, "unit": "percent" }`, or empty with a reason |

- The five amounts are the cells of `v1/sec/quarters/`, unchanged: `value`, `unit`, `label` as printed, `derivation`, `form`, `filed`, `accn`, `url`, and for calculated quarters `uncertainty` and `basis`.
- `revenueGrowth` is the only number calculated here. It is growth **as reported**: a purchase or a sale of a business is in it, and the page should say so.
- Rows are sorted by name, `without` by ticker.

Two reasons for an empty growth: `quarters-of-different-length` (13 against 14 weeks; the extra week alone moves revenue by about 8 percent) and `rounding-uncertainty-too-large` (the rounding of the two revenues can move the growth by a point or more; for a printed quarter that is half the unit its filing prints, read off its four lines. Aurora prints 3 against 1 million).
Reasons in `without`: those of a whole firm in `docs/w17/firmenreihen.md`, and `no-revenue-in-the-newest-quarter`, `no-net-income-in-the-newest-quarter`, `no-revenue-a-year-before` (all three with the reason of the empty cell in `detail`), `no-quarter-a-year-before`, `no-name-in-the-sec-list`, and `report-too-old` (the newest quarter ended more than 200 days before the data day).

## Steps in the data run
`update` keeps SEC's names in the state of the box (`names`, CIK to name). In `sec-latest`, behind the finished quarters, `write` makes the file from their folder and `check` reads it. In `scoring`, behind the check of the quarters and before the guard over the public tree, `check` builds it again from the folder that is published and compares: a list that differs, or has no folder beside it, is removed. All steps are fail-soft and cost only this file. The artifact carries the number of the attempt, as the other two do.

## Result, data day 2026-12-19, filings up to 2026-12-18
| | Listings |
| --- | --- |
| US listings of the boards | 2,171 |
| **in the view** | **1,502** |
| of these with growth | 1,486 (16 with quarters of different length) |
| files 20-F or 40-F (foreign firms without quarterly reports of this kind) | 294 |
| no net income in the newest quarter | 118 |
| no revenue in the newest quarter | 77 |
| no revenue a year before | 63 |
| registrant history unclear | 39 |
| an older or the newest report not read yet | 35 |
| no periodic report | 21 |
| a business has left after the report | 11 |
| other reasons | 11 |

The count of 2026-12-24 (1,525) came from another store, which had read some reports that the start state of #256 still lacks. Of the 35 waiting firms 23 were in that count; the first data run fetches their reports.

**Firms kept out because of a sale** (`configs/sec-business-exits.json`): CNP, COLD, CSR, CTVA, IP, MOD, MSGK, NHP, REXR, SGRY, YUM. Seven of them would otherwise be in the view: CNP, COLD, CSR, CTVA, REXR, SGRY, YUM. A sale completed before the end of the newest quarter keeps nobody out.

## How it was made and checked
`v1/sec/quarters/` was built with the code of #256 (`update`, `quarters` and their checks) from its start state and SEC files on disk, without the network. The folder passed its check. The names in the file of this data day come from the filing lists on disk; the daily run takes them from SEC's ticker list, which can spell a name differently.

**Against the printed reports** (builder's own check, SEC's statement pages on disk, no network):
- **Random sample: 28 firms**, read by eye: revenue, net income and revenue a year before, with their periods. All 28 agree (among them Home Depot, Coca-Cola, FirstEnergy, Whirlpool; HEICO as a calculated fourth quarter).
- **All 1,502 firms** with a second, small page parser written for this check: 6,514 amounts. 6,444 agree as printed or as the printed year minus the printed nine months, 10 more agree but for the rounding of a report that now prints in larger units. The other 60 have another row name in the second filing, or a page this parser does not read; they were compared through the amount or by eye, and agree.
- The comparison shares the source files and the choice of the row name with the reader. It proves the amount, the column and the sign, not that a differently named row would have been the better one.
- One place needs care when reading: Ivanhoe Electric (IE) prints losses without brackets under "Net loss"; the figure here is negative, as it should be.
- 85 newest quarters are the fourth of a fiscal year and so calculated. Nine of them have rows of discontinued operations in the annual report. For none of the 85 does companyfacts hold two annual revenues of one year that differ by more than rounding, so no quarter mixes a year without a sold business with nine months that still hold it (as far as filed revenue shows it).
- The steps of the data run, done offline one after the other (`update`, `quarters`, `write` with the names from the state, `check`), give the same list.
- 34 deliberate breaks of the code and the workflow, none stays unnoticed.

## Open
- The day in `data-health/erwartungen/pr260.json` is a placeholder; it is set when the pull request is merged.
- The steps below have not run on GitHub.
- Names are spelled as at SEC (`3M CO`).
- A firm that has only one share class on the boards has one row. Two listings of one firm would give two rows; `counts.firms` counts firms.

## Blind reading by a second Claude, 2026-12-25
It read 144 income statements (20 at random, 20 of 20 the same row) and passed over all 1,502 rows. One wrong row: Exxon Mobil's revenue held income from affiliates and other income (113,164 instead of 110,503 million USD). EOG's total holds gains on sold assets (242 of 8,549 million). Both break the rule for totals with other income, because only the heading above the row says so. The reader now looks at that heading, and at a sale of assets above a row named just "Total". Before and after over 29,013 kept income statements of 2,168 firms: only these two change, with the reason `total-includes-other-income`. Of EOG's eight quarters one keeps its total (5,478 to 2025-06-30): no gain was booked in it; other items of about 0.3 % may be inside. The list then has 1,500 rows. The start states of the box and of the quarters hold the two firms accordingly, so `READER` stays at 1. **The rule is part of #241 and has to reach `main` before the job's first run. After a first run the kept state would go on showing the old figure: then give both caches a new key, so that the start states are read again. Raising `READER` alone leaves the old figure on show until the firm's turn comes.**

A further blind reading of this rule on 2026-12-25 passed it (117,982 answers, no right figure emptied). It found the same gap left open elsewhere: Vicor's quarter to 2025-06-30 (141.0, of which 45 a patent settlement), X-Energy's grants, BKV's tax credits (0.7 %), and firms whose "Total revenues" openly holds gains on sold assets (IEP, WLFC, HASI). Those are the next step, not this one.

Left as they are, open for a decision: StoneX (gross sales of commodities, 37.5 billion, beside "Operating revenues" of 1.5 billion), OppFi (after fair value losses, Enova before them), X-Energy (grants are 22 % of the total).

## Net income under the concept of the common shareholders, and three firms that wait for a decision, 2026-12-25
**Net income.** Some firms file the parent's profit under `NetIncomeLossAvailableToCommonStockholdersBasic`. The reader now takes that row where the statement proves it: the printed profit before minorities less the printed minorities gives the row, nothing else but zeros (or the same row for diluted shares) stands in between, no preferred shares take part, and its name does not speak of common shareholders. SiteOne shows why: in the quarter to 2025-09-30 a redemption value is taken off too, so that row stays out.

Measured over all kept statements of 2,168 firms, without network: 31 firms gain older or newer columns, 91 quarters of net income are new, no figure turns into another one. Checked against two other statements of the same filings: wherever the firm also files `NetIncomeLoss`, the two are equal, or that concept holds the profit before minorities (Olin, Moelis, Curbline, Estee Lauder, some years of Thermo Fisher, Ondas). Cleveland-Cliffs filed 2025 again with other amounts (486 instead of 483 million loss in the second quarter); its four quarters of 2025 are therefore empty now, by the rule for two versions of one period.

Twelve firms enter the list. Each amount was read on the printed page (million USD):

| Ticker | Quarter to | Net income | Row | Source |
|---|---|---|---|---|
| AKR | 2026-09-30 | -3.594 | Net (loss) income attributable to Acadia shareholders | [filing](https://www.sec.gov/Archives/edgar/data/899629/000119312526443763/0001193125-26-443763-index.htm) |
| CAT | 2026-09-30 | 3,287 | Profit | [filing](https://www.sec.gov/Archives/edgar/data/18230/000001823026000057/0000018230-26-000057-index.htm) |
| CMI | 2026-09-30 | 1,140 | NET INCOME ATTRIBUTABLE TO CUMMINS INC. | [filing](https://www.sec.gov/Archives/edgar/data/26172/000002617226000037/0000026172-26-000037-index.htm) |
| CUBE | 2026-09-30 | 94.355 | NET INCOME ATTRIBUTABLE TO THE COMPANY | [filing](https://www.sec.gov/Archives/edgar/data/1298675/000129867526000050/0001298675-26-000050-index.htm) |
| FLUT | 2026-09-30 | -862 | Net loss attributable to Flutter shareholders | [filing](https://www.sec.gov/Archives/edgar/data/1635327/000163532726000059/0001635327-26-000059-index.htm) |
| FOXA | 2026-09-30 | 943 | Net income attributable to Fox Corporation stockholders | [filing](https://www.sec.gov/Archives/edgar/data/1754301/000162828026068670/0001628280-26-068670-index.htm) |
| IRM | 2026-09-30 | 124.14 | Net Income (Loss) Attributable to Iron Mountain Incorporated | [filing](https://www.sec.gov/Archives/edgar/data/1020569/000102056926000084/0001020569-26-000084-index.htm) |
| MC | 2026-09-30 | 58.656 | Net income (loss) attributable to Moelis & Company | [filing](https://www.sec.gov/Archives/edgar/data/1596967/000119312526450261/0001193125-26-450261-index.htm) |
| SCCO | 2026-09-30 | 1,801.8 | Net income attributable to SCC | [filing](https://www.sec.gov/Archives/edgar/data/1001838/000110465926120639/0001104659-26-120639-index.htm) |
| SEB | 2026-10-03 | 28 | Net earnings attributable to Seaboard | [filing](https://www.sec.gov/Archives/edgar/data/88121/000008812126000067/0000088121-26-000067-index.htm) |
| TTEK | 2026-09-27 | 131.723 | Net income attributable to Tetra Tech | [filing](https://www.sec.gov/Archives/edgar/data/831641/000083164126000024/0000831641-26-000024-index.htm) |
| TXRH | 2026-09-29 | 89.361 | Net income attributable to Texas Roadhouse, Inc. and subsidiaries | [filing](https://www.sec.gov/Archives/edgar/data/1289460/000162828026071362/0001628280-26-071362-index.htm) |

**Empty until decided.** StoneX (`two-revenue-totals-on-the-statement`: 37.5 billion with the gross sales of commodities, "Net operating revenues" further down, like the brokers already left out), OppFi (`revenue-after-credit-losses`: fair value losses on its loans are taken off above the total; Enova prints them as a cost, Upstart above the total too), X-Energy (`total-includes-other-income`: 14.8 of 66.3 million are grants). The same words also empty Vicor's quarter to 2025-06-30 (45 of 141 million are a patent settlement) and one older quarter of National HealthCare.

The list then has 1,509 rows, 1,493 with growth.

**If this arrives after the first run of the job, give both caches a new key**, so that the start states are read again. (Done on 2026-12-28 and again on 2026-12-30 with `READER = 5`; the start states have to carry the same number.)

Known and still open, each small or a question of rule: BKV (tax credits, 0.7 %), EOG's quarter to 2025-06-30 (about 0.3 %), "Total revenues" that openly holds gains on sold assets (IEP, WLFC, HASI) or other income (GATX, EPR, OHI).

## Corrections after the blind reading of #241, #256, #260 and #262, 2026-12-25
Both programs read the same kept pages and filed facts of 2,132 firms, once with the rules before and once with the ones after. The old rules gave the kept state again for all but eight firms, whose business had left by the newer table. The new rules change 155 firms. What matters for the list:
- **Seven firms enter, two leave the list.** In: APPS, JHX, RSG, BXP, AMRC (the newest filing prints the quarter itself; that it misses older filings by a rounding disputes those, not this one), BALL and CURB (net income proven on the page). Out: LGND (its total holds other income), OGN (the firm was bought). Every figure that entered is the printed or calculated one of its newest filing.
- **162 cells carry one of the new reasons**: 136 of them held a figure before, 26 were empty already for another reason. All but one are older quarters; at Post it is the newest one (fourth quarter 2026, the annual report itself files another amount). The reasons and examples are in `docs/w17/firmenreihen.md`. Seven firms lose their growth, for the two revenues are too small for the unit they are printed in: RCUS, AUR, FRVO, NAMS, PLSE, QUBT, UROY.
- **One figure changed:** Southern Copper's net income of the quarter to 2025-06-30, 973.4 instead of 973.5 million USD. The printed quarter now stands before the calculated one.
- **Reasons that were untrue are named rightly:** a printed zero or negative revenue, a quarter of sixteen weeks, a quarter no filing ends with, a firm that went from 20-F to 40-F (AEM, GFL, GFR), a firm that was bought (MKTX, OGN).
- `report-too-old`: a newest quarter that ended more than 200 days ago leaves the list. No firm today.
- Seven 8-Ks were read on 2026-12-25 and entered in `configs/sec-business-exits.json` (CMC, EPC, SR, TTC, SANM). **One reader only.**

The list then has 1,514 rows, 1,491 with growth. As before: if this arrives after the first run of the job, both caches need a new key. On 2026-12-25 GitHub held no cache of either state, so no key was changed.

**Second blind reading, 2026-12-25 (42,322 figures checked against the filed page or fact, none wrong in amount, period or name; not released because of the first point).** Corrected since:
- Three quarters of operating income stood although a later filing contradicts them, because an empty quarter beside them ended the check: OPKO 2026-03-31, AnaptysBio 2025-03-31 and 2026-03-31. They are empty now.
- Four right figures had been emptied and are back: revenue of Ensign (2025-03-31 and 2024-12-31), net income of Bel Fuse (2025-03-31) and Thermo Fisher (2024-12-31). No other cell changed: the 521 firms the changed rules can touch were read again. None of the seven is a newest quarter or the one a year before it, so the list stays the same.
- Four firms had an outdated reason in the start state of the box (AEM, GFL, GFR, AR).
- Three more cells may be right and stay empty, for nothing filed proves it: net income of Zimmer Biomet (2025-12-31), Dentsply Sirona (2024-12-31) and Jones Lang LaSalle (2024-12-31), all `parts-on-two-bases`.
- Also likely right and empty: operating income of J&J Snack Foods (2024-12-28, 6.239; its 10-Q files the year before once a thousand times too small), perhaps net income of Kestra (2025-04-30).
- Third blind reading of these corrections, 2026-12-25 (released): an empty quarter was tried only with amounts filed for it directly. At Kinetik that amount is outdated, and two right quarters (2024-06-30, 37.192; 2025-06-30, 23.645) went empty on the data of 2025-11-20. It is now also tried with the half year less the newest quarter of one report. That can only take contradictions back; the 27 firms with one today are unchanged.
- Not changed: the rule for overlapping quarters stops at the eighth quarter (no firm today); a withdrawn filing that still counts as a contradiction is covered by no test.

## Corrections after the blind reading of #274, 2026-12-28

Net income stands before the claims of the preferred holders, equal amounts alone no longer prove a wrong date, and each step for `v1/sec` in `scoring` has its own time limit (rules and counts in `docs/w17/firmenreihen.md`). The list loses one row, Enterprise Products (`no-net-income-in-the-newest-quarter`), and one growth with it; no other row changes.

After the second reading of the same day (`READER = 3`) it loses L3Harris for the same reason; no other row changes.

After the third reading (`READER = 4`: every row beside a net income has to be known) it loses 35 rows, NiSource with `no-revenue-a-year-before` and the others with `no-net-income-in-the-newest-quarter`, and has 1,473, 1,451 with growth. Lost: ALLY, AMRX, APG, ARES, BBIO, BELFB, BGC, BL, CMS, ETR, EXR, FR, FRT, FSK, GATX, KNTK, LYB, MMM, MOS, MPT, MWH, NCNO, NI, PD, REG, RGTI, RSG, SLG, STT, STUB, SUNC, UCTT, VNO, WD, ZG.
