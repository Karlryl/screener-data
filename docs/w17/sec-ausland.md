# W17: official figures of foreign SEC filers (20-F, 40-F, 6-K)

Shadow draft. No board, export or workflow reads any of this. State of the inputs: SEC submissions of 2026-12-22, data sets up to 2026q3,
single filings since 2026-10-01 from their pages. An empty field with a reason is better than a wrong figure.

## Sources

| Source | Reader | Holds |
|---|---|---|
| SEC Financial Statement Data Sets, quarterly archives | `scripts/sec-foreign-sets.js` | every filing with structured statements up to the end of the last closed quarter |
| `FilingSummary.xml` and the pages `R<n>.htm` of one filing | `scripts/sec-foreign-fetch.js`, `lib/sec-foreign-page.js` | filings after that, and annual reports the archives lack |

Both give the same shape, so one reader (`lib/sec-foreign-statements.js`) serves both. `scripts/write-sec-foreign-view.js` writes
`outputs/sec-foreign/official-view.json` (not committed) and refuses to write when `viewErrors` of `lib/sec-foreign-view.js` finds anything.

Differences between the two sources, from 12 filings held by both (1,230 amounts on pages):

- no different amount; 4 amounts only in the archive (a third column of one 6-K), none only on the pages;
- 283 amounts with the opposite sign. The archive gives the sign of the filed fact, the page the sign of the print. In a second count over the same
  filings that looked up the archive's own mark for a turned sign, all 930 opposite cells carry it and none of the 2,053 equal cells does (this count
  matches repeated rows and all statements, so its total is larger);
- the archive rounds the last day to a month end; the page gives the exact day (`endIsMonthEnd` says which one a row has);
- the reader gives the same result for 11 of 12; the twelfth has one more, older period in the archive.

A filing that stands in both is read from the archive.

The list follows `country-official-view/v1` but has its own name, `sec-foreign-view/v1`, because it differs: many countries and currencies in one file, so no
`country` and `currency` in the head but `currency` in every row; `months`, `form`, `filed`, `url` in every row; no `start` (the sources give the length, not
the first day), no `code`, `exchange` and `sourceDate`; no `licence` (to be settled before anybody publishes the file). A cell also carries `label` and `accn`.

## Rules

1. **Statement.** The first statement with a sales row and a tax or profit row, whatever SEC calls it: for three firms it is "unclassified". Two income
   statements that give one period two revenues prove none.
2. **Currency.** The one that fills most columns. A column in US dollars for the reader's convenience is never used. Two full currencies: no figure.
3. **Period.** 3, 6, 9 or 12 months. The newest end wins, at the same end the shorter length. A row always says its length.
4. **Comparison.** The year before stands in the same filing, same currency, length, concept and printed name. Nothing is taken from another filing.
5. **Revenue** is the printed total of sales:
   - after excise duty or royalties when the net row is the gross row less what is printed between them;
   - never a total that holds other income, gains, finance income or the profit of associates;
   - never one part, and never a total beside which another sales row stands; the sum of two rows only when the gross profit proves it (`derivation`);
   - a total with another name when the sales rows directly above it add up to it.
6. **Net income** is the share of the owners of the parent. The profit of all counts only where no minorities are printed; the share of one class of owners
   never. A name that says only "loss" with a positive amount, or a turned "(income) loss", proves no sign.
7. **Operating income, gross profit**: one concept each, and a printed name that says so.
8. **Newer reports.** When a newer report cannot be read or compared, the firm has no row; the older one never stands in. A 6-K without a statement
   is news and changes nothing.
9. **Growth** has one decimal and is empty when the unit of the print can move it by a point or more.

## Counts (297 listings, 297 firms)

| | Listings |
|---|---|
| with a row | 273 |
| newest period 3 / 6 / 9 / 12 months | 50 / 34 / 2 / 187 |
| net income / operating income / gross profit present | 266 / 215 / 143 |
| period older than 200 days (rule of the US list) | 176, of them 175 whole years |
| **without a row** | **24** |

