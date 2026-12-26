# W17 step 8: growth when filings give the quarter a year before in two versions

Shadow only. The store of official statements leaves a quarter empty when two filings give its fiscal year differently (`restatement-conflict:…`). The newest quarter then had revenue but no growth. A newest report prints its own quarter and the quarter a year before in one table and one row, and one filing never mixes two versions: its two columns are one basis.

## Rule (`ownComparison` in `lib/sec-official-statements.js`)

The growth of the newest quarter comes from the newest report alone when all of this holds:

1. The newest report itself prints the newest quarter as three months. A fourth quarter calculated from a 10-K has no column of its own.
2. The series leaves the quarter a year before empty with a `restatement-conflict:` reason, no other one.
3. No other 10-Q, 10-K or amendment was received on that day or later, as known on the data day. Without the list of filings there is no comparison.
4. The reader, run over that filing alone, gives the same newest quarter (period, value, row name) and beside it the quarter a year before as printed three months of the same row.
5. The printed rounding is at most one percent of the quarter a year before (the limit of derived quarters). Zero, negative and tiny amounts give no rate. The path without a conflict has no such limit; it refused none of the 54.

**What is written.** `comparison { start, end, revenue }` on the record, absent elsewhere, as in the quarter series of step 2h; a producer (SIC 1311) also gets `comparison.revenueBeforeHedging`. `derived.growthYoY` has the new derivation `against-own-comparison`, one filing number and both columns in `parts`.

**What stays.** The quarter itself stays empty in `quarters`, so twelve months, margins, acceleration, year growth and the change of diluted shares do not see it. The loader `lib/official-snapshot.js` calculates the growth again from `quarters[0]` and `comparison` and refuses anything else (`refused:not-two-columns-of-the-newest-report`).

## Result, data day 2026-12-19

- 54 firms gain a growth: 34 of the 50 admitted firms without one, 2 of a counter-group of 200 (Teleflex, Occidental, both with the same conflict), 18 others outside both lists. In all 54 both figures stand in the three-month columns of the newest report.
- In 270 firms read, nothing else in the store changed, and no snapshot of the loader changed outside this one metric.
- Control: read alone, the newest report gives the same year before as the series in 186 of 201 undisputed firms. QXO differs by rounding (2,728.3 and 2,728 million). 14 have no comparison: 11 newest quarters are calculated from a 10-K, AAON filed two corrections on the same day, Arcus (9 against 26 million, printed in millions) and Uranium Royalty fail the rounding limit.

## Limits

- **The boards do not show it yet.** Their growth comes from the revenue series (`lib/g31-recency.js`), not from `derived.growthYoY`.
- Growth against a tiny but undisputed quarter is unchanged: Uranium Royalty, 15.142 against 0.03 million, stands in the store at 50,373 percent.
