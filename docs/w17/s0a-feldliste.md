# W17 step s0a: field list of the snapshots

What it is: `configs/snapshot-field-classes.json` gives every single field of a snapshot exactly one class. `lib/snapshot-field-classes.js` loads it; `fieldClassOf(path)` returns the entry or throws. Nothing in the scoring or export chain uses the list yet. The loader (part 2) will: it empties every `company` field and fills it only from official records (plan 4.1, 4.8).

| Class | Paths | In no snapshot of 2026-12-19 | Dropped at the cut |
|---|---|---|---|
| company | 484 | 71 | 219 |
| market | 21 | 4 | 0 |
| estimate | 38 | 0 | 0 |
| technical | 48 | 3 | 0 |
| all | 591 | 78 | 219 |

The day: 16155 snapshots of 2026-12-19, 513 collapsed paths. A snapshot is one listing, not one firm. A path says that a field occurs, not how many listings hold it; that count stands in `tests/fixtures/snapshot-field-paths.json`.

## How the paths were found

1. A program walked through all snapshots, one at a time, down to the last value. An empty block or an empty list counts as a field of its own.
2. Array positions become `[]`. Four named groups are collapsed, each with its reason in `mapKeys` of the list:
   - `….{period}` (period): Yahoo's period codes (0q, +1q, 0y, +1y on the frozen day). pull-yahoo.js copies any code the vendor sends, so the set is open; the fields below a code are the same for every code.
   - `meta.statementPeriods.{series}` (series): One list of period records per statement series, always the same record. The series are named one by one, so a new series is an unknown path.
   - `{cell}.…` (cell): The evidence block of a hand table hangs on any statement cell, on the archived copy of a cell and on a held metric, always with the same keys. The keys of the block are listed one by one.
   - `{cell}.…` (nested): originalVendorRow is a copy of the cell as it stood before; a second correction nests the first one, to any depth.
3. Paths no snapshot of the day holds (78), by the way they were found:
   - writer in the source: 50, for example `annual`, `annual.annualOpIncYahoo[]`, `marketCap.classSum.legs[].labelDe`
   - shape a hand-table hold gives this cell: 9, for example `annual.annualCapex[].value`, `annual.annualDepreciation[].value`, `annual.annualDividendsPaid[].value`
   - seen when the pull tests ran with a recorder: 6, for example `marketCap.belowFloor`, `marketCap.floorUsd`, `marketCap.usdOrigin.currency`
   - key of the hand-table config that no row of the day carries: 7, for example `meta.financialDataIssue.sources[].closingBalance`, `meta.financialDataIssue.sources[].companyfactsUrl`, `meta.financialDataIssue.sources[].literalAmounts`
   - mapper field that was null or absent for every firm of the day: 6, for example `metrics.dividendStatus`, `metrics.fcfMarginTTM`, `metrics.sbcRatio.asOf`

Ways used: search for assignments in `pull-yahoo.js` and the other writers, a run of the mapper, the keys of the hand tables, and 176 tests of the pull with a recorder on every written snapshot. Not findable this way: a key the vendor would send new inside a block that is copied as a whole, and a branch that neither the day nor a test reaches. For both the report script is the net: it stops at a path without a class.

## Reading an entry

- `writer`, `readers`: file:line at commit `962914d`. For a field inside a block the readers of the block are named. The first true read per file is given, not every read.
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
| `meta.fetchedAt`, `meta.asOf`, `marketCap.asOf` | technical | The task names the fetch time as technical. But the probe shows an effect, see below. |
| `…originalVendorRow.asOf`, `meta.fcfMarginTTMOld.asOf`, `yahooQ4Correction.vendorAsOf` | company | In doubt. Fetch times, but the block exists only where a vendor figure was replaced. |

## Probe: does a technical field change a result?

392 snapshots of the frozen day: 200 drawn at random (seed `s0a-2026-12-22`), 150 drawn from the firms of the hand tables and exchange stores, 42 with a rare field. Every technical field was removed, set to null, replaced by another text and by another valid value (a time 400 days earlier, another number). After each of the 61,140 changes three things were compared with the unchanged snapshot: the result of `prepareSnapshot` without the technical fields, the three routes, and the scoring of the single row with the growth, quality and small-cap formulas.

