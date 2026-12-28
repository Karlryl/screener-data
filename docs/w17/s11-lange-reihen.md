# W17 step 11: the years behind the deduction for cyclical businesses

Effective only with the switch on (`W17_OFFICIAL_ONLY=1`). `W17_SWITCH` stays `0`. Decided on 2026-12-28 by the independent reading of method (points 5 and 6): seven fiscal years for every firm, and a change from one year to the next only out of one filing that prints both.

## Why not simply the stored years

Today about 160 firms bring 5 to 17 years from `external-data/sec-secannual*.json`, all others about four vendor years. With the switch on that store is skipped, because it was accepted against the vendor. The official years hold for each year its newest printed value. That is right for a year and wrong for a change: where a business was sold, the newer reports print the years they still show without it, and the year before stands in an older report with it. Fortune Brands would show a fall of 37 percent from 2019 to 2020 that no filing prints; year by year inside one filing there is none.

## Rule (`lib/sec-long-years.js`)

1. **Which filing.** Each pair of neighbouring fiscal years is read out of the newest valid 10-K that prints both. If that filing does not give a line, the link is open. No older filing stands in for it.
2. **Which line.** Filings since 2022 are read from their stored page. An older one is read from companyfacts, and a figure counts only where its tag held the printed figure in every filing that has a page, where another name of revenue is proven by a year that carries both names with one figure, and where no larger total stands beside it.
3. **One row.** Both years come from one row in one currency. Revenue must be above zero. An amount that as many filings turn round as give it proves no sign (Onto 2021).
4. **One history.** Each 10-K repeats a figure of the year before as that year's own 10-K gave it, at least its balance sheet total within 5 percent. Where neither holds another business reported under the number, and what it filed is left out. Measured: 0.98 to 1.03 where the business stayed (Penske, Chewy), 1.07 and more after a merger into another registrant.
5. **No gap.** Years follow each other by 340 to 390 days. Across a changed fiscal year end the link is open.

Nothing is filled. Every open link carries its reason.

## Where it goes

- Store of the statements: `yearPairs` with up to 17 fiscal years, both amounts, filing and reason.
- Record: `snapshot.yearPairs = { ends, revenueChange, signNewer, signOlder, noOperatingIncome, withoutPair }`, newest first; only ratios, signs and dates. `noOperatingIncome` is true where the printed statement was read and has no such row; `withoutPair` names fiscal years of the statements that no pair reaches. The chain made of them is an internal index and reaches neither a row nor the export.
- Scoring (`comparedYears` in `src/scoring/score.js`): the seven newest years by count and by days. The ratios are chained, the largest fall since an earlier high counts, and a change of sign counts only between comparable versions. The formula, the ramp and the rule of the threshold are unchanged. The threshold is learned in the run, on the same chain, from every routed firm with a whole one and at least three years, each firm once.
- Row: `cycleYears`, the number of years compared; fewer than seven is a shorter history.
- No row: a firm whose open links can change the deduction (next section).
- `capitalEfficiency` and `roicStability` read the seven printed years and nothing else. The pairs do not touch them.

## An open deduction leaves score and rank open (`cycleHold`)

Decided on 2026-12-28 by the independent reading (point D). Neither factor 1 nor the least proven deduction stands for a deduction that an open link can still change.

- **Bounds.** An open link hides at most one change of sign or a fall of any size. A whole year missing between two ends (2020 of Chord and California Resources, printed in two parts after the insolvency) is two links, and fiscal years of the statements before the chain count as well: Tanger has seven years and one end, and got factor 1 as a "short history" before. Fewer than three fiscal years in all stay a short history without a deduction. The test holds the bounds against every filling of the open links.
- **Least equals most:** the factor is decided, also with a gap. It still gives no sample for the threshold, which is learned from whole chains only.
- **Otherwise** the firm leaves the ranking after the percentiles, the threshold and the size classes are learned, so every other firm keeps its score. It stands in `excluded.json` with its board, its proven figures, the reason and `cycleDeductionAtLeast` (0 is "at least zero"). `cycleSignal` throws for such a record: no caller can get a factor for it.
- **No threshold** (fewer than ten different falls in the sample, for example a store without any pairs): a firm with an open link that could give a deduction stays open. Before, every firm got factor 1 then.
- **Two reasons.** `cycle-no-operating-result`: every statement compared was read and none prints an operating result. `cycle-year-missing`: everything else, a mixed history included.
- Every scoring pass learns its own threshold, so a firm can be open on a branch board and decided on a quality board. `outputs/hypergrowth/w21/cycle-open.json` names the open firms of all three passes; it is not published. The Rule of 40 does not use the deduction and keeps them.

## A longer window, for a measurement only

`W17_MEASURE_CYCLE_YEARS=17` (`lib/cycle-window.js`) lets a local scoring run read all stored years. It learns its own threshold on that window and differs in nothing else. The run stops with the option on GitHub, every row it writes carries `measuredCycleYears`, and the export, the check in front of the publication, the history of the boards and the list of the newcomers refuse such a row. The scoring also writes `outputs/calibration.json`; after a measurement the one of the rule has to be put back.

## Result, data day 2026-12-19, growth boards, on the snapshots of the union run

| | threshold | firms with a deduction | open |
|---|---|---|---|
| today (vendor, 9,025 firms) | 0.143 | 377, 84 of them among the 1,425 | |
| newest value per year, seven years | 0.197 | 142 | |
| A: pairs, seven years (the rule) | 0.170 | 146 | 145 |
| B: pairs, 17 years (measurement) | 0.240 | 169 | 385 |

- Against today 61 firms have a weaker deduction and 95 a stronger one. Weaker: 27 because the years before the seven no longer count (NRG, Boeing, Vertex, Semtech), 13 through the threshold, 13 open, 8 through other figures than the vendor's.
- Open are 74 firms that print no operating result in any of the seven years (Chevron, GE, Pfizer, Goldman Sachs) and 71 with a missing or unproven year. Seven of these counted as decided before: Chord, California Resources, HighPeak, Noble, OneSpaWorld, Tanger, TIC Solutions. The counts are made on the records of the union run; the final run gives the ones of the page. Stronger: 87 of the 95 have only four vendor years today.
- 165 firms have a shorter history, six fewer than three years.
- 37 firms lack revenue or operating income in the newest fiscal year although an older one has it. None of them is waiting for a report: the line is no longer printed (USA TODAY), is printed only with other income in it (BKV), or its filing is missing in companyfacts (Clorox, Seneca, Ameresco).
- All 70,911 amounts of the pairs that are filed under their concept equal the raw companyfacts row of the same filing and period; 131 stand under a concept of the firm's own or are printed only.
- Statement store 13.47 to 14.57 MB.

## Reader of the statements

Found on the way: operating income under a name of the firm's own (Clover, Digital Turbine: total revenue less the printed total of the costs), "before other income" and "before other items" (Tarsus, Simon Property), a profit under "Loss from operations" (ACM Research). Only the store asks for it (`ownNames`); the newest-report box and the quarter files of the daily run use the same reader and stay as they are. Middleby needs a reading.

## Limits

- Only the columns of the statements count, not older years a report repeats in its notes. STAAR's 10-K of 2026 files its revenue of 2025 under 2022 as well.
- What a firm restates only in an 8-K, and an explicit reconciliation table in a note, is not read. A rule adopted without restating the year before cannot be seen inside a filing.
- A notice of non-reliance nobody has read leaves the links of the older filings open.
- Seven years hide an older slump. That is the price of one window for all.
