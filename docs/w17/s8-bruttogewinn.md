# W17 s8: gross profit calculated from the revenue and the whole cost of revenue

Status 2026-12-26: draft for the review by the other AI, corrected after a first blind review (section "Corrections"), on top of `docs/w17/s4i-schulden-ungeteilt.md`. Nothing of it is live. Many income statements print a revenue and a cost of revenue but no gross profit; until now `grossProfit` stayed empty there (`not-on-statement`).

## The rule (rule 10)

1. **A printed gross profit always wins.** Only where the statement of the newest filing prints none (`not-on-statement`) and no older filing prints one for the period (Deluxe 2023 and 2024), gross profit is the printed total revenue less the whole cost of revenue: same filing, column and unit, for years, quarters and quarters that are a difference (year less nine months).
2. **The whole cost** is the row directly behind the total revenue under a name that leaves nothing out (`whole-cost-of-revenue`), or a printed total whose rows add up to it (`printed-total-cost-of-revenue`). Rows without a printed total are never added up by us.
3. **Every row down to the total of the costs or the operating result must be overhead by name** (selling, administration, research, impairment, restructuring and the like; a closed list), and with them the statement must add up. A row nobody knows leaves the field empty.
4. It stays empty, with the reason in `costOfRevenue`, where
   - the name, the filed concept or a heading leaves something out (`cost-of-revenue-leaves-costs-out`);
   - **depreciation or amortisation is printed apart** (`depreciation-or-amortization-printed-apart`). The row may look complete: Pfizer and Bristol-Myers Squibb say only in a footnote that the cost leaves amortisation out, and the data sets carry no footnotes. Two exceptions: the total's own rows hold depreciation (Valero), or the depreciation row says that the cost of sales holds its own (Target);
   - another cost of what was sold stands beside it: fulfillment, warehousing, occupancy, royalties (`other-costs-beside-the-cost-of-revenue`), or above it;
   - the name speaks of goods or services only and the revenue is more (`cost-of-goods-or-services-only`), or the revenue holds premiums, interest or investment income (`revenue-holds-finance-income`), also where only the page divides it: ADP's and Paycom's interest on funds held for clients;
   - the revenue holds **income beside the sales** (`revenue-holds-other-income`): Walmart's membership income, Macy's other revenue, BJ's membership fees, "other revenue" of drug makers. A part whose own part of the cost is printed under the same name is covered (Cintas, Toll Brothers);
   - loans to the buyers are sold on and no page divides the revenue (`revenue-may-hold-income-from-loans`): D.R. Horton files gains on sales of loans of 142.1 million beside one printed revenue of 9,227.1 (0000882184-26-000096).
5. **One filing speaks for the whole firm.** If any column of any filing is refused for what the cost or the revenue is (named exclusion, amortisation printed apart, other costs beside or above, goods or services only, finance or other income), no figure of the firm is calculated (`another-filing:...`): Neurocrine, Aurinia (amortisation apart only in 0001628280-22-004082), Incyte ("Cost of product revenues" in 0000879169-25-000118), Ardelyx. A row nobody knows, costs without a total or costs that do not add up only say that this one statement was not understood; they count for their own column; a cost under another name, a total that is called sales elsewhere and revenue not from customers count for the firm (second review). The same holds if a filing prints a gross profit for a period that revenue less this cost does not give, also where the revenue was restated in between (Maravai, 202.8 to 202.6 million). DNOW moved its warehousing into the cost in 2026: 144 became 129 million for the second quarter of 2025.
6. **One cut of the costs.** Where a later filing prints another cost of revenue for the same period, everything that rests on the filings before it stays empty (`costs-cut-otherwise-by-a-later-filing`), so no growth rate crosses the change: Parker-Hannifin's year to 6/2022 is 11,387.3 in 0000076334-22-000034 and 10,550.3 in 0000076334-23-000042. A quarter that is a difference needs the same name of the cost and the same rows on both sides (`costs-cut-differently-in-the-two-periods`). A shift between two rows that keep their names cannot be seen there, only once a later filing repeats the period.
7. **Always marked:** `derivation: revenue-less-cost-of-revenue`, `calculated: true`, `from` (how its two figures were got), `terms` (both rows with label and filing). The mark goes on to twelve months (`calculated-year` instead of `printed-year`), margins and the source labels of `lib/official-snapshot.js`. Both roundings count, one percent limit as elsewhere. Filing, form and day are those of one filing.