- 45 of 48 technical fields occurred. Not on the day, so not probed: `metrics.sbcRatio.asOf`, `meta._lampErrors`, `meta._lampErrorNames[]`.
- No technical field changed a route.
- 39 of the 45 changed nothing.
- `metrics.ebitdaMargins.asOf`, `metrics.grossMargin.asOf`, `metrics.pe.asOf` changed no scoring. On 8 listings with a withheld metric the same time is copied into the evidence block, and only that copy changed.
- Three fetch times changed results, because rules compare them with a date. They carry the mark `gate`:
  - `meta.fetchedAt`: scoring changed for 33 of the 200 random listings when the time was missing or unreadable. Without a valid time the exchange stores count as too old, and the revenue growth changes, for some with its sign. 31 of the 33 have a mainland Chinese or Taiwanese ticker, the other two are 2676.HK and ZTCOF. A valid but older time changed 3 listings of the hand tables.
  - `meta.asOf`: 14 of 200; the day of the snapshot is compared with the notice of the printed Chinese report and the first reading of the Taiwanese one. All 14 are Chinese or Taiwanese.
  - `marketCap.asOf`: 2 of 200 in the prepared snapshot, none in the scoring; among the hand-table firms 1 changed in the scoring too. A hand-table row on the market value is valid from or until a day.

By the letter of the task a technical field that changes a result is wrongly classed; by its definition the fetch time is technical. These three stay technical, because they say nothing about the firm, and because emptying them like a company field would switch off the exchange figures. The loader has to pass them on unchanged and must never replace them with an empty value.

Not covered: the exports (they show the oldest or newest fetch time as a date), the learned limits, which need all firms at once, and the watch programs.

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
| `external-data/my-secannual.json` | company | Annual statement rows, Malaysia. No program of the repository names this file. | annual reports | no program | none |
| `external-data/jp-edinet-index.json` | company | Finding aid: which EDINET document belongs to which firm. | EDINET | `scripts/build-jpannual.js` | `scripts/build-jpannual.js` |
| `external-data/sec-annual-bulk.jsonl` | company | Annual figures of SEC filers for the profit streak and the return-on-capital check. | SEC company facts | `scripts/fetch-secbulk.js` | `src/scoring/profit-streak.js`, `scripts/roic-reliability.js` |
| `external-data/sec-xbrl/` | company | Cache of the SEC company facts, one file per firm, with _manifest.json. | SEC company facts | `pull-sec-xbrl.js` | `scripts/build-secannual.js`, `scripts/build-secannual-smallcap.js` |
| `external-data/fcf-ttm-sec.json` | company | Cash-flow margin of the last twelve months. | SEC company facts | `scripts/fcf-ttm-overlay.js` | `scripts/fcf-ttm-overlay.js` |
| `external-data/fcf-ttm-vendor.json` | company | Cash-flow margin of the last twelve months, all other firms. | Yahoo; removed at the cut | `scripts/fcf-ttm-overlay.js` | `scripts/fcf-ttm-overlay.js` |
| `external-data/exchange-quarters/cn.json` | company | Quarter figures: China. | Eastmoney | `scripts/fetch-exchange-quarters.js` | `lib/exchange-quarter-check.js` |
| `external-data/exchange-quarters/tw.json` | company | Quarter figures: Taiwan. | MOPS | `scripts/fetch-exchange-quarters.js` | `lib/exchange-quarter-check.js` |
| `external-data/exchange-quarters/in.json` | company | Quarter figures: India. scripts/nse-shadow-report.js reads it by the path that scripts/fetch-nse-quarters.js exports. | NSE | `scripts/fetch-nse-quarters.js` | none |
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
| `board-history/_gate-calibration.json` | company | Measured limits of the board-change guard. Data file; hidden in the clone, so its content was not read. | calculated from earlier boards, so from Yahoo figures today | no program | `scripts/write-board-history.js` |
| `fx-rates.json` | market | Exchange rates. | Yahoo; ECB and Fed H.10 at the cut (plan 4.4) | `scripts/refresh-fx.js` | `pull-yahoo.js` |
| `prices/` | market | Daily closes per listing. | Yahoo prices | `pull-historical-prices.js`, `scripts/backfill-prices.js`, `scripts/merge-price-shards.js` | `lib/frozen-close.js`, `lib/price12m.js`, `scripts/write-board-history.js`, `scripts/write-findash-export.js`, `scripts/update-ath-state.js` |
| `earnings-calendar.json` | company | Date of the next report per firm. In doubt company: the firm sets the date. | Yahoo | `pull-earnings-dates.js` | `pull-yahoo.js`, `scripts/write-findash-export.js`, `scripts/write-filter-universe.js`, `scripts/write-board-history.js`, `scripts/write-rule40-export.js` |
| `watchlist.json` | company | Listings to pull, with name, sector hint and size. | Yahoo and exchange lists | `refresh-universe.js` | `scripts/write-filter-universe.js`, `pull-yahoo.js` |
| `watchlist-smallcap.json` | company | The same for small caps. | Yahoo and exchange lists | `build-smallcap-universe.js` | `src/scoring/run-screener.js`, `scripts/write-findash-export.js` |
| `configs/financial-known-cases.json` | company | Hand table: checked figures or verdicts on single firms. Rows that correct a Yahoo figure lose their object at the cut (plan 4.8). | filings read by hand | no program | `lib/financial-known-cases.js` |
| `configs/yahoo-q4-known-cases.json` | company | Hand table: checked figures or verdicts on single firms. Rows that correct a Yahoo figure lose their object at the cut (plan 4.8). | filings read by hand | no program | `lib/yahoo-q4-known-cases.js` |
| `configs/statement-currency-hand-table.json` | company | Hand table: checked figures or verdicts on single firms. Rows that correct a Yahoo figure lose their object at the cut (plan 4.8). | filings read by hand | no program | `lib/statement-currency-hand-table.js` |
| `configs/reporting-currency-hand-table.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/reporting-currency-hand-table.js` |
| `configs/ads-hand-table.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/ads-hand-table.js` |
| `configs/share-count-hand-table.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/ads-hand-table.js` |
| `configs/mcap-class-sum.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/mcap-class-sum.js` |
| `configs/sourced-annual-years.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/sourced-annual-years.js` |
| `configs/hk-interim-filed.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/hk-interim.js` |
| `configs/sec-annual-corrections.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/sec-annual-corrections.js` |
| `configs/overview-known-cases.json` | company | Hand table: checked figures or verdicts on single firms. | filings read by hand | no program | `lib/overview-known-cases.js` |
| `configs/market-cap-floors.json` | technical | Size floors of the boards, two fixed amounts. | set by us | no program | `lib/market-cap-guard.js`, `pull-yahoo.js`, `scripts/write-findash-export.js`, `scripts/write-umsatz-vergleich-export.js` |
| `external-data/exchange-quarters/cn-printed.json` | company | Quarter figures: China, printed reports for the cross-check. | CNINFO | `scripts/fetch-cn-printed.js` | `lib/exchange-quarter-check.js`, `scripts/cn-printed-shadow-report.js` |

