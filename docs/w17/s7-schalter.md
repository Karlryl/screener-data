# W17 step s7: the switch "official company figures only"

DRAFT of 2026-12-25. Off (`W17_SWITCH: '0'` in `.github/workflows/daily-pull.yml`), read by no second AI yet. Off means that nothing changes.

## What it does
The owner wants company figures from official sources only. Prices, price targets and estimates stay with today's source. Raw data, daily states and history stay stored; nothing is deleted.

1. **Entrance.** The step "Official figures only" builds the records of `scripts/official-snapshot-shadow.js` from the frozen official store and today's snapshots, writes the admitted ones into an empty folder (`scripts/official-corpus.js`) and puts it in the place of `snapshots/`. The vendor's snapshots move to `RUNNER_TEMP`. No vendor company figure is left in the folder. A store of an earlier day (at most 5 days) keeps its share counts; the market value follows the price of the run day (`toPriceOfDay`). A price that moved by more than the factor 1.4 since then may be a split: the market value is then empty. Quarterly series are cut to the newest five quarters, see "Five quarters".
2. **Door.** With `W17_OFFICIAL_ONLY=1`, `prepareSnapshot()` throws on a record the official loader did not build, and the side stores that hold or repair vendor figures (hand tables, agency series, open vendor items) read as empty (`lib/official-only.js`). Two tables stay, because they were checked against the filings and not against the vendor: holds on the statements of eight listings that carry the figures of another firm (`foreignFigures`, `withdrawnFigures` in `configs/financial-known-cases.json`), and the takeover hints of `configs/g31-hinweise.json`, each bound to one pair of period ends. The holds act in `prepareSnapshot()`, so the firm gets no score, no board row and no valuation row, as with the switch off; when the figures of a held firm change, the run says so with a warning, as with the switch off.
3. **Ratios with a price** (`lib/official-ratios.js`). P/S = market value / revenue of twelve months. P/E = price / printed diluted earnings per share of twelve months; per share, because the printed figure already leaves out preferred dividends and the part of other owners. EV/sales = (market value + printed debt - cash + the part of other owners + preferred shares) / revenue; leases are not counted as debt, other claims stand at book value. Dividend yield = regular dividends of twelve months per share / price. An unproven ratio is empty with a sentence; where no dividend was found the sentence says that it is open whether the firm pays one. Claims of other owners and redeemable shares come from the balance sheet; where assets do not add up with them, or an uncounted claim is more than 1 % of the enterprise value, EV/sales stays empty with a sentence. A price that fell by exactly a 5-for-4 or 4-for-3 split since the store day withholds the market value until the next store, with a sentence of its own; an honest fall of a fifth or a quarter in those days is withheld with it (127 one-day falls in 253 days on 1,423 listings). A loss over the twelve months is shown as a loss (`peSt: "verlust"`) with its period end, but only when the firm itself made a net loss: a loss per share can stand beside a positive net income of the firm (`NetIncomeLoss`, read from the filings that print the earnings per share, because proxy statements repeat it in wrong units). Then P/E is empty with a sentence: either deductions such as preferred stock or other owners leave a loss per share (LYV, APG), or the four quarters per share add up to a loss while the net income does not (LIND). The net income that includes the part of other owners (`ProfitLoss`) decides only where a firm does not print the other; where those filings hold neither, the income behind the earnings per share decides (AOSL, MDGL). The income behind the earnings per share is never added up from two concepts; if the filings give no single one and the firm shows no net loss, P/E is empty because the figures do not fit together (BAND). Earnings per share of exactly zero are no loss. A firm with a share class that is not listed has a market value and no EV/sales; the sentence says so.
4. **Barrier.** `scripts/official-export-check.js` reads the finished export before the deploy. It refuses an unknown file, a listing without an official record, a figure that differs from the record (market value, growth, three-year growth, free cash flow margin, gross margin, P/S, P/E and the figures of `bewertung.json`), a field without an official source, a scored row without its mark, a file with scored rows without the day of its figures and a text that names the vendor (the reasons why a listing left the exchange may: they are about the listing, and one of them would otherwise stop every publication). It also reads `outputs/hypergrowth/`, because its files are published too. Red means no deploy: yesterday's boards stay. It is a positive list: a number inside a row may stand only in a field of `ROW_NUMBERS`, so a new figure stops the deploy until somebody has said where it comes from. The value beside the score (growth of gross profit, or its stand-in), the Rule of 40 sum, the free cash flow margin of the year and the evidence records are calculated again too. The sum beside the score (`companion`) and the score itself are not.

