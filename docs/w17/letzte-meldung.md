# W17: newest report of a US company, as printed (`v1/sec/latest-report.json`)

One box on findash's company page: revenue and net income of the newest 10-Q or 10-K, with period, filing day and a link to the filing. **Display only: no board, score or rank reads it.**

| File | Task |
| --- | --- |
| `lib/sec-latest-report.js` | One row per firm from one filing; the published file; its check |
| `scripts/sec-latest-report.js` | `update` (what to read, from SEC's daily index), `check` |
| `external-data/sec-latest-report-state.json.gz` | Seed: the state after the first full read. The daily run keeps its own copy in the cross-run cache |
| `.github/workflows/daily-pull.yml` | Job `sec-latest` beside the pull, two steps in `scoring` |
| `tests/sec-latest-report.test.js` | Rules on Apple's real 10-Q and 10-K with a made-up SEC server |

## Rules
- Figures come from the statement reader (`docs/w17/s4-sec.md`): one printed row of the income statement whose amount equals the filed one. Nothing is calculated.
- An annual report prints no fourth quarter, so the row then carries the whole year (`kind: "year"`). About 110 listings today; from February to April it is most of them.
- Both figures from the same filing, period and currency, or no row and a counted reason. Revenue must be above zero.
- Only the pages of the newest period are read. Against the full reader, which also compares older filings, this gives a row where only an older figure was in dispute; the printed figure of the newest filing is what the box promises.
- A report counts on the day it is filed. (The reader for boards counts it from the next trading day, as a backtest must.)
- As soon as SEC's index names a newer report or an 8-K, the old row is gone until the firm was read again; an 8-K that takes a report back (item 4.02) keeps it away.
- Filings that SEC leaves out of companyfacts (many utilities and real estate firms, and every filing in its first hours) are read from their own XBRL file.
- A name longer than 200 characters loses the sentence in brackets behind it (Lucid, Medpace, Power Solutions).

## Format
Whole currency units, `label` as printed (plain text, escape it), ticker as on the boards.
```json
{ "schema": "sec-latest-report/v1", "asOf": "day of the run", "indexedThrough": "last filing day known", "counts": { "listings": 0, "rows": 0, "without": { "reason": 0 } },
  "rows": { "TICKER": { "cik": "0000000000", "kind": "quarter|year", "start": "", "end": "", "form": "10-Q", "filed": "", "url": "", "currency": "USD", "revenue": { "value": 0, "label": "" }, "netIncome": { "value": 0, "label": "" } } },
  "without": { "TICKER": "reason" } }
```
Reasons: `files-20-F`, `files-40-F`, `registrant-history-unclear`, `withdrawn-by-issuer`, `revenue-not-clean`, `net-income-not-clean`, `both-not-clean`, `newest-report-not-read-yet`, `no-periodic-report`, `row-check-failed`, and the other states of the reader.

## Daily run
The job needs only `prep` and nothing but `laufstatus` waits for it, so it cannot delay the boards. At most four requests a second and 40 minutes; what is left over has no row and comes first the next day.
A missing daily index is waited for; once a later day has one, the gap is asked again for 14 days. `scoring` copies the file into the export only if `check` passes, otherwise the folder is absent and findash shows no box.
The last step of the job turns red when there is no good file: wrong fields, counts that do not match, fewer than half of the listings with a row, or more than four filing days behind SEC.

When the reader or one of its hand tables (`configs/sec-*.json`) changes, raise `READER` in the script: every firm is then read again over the next runs, its row stands until then.
The universe is the published filter file, so a new listing appears one day later.
