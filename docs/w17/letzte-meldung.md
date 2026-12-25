# W17: newest report of a US company, as printed (`v1/sec/latest-report.json`)

One box on findash's company page: revenue and net income of the newest 10-Q or 10-K, with period, filing day and a link to the filing. **Display only: no board, score or rank reads it.**

| File | Task |
| --- | --- |
| `lib/sec-latest-report.js` | One row per firm from one filing; the published file; its check |
| `lib/sec-business-exits.js`, `configs/sec-business-exits.json` | Which business left which firm, read from the 8-K; whether the newest report still covers it and what ends the block |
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
- **A purchase blocks nothing.** The filed figures stay true for the period they name.
- **`business-left-after-the-report`**: `configs/sec-business-exits.json` has a row of kind `exit`, and no report of the firm covers a period that begins on or after the day it left.
- **`deal-not-read-yet`**: SEC lists an 8-K with item 2.01 (completed purchase or sale), no such report exists, and the table has no row for it. SEC gives a purchase and a sale the same item, and some filers list their quarterly results there by mistake (ONEOK, Plains, NCR Voyix), so nobody but a reader can say what it was. **No rule reads the text**, and a correction (8-K/A) has to be read like any other: it can add a sale to a purchase that was read before. The day is the filing day: the cover names the earliest event reported, which may lie before the deal.
- **The block ends by itself**, whether or not anybody has read the 8-K: with the first 10-Q or 10-K whose period begins on or after that day. Only the newest report counts, so an annual report whose year began before the deal brings the block back (CareDx sold on 2026-06-30: free with the third quarter, empty again with the annual report for 2026, which holds half a year of the sold business). The first day of a period is the day after the report before; without that report, and for a changed fiscal year, it is not known, and only a deal more than 380 days before the end of the period counts as covered (Greif, whose unread deals are of 2019). That a report shows discontinued operations does not end a block either: they may belong to another business (International Paper, Middleby has two). Only a reader can say so.
- **So a sale within the newest period blocks too**: the period holds the business for a part of its days (Yum: Pizza Hut left on 2026-08-07 and 2026-09-01). A quarter after the sale ends the block; an annual report does not when its year began earlier.
- **A sale at the very end of a quarter blocks the next one too** until it is read, because it is reported some days later (CareDx sold on 2026-06-30, reported on 2026-07-07). The row in the table then names the true day.
- **A reader can only lift a block earlier.** The run names each firm (`deal to read: ...`). One row per 8-K in the table; for a sale look into the newest report: business shown as discontinued operations is kind `discontinued` (Etsy, Teleflex), otherwise `exit`. The next run looks at every firm whose rows changed; `READER` stays as it is. Until it has looked, the firm has no row.
- **What the filing list says stands**, even if SEC then refuses the figures: a deal to read, or a filing the stored row does not know, takes the row away at once. Only when the list names nothing new does a refusal leave the row.
- A wrong row (no link, a day in another format, a CIK without ten digits) throws, so no file is built or passes its check.
- A sale of buildings whose operation goes on (GEO, CoreCivic), of a voucher (Ultragenyx), or a new parent company (Expro) is kind `other` and keeps the row. When the firm itself was bought and its share is gone, the row is of kind `bought` and the firm stays empty for good, reason `company-was-bought` (Organon, MarketAxess). Buildings that were the business itself (Rexford, Centerspace) are `exit`. There is no lower limit for the size of what left.

**Why no rule reads the text** (2026-12-24). Until this day a clear purchase passed by itself. The first version let a real sale pass (Azenta, B Medical Systems), and three reviews in a row found plausible sentences that got past the next ones. A rule that is only nearly right would show a figure it must stop, so it was taken out. What that costs: the US firms file 23 to 32 new 8-Ks with item 2.01 a month (July to November 2026), about one or two per trading day, and some corrections; such a firm has no row until somebody has read the filing. The run names each of them once it has read the firm's filing list.

**How well the table is read.** The first 133 rows were read a second time by readers who did not see the table, with the newest report. Two of them, apart from each other, read the 49 8-Ks entered last (2026-12-23). They agreed with each other on all 49 and with the first reading on 47; the two others (Supernus, PBT) were wrong there and are corrected, without effect on a figure. Their remark that CoreCivic goes on running the prisons it sold corrected two more rows. All 14 days and all statements on discontinued operations agreed. One reader read the first 64 (2026-12-24) and agreed on 63, with every day and every statement on discontinued operations; the other one (Eton, a licence entered as a purchase) is corrected, again without effect on a figure. The eleven rows added on 2026-12-24, when the rules became stricter, were read by a third reader, who agreed on every kind and every day. So did a fourth on the nine rows added later that day (seven purchases, one merger with a shell company and Azenta, whose annual report shows B Medical as discontinued operations). The 28 rows that replaced the rule for the text (22 purchases and six results listed under the wrong item) were read completely by two readers apart from each other: they agreed on all 28, and nothing had left. So did two readers on the four corrections that count since corrections are read as well: each only adds financial statements and related information to a deal in the table.

