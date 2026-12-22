# W17 step s0a: field list of the snapshots

What it is: `configs/snapshot-field-classes.json` gives every single field of a snapshot exactly one class. `lib/snapshot-field-classes.js` loads it; `fieldClassOf(path)` returns the entry or throws. The loader `lib/official-snapshot.js` works by it: it empties every `company` field and fills it only from official records (plan 4.1, 4.8), see "The loader" below. Nothing in the scoring or export chain uses either of them yet.

| Class | Paths | In no snapshot of 2026-12-19 | Dropped at the cut |
|---|---|---|---|
| company | 515 | 74 | 224 |
| market | 21 | 4 | 0 |
| estimate | 38 | 0 | 0 |
| technical | 19 | 2 | 0 |
| all | 593 | 80 | 224 |

The day: 16155 snapshots of 2026-12-19, 513 collapsed paths. A snapshot is one listing, not one firm. A path says that a field occurs, not how many listings hold it; that count stands in `tests/fixtures/snapshot-field-paths.json`.

## How the paths were found

1. A program walked through all snapshots, one at a time, down to the last value. An empty block or an empty list counts as a field of its own.
2. Array positions become `[]`. Four named groups are collapsed, each with its reason in `mapKeys` of the list:
   - `….{period}` (period): Yahoo's period codes (0q, +1q, 0y, +1y on the frozen day). pull-yahoo.js copies any code the vendor sends, so the set is open; the fields below a code are the same for every code.
   - `meta.statementPeriods.{series}` (series): One list of period records per statement series, always the same record. The series are named one by one, so a new series is an unknown path.
   - `{cell}.…` (cell): The evidence block of a hand table hangs on any statement cell, on the archived copy of a cell and on a held metric, always with the same keys. The keys of the block are listed one by one.
   - `{cell}.…` (nested): originalVendorRow is a copy of the cell as it stood before; a second correction nests the first one, to any depth.
3. Paths no snapshot of the day holds (80), by the way they were found:
   - writer in the source: 52, for example `annual`, `annual.annualOpIncYahoo[]`, `marketCap.classSum.legs[].labelDe`
   - shape a hand-table hold gives this cell: 9, for example `annual.annualCapex[].value`, `annual.annualDepreciation[].value`, `annual.annualDividendsPaid[].value`
   - seen when the pull tests ran with a recorder: 6, for example `marketCap.belowFloor`, `marketCap.floorUsd`, `marketCap.usdOrigin.currency`
   - key of the hand-table config that no row of the day carries: 7, for example `meta.financialDataIssue.sources[].closingBalance`, `meta.financialDataIssue.sources[].companyfactsUrl`, `meta.financialDataIssue.sources[].literalAmounts`
   - mapper field that was null or absent for every firm of the day: 6, for example `metrics.dividendStatus`, `metrics.fcfMarginTTM`, `metrics.sbcRatio.asOf`

Ways used: search for assignments in `pull-yahoo.js` and the other writers, a run of the mapper, the keys of the hand tables, and 176 tests of the pull with a recorder on every written snapshot. Not findable this way: a key the vendor would send new inside a block that is copied as a whole, and a branch that neither the day nor a test reaches. For both the report script is the net: it stops at a path without a class.

## Reading an entry

- `writer`, `readers`: file:line at commit `5bab2b00`. For a field inside a block the readers of the block are named. The first true read per file is given, not every read.
- `dynamic`: this field is also read by a program that walks over keys without naming them; the programs stand in `dynamicReaders`.
- `readers` empty: no program names the field (130 entries without a dynamic reader either). It is written, or kept as evidence in the file.
- `official`: source by plan 4.2 to 4.6, or `none yet`. `removedAtCut`: the plan drops the field.
- `gate`: a fetch time that a rule compares with a date. It says nothing about the firm, but another time changes which figure is used.
- `anchor`: the word the test looks for in the named files when the last name of the path is not used there.

## Hard decisions

| Field | Class | Reason |
|---|---|---|
| `marketCap.value` | company | Price times share count; the share count is a company figure (plan 4.3). |
| `metrics.fiftyTwoWeekHigh`, `metrics.beta` | company | In doubt. Pure price figures, but calculated by the vendor over a window and share basis nobody can check; plan 4.4 wants them from our own price history. |
| `meta.ticker`, `identifier.value` | company | Identity of the firm. The loader needs a key from the listing directory, otherwise it empties its own key. |
| `external.revenueEstimates.{period}.growth` | company | With the estimate beside it the reported prior-year revenue can be calculated. |
| `external.earningsHistory[].epsActual`, `epsDifference`, `surprisePercent` | company | Reported EPS, directly or by calculation. `epsEstimate` stays estimate. |
| `meta.fxRateApplied`, `meta.fxRateSourceReporting`, `meta.mischVerhaeltnisFaktor` | company | An exchange rate, but it gives the reporting currency away and scales every statement figure. The rate of the quote currency is market. |
| `meta.nameSource`, `meta.delisted`, `meta.notFoundStreak` | company | Look like counters of our run, but depend on what the vendor says about this firm. |
| `_quality.grade`, `nanRatio`, `missingFields` | company | Verdict on which company figures are present. Only its time is technical. |
| `metrics.*.source`, `metrics.*.confidence` | class of the figure | They stand and fall with the figure; a label beside an emptied figure would be wrong. |
| `metrics.*.asOf` of the 24 company figures | company | `_metric` writes the block or null, so the time gives away whether the vendor has the figure (P/E: whether there is a profit). The time of the six estimate figures stays technical. |
| `meta.statementPeriods.{series}[].fetchedAt`, `meta.reloadHistoryArchive[].fetchedAt`, `meta.reloadHistoryRetained[].fetchedAt`, `marketCap.classSum.fetchedAt` | company | Same reason: they stand in exactly the snapshots that hold the figure. |
| `meta.revenueZeroDisproved.annual[]`, `.quarterly[]` | company | Looks like a note of our run, but is a verdict on vendor revenue: the periods whose 0 the vendor's own operating revenue contradicts. It also keeps the outage guard armed, so it goes with the vendor figures. |
| `_ftsPartial` | company | Not a failed request: set when one of the vendor's four statement lists is empty. |
| `meta.tradingCurrency`, `meta.tradingCurrencyAssumed`, `price.regularMarketPrice` | market, with a condition | Without a quote currency in the answer the pull takes the reporting currency and converts the price with it. The entries carry the note `condition`; the loader empties these fields then. |
| `meta.fetchedAt`, `meta.asOf`, `marketCap.asOf` | technical | The task names the fetch time as technical. But the probe shows an effect, see below. |
| `…originalVendorRow.asOf`, `meta.fcfMarginTTMOld.asOf`, `yahooQ4Correction.vendorAsOf` | company | In doubt. Fetch times, but the block exists only where a vendor figure was replaced. |

## Probe: does a technical field change a result?

