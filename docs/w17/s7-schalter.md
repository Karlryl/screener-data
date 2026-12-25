# W17 step s7: the switch "official company figures only"

DRAFT of 2026-12-25. Off (`W17_SWITCH: '0'` in `.github/workflows/daily-pull.yml`), read by no second AI yet. Off means that nothing changes.

## What it does
The owner wants company figures from official sources only. Prices, price targets and estimates stay with today's source. Raw data, daily states and history stay stored; nothing is deleted.

1. **Entrance.** The step "Official figures only" builds the records of `scripts/official-snapshot-shadow.js` from the frozen official store and today's snapshots, writes the admitted ones into an empty folder (`scripts/official-corpus.js`) and puts it in the place of `snapshots/`. The vendor's snapshots move to `RUNNER_TEMP`. No vendor company figure is left in the folder.
2. **Door.** With `W17_OFFICIAL_ONLY=1`, `prepareSnapshot()` throws on a record the official loader did not build, and the side stores that hold or repair vendor figures (hand tables, agency series, open vendor items) read as empty (`lib/official-only.js`).
3. **Ratios with a price** (`lib/official-ratios.js`). P/S = market value / revenue of twelve months. P/E = price / printed diluted earnings per share of twelve months; per share, because the printed figure already leaves out preferred dividends and the part of other owners. An unproven ratio is empty with a sentence.
4. **Barrier.** `scripts/official-export-check.js` reads the finished export before the deploy. It refuses an unknown file, a listing without an official record, a figure that differs from the record (market value, growth, three-year growth, free cash flow margin, gross margin, P/S, P/E and the figures of `bewertung.json`), a field without an official source, a scored row without its mark and a text that names the vendor. It also reads `outputs/hypergrowth/`, because its files are published too. Red means no deploy: yesterday's boards stay.

5. **Marks.** Files carry `figuresSource: "official"` and scored rows `scoreSource: "official"`; findash takes ranks from marked files only.
6. **Running measurement.** A measurement in findash copies `universum.json`, `bewertung.json` and `preisschritt.json` every day and must go on with the sources it started with (decision of 2026-12-25). Before the exchange the run builds the three files as today and publishes them in `outputs/findash-export/bisherige-quellen/`, shown nowhere. This makes the job longer by one full scoring and export.

## Way back
`W17_SWITCH: '0'`, one commit; the next run shows the figures of before. Without a commit: every failure of the steps above stops the job before the deploy.

## Proof that off changes nothing
Main (be277a15) and this branch with the switch off, both on the same 16,158 snapshots of 2026-12-19: all 31 scoring files and 55 of the 56 export files are equal but for time stamps and the random run number in the evidence. The one other file is `waechter/plausibilitaet.json`; the worktree of the branch has no `board-history/`, so its watcher had no older day to compare with.

## Before and after, data day 2026-12-19
Same prices, same day, each run calibrated on its own firms. A = today's figures, all firms. B = today's figures, only the 1,424 firms with official figures. C = official figures. A to B is the effect of the smaller group, B to C the effect of the source.

The first 20 are those of the profitable list.

| Board | A | B | C | first 20 of A still in C | first 20 of B also first 20 of C |
|---|---:|---:|---:|---:|---:|
| consumer-discretionary | 1,100 | 192 | 176 | 0 | 7 |
| consumer-staples | 547 | 70 | 77 | 0 | 15 |
| energy | 361 | 87 | 84 | 7 | 8 |
| financials | 457 | 62 | 75 | 0 | 9 |
| health-care | 941 | 242 | 217 | 6 | 12 |
| industrials | 2,000 | 261 | 244 | 1 | 9 |
| it-services | 149 | 21 | 16 | 0 | 10 |
| materials | 958 | 67 | 88 | 0 | 11 |
| real-estate | 513 | 98 | 91 | 1 | 11 |
| semiconductors | 361 | 46 | 45 | 1 | 19 |
| software-comm-services | 612 | 160 | 144 | 4 | 8 |
| tech-hardware | 635 | 65 | 64 | 0 | 16 |
| utilities | 332 | 51 | 48 | 1 | 17 |
| all | 8,966 | 1,422 | 1,369 | 21 | 152 |

- HyperGrowth shows 200 firms in each run. 19 of today's 200 are still among the 200 of C; 115 of the 200 of B are.
- Score, A to B: median change 2.5 points, 90 % below 6.8, largest 21.9. B to C: median 6.5, 90 % below 19.1, largest 62.7 (PAYS, which also changes the board).
- 123 firms change the board, because C takes the industry from the SEC code (table in `s5c-sektor.md`). 55 of the 1,424 have no score, all because too little is proven to tell profitable from unprofitable.
- Why scores move on the same board (1,235 firms): revenue acceleration rests on quarters in 1,319 firms of C against 18 of B, which had only yearly figures (median 16 points of the axis); margin trajectory (median 15 points); gross profit growth is missing in 607 firms, because their reports print no gross profit.

Fill of the filter, 1,424 firms, B / C: market value 1,424 / 1,229; growth 1,391 / 1,401; three-year growth 1,332 / 1,323; P/S 1,420 / 1,108; P/E 1,131 / 773 (164 more show a loss); free cash flow margin 1,189 / 740; Rule of 40 1,030 / 664; gross margin 1,399 / 593; EV/sales 1,414 / 0; dividend yield 771 / 0.

P/S and P/E against the vendor (check only, never a source): median distance 3.8 % and 3.5 %, mostly the older price of the vendor's ratio. The largest P/E distances that were looked at (MRVL, HRL, HL, PANW, UTI, KEYS, JBL, PRGS) add up to C from the printed figures; the vendor's ratios seem to rest on older quarters (not proven).

## Open before it can be switched on
1. The store (statements, report dates, share counts, admission, rounding, earnings per share; about 22 MB) exists on one computer only. A job has to build it for every data day and publish it as release `official-store`. Older than 5 days: the run stops.
2. `official-snapshot-shadow.js` asks for one day for figures and prices. A store of yesterday with prices of today needs a price day of its own.
3. Market values that look wrong and move P/S: BX (units of the partnership are not counted), CSR (half of the other source), CTVA (the revenue still holds the part spun off after the report).
4. EV/sales, dividend yield, payout ratio and return on equity have no official figure yet.
5. Reference calibration and small-company split were learned on the figures of today.
6. `board-history/` would mix two sources from the first day on. The day-over-day gate marks that day as a break and turns the job red after the deploy, unless the register `_massstab_brueche` in `board-history/_excluded.json` names the last old day; the entry belongs into the commit that switches on. The files of the history need the mark of their source, the gate thresholds were learned on today's figures, and rank arrows, the newcomer log and Rank-IC must not compare across that day.
7. The small-company boards stay empty where the admission starts at the size floor.
8. Growth of an older period: a firm whose newest quarter has no proven quarter of the year before (Hecla) is ranked with the year. Whether such a firm keeps a rank is a question of method for the second AI.
