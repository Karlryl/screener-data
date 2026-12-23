# W17: newest report of a US company, as printed (`v1/sec/latest-report.json`)

One box on findash's company page: revenue and net income of the newest 10-Q or 10-K, with period, filing day and a link to the filing. **Display only: no board, score or rank reads it.**

| File | Task |
| --- | --- |
| `lib/sec-latest-report.js` | One row per firm from one filing; the published file; its check |
| `lib/sec-business-exits.js`, `configs/sec-business-exits.json` | Which business left which firm, read by hand from the 8-K; whether the newest report still covers it |
| `scripts/sec-latest-report.js` | `update` (what to read, from SEC's daily index), `check` |
| `external-data/sec-latest-report-state.json.gz` | Seed: the state after the first full read. The daily run keeps its own copy in the cross-run cache |
| `.github/workflows/daily-pull.yml` | Job `sec-latest` beside the pull, two steps in `scoring` |
| `tests/sec-latest-report.test.js` | Rules on Apple's real 10-Q and 10-K with a made-up SEC server |
| `tests/sec-business-exits.test.js` | The block on real filing lists (Corteva, Skyworks, Clarivate) and the check of the table |

## Rules
- Figures come from the statement reader (`docs/w17/s4-sec.md`): one printed row of the income statement whose amount equals the filed one. Nothing is calculated.
- An annual report prints no fourth quarter, so the row then carries the whole year (`kind: "year"`). About 110 listings today; from February to April it is most of them.
- Both figures from the same filing, period and currency, or no row and a counted reason. Revenue must be above zero.
- Only the pages of the newest period are read. Against the full reader, which also compares older filings, this gives a row where only an older figure was in dispute; the printed figure of the newest filing is what the box promises.
- A report counts on the day it is filed. (The reader for boards counts it from the next trading day, as a backtest must.)
- As soon as SEC's index names a report, a correction or an 8-K of a firm, its row is gone until the firm's own filing list shows that filing and it was read. An 8-K that takes a report back (item 4.02) keeps it away.
- Every filing of the newest period must be read. A correction out of reach means no row; a correction of the text alone carries no figures and leaves the report standing.
- No row while the newest report still covers a business that has left the firm, and none while nobody has read an 8-K about a completed deal (next section).
- No row for a changed fiscal year (10-QT, 10-KT), for a report whose period ended more than 270 days ago, and where SEC's page names another line (Denali, DMC, IES).
- Filings that SEC leaves out of companyfacts (many utilities and real estate firms, and every filing in its first hours) are read from their own XBRL file.
- A name longer than 200 characters loses the sentence in brackets behind it (Lucid, Medpace, Power Solutions).

## A business that has left
Corteva reported 2,458 million USD for the quarter to 2026-09-30. On 2026-10-01 it spun off its seed business (Vylor), 905 of these 2,458 million. The figure is right as filed and does not describe the company one can buy, so there is no row until a report after the exit exists.
- **`business-left-after-the-report`**: the table has a row of kind `exit` and the day it left lies after the last day of the newest report. The first 10-Q or 10-K whose period ends on or after that day brings the row back by itself. A business that left on the first day after the quarter is covered in full by that quarter, and the next one ends the block.
- **`deal-not-read-yet`**: SEC lists an 8-K with item 2.01 (completed purchase or sale), filed after the last day of the newest report, that is not in the table. The item does not say whether something was bought or sold. The filing day counts, not the day on the cover: Corteva's cover says 2026-09-29. The run names each such firm with the address of the 8-K (`deal to read: ...`).
- **To do when a run names a firm:** read the 8-K and enter it in `configs/sec-business-exits.json`. One row per 8-K, purchases too. For a sale or spin-off look into the newest 10-Q: if it already shows the business as discontinued operations, revenue is without it and the kind is `discontinued` (Tripadvisor, Kontoor, Clarivate), otherwise `exit`. The next run looks at every firm whose rows in the table changed; `READER` stays as it is. Until it has looked, the firm has no row.
- A wrong row (no link, a day in another format, a CIK without ten digits) throws, so no file is built or passes its check.
- A sale of buildings whose operation goes on (GEO), of a voucher (Ultragenyx, Scholar Rock) or of the whole firm (Organon) is kind `other` and keeps the row.

State on 2026-12-23: 64 8-Ks of 60 firms read, 43 purchases, 4 already discontinued, 10 other, 7 exits at 6 firms:

| Firm | Left | Day | Revenue as filed, million USD | Row before |
| --- | --- | --- | --- | --- |
| CTVA | Seed business (Vylor) | 2026-10-01 | 2,458 | yes |
| IP | Packaging in Europe, Middle East and Africa (DS Smith) | 2026-12-07 | 6,197 | yes |
| CNP | Gas utility in Ohio | 2026-10-01 | 2,191 | yes |
| NHP | 96 outpatient medical facilities | 2026-11-20 and 2026-12-10 | 103.1 | no (`net-income-not-clean`) |
| MOD | Performance Technologies | 2026-10-01 | 994.4 | no (`registrant-history-unclear`) |
| MSGK | New York Rangers | 2026-10-26 | 45.5 | no (`registrant-history-unclear`) |

**What this does not find.** A sale for which SEC lists no item 2.01 of the seller, usually one that is small for it (Marathon Petroleum sold two refineries on 2026-12-15, Boeing three units on 2026-12-01; both keep their row). A spin-off reported only under another item: among the listings with a CIK above 0002030000, those with a Form 10-12B were compared with their former parents, which found MSGK; a subsidiary that is not in the universe is not seen. A business that left within the newest period and is not shown as discontinued: the period then holds it for a part of its days (Medtronic: MiniMed left on 2026-10-15, the quarter to 2026-10-30 holds it until that day; the row stays). For the same reason the year 2026 of CNP, whose Ohio business is not reported as discontinued, will hold nine months of it.

## Format
Whole currency units, `label` as printed (plain text, escape it), ticker as on the boards.
```json
{ "schema": "sec-latest-report/v1", "asOf": "day of the run", "indexedThrough": "last filing day known", "counts": { "listings": 0, "rows": 0, "without": { "reason": 0 } },
  "rows": [ { "ticker": "", "cik": "0000000000", "kind": "quarter|year", "start": "", "end": "", "form": "10-Q", "filed": "", "url": "", "currency": "USD", "revenue": { "value": 0, "label": "" }, "netIncome": { "value": 0, "label": "" } } ],
  "without": [ { "ticker": "", "reason": "" } ] }
```
Lists and not objects by ticker: `tests/kein-signal-im-oeffentlichen-baum.test.js` forbids the key `pep` in the export, PepsiCo's ticker, and would have stopped the boards.
Reasons: `files-20-F`, `files-40-F`, `registrant-history-unclear`, `withdrawn-by-issuer`, `revenue-not-clean`, `net-income-not-clean`, `both-not-clean`, `newest-report-not-read-yet`, `report-not-readable`, `transition-report`, `report-too-old`, `business-left-after-the-report`, `deal-not-read-yet`, `not-in-sec-ticker-list`, `no-periodic-report`, `row-check-failed`, and the other states of the reader.

## Daily run
The job needs only `prep` and only `laufstatus` waits for it, so it cannot delay the boards. At most four requests a second and 40 minutes; what is left over comes first the next day.
Order: firms that filed, new listings, unread reports, rows of an older reader, then the filing lists of all firms not looked at for a week. That weekly look finds what no index names (a new company name) or what an index did not show.
An index counts only when every row can be read and there are at least 200. A missing one is waited for. Once a later day has an index it is a gap: `indexedThrough` stays at the day before it, and after three days the lists of all firms are read, which closes the gap (SEC closes on some days nobody announced, for example 24.12.).
`scoring` copies the file into the export only if `check` passes, otherwise the folder is absent and findash shows no box. `check` refuses wrong fields, counts that do not match, fewer than half of the listings with a row, more than four filing days behind SEC, and a guarded term, which would otherwise stop the deploy of the boards.
A missing file turns this job red, not the run: a red run would tell findash the boards are old and keep `monthly-sec-xbrl.yml` from finding its data. `data-health/erwartungen/pr241.json` reports it after the run.

When the reader or one of its hand tables (`configs/sec-*.json`, except `sec-business-exits.json`) changes, raise `READER` in the script: every firm is then read again, its row stands until then. If the old rows are wrong, replace the seed and the cache key as well.
Before the first run on main the reader changed three times more (sign and currency of a printed row; how a loss prints, disputed quarters and a year filed as a quarter; both 2026-12-23). After each change all 1,627 rows of the seed were computed again, 1,574 from stored pages and 53 read anew at SEC, and none changed; so the seed and `READER = 1` stay. Of the 549 firms without a row 531 could be computed again from stored pages: none gains a row from the reader. H.B. Fuller gets one there only because the stored filing list is older than the one the seed was read with (`registrant-history-unclear`). A third change the same day (state of #224 after its third review) gave Red Rock Resorts a row, computed offline and put into the seed: its column heading carries a unit of the filer. The 1,574 rows with stored pages stayed the same; the other 53 were not read again.
The universe is the published filter file, so a new listing appears one day later. A list that shrank by more than a fifth stops the run.