392 snapshots of the frozen day: 200 drawn at random (seed `s0a-2026-12-22`), 150 drawn from the firms of the hand tables and exchange stores, 42 with a rare field. Every technical field was removed, set to null, replaced by another text and by another valid value (a time 400 days earlier, another number). After each of the 61,140 changes three things were compared with the unchanged snapshot: the result of `prepareSnapshot` without the technical fields, the three routes, and the scoring of the single row with the growth, quality and small-cap formulas.

The probe ran with the 48 fields that were technical at first. After the blind review 29 of them became company (24 `metrics.*.asOf`, four `fetchedAt`, `_ftsPartial`); no field became technical, so nothing had to be probed again. The numbers below are for the 19 that stayed.

- 17 of 19 technical fields occurred. Not on the day, so not probed: `meta._lampErrors`, `meta._lampErrorNames[]`.
- No technical field changed a route.
- 14 of the 17 changed nothing.
- Three fetch times changed results, because rules compare them with a date. They carry the mark `gate`:
  - `meta.fetchedAt`: scoring changed for 33 of the 200 random listings when the time was missing or unreadable. Without a valid time the exchange stores count as too old, and the revenue growth changes, for some with its sign. 31 of the 33 have a mainland Chinese or Taiwanese ticker, the other two are 2676.HK and ZTCOF. A valid but older time changed 3 listings of the hand tables.
  - `meta.asOf`: 14 of 200; the day of the snapshot is compared with the notice of the printed Chinese report and the first reading of the Taiwanese one. All 14 are Chinese or Taiwanese.
  - `marketCap.asOf`: 2 of 200 in the prepared snapshot, none in the scoring; among the hand-table firms 1 changed in the scoring too. A hand-table row on the market value is valid from or until a day.

By the letter of the task a technical field that changes a result is wrongly classed; by its definition the fetch time is technical. These three stay technical, because they say nothing about the firm, and because emptying them like a company field would switch off the exchange figures. The loader passes them on unchanged and never replaces them with an empty value. One exception: when `marketCap.value` is filled officially, `marketCap.asOf` would describe the old vendor value, so the official record brings its own price day.

Not covered: the exports (they show the oldest or newest fetch time as a date), the learned limits, which need all firms at once, and the watch programs.

Presence: a count over all snapshots of the day compared where each technical field stands with where each company field stands. Of the 19, the fetch and run fields stand in every snapshot or in every snapshot of the price-only path, the six estimate times beside their estimate. None follows a company figure any more. `meta._lampErrors` and its names did not occur, so the count says nothing about them: they name checks of our own that crashed.

## Check by hand

Two samples of 40 entries were drawn from the list (seeds `s0a-hand-40` and `s0a-hand-40-second`) and every named line was read. First sample: 38 right, 2 wrong. `metrics.priceSales` named a line that only writes the enterprise-value ratios, and `annual.annualRnD` lacked a reader whose field list runs over several lines. Both causes were removed for all entries of the same kind (11 series and balance fields), then the second sample was drawn: 39 right, 1 incomplete. `annual.annualSharesEnds` named one of the programs that build the name of a period-end series; the list under `dynamicReaders` now holds all of them. The entries outside the samples were generated the same way, but not read one by one.

## Side stores

One row per file or folder. "Readers" are programs of the scoring, export or data chain; empty means no program reads it.