`external-data/exchange-quarters/cn-printed.json` stands only here and not in the JSON list: `tests/cn-printed-shadow-guard.test.js` forbids every file under `configs/` to name that store or its programs. For the same reason these readers are missing in the list: `meta.ticker` (scripts/cn-printed-shadow-report.js:40); `timeseries.revenueQ[]` (scripts/cn-printed-shadow-report.js:41); `timeseries.revenueQ[].value` (scripts/cn-printed-shadow-report.js:41); `timeseries.revenueQEnds[]` (scripts/cn-printed-shadow-report.js:41); `timeseries.revenueQ[].source` (scripts/cn-printed-shadow-report.js:41).

Only in memory, never in a snapshot file, so not in the list: `secAnnual` (put beside the snapshot by `src/scoring/run-screener.js`), `exchangeFill` and the other marks of the exchange check, the years added from `configs/sourced-annual-years.json`, and the market-value hold for an old price. They arise in `prepareSnapshot` or later. The loader sits before that step.

## Programs that read snapshots today

"Call" is what has to change at the cut so that no vendor company figure gets through. Line numbers: commit `962914d`.

### Scoring and export: must read through the loader

| Program | What it reads | Call that changes at the cut |
|---|---|---|
| `src/scoring/run-screener.js`:302, 422 | all snapshots, main and small caps | `readScoringSnapshot` (line 16): `officialSnapshot(raw, official)` between `JSON.parse` and `prepareSnapshot`. Every program that goes through `loadUniverse` or `loadSmallcapUniverse` follows by itself. |
| `scripts/write-findash-export.js`:511, 513 | one snapshot per card | both calls: `officialSnapshot(raw, official)` between `JSON.parse` and `prepareSnapshot` |
| `scripts/write-findash-export.js`:617 | all snapshots, only name, issuer key and price hold | read through the loader: name and issuer key are company fields |
| `scripts/write-findash-export.js`:1796, 1830 | small caps through `loadSmallcapUniverse` | none of its own |
| `scripts/write-rule40-export.js`:615 | all snapshots | `officialSnapshot(raw, official)` between `JSON.parse` and `prepareSnapshot` |
| `scripts/write-umsatz-vergleich-export.js`:404 | one snapshot per board row | `officialSnapshot(raw, official)` between `JSON.parse` and `prepareSnapshot` |
| `scripts/write-filter-universe.js`:468 | all snapshots | `officialSnapshot(raw, official)` between `JSON.parse` and `prepareSnapshot` |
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
| `pull-yahoo.js`:3919, 3974, 4009, 4024, 4588, 4853, 6032, 6133, 6146, 6160, 6284 | the stored snapshot of the firm before it is written again | stays on the raw store: the pull writes it. Company figures kept from the old file (`reloadHistory*`, `carriedForward`) fall away. |
| `lib/stale-quarter-reload.js`:182 through `scripts/plan-stale-quarter-reload.js`:35 | period ends and dates, to choose what to fetch again | the choice rests on period ends of the vendor; take them from the official store |
| `scripts/filter-snapshot-merge.js`:264, 280, 1113, 1231, 1353, 1414, 1704, 1984 | all snapshots: ticker, name, share count, statement figures to recognise one firm under two tickers | the comparison rests on company figures; it has to read them through the loader. Copying the files stays raw. |
| `scripts/fcf-ttm-overlay.js`:65, 84 | all snapshots; writes the cash-flow margin into them | falls away: official values are never written into the raw snapshot (plan 4.8) |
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

