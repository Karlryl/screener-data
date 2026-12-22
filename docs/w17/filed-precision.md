# W17 b2: what may be derived from filed figures (shadow)

Data day 2026-12-19. Nothing reads this module yet. Rule: a derived quarter, a twelve-month sum, a year check, a ratio or a growth rate
stands only if the `decimals` the company filed with each figure prove it accurate enough. The digits of a value, trailing zeros
included, are never looked at. Unknown precision empties a derived figure and never one that is printed as such.

| File | Task |
| --- | --- |
| `lib/filed-precision.js` | Filed precision of a fact; derived quarter, sum, year check, ratio, growth |
| `scripts/filed-precision-report.js` | Old rule against new on the statements of all firms; `report.json`, `changes.csv` (not committed) |
| `tests/filed-precision.test.js` | Every rule on rows cut from real filings |

Input of the precision: SEC's notes data sets (`num`: 32767 = exact, -32768 or empty = not stated). They round a date to the month end. The printed
end is `ddate` minus `datp` days; the length in days is 91.25 x (`qtrs` - `durp`) + 1. Checked against the statements: of the
amounts found in a filing, 161,612 stand under exactly the printed start and end, 1 does not. The script stops below 99 %.

The sets of a month appear after it has ended. Until then `instanceFacts` reads the same attribute from the XBRL instance of the filing:
`--instances` reads them from what `scripts/sec-instance-fetch.js --filings` fetched (134 filings, 12 MB). `missing-filings.json` lists every filing behind the
statements since the first day of the sets (3 July 2023) that is in neither source; today one, the 10-K/A of Uranium Royalty of 4 December 2026
(0001493152-26-055321), which stands behind nine year figures. Rows of a segment or a co-registrant are no facts of the company and are left out.

## Rules

- Half unit: 0.5 x 10^-decimals, 0 for exact. Each part keeps its own; a difference or sum adds them up.
- The decimals that count are the finest filed with exactly this amount in this filing. A second, rounder amount for the same period changes nothing if
  both agree within their half units; if they do not, or the second states no decimals, there is no precision.
- An amount filed with the opposite sign is found (`turned`). A cell that uses one part as filed and another turned is refused (`parts-with-different-signs`),
  and so is one that uses a minus where a plus was filed (`negative-but-filed-positive`).
- A part cancels out only as the same fact of the same filing (accession number, concept, start, end). Equal amounts of two filings stay.
- Limits beside it: 1 % of a derived quarter, 0.5 % of a twelve-month sum (`MAX_SHARE_QUARTER`, `MAX_SHARE_SUM`).
- `value` is null in the states `too-rough` and `unknown-precision`; the bare difference is `derived`, for sums in which the rough part cancels.
  A figure in the state `refused` (`refuseFigure`, signs) refuses every sum and free cash flow it enters. The reason names the cause: `precision-unknown:<cause of lookUp>`.
- Year check: beyond the half units the year does not fit. If a precision is unknown, a difference above 1 % of the year (`MAX_SHARE_YEAR_UNKNOWN`) does not fit either;
  a smaller one is `not-checkable`: the caller refuses the derived quarters of that year with `year-not-checkable`, printed quarters and the printed year stand.
- A figure of several printed rows needs `rows: [{concept, value}]`; its half unit is the sum over them. Without rows it has no precision.
- A share count restated for a split is looked up by `filedValue`; its half unit is multiplied by `splitRatio`, and count times ratio must give the value.
- Ratio and growth: null when the divisor (`denominator-near-zero`) or the sign (`sign-not-certain`) can turn within the uncertainty, and
  `uncertainty-too-large` when rounding can move a growth rate by more than 5 points, a margin by more than 1 point or any other ratio by more than 5 % of its value.
  The caller names the kind; `'margin'` also gives `revenue-not-positive`.

## What it replaces in lib/sec-official-statements.js