| File | Class | Content | Origin | Written by | Readers |
|---|---|---|---|---|---|
| `external-data/sec-secannual.json` | company | Annual statement rows of SEC filers (large board). | SEC company facts | `scripts/build-secannual.js` | `src/scoring/run-screener.js`, `lib/fcf-stmt-shadow.js`, `scripts/opinc-source-migrate.js`, `scripts/write-board-history.js` |
| `external-data/sec-secannual-smallcap.json` | company | Annual statement rows of SEC filers (small caps). | SEC company facts | `scripts/build-secannual-smallcap.js` | `src/scoring/run-screener.js`, `lib/fcf-stmt-shadow.js`, `scripts/opinc-source-migrate.js`, `scripts/write-board-history.js` |
| `external-data/kr-secannual.json` | company | Annual statement rows, Korea. | OpenDART | `scripts/build-krannual.js` | `src/scoring/run-screener.js`, `lib/fcf-stmt-shadow.js`, `scripts/opinc-source-migrate.js`, `scripts/write-board-history.js` |
| `external-data/jp-secannual.json` | company | Annual statement rows, Japan. | EDINET | `scripts/build-jpannual.js` | `src/scoring/run-screener.js`, `lib/fcf-stmt-shadow.js`, `scripts/opinc-source-migrate.js`, `scripts/write-board-history.js` |
| `external-data/tw-secannual.json` | company | Annual statement rows, Taiwan. | FinMind, which passes on the exchange figures; not the exchange itself | `scripts/build-twannual.js` | `src/scoring/run-screener.js`, `lib/fcf-stmt-shadow.js`, `scripts/opinc-source-migrate.js`, `scripts/write-board-history.js` |
| `external-data/cn-secannual.json` | company | Annual statement rows, China. | Eastmoney F10, a vendor and not an official source | `scripts/build-cnannual.js` | none |
| `external-data/in-secannual.json` | company | Annual statement rows, India. | NSE XBRL filings | `scripts/build-inannual.js` | none |
| `external-data/my-secannual.json` | company | Annual statement rows, Malaysia. | annual reports | no program | none |
| `external-data/jp-edinet-index.json` | company | Finding aid: which EDINET document belongs to which firm. | EDINET | `scripts/build-jpannual.js` | `scripts/build-jpannual.js` |
| `external-data/sec-annual-bulk.jsonl` | company | Annual figures of SEC filers for the profit streak and the return-on-capital check. | SEC company facts | `scripts/fetch-secbulk.js` | `src/scoring/profit-streak.js`, `scripts/roic-reliability.js` |
| `external-data/sec-xbrl/` | company | Cache of the SEC company facts, one file per firm, with _manifest.json. | SEC company facts | `pull-sec-xbrl.js` | `scripts/build-secannual.js`, `scripts/build-secannual-smallcap.js` |
| `external-data/fcf-ttm-sec.json` | company | Cash-flow margin of the last twelve months. | SEC company facts | `scripts/fcf-ttm-overlay.js` | `scripts/fcf-ttm-overlay.js` |
| `external-data/fcf-ttm-vendor.json` | company | Cash-flow margin of the last twelve months, all other firms. | Yahoo | `scripts/fcf-ttm-overlay.js` | `scripts/fcf-ttm-overlay.js` |
| `external-data/exchange-quarters/cn.json` | company | Quarter figures: China. | Eastmoney | `scripts/fetch-exchange-quarters.js` | `lib/exchange-quarter-check.js` |
| `external-data/exchange-quarters/tw.json` | company | Quarter figures: Taiwan. | MOPS | `scripts/fetch-exchange-quarters.js` | `lib/exchange-quarter-check.js` |
| `external-data/exchange-quarters/in.json` | company | Quarter figures: India. | NSE | `scripts/fetch-nse-quarters.js` | none |
| `external-data/exchange-quarters/br.json` | company | Quarter figures: Brazil. | CVM | `scripts/fetch-exchange-quarters.js` | `scripts/br-shadow-report.js` |
| `external-data/exchange-quarters/hk.json` | company | Quarter figures: Hong Kong interim reports. | Eastmoney | `scripts/fetch-hk-interims.js` | `lib/hk-interim.js` |
| `external-data/sec-form4-cache.json` | company | Insider trades. | SEC Form 4 | `scripts/pull-insider-form4-daily.js`, `scripts/pull-insider-form4.js` | `scripts/pull-insider-form4-daily.js` |
| `external-data/archive/sec-form4/` | company | Older insider trades moved out of the cache. | SEC Form 4 | `scripts/pull-insider-form4.js`, `scripts/pull-insider-form4-daily.js` | none |
| `external-data/sec-13f-cache.json` | company | Holdings of large investors by filing. | SEC Form 13F | `scripts/pull-13f-institutional.js` | `scripts/pull-13f-institutional.js` |
| `external-data/sec-13f-by-ticker.json` | company | The same holdings by listing. | SEC Form 13F | `scripts/pull-13f-institutional.js` | none |
| `external-data/sec-ticker-cik-map.json` | company | Listing symbol, SEC number and name. | SEC directory | `scripts/pull-insider-form4.js` | `scripts/fcf-ttm-overlay.js`, `scripts/pull-insider-form4-daily.js`, `scripts/pull-13f-institutional.js` |
| `external-data/ticker-map/` | company | Listing symbols and names over time. | SEC and exchange directories | `scripts/snapshot-ticker-map.js` | none |
| `external-data/findash-name-map.json` | company | Names of the firms on the board. | snapshots, so Yahoo today | `scripts/build-findash-name-map.js` | none |
| `external-data/aktienfinder.json` | company | Scores of a third site; empty on the frozen day. | manual CSV import | `aktienfinder-import.js` | none |
| `external-data/ath-state.json` | market | All-time high and last close per listing. | Yahoo prices | `scripts/update-ath-state.js`, `scripts/backfill-prices-max.js` | `scripts/write-filter-universe.js`, `scripts/write-findash-export.js` |
| `configs/smallcap-reference.json` | company | Learned limits of the small-cap board. | calculated from snapshots, so from Yahoo figures today; learn again at the cut | `scripts/freeze-smallcap-reference.js` | `src/scoring/run-screener.js`, `scripts/write-findash-export.js` |
| `outputs/calibration.json` | company | Learned limits of the growth board. | calculated from snapshots, so from Yahoo figures today; learn again at the cut | `src/scoring/run-screener.js` | `scripts/write-board-history.js`, `scripts/write-excluded-list.js`, `scripts/write-findash-export.js` |
| `outputs/quality/calibration.json` | company | Learned limits of the quality board. | calculated from snapshots, so from Yahoo figures today; learn again at the cut | `src/scoring/run-screener.js` | none |
| `outputs/smallcap/calibration.json` | company | Limits the small-cap board used. | copy of the learned limits | `src/scoring/run-screener.js` | none |
| `board-history/_gate-calibration.json` | company | Measured limits of the board-change guard. | calculated from earlier boards, so from Yahoo figures today | no program | `scripts/write-board-history.js` |
| `fx-rates.json` | market | Exchange rates. | Yahoo; ECB and Fed H.10 at the cut (plan 4.4) | `scripts/refresh-fx.js` | `pull-yahoo.js` |
| `prices/` | market | Daily closes per listing. | Yahoo prices | `pull-historical-prices.js`, `scripts/backfill-prices.js`, `scripts/merge-price-shards.js` | `lib/frozen-close.js`, `lib/price12m.js`, `scripts/write-board-history.js`, `scripts/write-findash-export.js`, `scripts/update-ath-state.js` |
| `earnings-calendar.json` | company | Date of the next report per firm. In doubt company: the firm sets the date. | Yahoo | `pull-earnings-dates.js` | `pull-yahoo.js`, `scripts/write-findash-export.js`, `scripts/write-filter-universe.js`, `scripts/write-board-history.js`, `scripts/write-rule40-export.js` |
| `watchlist.json` | company | Listings to pull, with name, sector hint and size. | Yahoo and exchange lists | `refresh-universe.js` | `scripts/write-filter-universe.js`, `pull-yahoo.js` |
| `watchlist-smallcap.json` | company | The same for small caps. | Yahoo and exchange lists | `build-smallcap-universe.js` | `src/scoring/run-screener.js`, `scripts/write-findash-export.js` |
| `configs/financial-known-cases.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/financial-known-cases.js` |
| `configs/yahoo-q4-known-cases.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/yahoo-q4-known-cases.js` |
| `configs/statement-currency-hand-table.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/statement-currency-hand-table.js` |
| `configs/reporting-currency-hand-table.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/reporting-currency-hand-table.js` |
| `configs/ads-hand-table.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/ads-hand-table.js` |
| `configs/share-count-hand-table.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/ads-hand-table.js` |
| `configs/mcap-class-sum.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/mcap-class-sum.js` |
| `configs/sourced-annual-years.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/sourced-annual-years.js` |
| `configs/hk-interim-filed.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/hk-interim.js` |
| `configs/sec-annual-corrections.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/sec-annual-corrections.js` |
| `configs/overview-known-cases.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/overview-known-cases.js` |
| `configs/market-cap-floors.json` | technical | Size floors of the boards, two fixed amounts. | set by us | no program | `lib/market-cap-guard.js`, `pull-yahoo.js`, `scripts/write-findash-export.js`, `scripts/write-umsatz-vergleich-export.js` |
| `data-health/value-open-items.json` | company | Quarter figures and market values that moved by more than a factor of three, with the old and the new vendor value. Becomes `valueFlags` in the exports. | calculated from snapshots, so from Yahoo figures today | `scripts/value-open-items.js` | `scripts/write-findash-export.js`, `scripts/write-rule40-export.js`, `scripts/write-board-history.js`, `lib/value-open-items.js` |
| `data-health/value-acceptances.json` | company | Checked answers to those open items, with the accepted vendor value. Loses its object at the cut. | filings read by hand | no program | `scripts/value-open-items.js` |
| `state/size-exits-history.json` | company | Firms that fell below the size floor, with market value and day. | calculated from snapshots, so from Yahoo figures today | `lib/size-exits.js` | `lib/size-exits.js` |
| `configs/home-listing.json` | company | Home exchanges per head-office country; decides which listing of a firm keeps its rank. Works on `meta.country`. | set by us | no program | `lib/home-listing.js` |
| `configs/dup-issuer-shadow-table.json` | company | Hand table: listings of one firm and their home listing. Decides the rank in the exports. | filings and exchange notices read by hand | no program | `lib/dup-issuer-shadow-table.js` |
| `configs/non-operating-classes.json` | company | Hand table: listings that are funds, ETFs or shells. | filings and exchange notices read by hand | no program | `lib/non-operating-classes.js`, `scripts/non-operating-shadow-report.js` |
| `configs/g31-hinweise.json` | company | Hand table: checked notes on revenue growth, with the vendor figures they were bound to. Bound rows lose their object at the cut. | filings read by hand | no program | `lib/g31-recency.js`, `scripts/write-findash-export.js` |
| `configs/mcap-classes-registry.json` | company | Share classes per firm with their listings. Shadow report only. | filings and exchange lists | no program | `lib/mcap-classes-shadow.js` |
| `configs/bursa-name-to-code.json` | company | Trading name to exchange code, Malaysia: finding aid for the listing key. | exchange directory | no program | `discovery/tv-scanner.js` |
| `discovery/adr-dedup.json` | company | US depositary share to home listing; decides which of the two is pulled. | checked by hand | no program | `refresh-universe.js` |
| `data-health/nav-holdings.json` | company | Hand table: checked verdicts on single firms. Funds kept out of the pull. | filings read by hand | no program | `scripts/filter-snapshot-merge.js` |
| `data-health/issuer-identity.json` | company | Hand table: checked verdicts on single firms. Which firm a listing belongs to. | filings read by hand | no program | `scripts/filter-snapshot-merge.js` |
| `data-health/quarantine.json` | company | Hand table: checked verdicts on single firms. Listings whose vendor figures belong to another firm. Loses its object at the cut. | filings read by hand | no program | `scripts/filter-snapshot-merge.js` |
| `data-health/identitaets-tripwire.json` | company | Listings whose names or figures look like another firm. A message, decides nothing. | calculated from snapshots, so from Yahoo figures today | `scripts/filter-snapshot-merge.js` | `scripts/filter-snapshot-merge.js` |
| `data-health/entdeckungs-ausschluss.json` | company | Listings the discovery step turned away, with market value and reason. | vendor and exchange lists | `refresh-universe.js` | `scripts/filter-snapshot-merge.js`, `scripts/write-excluded-list.js` |
| `data-health/dead-tickers.json` | company | Listings the vendor no longer knows. Verdict on the vendor, to be replaced by the exchange directory. | Yahoo answers | no program | `refresh-universe.js` |
| `data-health/annual-spikes-baseline.json` | company | Known outliers in the vendor's annual series. | calculated from snapshots, so from Yahoo figures today | `scripts/watch-annual-spikes.js` | `scripts/watch-annual-spikes.js` |
| `data-health/erwartungen.json` | company | Expected values per firm for the check of the daily run. | written by hand from filings and vendor values | no program | `scripts/tageslauf-erwartungen.js` |
| `data-health/erwartungen/` | company | The same, one file per change. | written by hand from filings and vendor values | no program | `scripts/tageslauf-erwartungen.js` |
| `fundamentals-cache/` | company | Cache of the vendor's statement answers, one file per listing. Not committed. Must not be read after the cut. | Yahoo | `pull-yahoo.js`, `scripts/enrich-q-revenue.js` | `pull-yahoo.js`, `scripts/plan-stale-quarter-reload.js` |
| `external-data/sec-quarters/` | company | Quarter figures of SEC filers per firm. Not committed. | SEC company facts | `pull-sec-xbrl.js` | `pull-sec-xbrl.js` |
| `external-data/sec-form4-history.json` | company | Insider trades of earlier years. Not committed. | SEC Form 4 | `scripts/backfill-form345.js` | none |
| `board-history/` | company | Boards of earlier days with ranks, scores and the figures behind them. | calculated from snapshots, so from Yahoo figures today | `scripts/write-board-history.js` | `scripts/write-board-history.js`, `scripts/write-findash-export.js` |
| `newcomer-log/` | company | Firms that entered or left a board, by day. | calculated from snapshots, so from Yahoo figures today | `scripts/write-newcomer-log.js` | none |
| `outputs/` | company | Boards, exports and learned limits of the run. Not committed. | calculated from snapshots, so from Yahoo figures today | `src/scoring/run-screener.js`, `scripts/write-findash-export.js` | `scripts/write-board-history.js`, `scripts/write-findash-export.js` |
| `score-history/` | company | Old score rows per firm. Protected folder; no program of today writes or reads it. | calculated from snapshots, so from Yahoo figures today | no program | none |
| `r40rx-history/` | company | Old Rule-of-40 rows per firm. Protected folder; no program of today writes or reads it. | calculated from snapshots, so from Yahoo figures today | no program | none |
| `methods-history/` | company | Old method results. Protected folder; hidden in the clone, content not read. | calculated from snapshots, so from Yahoo figures today | no program | `scripts/archive-old-snapshots.js` |
| `picks-history/` | company | Old pick lists. Protected folder; hidden in the clone, content not read. | calculated from snapshots, so from Yahoo figures today | no program | `scripts/walk-forward-perf.js` |
| `druckenmiller-history/` | company | Holdings of a large investor (SEC Form 13F) and price measures of the listings. | SEC Form 13F and Yahoo prices | `scripts/druckenmiller-13f.js`, `scripts/druckenmiller-log-internals.js` | `scripts/write-druckenmiller-export.js` |
| `alert-state.json` | company | Old method results per firm of a removed program. | calculated from snapshots, so from Yahoo figures today | no program | none |
| `ki-infra.json` | company | Old hand list of firms by supply-chain layer. No program names it. | written by hand | no program | none |
| `universe-list.txt` | company | Old list of listings. No program names it. | written by hand | no program | none |
| `universe-candidates.txt` | company | Old list of listings. No program names it. | written by hand | no program | none |
| `watchlist-smallcap-messlauf3.json` | company | Listings of one measurement, with name and sector hint. No program names it. | Yahoo and exchange lists | no program | none |
| `price-shards-in/` | market | Daily closes on their way from the price jobs into prices/. Only the workflow moves them. | Yahoo prices | no program | none |
| `prices-max/` | market | Full price histories. Not committed. | Yahoo prices | `scripts/backfill-prices-max.js` | `scripts/update-ath-state.js` |
| `external-data/exchange-quarters/cn-printed.json` | company | Quarter figures: China, printed reports for the cross-check. | CNINFO | `scripts/fetch-cn-printed.js` | `lib/exchange-quarter-check.js`, `scripts/cn-printed-shadow-report.js` |