The 24: 13 `total-includes-other-income` (AER, BP, ETOR, FUTU, HBNB, KLAR, KSPI, NMR, PAGS, PAYP, SFL, SII, STNE), 3 `further-revenue-beside-the-total`
(ALVO, BLSH, XP), 2 `no-structured-report` (AIIR, PSQL), and one each: `no-total-of-the-revenue-rows` (BWLP), `revenue-printed-only-for-parts-of-the-firm`
(RERE), `gross-before-deductions` (SU), `no-revenue-row` (ABVX), `only-the-cover-is-structured` (CGAU), `newer-report-not-proven` (MAAS).

Reasons in words: `total-includes-other-income` (the filer prints no revenue without other income), `further-revenue-beside-the-total`,
`no-total-of-the-revenue-rows`, `revenue-printed-only-for-parts-of-the-firm`, `gross-before-deductions`, `no-revenue-row`,
`only-the-cover-is-structured` (the statements hang on the filing as plain documents), `no-structured-report`, `newer-report-not-proven`.

## Worth for a board

Measured with the router, data gate and axes of the scoring (`assess` and `officialSnapshot` of `scripts/sec-official-boards.js`) for the 264 firms that have
a row and a local snapshot. Data day of the age rules 2026-12-22. **The snapshots are of 2026-08-29.** Their yearly series
carry no year ends, so the scoring drops their yearly pairs (mean share 0.372); they are no measure of what the boards show today. The table therefore says
which firms reach a board and which axes stay empty, not whether official figures are better or worse than the vendor's.

| Official figures | On a board | Mean share of the axis weight | At least 80 % of the weight |
|---|---|---|---|
| (a) whole years only | 260 of 264 | 0.534 | 8 |
| (b) and the newest quarters or half-years | 264 of 264 | 0.553 | 9 |
| (b) firms with quarters (49) | 49 | 0.611 | 3 |
| (b) firms with half-years (31) | 31 | 0.638 | 1 |

- Reaching a board is not the obstacle: it needs little more than revenue. The score would rest on about half of its weight.
- What is missing: capital efficiency and dilution for all 264 (no balance sheet, no shares read), the margin trend for 260 with years only and 196 with
  interim figures, growth of gross profit for 125 to 128, acceleration for 49 to 55 (fewer than three years).
- Age: the scoring lets a yearly pair count for 550 days and a quarter or half-year for 365 (`lib/annual-pairs.js`); no row is older. The 200 days
  of the US list would drop 176 of the 273 rows. A foreign list needs its own age rule by length of period.
- A half-year counts only when both periods are stored as `6M` (`lib/g31-recency.js`); without that mark it would pass as a quarter. Nine months have no place
  in the scoring; for those 2 firms the whole year was used.

## Known limits

- Only income statements. Balance sheet, cash flow and number of shares are in both sources but are not read yet.
- Most firms have only whole years here. Whether they published a newer interim report as a plain document was not examined.
- Figures stay in the currency of the report. Growth of filers in hyperinflation (Argentina) is restated to the price level of the year end: real, not nominal.
- Years of 53 weeks and changes in the group are not adjusted.
- Operating income and gross profit follow the filer's own definition.
- A continuing-only revenue beside a discontinued part is taken as printed; the net income is the whole one.
- Names decide in rules 5 to 7, in English. A new wording gives an empty field or, at worst, a wrong pick that no arithmetic catches.

## Unproven

- The heads of the income statements of 40 random firms and of all unusual rows were read by the builder only; no second reader has checked them.
- Pages against archive: 12 filings, chosen for variety, not at random.
- The tests for two full currencies, two figures in one cell, a row that changes its name and two income statements use altered filings: no real case was
  found in the archives of 2026q2 and 2026q3.
- No figure was compared with the vendor's or with the printed annual report itself.