5. **Marks.** Files carry `figuresSource: "official"` and `figuresAsOf` (the day the store was built for), scored rows `scoreSource: "official"`; findash takes ranks from marked files only. `excluded.json`, the comparison list and the daily files of `board-history/` carry the file mark as well.
   **Periods in the filter.** Each row of `universum.json` names the end of the twelve months behind P/S, EV/sales, P/E, gross margin, Rule of 40 and free cash flow margin (`zb`), of the newest year in the three-year growth (`g3b`) and of the twelve months of dividends (`dyb`). The barrier refuses a figure without its end. The twelve months always end with the newest report; a P/E whose earnings end on another day is empty.
   **Older period, no rank.** Growth uses the newest quarter. If the reports hold a newer quarter or year whose year-ago period is not proven, the firm gets no rank instead of the growth of an older period (`newestWithoutGrowth` in `lib/stale-period.js`, reason `newest-report-without-growth`); the filter shows the sentence, and beside every growth the period it belongs to.
   **Report not read yet, no rank.** A firm that has filed a report since the store day gets no rank either (reason `report-not-read`, see `s8-daily-store.md`).
   **Other listings.** Listings without official figures stay in `filter/universum.json` by name, country, sector and price, with one sentence and no company figure (`namesOnly`). The name, country and sector still come from the vendor.
6. **Running measurement.** A measurement in findash copies `universum.json`, `bewertung.json` and `preisschritt.json` every day and must go on with the sources it started with (decision of 2026-12-25). Before the exchange the run builds the three files and `index.json` as today and publishes them in `outputs/findash-export/bisherige-quellen/`, shown nowhere. The barrier knows this folder as the only exception and accepts four unmarked files of one run in it, nothing else; `tests/official-only.test.js` lists every copy into the public tree. This makes the job longer by one full scoring and export. The folder has a switch of its own (`W17_SIDE_FILES`), so findash can move over while both sources still say the same, and so it survives the way back. `scripts/old-sources-files.js` builds it in a copy of the checkout; `--compare` lists every difference to the export.

7. **Watchers.** The fill guard measures the firms with official figures against floors of their own (entry `amtlich` in `configs/feed-fill-floors.json`) and turns red below 1,200 firms. The plausibility watcher does not compare market values with a day of the other source, says so (`quellenwechsel: true`), and the comparison list accepts exactly this gap. Rule of 40 takes ranked firms only, so a report not read yet gives no rank there either.

## Proof that no vendor figure gets through
`scripts/official-poison-export.js` copies all 16,155 stored snapshots and changes every number of the vendor that is not a price, a price target or an estimate, and with it dates, texts and verdicts. The whole run (records, folder, scoring, every export file) is then made twice, from the true and from the falsified snapshots, and compared file by file. First full run on 2026-12-25: 102 of 103 files equal; the one other, `filter/universum.json`, differed only in country and region of 122 listings, which the falsification itself had filled. That run had left a part of the vendor numbers unchanged. The stricter run, with every number changed, is NOT done yet; until then this proof is incomplete.
The other files of the public tree (macro, pull counts, report dates, run state, Rank-IC) were looked at on 2026-12-25: none holds a company figure; `board-history/` holds rank and score of the same boards.

## Five quarters
The formula of revenue acceleration takes quarters as soon as two of them can be compared with the year before, and compares the newest with the oldest. The vendor delivers five quarters, the reports thirteen. With thirteen the axis measures over two years and is another method; with five it measures what it measures today. Measured on the same firms against today's figures: distance of the axis 1 point (five), 16 (thirteen), 29 (nine); margin trajectory 3, 15, 12; of the 200 firms shown for this group 135, 115 and 93 stay. The switch therefore changes the source only: `--quarters 5`. The longer series would be a formula change of its own.

## Gross profit
607 of 1,235 firms print no gross profit. The axis is then left out, the others weigh more and the score moves towards the middle: firms with weak gross profit growth today gain 3.8 points in the median (1.2 where the figure exists), firms with strong growth lose 5.7 (0.5).

## Way back
`W17_SWITCH: '0'`, one commit; the next run shows the figures of before. Without a commit: every failure of the steps above stops the job before the deploy. Today's hand tables act again at once. The official days in `board-history/` keep their mark. The change back is a second change of the source: the register `_massstab_brueche` needs a second entry, and the newcomer list and the rank arrows compare across it for one day (about 177 false entries and exits each way).

## Proof that off changes nothing
Main (be277a15) and this branch with the switch off, both on the same 16,158 snapshots of 2026-12-19: all 31 scoring files and 55 of the 56 export files are equal but for time stamps and the random run number in the evidence. The one other file is `waechter/plausibilitaet.json`; the worktree of the branch has no `board-history/`, so its watcher had no older day to compare with.

