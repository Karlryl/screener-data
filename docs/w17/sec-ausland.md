# W17: official figures of foreign SEC filers (20-F, 40-F, 6-K)

Shadow draft. No board, export or workflow reads any of this. State of the inputs: SEC submissions of 2026-12-22, data sets up to 2026q3, single filings since 2026-10-01 from their pages. An
empty field with a reason is better than a wrong figure.
## Sources
| Source | Reader | Holds |
|---|---|---|
| SEC Financial Statement Data Sets, quarterly archives | `scripts/sec-foreign-sets.js` | every filing with structured statements up to the end of the last closed quarter |
| `FilingSummary.xml` and the pages `R<n>.htm` of one filing | `scripts/sec-foreign-fetch.js`, `lib/sec-foreign-page.js` | filings after that, and annual reports the archives lack |

Both give the same shape, so one reader (`lib/sec-foreign-statements.js`) serves both. `scripts/write-sec-foreign-view.js` writes `outputs/sec-foreign/official-view.json` (not committed) and
refuses to write when `viewErrors` of `lib/sec-foreign-view.js` finds anything, when a set of the last five closed quarters is missing, or when a listing comes without the firm's filings in
SEC's index.

`viewErrors` rebuilds the list with the same reader and looks up every amount, its currency, period, name and concept in the filing. It catches a changed or incomplete list and a figure on
the wrong line. **It cannot see that the reader itself chose the wrong row**: the errors of the first review (below) passed it.

Differences between the two sources, from 12 filings held by both (1,230 amounts on pages):
- no different amount; 4 amounts only in the archive (a third column of one 6-K), none only on the pages;
- 283 amounts with the opposite sign: the archive gives the sign of the filed fact, the page the sign of the print. A wider count over all statements of the 12 filings by a second reader:
  3,277 equal, 970 opposite, none different. Every opposite cell the builder looked up carries the archive's mark for a turned sign, no equal one does; the builder counted repeated rows once
  and so found fewer cells;
- the archive rounds the last day to a month end; the page gives the exact day (`endIsMonthEnd` says which one a row has);
- the reader gives the same result for 11 of 12; the twelfth has one more, older period in the archive. A filing that stands in both is read from the archive.