## Result after the corrections (fce2e419), data day 2026-12-19, small runs only

| Candidates with a cost row and no printed gross profit | Firms |
| --- | --- |
| a. one row, the whole cost | 90 |
| b. printed total | 6 |
| c. leaves something out, or covers a part only | 153, and 112 of the 113 whose cost row names an exclusion |
| d. unclear | 13, and 1 of the 113 |
| print a gross profit in the newest year or quarter after all | 4 |

- **96 firms gain** the newest year (82), the newest quarter (92) or both (78); 46 have eight quarters, 62 five years. Over all periods 483 years and 959 quarters are filled at 98 firms (two of them only have older periods); two of the years are Deluxe's printed ones. In 538 firms compared cell by cell with cd8ae4b6 nothing that stood before changed or fell.
- **Before the corrections** (b8c11ed0) it was 127 firms, 732 years and 1,372 quarters. Of the figures dropped 262 rest on other income in the revenue (17 firms), 122 on a later cut of the costs (23), 66 and 44 on a cost that covers a part only (5 and 4), 41 on depreciation printed apart in one filing (5), 36 on a quarter whose two sides are cut differently (23), 35 on interest in the revenue (ADP, Paycom), 20 on loans sold (D.R. Horton).
- **Search on the raw rows of the firms left:** no cost of revenue that differs between the filings used, no interest or finance income on a stored page.
- **Depreciation left out:** 105 of the 113 named exclusions speak of depreciation or amortisation; 14 more firms leave it out by concept or heading only, and 51 print it apart without saying so in the row. All stay empty.
- **Footnotes:** the stored pages of the 131 firms the rule accepted in at least one of the two newest reports carry no footnote that leaves something out of the cost. The same search finds the footnotes of Pfizer, Bristol-Myers Squibb and twelve others that are refused, seven of them among the 51.

## Proof on firms that print a gross profit

- 822 firms, 15,409 filings, 51,293 columns with a printed gross profit. The rule takes a cost in 27,514 of them; **27,481 agree** (520 firms). The 33 others: Kodak and Bel Fuse carry the printed gross profit with the wrong sign in the data set (30), Autoliv's nine months are one million apart by rounding (3).
- That proves which rows are read, not that the cost is whole: a firm that leaves depreciation out prints a gross profit without it. The sharper test compares a calculated figure with the gross profit another filing prints for the same period: 43 pairs at 6 firms agree, Maravai (89.3 against 88.9 million), BitMine and, before the word warehousing was refused, DNOW do not. Point 5 drops them; for Maravai it did so only after the corrections.

## Corrections after the first blind review

Checked on 25 named firms: empty now are ADP, Paycom, Walmart, Macy's, BJ's, Incyte, Ardelyx, Aurinia, D.R. Horton, Honeywell, TG Therapeutics and Maravai (its printed ones stay); Parker-Hannifin starts with the year to 6/2022, Target with 2023 (empty since the second review), Kyndryl loses its two oldest years. Alphabet, Meta, Valero, Freeport, Cintas, Keysight and Toll Brothers keep their years.

## Corrections after the second blind review (s8h)

New refusals of the whole firm, on the same data day:

- `cost-of-revenue-under-another-name`: a row filed as the cost of revenue whose name is none. Ziff Davis prints the 55.5 million of the quarter to 9/2023 as "Cost of revenues" (0001084048-23-000087) and as "Direct costs" (0001084048-24-000079), and depreciation and amortization apart in 0001084048-26-000052.
- `revenue-total-called-sales-elsewhere`: one filing calls an amount "Total revenue", another "Net sales". Target, 107,412 million for 2023 (0000027419-24-000032 and 0000027419-26-000016). The row "Other revenue" itself is not in the data sets, so the rule rests on the two names.
- `revenue-not-from-customers`: `RevenueNotFromContractWithCustomer` or `...Other` above one percent of the revenue of the same filing and period. Western Union, 171.1 of 4,050.7 million in 2025 (0001193125-26-061340). Leidos falls too, for one year only: 118 million (1.06 percent) in 2019, since then below one percent. Alphabet's hedges (at most 0.3 percent) stay below. The one percent is our choice.
- `page-with-the-parts-of-the-revenue-not-read` now counts for the firm, also where the page is missing or its list holds an error text. `pagesNotRead` in the report and a line on stderr name firm, filing and page; the run does not turn red for it. A filing without any folder still says nothing.
- Credit card revenues, results of affiliates and gains above the total, and a total named "including membership fees", count as income beside the sales. "Sales and other operating revenues" (LyondellBasell, Universal) is taken as the name of one total.