No store, so without a class (`otherFiles` of the list, each with its reason): `snapshots/`, `snapshots-smallcap/`, `snapshots-eingang/`, `configs/snapshot-field-classes.json`, `configs/edgar-holidays.json`, `configs/exchange-quarter-policy.json`, `configs/feed-fill-floors.json`, `configs/scoring-mode.json`, `configs/stale-quarter-reload.json`, `configs/zero-financials-policy.json`, `data-health/exchange-coverage-baseline.json`, `data-health/fx-cap-count-baseline.json`, `data-health/namensherkunft-history.json`, `data-health/p99-delta-history.json`, `data-health/unrouted-labels-baseline.json`, `state/cadence-heartbeat.json`, `pull-stats/`, `shard-manifests/`, `shard-manifest-out/`, `pipeline-health/`, `config/clock-shift-exempt.json`, `filter-config.json`, `external-data/tmp/`, `external-data/methods-history-archive/`, `external-data/picks-history-archive/`, `external-data/prices-archive/`, `board-history-archive/`, `_public/`, `_ghp/`, `_ghp_status/`, `_vorgaenger.json`, `audit-reports/`, `findings/`, `reports/`, `research/`, `protocol/`, `rgate/`, `audit-report.json`, `screener-detail.json`, `.hg-synthesis*.json`, `index.html`, `methods-report.html`, `dashboard.html`, `package.json`, `package-lock.json`, `node_modules/`, `__pycache__/`, `panel-*.sqlite`, `panel-*.sqlite.enc`, `/schluessel/`, `.codex-deny.txt`.