## Before and after, data day 2026-12-19
Same prices, same day, each run calibrated on its own firms. A = today's figures, all firms. B = today's figures, only the 1,424 firms with official figures. C = official figures. A to B is the effect of the smaller group, B to C the effect of the source.

The first 20 are those of the profitable list.

| Board | A | B | C | first 20 of A still in C | first 20 of B also first 20 of C |
|---|---:|---:|---:|---:|---:|
| consumer-discretionary | 1,100 | 192 | 170 | 0 | 9 |
| consumer-staples | 547 | 70 | 77 | 0 | 14 |
| energy | 361 | 87 | 83 | 7 | 13 |
| financials | 457 | 62 | 70 | 0 | 13 |
| health-care | 941 | 242 | 212 | 6 | 17 |
| industrials | 2,000 | 261 | 243 | 1 | 10 |
| it-services | 149 | 21 | 16 | 0 | 10 |
| materials | 958 | 67 | 80 | 0 | 10 |
| real-estate | 513 | 98 | 89 | 1 | 11 |
| semiconductors | 361 | 46 | 44 | 1 | 18 |
| software-comm-services | 612 | 160 | 137 | 4 | 11 |
| tech-hardware | 635 | 65 | 62 | 0 | 17 |
| utilities | 332 | 51 | 48 | 1 | 17 |
| all | 8,966 | 1,422 | 1,331 | 21 | 170 |

- HyperGrowth shows 200 firms in each run. 23 of today's 200 are still among the 200 of C; 135 of the 200 of B are. Of the 177 that drop out, 173 have no official figures (12 US listings, 161 abroad).
- Score, A to B: median change 2.5 points, 90 % below 6.8, largest 21.9. B to C: median 3.9, 90 % below 15.3, largest 61.3 (PAYS, which also changes the board).
- 116 firms change the board, because C takes the industry from the SEC code (table in `s5c-sektor.md`). Of the 1,424 firms 93 have no score in C: 55 because too little is proven to tell profitable from unprofitable (MSFT and GOOGL among them), 38 because the newest report has no proven year-ago period.
- Why scores move on the same board: gross profit growth is missing in 607 firms, because their reports print no gross profit (section above), and the industry differs for the 116 firms.

Fill of the filter, 1,424 firms, B / C: market value 1,424 / 1,229; growth 1,391 / 1,401; three-year growth 1,332 / 1,323; P/S 1,420 / 1,108; P/E 1,131 / 773 (164 more show a loss); free cash flow margin 1,189 / 740; Rule of 40 1,030 / 664; gross margin 1,399 / 593; EV/sales 1,414 / 617; dividend yield 771 / 294.

P/S and P/E against the vendor (check only, never a source): median distance 3.8 % and 3.5 %, mostly the older price of the vendor's ratio. The largest P/E distances that were looked at (MRVL, HRL, HL, PANW, UTI, KEYS, JBL, PRGS) add up to C from the printed figures; the vendor's ratios seem to rest on older quarters (not proven).

## Open before it can be switched on
1. The store (statements, report dates, share counts, admission, rounding, earnings per share; about 22 MB) exists on one computer only. Proposal for the daily build: `s8-daily-store.md`. Older than 5 days: the run stops, yesterday's boards stay.
2. The builder of the store has to write the price each market value rests on (`price` in `eps.json`); without it a store of an earlier day has no market values.
3. Market values that look wrong and move P/S: BX (units of the partnership are not counted), CSR (half of the other source), CTVA (held: the revenue still holds the part spun off after the report).
4. Payout ratio, return on equity and quarterly earnings per share have no official figure yet. The currency beside the closing price of twelve months and a source per figure are not in the export.
5. Reference calibration and small-company split were learned on the figures of today.
6. `board-history/` would mix two sources from the first day on. The day-over-day gate marks that day as a break and turns the job red after the deploy, unless the register `_massstab_brueche` in `board-history/_excluded.json` names the last old day; the entry belongs into the commit that switches on. The files of the history need the mark of their source, the gate thresholds were learned on today's figures, and rank arrows, the newcomer log and Rank-IC must not compare across that day.
7. The small-company boards stay empty where the admission starts at the size floor.
8. The country lists of official figures (`v1/tw/official-view.json`, the US list of #260) are unknown to the barrier and would stop the run; each needs an entry with a check of its own once its format is fixed.
9. Whether "older period, no rank" and "five quarters" stay as built is a question of method for the second AI.
