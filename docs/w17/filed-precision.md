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
amounts found in a filing, 159,470 stand under exactly the printed start and end, 1 does not. The script stops below 99 %.

## Rules

- Half unit: 0.5 x 10^-decimals, 0 for exact. Each part keeps its own; a difference or sum adds them up.
- A part cancels out only as the same fact of the same filing (accession number, concept, start, end). Equal amounts of two filings stay.
- Limits beside it: 1 % of a derived quarter, 0.5 % of a twelve-month sum (`MAX_SHARE_QUARTER`, `MAX_SHARE_SUM`).
- `value` is null in the states `too-rough` and `unknown-precision`; the bare difference is `derived`, for sums in which the rough part cancels.
- A figure of several printed rows needs `rows: [{concept, value}]`; its half unit is the sum over them. Without rows it has no precision.
- A share count restated for a split is looked up by `filedValue`; its half unit is multiplied by `splitRatio`.
- Ratio and growth: null when the divisor (`denominator-near-zero`) or the sign (`sign-not-certain`) can turn within the uncertainty.

## What it replaces in lib/sec-official-statements.js

That file is unchanged; another writer wires this in. Every fact handed over is `{accn, concept, start, end, unit, value, precision}`.
The concept must be that of each part (`lineFacts` has it), not that of the cell: the filings behind one quarter can use two concepts.

| There today | Instead |
| --- | --- |
| `printedUnit`, `unitReader` / `ctx.unitOf` | `precisionStore(rows, {filings})` once, `precisionOf(store, fact)` per fact; `lookUp` also names the cause |
| `settleRounding`: `step(w)` and the comparison of two ways | each way is `deriveFigure(plus, minus)` (the printed quarter: `printedFigure`); ways a and b agree if `agreement(a, [b]).state === 'fits'` |
| `quarterCell`: `step`, `uncertainty`, `tooRough` | `deriveFigure(parts[0], parts.slice(1))`; keep `basisShift` in front of it |
| `severalRows` / `rowsBehind` | `rows` at the fact; `lineFacts` must hand over concept and amount of each row (today only their number) |
| `sumUncertainty`, `tooRough` in `twelveMonths` | `sumFigures(cells)`; that the quarters adjoin stays the caller's check |
| `checkYearSums` and `yearOrSum`: the 1 % and `sumUncertainty` | `yearCheck(printedFigure(year), quarters)`; empty on `does-not-fit`, as today |
| `ratio`, `growth`: the bare division | `safeRatio` (plain quotient), `safeGrowth` (percent); the checks of period, length and unit stay |

`operatingIncomeTest` also uses `unitOf`, for another question (which sum gives a figure); it needs a decision of its own.
A quarter that the old limit emptied was never put to the later checks (minorities, gross profit against revenue); wired in, it will be.

## Old rule against new (2,168 listings, same statements)

The old rule is recomputed from the step stored at each cell and equals the stored result for every cell. "No precision" is empty because
of our missing download / because a filing carries the amount a second time, rounded further / because the rows of a sum are not in the
statements / other causes.

| Derived quarters | Old | New | Emptied | Filled | No precision | Too rough | Year does not fit | Two ways |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| revenue | 4,391 | 4,283 | 108 | 0 | 28 / 73 / 0 / 0 | 1 | 6 | 0 |
| grossProfit | 1,976 | 1,951 | 25 | 0 | 19 / 2 / 0 / 0 | 0 | 2 | 2 |
| operatingIncome | 3,588 | 3,538 | 50 | 0 | 27 / 15 / 0 / 0 | 0 | 8 | 0 |
| netIncome | 4,081 | 3,937 | 144 | 0 | 33 / 103 / 0 / 1 | 0 | 7 | 0 |
| operatingCashFlow | 15,591 | 15,296 | 297 | 2 | 113 / 166 / 0 / 2 | 8 | 8 | 0 |
| capex | 12,117 | 11,438 | 684 | 5 | 94 / 26 / 524 / 29 | 11 | 0 | 0 |

| Newest twelve months | Old | New | Emptied | Filled | No precision | Too rough | Year does not fit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| revenue | 1,528 | 1,421 | 107 | 0 | 82 / 22 / 0 / 0 | 0 | 3 |
| grossProfit | 697 | 634 | 63 | 0 | 62 / 0 / 0 / 0 | 0 | 1 |
| operatingIncome | 1,229 | 1,148 | 82 | 1 | 70 / 4 / 0 / 0 | 0 | 8 |
| netIncome | 1,420 | 1,310 | 111 | 1 | 71 / 33 / 0 / 0 | 4 | 3 |
| operatingCashFlow | 1,582 | 1,477 | 105 | 0 | 83 / 21 / 0 / 0 | 1 | 0 |
| capex | 1,290 | 1,161 | 130 | 1 | 73 / 4 / 47 / 5 | 1 | 0 |

| Year checks | Checked (old: all fit) | Fit | Do not fit | Not checkable |
| --- | --- | --- | --- | --- |
| revenue | 3,199 | 3,102 | 6 | 91 |
| grossProfit | 1,479 | 1,455 | 2 | 22 |
| operatingIncome | 2,667 | 2,613 | 8 | 46 |
| netIncome | 3,147 | 3,026 | 7 | 114 |
| operatingCashFlow | 3,329 | 3,271 | 3 | 55 |
| capex | 2,970 | 2,865 | 0 | 105 |

Of the cash flow checks that fit, 1,603 and 1,374 hold by construction: all quarters are differences of the same filed figures (`identity`).

Eight full quarters of revenue, operating income and net income: 938 listings under the old rule, 869 under the new, none gained. First reason
of the 69 lost: a second, further rounded amount 44, our missing download 17, a year that does not fit its quarters 8.

Facts behind the quarters of the six lines: 126,905, of them 2,466 without a precision: second amount 892, rows of a sum 813, filing not in
the input 698 (134 filings, 111 of them filed in 2026 and nearly all in December), amount of the statement not the filed one 56, others 7. No company left its decimals out.
Older years: 14,579 facts of 2,881 filings before the data sets we hold; they are printed and stand.

## Decided here, strict reading

1. A filing that carries one period with two amounts (26,536,881 thousand on the statement, 26,536.9 million in a note) gives no precision, although
   all 1,907 such periods among the rows kept agree within their half units. Taking the coarser precision there instead gives 904 listings, not 869.
2. A sum of rows has no precision while the statements do not carry the rows, even where the data set would.
3. A year that does not fit empties its four quarters and, unless restated, itself, as the check does today. The largest miss is 100,000 USD.
4. A printed year stands as the newest twelve months when the check cannot be made (5 cases).
5. Two ways that agreed only under a unit larger than the filed one (3 cells of CRVL and SAH) are empty.

## Limits

- `decimals` is the company's own statement. Some file thousands and print tenths of millions (Sonic Automotive); the uncertainty is then
  too small, and only the year check may show it. Seven quarters and three sums stand now that the old rule called too rough.
- The statements name one concept per cell. The other parts are matched by line, filing, exact period and exact amount.
- Two versions of one period and the ways the old rule refused (`more-than-rounding`) carry no parts and stay empty in both counts.
