# W17 step 8: growth when filings give the quarter a year before in two versions

Shadow only. The store of official statements leaves a quarter empty when two filings give its fiscal year differently (`restatement-conflict:…`). The newest quarter then had revenue but no growth. A newest report prints its own quarter and the quarter a year before in one table and one row, and one filing never mixes two versions: its two columns are one basis.

## Rule (`ownComparison` in `lib/sec-official-statements.js`)

The growth of the newest quarter comes from the newest report alone when all of this holds:

1. The newest report itself prints the newest quarter as three months. A fourth quarter calculated from a 10-K has no column of its own.
2. The series leaves the quarter a year before empty with a `restatement-conflict:` reason, no other one.
3. No other 10-Q, 10-K or amendment was received on that day or later, as known on the data day. Without the list of filings there is no comparison.
4. The reader, run over that filing alone, gives the same newest quarter (period, value, row name) and beside it the quarter a year before as printed three months of the same row: one label and one concept (two rows may both be called "Sales").
5. The printed rounding is at most one percent of the quarter a year before (the limit of derived quarters). Zero, negative and tiny amounts give no rate. The path without a conflict has no such limit; it refused none of the 54.

**What is written.** `comparison { start, end, revenue }` on the record, absent elsewhere, as in the quarter series of step 2h; a producer (SIC 1311) also gets `comparison.revenueBeforeHedging`. `derived.growthYoY` has the new derivation `against-own-comparison`, one filing number and both columns in `parts`.

**What stays.** The quarter itself stays empty in `quarters`, so twelve months, margins, acceleration, year growth and the change of diluted shares do not see it. The loader `lib/official-snapshot.js` calculates the growth again from `quarters[0]` and `comparison` and refuses anything else (`refused:not-two-columns-of-the-newest-report`).

## How the boards read it

The boards take growth from the revenue series (`lib/g31-recency.js`), not from `derived.growthYoY`. The loader therefore hands the pair on:

- `growthComparison { value, end, currentEnd, accn, basis }` in the record, only where the loader accepted the growth itself. Producers (SIC 1311) also get `beforeHedging`, null when it is not proven; growth then reads that figure or none (`lib/growth-revenue.js`).
- `quarterCandidate(s, 'revenueQ', 0)` uses it when the newest quarter is there, ends on `currentEnd` and has no year-ago value in the series. Older quarters, gross profit, acceleration, four quarters and years never see it.
- The export evidence (`lib/export-provenance.js`) names `growthComparison.value` as the second operand and both operands as columns of that SEC filing (`accn`); for producers both operands are the figures before hedging.
- What follows from this growth moves with it: the growth part of the sum of growth and margin and the growth components of the bonus. The check against a tiny base quarter of the Rule of 40 lists (`basisQuartal`) measures the comparison quarter as the base it is. The sales comparison page reads the series and leaves these firms out.
- `printedComparison` of `lib/official-record.js` stops the run when the field stands in a record without the stamp or without its mark.

**Years of one length.** Greif's fiscal year to 2025-09-30 has eleven months, yet its end lies 365 days before the next one, so the boards compared 4,376.8 with 3,933.1 million (11.3 percent). The marks of official annual series now carry `days`, and an annual pair of an official record counts only when the two lengths differ by at most ten days. Seven days, the limit of the store (`durations-differ`), would refuse KBR (371 against 363 days: a 53rd week and a moved closing day); Greif lacks about thirty. The rule sits in the annual gate (`lib/annual-pairs.js`), so gross profit growth, the acceleration over years and the capital efficiency (its deduction for assets growing faster than revenue) go too. Records of today are judged as before. Official records written before this step carry no `days`; the first annual series read from one stops the run ("write the records again").

## Result, data day 2026-12-19

- 54 firms gain a growth: 34 of the 50 admitted firms without one, 2 of a counter-group of 200 (Teleflex, Occidental, both with the same conflict), 18 others outside both lists. In all 54 both figures stand in the three-month columns of the newest report.
- In 270 firms read, nothing else in the store changed. In the record of the loader the metric, `growthComparison` and the `days` marks are new.
- Control: read alone, the newest report gives the same year before as the series in 186 of 201 undisputed firms. QXO differs by rounding (2,728.3 and 2,728 million). 14 have no comparison: 11 newest quarters are calculated from a 10-K, AAON filed two corrections on the same day, Arcus (9 against 26 million, printed in millions) and Uranium Royalty fail the rounding limit.

## Limits

- **A comparison is on the basis of the newest report.** The year growth shown before was often on the older one (Hecla 53.0 percent for 2025 against 24.9 percent for the newest quarter).
- Growth against a tiny but undisputed quarter is unchanged: Uranium Royalty, 15.142 against 0.03 million, stands in the store at 50,373 percent.
