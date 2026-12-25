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

Two reasons for an empty growth: `quarters-of-different-length` (13 against 14 weeks; the extra week alone moves revenue by about 8 percent) and `rounding-uncertainty-too-large`.
Reasons in `without`: those of a whole firm in `docs/w17/firmenreihen.md`, and `no-revenue-in-the-newest-quarter`, `no-net-income-in-the-newest-quarter`, `no-revenue-a-year-before` (all three with the reason of the empty cell in `detail`), `no-quarter-a-year-before`, `no-name-in-the-sec-list`.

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