**State on 2026-12-22**, all 2,163 US firms, from the stored filing lists:

| | Firms blocked | With a row today |
| --- | --- | --- |
| Nobody reads | 143 | 108 |
| With the table (165 8-Ks of 144 firms: 103 purchases, 13 exits, 16 discontinued, 33 other) | 11 | 8 |

The eight: CTVA, IP (packaging in Europe, Middle East and Africa, 2026-12-07) and CNP (gas utility in Ohio, 2026-10-01) sold after the period; YUM (Pizza Hut), SGRY (two hospitals), COLD (warehouses given into a joint venture), REXR (22 properties) and CSR (14 apartment communities) within it. MOD, NHP and MSGK have no row for another reason.

A row is shown only when the firm's own list was checked for deals under the present rules (`checked` in the state, `DEALS` in the script). The seed was built before them, so the first run looks at every list first (about 2,160 requests, ten minutes); what it does not reach has no row that day.

**What this does not find.** A sale for which SEC lists no item 2.01 of the seller, usually one that is small for it (Marathon Petroleum sold two refineries on 2026-12-15, Boeing three units on 2026-12-01, Medtronic's MiniMed left on 2026-10-15; all keep their row). A spin-off reported only under another item: among the listings with a CIK above 0002030000, those with a Form 10-12B were compared with their former parents, which found MSGK; a subsidiary that is not in the universe is not seen. **What the annual reports cost.** In February 2027 about 90 more firms have an unread 8-K within the year of their annual report, nearly all purchases, and stay empty until somebody has read it (counted on 1,218 firms with calendar years). The seven of the five firms whose newest report is such an annual report today (CMC, EPC, SANM, SR, TTC) were read on 2026-12-25: six about purchases, one sale already shown as discontinued operations (Edgewell).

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
The job needs only `prep` and only `laufstatus` waits for it, so it cannot delay the boards. At most four requests a second and 30 minutes; what is left over comes first the next day.
Order: firms that filed, that are not yet checked for deals or whose rows in the table changed; new listings; then unread reports, rows of an older reader and the filing lists of all firms not looked at for a week. Within a group the firm asked longest ago comes first, so one that fails every day keeps nobody waiting.
A filing the index names and the firm's own list does not show keeps the row away, however long it takes. Only when its page is gone at SEC, while another page of the firm can be fetched, does the wait end (SEC takes a filing back now and then). That weekly look finds what no index names (a new company name) or what an index did not show.
An index counts only when every row can be read, there are at least 200 and the last name starts with a small letter: SEC sorts those behind all others, so one without them breaks off (all 138 indexes read of 2026 end that way, the shortest with 2,867 rows). The firms it names are read at once all the same. If only the end of the small letters is lost, nothing shows it; the weekly look finds such a firm. A missing one is waited for. Once a later day has an index it is a gap: `indexedThrough` stays at the day before it, and after three days the lists of all firms are read, which closes the gap (SEC closes on some days nobody announced, for example 24.12.).
`scoring` copies the file into the export only if `check` passes, otherwise the folder is absent and findash shows no box. `check` refuses wrong fields, counts that do not match, fewer than half of the listings with a row, more than four filing days behind SEC, and a guarded term, which would otherwise stop the deploy of the boards.
A missing file turns this job red, not the run: a red run would tell findash the boards are old and keep `monthly-sec-xbrl.yml` from finding its data. `data-health/erwartungen/pr241.json` reports it after the run.

When `lib/sec-business-exits.js` changes, raise `DEALS`: every row is hidden until its firm was checked again.
When the reader or one of its hand tables (`configs/sec-*.json`, except `sec-business-exits.json`) changes, raise `READER` in the script: every firm is then read again, its row stands until then (a broken answer takes it away for a day). If the old rows are wrong, replace the seed and the cache key as well.
Before the first run on main the reader changed three times more (sign and currency of a printed row; how a loss prints, disputed quarters and a year filed as a quarter; both 2026-12-23). After each change all 1,627 rows of the seed were computed again, 1,574 from stored pages and 53 read anew at SEC, and none changed; so the seed and `READER = 1` stay. Of the 549 firms without a row 531 could be computed again from stored pages: none gains a row from the reader. H.B. Fuller gets one there only because the stored filing list is older than the one the seed was read with (`registrant-history-unclear`). A third change the same day (state of #224 after its third review) gave Red Rock Resorts a row, computed offline and put into the seed: its column heading carries a unit of the filer. The 1,574 rows with stored pages stayed the same; the other 53 were not read again. Since 2026-12-24 a list of pages, a page or an XBRL file that breaks off counts as `report-not-readable` and is asked for again the next day; before, such a firm could stay empty until its next filing, and a correction cut before its figures would have passed for one of the text alone. The stored files are all whole (3,659 lists, 9,631 pages, 227 XBRL files), among them the lists of the seed's 179 firms with a figure that is not clean.
The universe is the published filter file, so a new listing appears one day later. A list that shrank by more than a fifth stops the run.
