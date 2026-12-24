# W17 s4h: total debt of a balance sheet

Status 2026-12-24: draft for the review by the other AI. Nothing of it is live. The field `annual.annualBalance[].totalDebt` of an official record was always empty (`definition-not-decided`). Two exports read it: net debt against operating cash flow (`scripts/write-bewertung-export.js`) and two checks of the enterprise value (`scripts/write-filter-universe.js`). No score reads it.

## The rule

1. The total is the long-term debt plus the debt due within a year, as `docs/source-priority.md` already defines it. Both must be printed on the same balance sheet; a printed nothing counts as nothing.
2. **A part that is not printed is not known to be nothing.** Northrop Grumman prints 15,162 million of long-term debt and names another 534 million due within a year only in its notes. Such a firm stays empty. The export stamps a figure as checked, so half a total would be shown as a whole one.
3. A part that is empty for another reason gives the total that reason.
4. Beside money received that some count as debt and others do not, no total stands: buildings sold and rented back (Caesars, 13,096 million), repurchase agreements, royalties or revenue sold in advance (Rhythm, Cytokinetics).
5. The record refuses a total whose parts come from another filing or do not add up to it. Cut the other way, by the kind of loan, the parts must give the same total.

The rules by which a row is a loan, and of which term, are those of #244 and #253; nothing of them changed.

## Result, data day 2026-12-19, newest fiscal year of the 1,409 admitted firms with a balance sheet

| Outcome | Firms |
| --- | --- |
| total filled | 765 |
| `only-long-term-debt-on-statement` | 215 |
| `no-debt-on-statement` | 180 |
| `balance-sheet-without-a-current-part` (landlords, banks) | 117 |
| `debt-together-with-leases` | 48 |
| `other-financing-on-statement` | 32 |
| `printed-only-for-parts-of-the-firm` | 23 |
| `only-current-debt-on-statement` | 20 |
| other reasons | 9 |

- **Nothing else in the store changed.** Without the new line the records of all 2,168 firms equal those of `statements-regeln-m`.
- **Against the notes:** for 693 of the 765 firms companyfacts holds a total of the debt for the same day from the notes. 597 agree within one percent, 40 are higher there and 56 lower. The higher ones differ by up to about five percent, mostly the discount and the loan costs that the balance sheet deducts. The lower ones are notes that name only the long-term loans, or only one kind.
- **Read by the builder:** 41 balance sheets, chosen for odd rows and for a distance from the notes. In all 41 the total is the sum of the printed loans.
- **Five totals are zero**, each printed so: Vertex, Fabrinet, Alkermes, Chewy, Uranium Royalty.
- Every one of the 32 rows behind `other-financing-on-statement` was read; each is such a financing.
- **Boards** (`lauf-m0` against `lauf-n0`): 1,369 firms scored in both, no score and no group moved. The records differ in nothing but this field.
- **Poison run** (`gift-n`): twelve kinds of falsified vendor figures changed 0 records.
- 22 deliberate breaks, none stays unnoticed.

## Limits and open questions

- **Finance leases.** For 170 of the 765 firms the filed concept of a debt row says that finance leases may be in it, while the printed name says only "long-term debt" (Coca-Cola, Boeing). At Landstar the whole amount is finance leases. A row whose printed name mentions leases empties the total. Leases printed in a row of their own are never in the total. Whether leases belong to the debt is question 6 in `docs/w17/s4-sec.md`.
- **A proposal, not built:** count buildings sold and rented back and repurchase agreements as financial debt, and royalties sold in advance where they repay money received. The other AI recommended this on 2026-12-24 (95 %) without outside research. Only 13 of the 32 firms print both parts of their other debt, so it would fill at most these.
- **The 215 firms with long-term debt only.** For 91 of 207 an earlier count found the same amount in the notes for the total, so nothing is due there. A rule that takes this as proof could fill them; it needs its own review.
- **Landlords and banks** print no current part. All loan rows of the sheet would be the total; the reader would have to give them together, which it does not do yet.
- Core Scientific 2024 is empty although both parts are right: two filings of the same day carry them.
- Vehicle programs count at Avis Budget, because the sheet prints them as debt.