This step does not change that file; another writer wires this in. Every fact handed over is
`{accn, concept, start, end, unit, value, ...lookUp(store, fact)}`, so that the cause of a missing precision travels with it.
The concept must be that of each part (`lineFacts` has it), not that of the cell: the filings behind one quarter can use two concepts.

| There today | Instead |
| --- | --- |
| `printedUnit`, `unitReader` / `ctx.unitOf` | `precisionStore(rows, {filings})` once, `lookUp(store, fact)` per fact |
| `settleRounding`: `step(w)` and the comparison of two ways | each way is `deriveFigure(plus, minus)` (the printed quarter: `printedFigure`); ways a and b agree if `agreement(a, [b]).state === 'fits'` |
| `quarterCell`: `step`, `uncertainty`, `tooRough` | `deriveFigure(parts[0], parts.slice(1))`; keep `basisShift` in front of it |
| `severalRows` / `rowsBehind` | `rows` at the fact; `lineFacts` must hand over concept and amount of each row (today only their number) |
| `sumUncertainty`, `tooRough` in `twelveMonths` | `sumFigures(cells)`; that the quarters adjoin stays the caller's check. Cells without `parts` cannot be summed |
| `pairedCashFlow` and its `uncertainty`; free cash flow in `twelveMonths` | not covered by `sumFigures` alone: `freeCashFlowFigure(cashFlow, investment)` per quarter, four of them into `sumFigures`. Same periods, same filings and which outlays count stay there |
| `checkYearSums` and `yearOrSum`: the 1 % and `sumUncertainty` | `yearCheck(printedFigure(year), quarters)`; empty the four quarters and, unless restated, the year on `does-not-fit`, as today; on `not-checkable` `refuseFigure(quarter, ...)` for the derived ones |
| `ratio`, `growth`: the bare division | `safeRatio(a, b, {kind: 'margin'})` (plain quotient, not percent), `safeGrowth` (percent). They compare no period, length or unit and do not know a missing year-ago row: those checks and their reasons stay |

`operatingIncomeTest` also uses `unitOf`, for another question (which sum gives a figure); it needs a decision of its own.
A quarter that the old limit emptied was never put to the later checks (minorities, gross profit against revenue); wired in, it will be.

## Old rule against new (2,168 listings, same statements)