The test goes through every data file git knows, in every folder, and through every place `.gitignore` keeps out; a file that is neither a store nor named here turns it red. It does not see a file a program writes outside the repository.

`external-data/exchange-quarters/cn-printed.json` stands only here and not in the JSON list: `tests/cn-printed-shadow-guard.test.js` forbids every file under `configs/` to name that store or its programs. `sideStoreList()` of `lib/snapshot-field-classes.js` therefore returns one more entry than `sideStores`, with `file: null` and this document as its place, so that no caller takes the list for complete. For the same reason these readers are missing in the list: `meta.ticker` (scripts/cn-printed-shadow-report.js:40); `timeseries.revenueQ[]` (scripts/cn-printed-shadow-report.js:41); `timeseries.revenueQ[].value` (scripts/cn-printed-shadow-report.js:41); `timeseries.revenueQEnds[]` (scripts/cn-printed-shadow-report.js:41); `timeseries.revenueQ[].source` (scripts/cn-printed-shadow-report.js:41).

Only in memory, never in a snapshot file, so not in the list: `secAnnual` (put beside the snapshot by `src/scoring/run-screener.js`), `exchangeFill` and the other marks of the exchange check, the years added from `configs/sourced-annual-years.json`, and the market-value hold for an old price. They arise in `prepareSnapshot` or later. The loader sits before that step.

## Programs that read snapshots today

"Call" is what has to change at the cut so that no vendor company figure gets through. Line numbers: commit `5bab2b00`.

### Scoring and export: must read through the loader

| Program | What it reads | Call that changes at the cut |
|---|---|---|
| `src/scoring/run-screener.js`:302, 422 | all snapshots, main and small caps | `readScoringSnapshot` (line 16): `officialSnapshot(raw, official)` between `JSON.parse` and `prepareSnapshot`. Every program that goes through `loadUniverse` or `loadSmallcapUniverse` follows by itself. |
| `scripts/write-findash-export.js`:511, 513 | one snapshot per card | both calls: `officialSnapshot(raw, official)` between `JSON.parse` and `prepareSnapshot` |
| `scripts/write-findash-export.js`:617 | all snapshots, only name, issuer key and price hold | read through the loader: name and issuer key are company fields |
| `scripts/write-findash-export.js`:1796, 1830 | small caps through `loadSmallcapUniverse` | none of its own |
| `scripts/write-rule40-export.js`:615 | all snapshots | `officialSnapshot(raw, official)` between `JSON.parse` and `prepareSnapshot` |
| `scripts/write-umsatz-vergleich-export.js`:404 | one snapshot per board row | `officialSnapshot(raw, official)` between `JSON.parse` and `prepareSnapshot` |
| `scripts/write-filter-universe.js`:509 | all snapshots | `officialSnapshot(raw, official)` between `JSON.parse` and `prepareSnapshot` |
| `scripts/write-bewertung-export.js`:196 | all snapshots | `officialSnapshot(raw, official)` between `JSON.parse` and `prepareSnapshot` |
| `scripts/write-board-history.js`:440 | one snapshot per board row | `officialSnapshot(raw, official)` between `JSON.parse` and `prepareSnapshot` |
| `scripts/write-excluded-list.js`:437 | all snapshots through `loadUniverse` | none of its own |
| `scripts/plausibilitaets-waechter.js`:251, 296 | one snapshot per board row | `officialSnapshot(raw, official)` between `JSON.parse` and `prepareSnapshot`; the guard has to see what the board saw |
| `src/scoring/calibrate.js`:254 | all snapshots through `loadUniverse` | none of its own |
| `scripts/freeze-smallcap-reference.js`:30, 42 | small caps through `loadSmallcapUniverse` | none of its own; the limits have to be learned again |
| `lib/druckenmiller/universe.js`:160; called by `scripts/druckenmiller-log-internals.js`:417 | all snapshots | `officialSnapshot(raw, official)` between `JSON.parse` and `prepareSnapshot` |
| `scripts/druckenmiller-13f.js`:74 | all snapshots, name and ticker | read through the loader |
| `scripts/build-findash-name-map.js`:192 | all snapshots, name and ticker | read through the loader |

### Writers and selection in the data run

| Program | What it reads | Call that changes at the cut |
|---|---|---|
| `pull-yahoo.js`:3988, 4043, 4078, 4093, 4657, 4922, 6133, 6234, 6247, 6262, 6386 | the stored snapshot of the firm before it is written again | stays on the raw store: the pull writes it. Company figures kept from the old file (`reloadHistory*`, `carriedForward`) fall away. |
| `lib/stale-quarter-reload.js`:182 through `scripts/plan-stale-quarter-reload.js`:35 | period ends and dates, to choose what to fetch again | the choice rests on period ends of the vendor; take them from the official store |
| `scripts/filter-snapshot-merge.js`:264, 280, 1113, 1231, 1353, 1414, 1704, 1984 | all snapshots: ticker, name, share count, statement figures to recognise one firm under two tickers | the comparison rests on company figures; it has to read them through the loader. Copying the files stays raw. |
| `scripts/fcf-ttm-overlay.js`:66, 85 | all snapshots; writes the cash-flow margin into them | falls away: official values are never written into the raw snapshot (plan 4.8) |
| `scripts/opinc-source-migrate.js`:312 | all snapshots; writes SEC operating income into them | falls away for the same reason |
| `lib/mcap-class-sum.js`:306 through `scripts/apply-mcap-class-sum.js`:20 | the listings of the class-sum table; writes the market value into them | the class sum moves into the size store of the loader (plan 4.3) |
| `scripts/refill-smallcap.js`:190, `scripts/reconcile-smallcap.js`:228 | size and state of the small caps, to choose listings | size through the loader |
| `scripts/prune-watchlist.js`:133 | market value and name, to drop listings | size and name through the loader |
| `scripts/build-secannual.js`:66, `scripts/build-secannual-smallcap.js`:53, `scripts/fetch-secbulk.js`:171, `scripts/roic-reliability.js`:206 | all snapshots, ticker and the fields that choose SEC filers | listing directory instead of the snapshot; these programs fill the official store and must not depend on the loader |

