# Refuted figures: the table, the report and the days to look

`configs/refuted-figures.json` is the only place that empties a figure because its trailing revenue is wrong (28.12.2026). An automatic rule was built first and refused in review: an amended annual report, a missing balance-sheet tag and a second small sale each misled it. So a person checks, the table empties, and the detection only reports.

## The error
Trailing revenue = last fiscal year + months of this year - same months of last year. A business sold after the annual report is still in the fiscal year, but the newest report prints last year's months without it. The sum then belongs to no company. The same happens when a firm changes how it reports revenue (BILL).

## How a row works (`lib/refuted-figures.js`, called by `scripts/fcf-ttm-overlay.js apply`)
- It acts on its `listings` only, never on a firm with the same revenue (Marriott and Resideo both have 7,581.0 m USD).
- It acts only while the period end agrees within 20 days and the revenue within 0.5 %. A new report or a repaired sum ends it; nobody has to remove it.
- `fits`: for the same period a margin on a revenue that does not belong to the reported cash flow stays empty too.
- `yearLeg` (BILL only): the fiscal year to 30.06.2026 is the first summand until August 2027, so the sums to 31.12.2026 and 31.03.2027 are mixed again. Only the SEC sum less `offset`, or a SEC sum on a newly printed year, passes.
- The emptied field has the form of a hand-table hold with one German sentence; every reader treats it as missing.

## Days to look
First on **Monday 01.02.2027**, then every Monday until **01.03.2027** (most annual reports for 2026 appear in these weeks, and most rows end with them). Once more on Monday 23.08.2027 for BILL.

    node scripts/refuted-figures-report.js

It reads the committed stores, changes nothing and is no gate. The daily run prints one warning line with the unchecked firms.

**A firm under "Not checked yet":** open the newest 10-Q, note on discontinued operations, and the last 10-K.
1. The firm still owns the business at the period end, or the fiscal year already leaves it out: add an entry to `looked` with period and one sentence.
2. The sum mixes both: add a row. `parts` are the four filed amounts and the sold business's revenue in the current months, `right` the revenue on one basis with its distance of more than 2 %, `sources` the report, page, link and quote. The loader refuses a row whose amounts do not give the refuted sum. FCF margin belongs into `fields` only when the right margin is worked out and lies more than 2 % away. Then the usual review.
3. The right revenue cannot be worked out: `looked`, with that sentence.

**A row that ended:** nothing to do. The row stays as a record.
**"new report, old sum still in …":** nothing to do, the old sum stays empty until the listing is pulled again.
**"no newer report, look why":** the firm has left the exchange or stopped reporting (Arcosa, last trade 22.10.2026).
**"the new sum mixes two bases again":** a new row for the new period.