Statements with the corrected payment signs (#224). The old rule is recomputed from the step stored at each cell and equals the stored result for every cell.
134 filings behind the quarters are not in the data sets we hold (most of December 2026); their precision comes from the instance in the filing's folder.

| Derived quarters | Old | New | Emptied | Filled | Rows not carried | Other without precision | Too rough | Year does not fit | Year not checkable | Signs | Two ways |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| revenue | 4,391 | 4,383 | 8 | 0 | 0 | 0 | 1 | 7 | 0 | 0 | 0 |
| grossProfit | 1,976 | 1,971 | 5 | 0 | 0 | 0 | 0 | 2 | 0 | 0 | 3 |
| operatingIncome | 3,588 | 3,580 | 8 | 0 | 0 | 0 | 0 | 8 | 0 | 0 | 0 |
| netIncome | 4,081 | 4,073 | 8 | 0 | 0 | 1 | 0 | 7 | 0 | 0 | 0 |
| operatingCashFlow | 15,591 | 15,575 | 18 | 2 | 0 | 2 | 8 | 8 | 0 | 0 | 0 |
| capex | 12,195 | 11,636 | 564 | 5 | 526 | 0 | 11 | 0 | 22 | 5 | 0 |

| Newest twelve months | Old | New | Emptied | Filled | Rows not carried | Too rough | Year does not fit | Signs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| revenue | 1,528 | 1,524 | 4 | 0 | 0 | 0 | 4 | 0 |
| grossProfit | 697 | 696 | 1 | 0 | 0 | 0 | 1 | 0 |
| operatingIncome | 1,229 | 1,222 | 8 | 1 | 0 | 0 | 8 | 0 |
| netIncome | 1,420 | 1,414 | 7 | 1 | 0 | 4 | 3 | 0 |
| operatingCashFlow | 1,582 | 1,581 | 1 | 0 | 0 | 1 | 0 | 0 |
| capex | 1,297 | 1,245 | 52 | 0 | 49 | 1 | 0 | 2 |

| Year checks | Checked (old: all fit) | Fit | Do not fit | Not checkable |
| --- | --- | --- | --- | --- |
| revenue | 3,199 | 3,192 | 7 | 0 |
| grossProfit | 1,479 | 1,477 | 2 | 0 |
| operatingIncome | 2,667 | 2,659 | 8 | 0 |
| netIncome | 3,145 | 3,138 | 7 | 0 |
| operatingCashFlow | 3,329 | 3,326 | 3 | 0 |
| capex | 3,000 | 2,936 | 0 | 64 |

Of the cash flow checks that fit, 1,603 and 1,382 hold by construction: all quarters are differences of the same filed figures (`identity`).
All 64 checks that cannot be made miss the rows of a sum; none is off by more than 1 %.

| Limit on what rounding may move | Stand | Emptied by the limit |
| --- | --- | --- |
| margin grossProfit quarter | 9,343 | 5 |
| margin operatingIncome quarter | 16,854 | 204 |
| margin netIncome quarter | 18,483 | 204 |
| ratio operatingCashFlow/netIncome quarter | 18,880 | 104 |
| margin grossProfit twelve-months | 688 | 0 |
| margin operatingIncome twelve-months | 1,170 | 4 |
| margin netIncome twelve-months | 1,276 | 6 |
| ratio operatingCashFlow/netIncome twelve-months | 1,349 | 0 |
| growth revenue quarter | 13,658 | 30 |

Operating cash flow to net income stands for "any other ratio"; the statements hold none today. The ten twelve-month margins are all below -1,400 % and
certain to 0.5 % of their value; 27 of the 30 growth rates are certain to 5 % of theirs. Only Aurora (twice) and CGON are vague in themselves.

Eight full quarters of revenue, operating income and net income: 938 listings under the old rule, 930 under the new, none gained. All 8 lost have a year
that does not fit its quarters. Without the instances of the 134 filings it would be 913.

Facts behind the quarters of the six lines: 126,986, of them 818 without a precision: rows of a sum 815, three others (JLL, GEHC: no cell names
the concept of the part; RBC: another start). No company left its decimals out. Only in years: 14,374 facts of 2,862 filings we do not hold, all but the
one above from before the data sets; they are printed and stand.

## Decided here, strict reading

1. A coarser repetition in a note does not count against the amount used (session, after the review). Where a company tags thousands but prints tenths of
   millions, the year check may then fail by the printed rounding: STERIS, year to March 2026, by 100,000 USD.
2. A sum of rows has no precision while the statements do not carry the rows, even where the data set would.
3. The largest miss of a year that does not fit is 100,000 USD (STERIS, Sonic Automotive).
4. A printed year stands as the newest twelve months when the check cannot be made (no case today).
5. Two ways that agreed only under a unit larger than the filed one are empty, and so is a twelve-month sum with such a quarter.
6. A minus that no filing has proves nothing, also if every part is turned alike: before #224 that would have let 7 wrong capex quarters stand (Mosaic,
   Entergy, Columbia Sportswear). With the corrected statements the rule finds none.
7. **Open:** `parts-with-different-signs` now empties 5 capex quarters and 2 sums of Pilgrim's Pride and Sonic Automotive, whose annual and quarterly reports file
   payments with different signs and whose amounts are all used as a plus. "Once a part is turned, no part may be negative" would keep them and still refuse
   the 16 capex quarters with a wrong minus in the statements before #224.

## Limits

- `decimals` is the company's own statement. Some file thousands and print tenths of millions (Sonic Automotive); the uncertainty is then
  too small, and only the year check may show it. Seven quarters and two sums stand now that the old rule called too rough.
- The statements name one concept per cell. The other parts are matched by line, filing, exact period and exact amount.
- Two versions of one period and the ways the old rule refused (`more-than-rounding`) carry no parts and stay empty in both counts.