### Guards and reports

| Program | What it reads | Call that changes at the cut |
|---|---|---|
| `scripts/watch-annual-spikes.js`:887 | all snapshots | through the loader, else it watches figures no board shows |
| `scripts/watch-exchange-coverage.js`:90 | all snapshots: exchange name | through the loader |
| `scripts/watch-fx-sanity.js`:142 | all snapshots: market value, currencies, rate labels | through the loader |
| `scripts/watch-unrouted-quote.js`:76 | all snapshots: sector and industry | through the loader |
| `scripts/value-spot-check.js`:116, `scripts/value-open-items.js`:126 | market value, hand-table state | through the loader |
| `scripts/handtabellen-fristen-melden.js`:60 | market value against the hand table | falls away with the hand tables on vendor figures, else through the loader |
| `scripts/data-quality-report.js`:146 | all snapshots | through the loader |
| `scripts/exchange-check-report.js`:160, 303, `scripts/br-shadow-report.js`:123, `scripts/cn-printed-shadow-report.js`:175, `scripts/nse-shadow-report.js`:273 | compare the vendor with an exchange | stays raw on purpose: they measure the vendor. Never a source for a board. |
| `scripts/verify-freshness.js`:48 | first bytes of each file, only the fetch time | none, technical field |
| `scripts/mcap-classes-shadow-report.js`:48 | listings of the class registry | through the loader |

### Replays, probes and single studies, started by hand

They change nothing on a board. At the cut they either go through the loader or say in their output that they measure the vendor: `scripts/cycle-ramp-compare.js`:96; `scripts/g31-replay.js`:197; `scripts/gqs00-equivalence.js`:145; `scripts/gqs00-freeze.js`:535; `scripts/p115-jahrespaare-vorher-nachher.js`:354; `scripts/qc-overlap.js`:58; `scripts/qc-rho-k2.js`:61; `scripts/score-digest.js`:55; `scripts/sourced-annual-years-replay.js`:106; `scripts/handtabelle-drift-replay.js`:71, 81; `scripts/financial-corrections-replay.js`:204; `scripts/durchsatz-lesehilfe.js`:73, 93; `scripts/source-priority-fixture.js`:24; `scripts/check-restored-null-cap-pulls.js`:45; `scripts/einmalertrag-trefferquote.js`:103, 164, 230; `scripts/f1-burnverschiebung.js`:48; `scripts/f1-rekonstruktions-kipppunkte.js`:159; `scripts/f4-quartalsvergleich.js`:55, 74, 161; `scripts/probe-auflage1-messlauf.js`:211; `scripts/probe-datenplausibilitaet.js`:55; `scripts/probe-dedup-fingerprint.js`:105; `scripts/probe-emittenten-zwillinge.js`:104; `scripts/probe-fingerprint-zensus.js`:136; `scripts/probe-issuer-branchenkonflikt.js`:40; `scripts/probe-issuer-strict-key-punct.js`:45; `scripts/probe-jahresreihen-alter.js`:61; `scripts/t-jahresausreisser-klassifikation.js`:51; `scripts/t-kdrift-signatur.js`:54; `scripts/t-veraltung-zwei-definitionen.js`:51, 107; `scripts/t135-paritaetsluecke.js`:41; `scripts/t139-marketcap-herkunft.js`:72; `scripts/t140-perioden-enden-gegenprobe.js`:79; `scripts/t168-layer-diff.js`:248; `scripts/t178-reihen-zwillinge.js`:61; `scripts/t196-enden-zensus.js`:46; `scripts/t331-fundamentaluhr-wellen.js`:31; `scripts/tag229a-stale-snapshot-verify.js`:74, 183; `scripts/yahoo-q4-known-cases-board-replay.js`:36; `scripts/yahoo-q4-known-cases-replay.js`:28; `scripts/yahoo-revenue-outage-before-after.js`:53; `scripts/yahoo-shares-outage-before-after.js`:60, 90; `scripts/t322-ads-verhaeltnis-optionen.js`:73; `scripts/tagesdifferenz.js`:18, 160; `scripts/ab-computed-margin.js`:270.

Only the manifest or the number of files, no field of a firm: `scripts/check-pull-stats.js`, `scripts/coverage-gate.js`, `scripts/ccy-alarm-gate.js`, `scripts/merge-shard-manifests.js`, `scripts/plan-check.js`, `scripts/heartbeat-preis-abdeckung.js`, `scripts/count-basic-coverage.js` and two inline commands in `.github/workflows/daily-pull.yml`. The Python programs `scripts/early-detection-*.py` use the word snapshot for other files; they were searched, not read line by line.

## Checking a new day

`node scripts/snapshot-field-classes-report.js --snapshots=<folder>` prints the number of paths per class and stops with exit 1 at a path without a class. With `--write-fixture --day=YYYY-MM-DD` it renews the path inventory of the test. `node tests/snapshot-field-classes.test.js` runs without snapshots.

Open point: no workflow calls the report yet. Until one does, a new vendor field that only a real answer brings out is seen by nobody. The test runs the mapper, the class sum and the size carrier with made-up answers; it does not see a field that needs another answer, a name computed at run time, or a block copied whole from the vendor.

## The loader

`officialSnapshot(raw, official)` in `lib/official-snapshot.js` returns `{ snapshot, sources, empty }`: a new object, the label per filled path, the reason per emptied path. Market data, estimates and technical fields of the stored snapshot are carried over. Every company field is emptied first and filled only from `official`. No company field of the stored snapshot is read, not even to compare; the test replaces all of them by other values and gets the same result. No program uses the loader yet; a guard test says so.

### What the caller hands in

`official` holds the records of one listing. Every part is optional; a missing part leaves its fields empty with the reason `store-not-given`.

| Part | Shape | Fills |
|---|---|---|
| `statements` | one record of `lib/sec-official-statements.js` | annual and quarterly series, balance, `metrics.revenueTTM`, `revenueGrowthYoY`, `grossMargin`, `operatingMargin`, `ebitda`, `fcfMarginTTM`, period ends, `meta.mostRecentQuarter`, currency fields |
| `fx` | `{ rates: { CAD: … } }`, each the result of `usdPerUnit()` of `lib/official-fx.js` for the data day | nothing of its own; without it a foreign amount stays empty |
| `size` | the `evidence` object, result of `sizeEvidence()` of `lib/official-size.js`, not the whole row of its listing file; `marketCap` carries `source`, `accn`, `countDay`, `priceDay`, and beside it `cik`, the firm whose shares were counted | `marketCap.value`, `source`, `asOf`; refused when one of the four is missing or `cik` is not the one of `listing` |
| `sector` | result of `sicSector()` | `meta.sector`, `meta.industry` |
| `dates` | result of `reportDates()` | `meta.filingDate`; a newer filed report than the one in `statements` empties all statement figures |
| `admission` | `{ admitted, failedPoints, notes, evidence }` | nothing; the verdict stays with the caller |
| `listing` | `{ ticker, cik, source, asOf }`, `source` names a directory of the exchange or the SEC | `meta.ticker`, `identifier.value`; without this part both stay empty, and so does the market value; once it is handed in, `statements`, `sector` and `dates` need its `cik` too |