The list follows `country-official-view/v1` but has its own name, `sec-foreign-view/v1`, because it differs: many countries and currencies in one file, so no `country` and `currency` in the
head but `currency` in every row; `months`, `form`, `filed`, `url` in every row; no `start` (the sources give the length, not the first day), no `code`, `exchange` and `sourceDate`; no
`licence` (to be settled before anybody publishes the file). A cell also carries `label`, `concept` and `accn`, in a few cases `derivation` or `note`. `label` is the name in the structured
data; the printed page can word it otherwise or print no name (Silvercorp's operating income is a subtotal without a name; the rows above it add up to it).
## Rules
1. **Statement.** The first statement with a sales row and a tax or profit row, whatever SEC calls it: for two firms it is "unclassified". Two income statements that give one period two
   revenues prove none.
2. **Currency.** The one that fills most columns. A column in US dollars for the reader's convenience is never used. Two full currencies: no figure.
3. **Period.** 3, 6, 9 or 12 months. The newest end wins, at the same end the shorter length. A row always says its length.
4. **Comparison.** The year before stands in the same filing, same currency, length, concept and printed name. Nothing is taken from another filing.
5. **Revenue** is the printed total of sales:
   - after excise duty, other taxes on sales, discounts, royalties or commissions when a net row is printed and is the gross row less what stands between (Diageo, TotalEnergies, Safe
     Bulkers). Where the rows between are costs, the gross row stays the revenue: Stantec's "net revenue" is after work passed on to subconsultants. Where their kind is not known, the field
     is empty;
   - never a total that holds other income, gains, finance income or the profit of associates;
   - never one part, and never a total beside which further sales stand (a net row as above is none); the sum of two rows only when the gross profit proves it (`derivation`);
   - a total with another name when the sales rows directly above it add up to it.
6. **Net income** is the share of the owners of the parent. The profit of all counts only where no statement of the filing but the cash flows prints minorities (Cameco shows them below the
   comprehensive income, Cenovus, Frontline, NICE and Taseko in the balance sheet: empty); the share of one class of owners never. A name that says only "loss" with a positive amount, or a
   turned "(income) loss", proves no sign.
7. **Operating income, gross profit**: one concept each, and a name that says so. A row tagged as operating income is refused when a later row is the gross profit (or the revenue) plus this
   row: then it is only the sum of the items between (Copel). A gross profit whose cost row has no amount is empty (Hafnia).
8. **Newer reports.** A row is the newest *structured* report, not always the newest report. No row, with a reason, when a newer structured report cannot be read or compared, was not loaded,
   has a statement page that cannot be read, or is a 10-Q or 10-K (JBS). Plain 6-K are not read: `laterReport` names the latest one whose dates look like an interim report (a later quarter
   end, filed at least ten days after it), `laterFilingsNotRead` counts all later filings without a statement here. Many filers give the day of filing instead of the quarter end, so an empty
   `laterReport` proves nothing.
9. **Growth** has one decimal and is empty when the unit of the print can move it by a point or more.
## Counts (297 listings, 297 firms)
| | Listings |
|---|---|
| with a row | 272 |
| newest structured period 3 / 6 / 9 / 12 months | 49 / 34 / 2 / 187 |
| net income / operating income / gross profit present | 260 / 213 / 141 |
| period older than 200 days (rule of the US list) | 175, all of them whole years |
| a later plain 6-K looks like an interim report (`laterReport`) | 109, of them 86 with a whole year |
| any later filing without a statement here (`laterFilingsNotRead`) | 267 |
| **without a row** | **25** |

The 25: 13 `total-includes-other-income` (AER, BP, ETOR, FUTU, HBNB, KLAR, KSPI, NMR, PAGS, PAYP, SFL, SII, STNE), 3 `further-revenue-beside-the-total` (ALVO, BLSH, XP), 2
`no-structured-report` (AIIR, PSQL), and one each: `no-total-of-the-revenue-rows` (BWLP), `revenue-printed-only-for-parts-of-the-firm` (RERE), `gross-before-deductions` (SU),
`no-revenue-row` (ABVX), `only-the-cover-is-structured` (CGAU), `newer-report-not-proven` (MAAS), `newer-report-on-a-us-form` (JBS). Also possible: `newer-structured-filing-not-loaded`,
`net-revenue-below-for-an-unknown-reason`. `only-the-cover-is-structured`: the statements hang on the filing as plain documents.
## Blind sample
Two readers who did not see the list read 42 firms of it from the original documents. Equal: currency 42, revenue 41, year before 41, net income 40, operating income 30 of 31, gross profit
21 of 21. What differed:
- Safe Bulkers: revenue before commissions. Fixed (rule 5).
- Yalla: the profit of all stood as the owners' profit, because the filer tags the total with the concept of the owners. Fixed (rule 6).
- CMBT: 733,213,807 in the structured data, 733,214 thousand in print. Rounding, no error.
- Silvercorp: operating income printed without a name (see above). Kept.

A separate review of the code found Copel's operating income (a subtotal of -616 million) and the silent old row of JBS; both are fixed. Then all 272 rows were searched for the same three
kinds of error with wider patterns than the reader's own:
- profit of all as the owners' profit: five more cells emptied (Cameco, Cenovus, Frontline, NICE, Taseko). The other 260: 146 where total less minorities gives the figure, 96 where no
  statement but the cash flows prints minorities (DRDGOLD and South Bow have a payment tagged so there, but none in the balance sheet), 18 whose name says that it is the owners' share;
- subtotal as a result: no further operating income; Hafnia's gross profit emptied. A script followed each of the 213 operating incomes from the rows above or to the profit below, 205 in
  both directions, some only when rows are left out as subtotals: support, no proof;
- gross row above a net row: none besides Safe Bulkers.
## Worth for a board
Measured with the router, data gate and axes of the scoring (`assess` and `officialSnapshot` of `scripts/sec-official-boards.js`) for the 263 firms that have a row and a local snapshot. Data
day of the age rules 2026-12-22. **The snapshots are of 2026-08-29.** Their yearly series carry no year ends, so the scoring drops their yearly pairs (mean share 0.371); they are no measure
of what the boards show today. The table therefore says which firms reach a board and which axes stay empty, not whether official figures are better or worse than the vendor's.

| Official figures | On a board | Mean share of the axis weight | At least 80 % of the weight |
|---|---|---|---|
| (a) whole years only | 259 of 263 | 0.534 | 8 |
| (b) and the newest quarters or half-years | 263 of 263 | 0.552 | 9 |
| (b) firms with quarters (48) | 48 | 0.611 | 3 |
| (b) firms with half-years (31) | 31 | 0.638 | 1 |

- Reaching a board is not the obstacle: it needs little more than revenue. The score would rest on about half of its weight.
- What is missing: capital efficiency and dilution for all 263 (no balance sheet, no shares read), the margin trend for 259 with years only and 196 with interim figures, growth of gross
  profit for 125 to 128, acceleration for 49 to 55 (fewer than three years).
- Age: the scoring lets a yearly pair count for 550 days and a quarter or half-year for 365 (`lib/annual-pairs.js`); no row is older. The 200 days of the US list would drop 175 of the 272
  rows. A foreign list needs its own age rule by length of period.
- A half-year counts only when both periods are stored as `6M` (`lib/g31-recency.js`); without that mark it would pass as a quarter. Nine months have no place in the scoring; for those 2
  firms the whole year was used.
## Known limits
- Only income statements. Balance sheet, cash flow and number of shares are in both sources but are not read yet.
- Most firms have only whole years here. By their dates, plain 6-K of at least 86 of them are interim reports (`laterReport`); their content was not read.
- Excise tax that a filer prints among its costs is not taken off: RLX's revenue is before it (`note`), Diageo's and TotalEnergies' after it.
- For Cameco the owners' share stands on another statement; it is not taken from there.
- The archive rounds lengths to quarters, so twelve months can be a little more or less.
- Figures stay in the currency of the report. Growth of filers in hyperinflation (Argentina) is restated to the price level of the year end: real, not nominal.
- Years of 53 weeks and changes in the group are not adjusted.
- Operating income and gross profit follow the filer's own definition.
- A continuing-only revenue beside a discontinued part is taken as printed; the net income is the whole one.
- Names decide in rules 5 to 7, in English. A new wording gives an empty field or, at worst, a wrong pick that no arithmetic catches.
## Unproven
- Of the 272 rows, 42 were compared with the original document. The others were read twice, by the builder in part and by one reviewer in full, from the structured data only.
- Each of 124 single changes to reader, loader, list and writer (39 of them the reviewer's) turns a test red. That proves these changes, not every rule and no combination.
- Pages against archive: 12 filings, chosen for variety, not at random.
- The tests for two full currencies, two figures in one cell, a row that changes its name and two income statements use altered filings: no real case was found in the archives of 2026q2 and
  2026q3.
