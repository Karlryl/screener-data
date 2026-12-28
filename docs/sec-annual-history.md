# Long annual history per US filer from SEC company facts

`external-data/sec-annual-history.jsonl.gz` holds one JSON line per filer (CIK) with a current ticker and at least one annual report under US GAAP. It is a separate file; no other part of the repository reads it (`tests/build-sec-annual-history.test.js` guards that). The rules are in `lib/sec-annual-history.js`, the run in `scripts/build-sec-annual-history.js`.

## Run

    node scripts/build-sec-annual-history.js [--zip <companyfacts.zip>] [--tickers <company_tickers.json>] [--cache <dir>] [--out <file>] [--all-filers <file>] [--limit <n>] [--workers <n>]

`SEC_CONTACT` must be set. Without `--zip` the archive is read in ranges and not stored. The first run cuts about 70 quarterly statement sets (keep `--cache`), later runs only the new quarter. `--all-filers` also writes the filers without a current ticker, to another file. An unreadable entry refuses the output.

## Sources

1. `companyfacts.zip`: every figure of every report, by tag, period and accession number.
2. Financial Statement Data Sets: the rows each annual report prints on its statements with their labels (`pre`), the figures company facts leave out (`num`: tags of the filer's own, values by one breakdown such as class of shares or division, empty cells) and the industry code (`sub`). A report newer than the last published quarter borrows the rows of the same filer's nearest report; its reasons then end in `:of-the-nearest-report`.
3. `company_tickers.json`.

## Row

    { cik, tickers, name, sic,
      years: [ { end, start, cik?, f: { <field>: { v, filed, v1, filed1, tag, tag1?, adj? } } } ],
      splits: [ { betweenFiled: [a, b], factor, evidence } ],
      shortPeriods: [ { end, start, days, form, filed } ],
      predecessors?: [ { cik, evidence } ],
      gaps: [ { field, end, reason } ],
      shareFrozenYears }

* `years` is newest first and keyed on the period end. SEC's `fy` is the year of the filing and is not used.
* `v` and `filed` are the newest value and the day it was filed, `v1` and `filed1` the first. To use only what was known on a day, take a cell from `filed1` on with `v1`, and `v` only from `filed` on.
* `tag` names the tag or the sum of tags behind `v`; `tag1` the one behind `v1` when it differs.
* `adj` (share counts only) is `v` on the basis of the newest report. A split after the newest report cannot be seen.
* `cik` on a year names the older registrant that filed it.
* `shortPeriods` are periods of transition reports. They are no years.
* A missing value is `null` with an entry in `gaps`, never zero. Field `*` marks a missing year after `end`. A zero is a zero the filer reported or an empty cell it printed (see Rules), and no other report of the filer contradicts it.
* `shareFrozenYears` is the longest run of years with the same diluted count to the last share. It is a flag, not a verdict.

## Rules

* A field is read inside one report first, then across reports. Values count from the report of the year itself and the later ones that print the year: two for flows, one for balances. The opening cash of a cash flow statement two years later is no balance of that day.
* The printed label decides what a row is, whatever its tag; the filer's own tags count like any other. Where a usual tag clearly names another thing than the label (labels of two rows are exchanged in some of SEC's sets), the row is not used.
* An empty cell is a nought only when the sets hold it as empty, or the row has an amount in another column of the same report. It is none when the amount of the year stands under another tag of the line, only by breakdown, for another span of days, or in any other report. A row that shows nothing for the filer in any column is a heading.
* A nought beside an amount for the same year in another report is left out: it is an empty cell or a business restated away.
* Revenue is the total row of the statement; a row printed as "Total revenues" goes before the tag, and rents are never part of the revenue from contracts. One row among several, a "total" smaller than another row, sales to related parties or the fees of a bank are not taken.
* `operatingIncome` is only the printed line. Many filers print none (IBM, Johnson & Johnson, Nike). `pretaxIncome`, `interestExpense` and `interestExpenseNet` are separate columns.
* `netIncome` is the part of the parent. Without `NetIncomeLoss` it is the figure for common shareholders when it equals the whole less the part of the outside owners, or when there are no preferred dividends; else the whole less that part when preferred dividends explain the rest; else `ProfitLoss`, when outside owners hold at most 1 % of the income or the equity or the earnings per share confirm it.
* `capex` is gross and holds the payments above the total of the investing part. A row called capital or construction expenditures goes before others; a row for bought businesses, plants or rights is not capex. Rows are added only where their names say that one completes the other: "other" or "excluding ..." beside the row left out, equipment leased to others, construction in progress, maintenance and expansion. Several rows of building work, a lone row for other things, net figures and own tags no rule knows stay empty.
* `totalDebt` counts every printed borrowing row, whatever its tag; one row without a figure or mixed with something else empties it, and also the field of its term. A printed total stands for the rows above it; principal, issuance costs and net amount are one borrowing; a sum between its parts counts once, if its name is what its parts share or says total. `DebtCurrent` contains commercial paper and current maturities, so rows above it are its parts. Rows after the last total of the sheet are not added. Only long-term debt on the sheet is a total only with the current portion or the total of a note. Hedges, warrants, derivatives, commitments and leases alone are no debt. "No debt on the statement" stays empty. Some tags include finance leases (`...AndCapitalLeaseObligations`); `financeLeases` itself is never added.
* `interestExpense` is gross. A row that prints interest after interest income, whatever its tag, is `interestExpenseNet`: a net expense is positive, a net income negative. Filers print either sign, so the sign comes from the report's own arithmetic (from the operating result or the sales to the income before taxes, or expense less income); where it does not show, the field stays empty (`sign-of-the-net-interest-not-shown`). Neither field ever takes the other's value; an expense smaller than the net expense is a part and stays empty.
* `shortTermInvestments` are the rows between cash and the total of current assets whose names say so.
* `cash` is without securities and, unless a filer prints it no other way, without restricted cash. A row printed as cash and cash equivalents alone counts, also under the tag for cash with restricted cash.
* Splits come from the filer's own restatements: the same period with another count in a later report, confirmed by earnings per share or a second period. Where no two reports give the count of one period (Alphabet before 2022), the earnings per share of a period restated by a split-like factor with the same net income show it, if a second period or the restated count of a balance sheet day agrees. A count in thousands or millions is put right where earnings per share and a second figure show the unit. A filer that prints counts by class of shares gets the class or classes whose count times earnings gives the net income. Other counts in another unit, and basic and diluted counts that cannot both be right, stay empty unless the earnings per share confirm them.
* A changed registrant is joined when the newer one's reports repeat the older one's total assets and at least two full-year figures to the dollar, or when its report was filed under the older one's accession prefix. More than one candidate: not joined.

## Limits

Counts by share class that stand only in a note (Alphabet, Greif) are not in the statement rows and stay empty. Reports under IFRS and in other currencies are not covered. A split that neither restated counts nor restated earnings per share show, or only with earnings of a few cents, is not in `splits`, and `adj` then keeps the older basis. The oldest year of most filers has flows but no balance sheet. A ticker that moved to a new registrant without an annual report of its own (Sysco) is missing here; `--all-filers` holds the older registrant.