The ticker is a company field, so the loader does not take it from the stored snapshot. The caller knows it from the listing directory, which is also how it finds the snapshot file and the store records, and hands it in as `listing`. A listing part without a source, or whose source names the vendor or the snapshot, is refused. The loader reads only the text of `source`; that the key really comes from that directory is the caller's duty. If a part names another ticker, it is refused. If `statements`, `sector`, `dates`, `listing` or the evidence of `admission` name different SEC numbers, all of statements, size, sector and dates are refused: nobody can say which one is right. A sector whose code is not the one of the statement record is refused too.

Once a listing is handed in, its number decides for `statements`, `sector` and `dates` as well. Reasons: `listing-names-no-firm` (`listing.cik` missing), `listing-number-unreadable` (a text such as `CIK0000001750`; only one to ten digits count), `listing-cannot-be-used` (the listing itself is refused), `part-number-unreadable`, `part-names-no-firm` (`statements` or `dates` without a number), `parts-of-different-firms` (another number). The record of `sicSector()` carries no number, so a sector without one passes; only its code, compared with the statement record, ties it to the firm. When no listing is handed in at all (`undefined` or `null`), the interface allows that and the older behaviour holds: these three parts are filled as they come, compared only with each other, and an unreadable number counts as none. The switch must therefore always hand in the listing.