They change nothing on a board. At the cut they either go through the loader or say in their output that they measure the vendor: `scripts/cycle-ramp-compare.js`:96; `scripts/g31-replay.js`:197; `scripts/gqs00-equivalence.js`:145; `scripts/gqs00-freeze.js`:535; `scripts/p115-jahrespaare-vorher-nachher.js`:354; `scripts/qc-overlap.js`:58; `scripts/qc-rho-k2.js`:61; `scripts/score-digest.js`:55; `scripts/sourced-annual-years-replay.js`:106; `scripts/handtabelle-drift-replay.js`:71, 81; `scripts/financial-corrections-replay.js`:204; `scripts/durchsatz-lesehilfe.js`:73, 93; `scripts/source-priority-fixture.js`:24; `scripts/check-restored-null-cap-pulls.js`:45; `scripts/einmalertrag-trefferquote.js`:103, 164, 230; `scripts/f1-burnverschiebung.js`:48; `scripts/f1-rekonstruktions-kipppunkte.js`:159; `scripts/f4-quartalsvergleich.js`:55, 74, 161; `scripts/probe-auflage1-messlauf.js`:211; `scripts/probe-datenplausibilitaet.js`:55; `scripts/probe-dedup-fingerprint.js`:105; `scripts/probe-emittenten-zwillinge.js`:104; `scripts/probe-fingerprint-zensus.js`:136; `scripts/probe-issuer-branchenkonflikt.js`:40; `scripts/probe-issuer-strict-key-punct.js`:45; `scripts/probe-jahresreihen-alter.js`:61; `scripts/t-jahresausreisser-klassifikation.js`:51; `scripts/t-kdrift-signatur.js`:54; `scripts/t-veraltung-zwei-definitionen.js`:51, 107; `scripts/t135-paritaetsluecke.js`:41; `scripts/t139-marketcap-herkunft.js`:72; `scripts/t140-perioden-enden-gegenprobe.js`:79; `scripts/t168-layer-diff.js`:248; `scripts/t178-reihen-zwillinge.js`:61; `scripts/t196-enden-zensus.js`:46; `scripts/t331-fundamentaluhr-wellen.js`:31; `scripts/tag229a-stale-snapshot-verify.js`:74, 183; `scripts/yahoo-q4-known-cases-board-replay.js`:36; `scripts/yahoo-q4-known-cases-replay.js`:28; `scripts/yahoo-revenue-outage-before-after.js`:53; `scripts/yahoo-shares-outage-before-after.js`:60, 90; `scripts/t322-ads-verhaeltnis-optionen.js`:73; `scripts/tagesdifferenz.js`:407; `scripts/ab-computed-margin.js`:270.

Only the manifest or the number of files, no field of a firm: `scripts/check-pull-stats.js`, `scripts/coverage-gate.js`, `scripts/ccy-alarm-gate.js`, `scripts/merge-shard-manifests.js`, `scripts/plan-check.js`, `scripts/heartbeat-preis-abdeckung.js`, `scripts/count-basic-coverage.js` and two inline commands in `.github/workflows/daily-pull.yml`. The Python programs `scripts/early-detection-*.py` use the word snapshot for other files; they were searched, not read line by line.

## Checking a new day

`node scripts/snapshot-field-classes-report.js --snapshots=<folder>` prints the number of paths per class and stops with exit 1 at a path without a class. With `--write-fixture --day=YYYY-MM-DD` it renews the path inventory of the test. `node tests/snapshot-field-classes.test.js` runs without snapshots.
