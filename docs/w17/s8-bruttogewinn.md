# W17 s8: gross profit calculated from the revenue and the whole cost of revenue

Status 2026-12-26: draft for the review by the other AI, on top of `docs/w17/s4i-schulden-ungeteilt.md`. Nothing of it is live. Many income statements print a revenue and a cost of revenue but no gross profit; until now `grossProfit` stayed empty there (`not-on-statement`).

## The rule (rule 10)

1. **A printed gross profit always wins.** Only where the statement of the newest filing prints none (`not-on-statement`), gross profit is the printed total revenue less the whole cost of revenue: same filing, column and unit, for years, quarters and quarters that are a difference (year less nine months).
2. **The whole cost** is the row directly behind the total revenue under a name that leaves nothing out (`whole-cost-of-revenue`), or a printed total whose rows add up to it (`printed-total-cost-of-revenue`). Rows without a printed total are never added up by us.
3. **Every row down to the total of the costs or the operating result must be overhead by name** (selling, administration, research, impairment, restructuring and the like; a closed list), and with them the statement must add up. A row nobody knows leaves the field empty.
4. It stays empty, with the reason in `costOfRevenue`, where
   - the name, the filed concept or a heading leaves something out (`cost-of-revenue-leaves-costs-out`);
   - **depreciation or amortisation is printed apart** (`depreciation-or-amortization-printed-apart`). The row may look complete: Pfizer and Bristol-Myers Squibb say only in a footnote that the cost leaves amortisation out, and the data sets carry no footnotes. Two exceptions: the total's own rows hold depreciation (Valero), or the depreciation row says that the cost of sales holds its own (Target);
   - another cost of what was sold stands beside it: fulfillment, warehousing, occupancy, royalties (`other-costs-beside-the-cost-of-revenue`), or above it;
   - the name speaks of goods or services only and the revenue is more (`cost-of-goods-or-services-only`), or the revenue holds premiums, interest or investment income.
5. **One filing speaks for the whole firm.** If any filing names an exclusion (Neurocrine's quarterly reports), or prints a gross profit for a period that revenue less this cost does not give, no figure of the firm is calculated. DNOW moved its warehousing into the cost in 2026: 144 became 129 million for the second quarter of 2025.
6. **Always marked:** `derivation: revenue-less-cost-of-revenue`, `calculated: true`, `from` (how its two figures were got), `terms` (both rows with label and filing). The mark goes on to twelve months (`calculated-year` instead of `printed-year`), margins and the source labels of `lib/official-snapshot.js`. Both roundings count, one percent limit as elsewhere.

## Result, data day 2026-12-19, small runs only

| Candidates with a cost row and no printed gross profit | Firms |
| --- | --- |
| a. one row, the whole cost | 118 |
| b. printed total | 9 |
| c. leaves something out, or covers a part only | 71, and 112 of the 113 whose cost row names an exclusion |
| d. unclear | 64, and 1 of the 113 |
| print a gross profit in the newest year or quarter after all | 4 |

- **127 firms gain** the newest year (115), the newest quarter (124) or both (112); 78 have eight quarters, 95 five years. Over all periods 732 years and 1,372 quarters are filled. In 538 firms compared cell by cell nothing that stood before changed or fell.
- **Depreciation left out:** 105 of the 113 named exclusions speak of depreciation or amortisation; 14 more firms leave it out by concept or heading only, and 51 print it apart without saying so in the row. All stay empty.
- **Footnotes:** the stored pages of the 131 firms the rule accepted in at least one of the two newest reports carry no footnote that leaves something out of the cost. The same search finds the footnotes of Pfizer, Bristol-Myers Squibb and twelve others that are refused, seven of them among the 51.

## Proof on firms that print a gross profit

- 822 firms, 15,409 filings, 51,293 columns with a printed gross profit. The rule takes a cost in 27,581 of them; **27,548 agree** (521 firms). The 33 others: Kodak and Bel Fuse carry the printed gross profit with the wrong sign in the data set (30), Autoliv's nine months are one million apart by rounding (3).
- That proves which rows are read, not that the cost is whole: a firm that leaves depreciation out prints a gross profit without it. The sharper test compares a calculated figure with the gross profit another filing prints for the same period: 43 pairs at 6 firms agree, Maravai (89.3 against 88.9 million), BitMine and, before the word warehousing was refused, DNOW do not. Point 5 drops them.

## Boards

`gpGrowth` stands in every sector formula and in the quality board (weight 0.4 to 2.6), `marginLevel` (the gross margin itself) only in `tech-hardware` (2.6) and in the quality board (2.2). Of the 127 firms 115 would get a margin level and 110 a growth. Without a shadow scoring run no change of a score or rank is claimed.

## Limits and open questions

- **Comparable or not:** a cost that holds depreciation is set beside firms whose printed gross profit leaves it out. That is so among printed ones already.
- **Other revenue without a cost** (Walmart's membership income, Macy's card revenue) stays in: total revenue less cost of sales. Both firms name a margin on net sales in their text.
- 192 of the 822 firms with a printed gross profit print depreciation or amortisation apart in some column; the refusal of point 4 is strict and may be wrong for some of the 51. A page with its footnotes could clear them, the row alone cannot.
- Where the year prints a gross profit and the nine months do not, the fourth quarter stays empty.