The size record is compared by itself: `size.cik` has to be the `cik` of `listing`. Reasons: `size-of-another-firm`, `size-names-no-firm` (null; the older shape of the record without the field counts as null), `listing-names-no-firm-for-the-size`. Only the size fields stay empty then. The field exists since commit 2cbc6c34 of the size branch (PR #234); the fixture of the test is an older record with the field added by hand, the run below used the real ones. The number of the listing stands beside the ticker in the SEC directory `company_tickers_exchange.json`; the caller hands it in, the loader does not take it from `statements` or `dates`, because then it would compare a record with its neighbour instead of the directory.

What stays with the caller: that `fx` belongs to the data day; that a part without a number of its own (`sector`, above all when the statement record has no code) belongs to the listing; that the number in `listing` is right. The first ten digits of a filing number do not help: they name whoever sent the filing in, and 557 of the 1,470 real size records carry the number of an agent. A lower bound of the market value (`size.marketCapLowerBound`) is evidence for the admission; it is written nowhere into the snapshot.

### Rules

- Label: source, filing numbers, concepts, period, unit. A record that lacks one is refused, the reason names the missing part. A sector comes from a code and a map version, a listing key from a directory and its day; they have no filing number.
- A sum, growth rate, margin or EBITDA of the store carries no full label of its own. It is taken over only when it follows again from labelled figures of the same record; the label then lists all filings behind it.
- Groups (plan 4.1): quarters, annual income figures, cash flows, balance, shares. Two units inside one group empty the whole group. A single missing item stays its own gap with its reason. A figure that needs two groups needs both.
- A quarter the store left empty stays empty, even when the store names a difference beside it. Only the sum of four quarters may use that difference, because the rounding cancels out there.
- A series ends at the first gap, because readers find the year before by position.
- Rows are checked before any figure is read: every row has an end, they run from new to old without a repeat, no block starts after the newest report (seven days of tolerance), and the quarters start at it. If not, the whole block is refused, never sorted or shifted. Not one of the 1,805 usable records of the day breaks a rule.
- Years have to include the newest fiscal year end the record marks: the end of the newest report when its form is 10-K (20-F, 40-F), and any balance sheet with `yearEnd` true. If the first year row is more than seven days older, or there is no row, all years and their balance sheets are refused with `newest-year-has-no-row`; the year before never moves to the first place. On the day 114 of the 1,805 records have an annual report as the newest, all with both marks and a row of that year; 45 have no year and no such mark; no figure is lost. Limit: when a year row is missing and the record has neither the form nor a year-end balance sheet for it, the loader cannot notice it.
- Refused years feed nothing else: twelve months taken from a printed year, and the margins and EBITDA built on them, fall for the same reason as the block or the group.
- A figure whose own end is more than seven days from the end of its row is refused. Twelve months and EBITDA have the currency of the statement as unit, margins and growth have percent. Twelve months taken from a printed year have to stand in the row of that year with the same amount and unit (all 746 of the day do). An amount that is wrong by the same factor in both places cannot be noticed here.
- A firm that files in dollars gets `meta.fxConverted` true and `meta.fxRateApplied` 1, as `_convertSnapshotToUSD` in `pull-yahoo.js` writes them (4,876 of 4,876 on the day). `scripts/watch-annual-spikes.js` and `scripts/filter-snapshot-merge.js` need the rate.
- Amounts are converted once, with a rate at most ten days old. Growth, margins and share counts are not converted.
- An unknown path does not pass; its reason is `unknown-path`.
- `totalCash` is filled only when the concept of the printed line is `CashAndCashEquivalentsAtCarryingValue`, `Cash` or `CashAndDueFromBanks`; any other concept gives `cash-line-is-another-quantity`. Newest balance sheet of the store: 1,631 of 1,713 filled firms keep the figure, 82 lose it. The loader fills only year-ends: at the newest year-end 1,588 of 1,670 keep it, 82 lose it; over all years 344 of 7,103 figures drop out, and 51 firms have years of both kinds, so their series has gaps.
- Not filled yet: ratios the store does not carry (`not-calculated-yet`), total debt (`definition-not-decided`), fields without a store (`no-store-yet`).
- `metrics.*.asOf` of a filled figure is its filing day. The three gate times pass unchanged; only `marketCap.asOf` changes, and only when the market value is filled: it is then the price day of the official record. `marketCap.regularMarketTime` still describes the vendor's quote.
- Market fields inside a removed block (closes and rates of the class sum) go with the block: `belongs-to-removed-block`.
- When the quote currency was only assumed, the price, its currency and rate and the two price targets are emptied: `quote-currency-assumed`. On the frozen day no snapshot carried that mark. A later price-only run removes the mark when its quote names a currency, but leaves `meta.tradingCurrency` and the price targets as they were guessed; so a `meta.tradingCurrencyOriginal` that differs from `meta.tradingCurrency` counts as assumed too. No field says where a name came from. On the day the two never differ (equal in 15,608 of 16,155 snapshots; the others have no `meta.tradingCurrencyOriginal`).

### Limit: the fetch times say nothing about official figures

`meta.fetchedAt` and `meta.asOf` only say when the old snapshot was fetched. No rule may measure the age of an official figure by them; the period day (`end`) and the filing day (`filed`) in `sources` count for that. `meta.fundamentalsAsOf` is such a fetch time too.

Open point before the switch: these rules do so today (lines at commit `5bab2b00`; found by a search for the three names, then read).

| Rule | What it does with the fetch time |
|---|---|
| `lib/exchange-quarter-check.js`:332 | Compares it with the age of the exchange store; decides whether an exchange figure is used. |
| `lib/exchange-quarter-check.js`:673, 703 | A printed Chinese report or a Taiwanese reading counts only when it is not newer than the snapshot. |
| `lib/financial-known-cases.js`:522 | A filed figure fills a gap only when the snapshot was fetched after the filing. |
| `lib/sourced-annual-years.js`:68 | Takes it as the data day when the run names none: has the added year been published, is its review overdue. |
| `lib/market-cap-guard.js`:64, `lib/ads-hand-table.js`:65, `lib/handtabellen-fristen.js`:160 | Validity of a hand-table row on the market value. They use `marketCap.asOf` first, `meta.asOf` only when that is missing. |
| `lib/mcap-classes-shadow.js`:57 | Gives it out as the day of the share count. |
| `lib/mcap-class-sum.js`:255 | Names `meta.fundamentalsAsOf` as the day of the vendor's share total in a text. |
| `scripts/write-filter-universe.js`:343, `scripts/write-bewertung-export.js`:123 | The date shown beside a row is the oldest of `meta.fundamentalsAsOf` (else `meta.asOf`) and the metric times, so it would date official figures by the vendor's fetch. |
| `scripts/write-board-history.js`:535 | Stored with the board row as its fetch time. |
| `scripts/reconcile-smallcap.js`:124, `scripts/prune-watchlist.js`:160 | Only a fresh, or only an old, snapshot lets a listing go. |
| `scripts/verify-freshness.js`:34, 35 | Freshness gate of the data run: it would stay green while the official figures are old. |
| `scripts/plausibilitaets-waechter.js`:270 | Age of the price behind the market value, `meta.asOf` only when `marketCap.asOf` is missing. |

Not in the table: `pull-yahoo.js`:387, 6881, `lib/stale-quarter-reload.js`:119, `lib/reload-history.js`:98 and `scripts/fcf-ttm-overlay.js`:267 decide with it what to fetch from the vendor again. That is what the time says, as long as they stay on the raw store.

### Open points before the switch

None of these is changed here; the first one is a change of method with its own before and after. Lines at commit `5bab2b00`.

1. **An empty newest year is skipped in silence.** `src/scoring/engine.js`:112, 133, `src/scoring/lamps.js`:57, 74, 81, 84 and `src/scoring/overview.js`:145, 146 take the newest year that has a figure, however old. Same pattern, effect not measured: `src/scoring/engine.js`:144, `src/scoring/lamps.js`:96, 162, 163, 183, `src/scoring/axes.js`:565, `src/scoring/router.js`:126. At the switch "newest year empty" has to count as unknown.
   - Own count on the day, 1,754 listings with official years: 132 have an empty newest `annualFCF` and an older one; for 145 the cash and the cash flow of `cashRunwayQuarters` come from two different years, for 39 of them with a negative cash flow. The second blind review counts 139 of 1,844 and 41; its basis was not reproduced.
   - ORCL: free cash flow is empty for fiscal 2026, 2025 and 2024, so fiscal 2023 decides and the firm reads as profitable; the vendor figure for 2026 is negative.
   - ANDE: cash of 2024 over the cash flow of 2025 gives 40.0 quarters, the vendor's pair of 2025 gives 7.0.
   - According to the review, 9 firms on software and health care change their track; not counted here.
2. **Wrong reason for the one-off forecast.** `src/scoring/lamps.js`:770 answers `nichtAnwendbar` ("the source names no change") when `growth` is missing. The loader removes `external.revenueEstimates.{period}.growth` as a company field, so the sentence would be false for every such row.
3. **Two market fields give something away by being there.** The full pull writes `meta.tradingCurrencyOriginal` and `meta.tradingFxRateApplied` only when the quote currency differs from the reporting currency; the price-only run writes them always. On the day all 273 fully pulled snapshots with the fields have two currencies and all 542 without them have one.
4. **Wrong origin in the export.** `lib/export-provenance.js`:152 names `vendor` and "Yahoo Finance" for every revenue cell without a mark of its own, also when the loader filled it.
5. **The fifth quarter is not always the quarter of the year before** (older note, not caused by the loader). Of the 1,756 records with five quarters in an unbroken series, two changed their fiscal year: at Ferguson the fifth quarter ended 334 days before the newest one (2025-10-31 against 2026-09-30), at Aehr Test Systems 392 days (2025-08-29 against 2026-09-25). A reader that picks by place compares wrong periods there. `jahresVergleichIdx` in `src/scoring/snapshot.js`:288 goes by the end date with 15 days of tolerance and finds no partner for either; it falls back to the place only when an end date is missing. The growth rate of the loader goes by date too: filled for Ferguson against 2025-09-30, empty for Aehr.

### Frozen day

All 16155 snapshots went through, without a store and with the statement records of the linked SEC filers; no unknown path. Those statement figures are not released, so nothing here says that they are right.

A comparison that does not use the class list went through every field of the result. A field with the vendor's value at the same place had to be one the writer in the source shows to be a clock of our run, a constant, a quote or an analyst figure; any other field had to have a label whose record holds that value. Both runs: 0 fields without such a proof. With one company field let through on purpose (`meta.industry`, `metrics.pe.value`) the comparison turned red.

What it cannot prove: that the official values are right; that a market or estimate field is free of company knowledge in its content; that an official value equal to the vendor's was not also copied (the label is checked against the record, not the route); anything about a field that did not occur that day.

### Names that differ between the stores and this interface

Nothing is mapped silently. Two points are settled, the others need a decision by the owner of the interface.

- `size`: settled. The size branch (PR #234) writes `source`, `accn`, `countDay` and `priceDay`, since commit 2cbc6c34 also `cik`. Its run with that field over 4,317 listings, each `evidence` object handed in as it is: all 1,470 full values pass, 1,785 stay empty with the reason of the size store, and 1,062 are refused as `size-names-no-firm` because `cik` is null (`no-cik`); none of these had a value. None of the 273 lower bounds appears in a snapshot or a label.
- `statements`: no cell carries `state`; it stands only in the listing file. Margins and EBITDA name no filing, sums and growth name filings (`accns`) but no concept or form.
- `sector`: no source and no day in the record; `state` is `mapped` or `ungeklaert`. The listing file uses other names (`sectorOfficial`, `industryOfficial`).
- `admission`: settled, `{ admitted, failedPoints, notes, evidence }` as `lib/official-admission.js` of the admission branch (commit 1b0fd580) returns it, for the caller only, like `size.marketCapLowerBound`.
- `scripts/sec-official-boards.js` on the statement branch has a function of its own called `officialSnapshot` with other rules (it keeps the vendor's identity and sector). One of the two names should go.