A gross profit that an older filing prints stays (Ziff Davis 2020, 980.4 million). `terms` name the filing of the figure (381 calculated cells named another one). **Effect:** 51 of 1,468 calculated cells of the firms compared are empty now: Leidos 20, Western Union 20, Target 10, Ziff Davis 1, each firm with all of its cells. No other figure changed. The counts under "Result" are those before this step.

### Narrowings after the third review

The third reading found no wrong figure in 104 random cells, but gaps. Each change can only empty a calculated figure:

- A row beside the printed total of the cost that names costs kept out of it, by its concept or its name, counts as another cost: "Operating expenses related to wholesale business" (Delek 0001628280-26-071515, Delek Logistics 0001552797-25-000019).
- Other income inside the revenue is looked for on the segment axis too: Dutch Bros, "Franchising and other" 128.8 of 1,638.2 million in 2025 (0001866581-26-000006). A part whose own cost is printed stays covered.
- The one percent of `revenue-not-from-customers` holds as well for the gap between the total and the revenue from customers of the same filing and period: Universal 1.35 percent in the year to 3/2026 (0001628280-26-039511), Freeport 2.8 percent in 2025 (0000831259-26-000012). A total that is itself filed as revenue from customers is not compared, the other concept differs by a tax.
- A filing kept as pages only, whose list names no income statement or holds an error text, is marked like one beside a data set: `pagesNotRead` names it, the firm gets no calculated figure, the run stays red as before.
- "Hedge and other income" and "Share of results of joint ventures" count as income beside the sales; a row that names hedges alone does not.
- What speaks against the cost itself is asked first, the refusals that leave an older printed gross profit standing last. Until now the first filing decided: Applied Digital, year to 5/2023, showed 11.004 million (0001144879-23-000176) only because its newest report happens to rename the cost. It is empty again, as before the second review.

## Boards

`gpGrowth` stands in every sector formula and in the quality board (weight 0.4 to 2.6), `marginLevel` (the gross margin itself) only in `tech-hardware` (2.6) and in the quality board (2.2). Of the 96 firms 82 have a gross profit for the newest year and 80 for the two newest. Without a shadow scoring run no change of a score or rank is claimed.

## Limits and open questions

- **Comparable or not:** a cost that holds depreciation is set beside firms whose printed gross profit leaves it out. That is so among printed ones already.
- **Method question, other revenue without a cost** (Walmart's membership income 6,750 million, Macy's other revenue 857, BJ's membership fees 138.4 in a quarter): total revenue less cost of sales would count it as gross profit in full. Until the other AI has spoken it stays empty. Whether it belongs in decides about many drug makers with royalties beside their product sales too. Open in the same way and still calculated: revenue from royalties, licences, collaborations or grants whose row does not say "other" (Ultragenyx, Viridian, Rhythm, CG Oncology, Recursion, Qualcomm), where the cost is named "cost of sales" or "cost of revenue".
- **Parts of the revenue** are only on the stored pages, never in the data sets. Where such a page cannot be read, the filing gives no calculated figure (`page-with-the-parts-of-the-revenue-not-read`); all its other lines stay. A firm without a stored page whose interest or membership income stands in one printed total is not recognised.
- The rule on later cuts is strict: Target moved 77 of 82,229 million and loses its older years for it. A renamed row ("other operating income" against "other operating expense", Keysight) empties the fourth quarter although the cut is probably the same.
- 192 of the 822 firms with a printed gross profit print depreciation or amortisation apart in some column; the refusal of point 4 is strict and may be wrong for some of the 51. A page with its footnotes could clear them, the row alone cannot.
- Where the year prints a gross profit and the nine months do not, the fourth quarter stays empty.
