# W17 s4i: total debt of a balance sheet without a current part

Status 2026-12-25: draft for the review by the other AI, on top of `docs/w17/s4h-gesamtschulden.md`. Nothing of it is live. Landlords, lenders, builders and funds print no current part on their balance sheet. Until now `annual.annualBalance[].totalDebt` of an official record stayed empty for them (`balance-sheet-without-a-current-part`).

## The rule

1. The total is every loan row of the liabilities, whatever its term. A printed total takes the place of its rows, as before. Which row is a loan is decided by the rules of #244 and #253.
2. **Deposits of customers, payables to clients and leases in rows of their own are no loans.** They are neither counted nor do they empty the total.
3. **One row that may be borrowed money and is not counted empties the total**, with its reason:
   - `other-financing-on-statement`: repurchase agreements, lent securities, buildings sold and rented back;
   - `debt-of-consolidated-funds`: loans of funds or trusts that the firm only consolidates, in a row of their own (Carlyle, Freddie Mac);
   - `debt-row-not-understood`: federal funds, loans a mortgage bank may have to take back (Rocket), payables to note holders (Upstart), financial payables to a former parent (CNH);
   - `printed-only-for-parts-of-the-firm`: a loan-like liability in the columns of one part only (Apollo's insurer).
4. **The liabilities must add up.** The rows must reach the printed total of the liabilities. If they do not, a liability is missing (`liability-missing-on-statement`): at Franklin Resources 16 billion of its funds are on the sheet but not among the rows read. The one exception is a page that prints a liability for a part of the firm only; its name is then checked under point 3, its amount is not.
5. **A filing can print single rows of an older day only.** UGI's report for 2024 gives short-term borrowings of 368 million for 2022 and no total. A first version took that as the whole debt; the notes say 6,632 million. Without a total of the liabilities, or with an unfilled total of the current ones, the day stays empty (`balance-sheet-not-complete-for-this-day`).
6. The record refuses a total below its own long-term loans, or beside parts from another filing.

## Result, data day 2026-12-19, newest fiscal year of the 1,409 admitted firms with a balance sheet

| | Before (s4h) | Now |
| --- | --- | --- |
| total filled | 765 | 872 |
| `balance-sheet-without-a-current-part` | 117 | 0 |
| `other-financing-on-statement` | 32 | 36 |
| `debt-of-consolidated-funds` | 0 | 2 |
| `liability-missing-on-statement` | 0 | 2 |
| `debt-row-not-understood` | 3 | 4 |
| `debt-together-with-other-payables` | 4 | 5 |
| `printed-only-for-parts-of-the-firm` | 23 | 24 |
| `no-debt-on-statement` | 180 | 179 |

- **Nothing else in the store changed.** Without the total the records of all 2,168 firms equal those of `statements-regeln-n2`, and no total that stood before moved.
- **Read by the builder:** the newest annual balance sheets of all 182 listed firms of this kind, admitted or not, each row beside the total. 153 give a total, 29 stay empty.
- **Against the notes:** for 81 of the 107 new firms companyfacts holds a total for the same day. 63 agree within one percent, 8 are up to two percent higher there, 10 are lower. The lower ones name one kind of loan only (Realty Income: notes without credit lines), the higher ones do not deduct loan costs.
- **All days, all firms:** 1,693 balance days are newly filled, 1,521 of them can be compared. In 10 the notes are more than five percent higher. Two are a slip of the firm by a factor of 1,000 (SmartStop Self Storage), Healthcare Realty and FTAI carry debt of a merged or discontinued business; the other six were not explained one by one.
- **Boards** (`lauf-n0` against `lauf-q0`): 1,369 firms scored in both, no score moved. **Poison run** (`gift-q`): twelve kinds of falsified vendor figures changed 0 records.
- 25 deliberate breaks, none stays unnoticed.

## Limits and open questions

- **Loans inside another row stay unseen**, as on divided sheets: liabilities held for sale (Sun Communities, 427 million), other liabilities.
- **Mortgage repurchase facilities** of a builder count as loans, because the sheet names them mortgage facilities (Century Communities, 289 million); a row called repurchase agreement empties the total. The other AI recommended on 2026-12-24 (95 %) to count both.
- **Loans of securitizations** count when the sheet prints them as the firm's own debt (Travel + Leisure 2,124 million, Hilton Grand Vacations 2,716 million). They empty the total only in a row that names a consolidated fund, trust or entity as the borrower.
- **Finance leases** can be inside a row by its filed concept while the name says borrowings only (Deere, Park Hotels), as in s4h.
- **Use of the figure.** `scripts/write-bewertung-export.js` divides net debt by operating cash flow. For banks and lenders, whose loans fund their own lending, that ratio says little. Whether it should stay hidden there is a question of display, not decided here.
