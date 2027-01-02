# W17 step 6: the official US parts put together and scored once (shadow)

Data day 2026-12-19, SEC filing list fetched 2026-12-22. Nothing in the daily run, the export or the boards reads this. Listing = one
ticker; in this run every listing is its own firm. Numbers come from one local run and are not released figures.

| File | Task |
| --- | --- |
| `scripts/official-snapshot-shadow.js` | Collects the parts per listing, calls the one loader, writes the records, runs the scoring on them; refuses an output folder inside a checkout |
| `lib/official-parts.js` | Adapters where a part has another shape than the loader takes, and what a track rests on (report only) |
| `lib/official-record.js` | How the scoring recognises an official record, and what a lower bound of the size proves |
| `scripts/official-poison-run.js`, `tests/official-poison.test.js` | Poison test of plan 4.8 number 2, over all listings and on 32 firms |
| `tests/official-scoring.test.js` | The two scoring rules below, one check per reader of the market value |

## What is filled from where

| Fields | Source | Empty when |
| --- | --- | --- |
| Revenue, profit lines, cash flow, investments, balance sheet, shares per year, all their end dates | Statements in 10-K and 10-Q (`lib/sec-official-statements.js`) | The line is not on the statement or not understood; the reason is kept per field |
| Twelve months, growth, margins | Recalculated from those figures by the loader | One quarter is missing |
| Quarters calculated from rounded totals | Emptied by the rounding list (`scripts/filed-precision-report.js`) | 676 figures in 130 listings; the list names one listing of a firm, and since 28.12.2026 it is applied to every listing of that firm (`roundingByFirm`) |
| Market value | Share count of the filing times own class prices (`lib/official-size.js`) | Only a lower bound is proven; that stands in `marketCapLowerBound`, never here |
| Sector, industry | Industry code; the board of the annual report where that decided the admission | No board admitted |
| Exchange rate | ECB (`lib/official-fx.js`); two admitted firms report in Canadian dollars | Rate older than 10 days |
| Price, price target, recommendation, estimates, `forwardPE` | Yahoo, unchanged | |
| Name, country, exchange, region, currency doubts, origin of operating income | No store yet | Always |

The Yahoo hand tables and the stored SEC annual series (accepted against Yahoo) are never attached to a record of this arm. The profit streak
of a board row (`profitStreak`) looked the ticker up in that series and in a hand table by itself; for an official record it is counted from
the record's own years now. It names the loss year before the streak only where that year ends in December, because the record does not say
how a firm names another fiscal year; otherwise the year stays empty.

Adapters: (1) the admission gives a board without the sector words the router reads; (2) the rounding rule is not wired into the
statement reader, so its list of changes is applied afterwards; 9 figures it would add are only counted, not added.

## Numbers of the run

Third run, 23.12.2026: the statement store of the fifth reading round and the code after the review. Where a figure is from an earlier run, it says so.
Against the second run 84 of the records changed. Two firms are no longer scored (BAX, BSX: a row of their investments cannot be split), none is new,
no track turned; of 1,321 scores 762 are the same, 7 moved by more than a point: LHX -14.3 (its year 2025 stood in a quarter), ELS -9.1 and
PECO -8.2 (free cash flow now empty, see the end of this section), VICR -6.3 (margin level from an older year), ACMR +4.1, SPHR -1.6, AMPL -1.4.

4,317 US listings are in the size list; 2,171 went through the admission. The other 2,146 have no statements built (1,087) or no CIK
(1,059). **The 2,171 are the listings of today's boards, so the starting list is still the vendor's choice.** Admitted 1,411, scored 1,321
(1,217 before the two rules below).

| Board | Listings | Admitted | Held back | Scored | Admitted, track undecided |
| --- | --- | --- | --- | --- | --- |
| health-care | 239 | 234 | 5 | 191 | 43 |
| materials | 134 | 88 | 46 | 88 | 0 |
| industrials | 292 | 256 | 36 | 244 | 12 |
| financials | 83 | 76 | 7 | 73 | 3 |
| tech-hardware | 68 | 64 | 4 | 64 | 0 |
| consumer-discretionary | 199 | 178 | 21 | 175 | 3 |
| real-estate | 92 | 91 | 1 | 91 | 0 |
| consumer-staples | 96 | 74 | 22 | 74 | 0 |
| software-comm-services | 199 | 157 | 42 | 134 | 23 |
| semiconductors | 46 | 46 | 0 | 45 | 1 |
| it-services | 16 | 16 | 0 | 16 | 0 |
| utilities | 70 | 50 | 20 | 48 | 2 |
| energy | 126 | 81 | 45 | 78 | 3 |
| no official board | 511 | 0 | 511 | 0 | 0 |

Held back, listings per point (in brackets: held back by this point alone): board 511 (156), size 482 (52), revenue 459 (33), period 374 (0),
withdrawn 370 (0), identifier 51 (0). A listing can fail several.

Of the 192 firms with only a lower bound of their size 172 are scored now (V, MA, AMD, DELL) and 20 wait for their track (GOOGL). Undecided
tracks, 90: only an older year 47, no figure at all 25, only a positive operating cash flow 18.

Groups below the 15 firms the scoring needs (it then uses the wider group), all unprofitable: semiconductors 14, financials 11, energy 9,
software-comm-services 7, tech-hardware 5, utilities 1.

Of the 100 largest firms by today's stored market value 42 are scored. The other 58:

| Why | Firms |
| --- | --- |
| No statements built yet, or no CIK (31) | BRK-B, JPM, BAC, WFC, C, VZ, TMUS, RY, TD and 22 foreign firms |
| Track undecided (8) | GOOGL, MSFT, LLY, JNJ, ORCL, IBM, NFLX (one investment row each); XOM (no operating income printed) |
| No board fits (6) | AMZN, WMT, CSCO, INTC, AXP, MCD |
| Annual report not read, partly with other points | SPCX, META (share split), MU (newer report), MS (two revenue totals), BLK (registrant change) |
| Files 20-F | NVS, ARM, BHP, TTE |
| Another share class not excluded | CRWD, APH |
| Other | CVX (revenue total includes other income), ANT (no periodic report) |

Scoring inputs of the 1,411 admitted firms, newest period:

| Field | Has it | Only an older one | None | Main reasons |
| --- | --- | --- | --- | --- |
| revenue per quarter | 1411 | 0 | 0 | |
| `totalAssets` | 1394 | 1 | 16 | no official year 15 |
| `annualRev` | 1374 | 12 | 25 | no official year 15 |
| `annualOCF` | 1364 | 13 | 34 | only continuing operations printed 19 |
| `annualNetIncome` | 1293 | 30 | 88 | only profit before minorities printed 80 |
| `annualSBC` | 1265 | 11 | 135 | not on the statement 114 |
| `currentLiabilities` | 1261 | 0 | 150 | not on the statement 133 |
| `marketCap` | 1219 | 0 | 192 | share class not listed 186 |
| `opIncQ` | 1207 | 15 | 189 | not on the statement 183 |
| `annualOpInc` | 1191 | 16 | 204 | not on the statement 182 |
| `annualFCF` | 1084 | 112 | 215 | aircraft, rental or real estate undecided 117; row cannot be split 108 |
| `fcfMarginTTM` | 766 | 0 | 645 | same as `annualFCF`, in one of four quarters |
| `annualGP` | 658 | 8 | 745 | not on the statement 727 |
| `grossMargin` | 589 | 0 | 822 | not on the statement 662 |

Checked by hand against the filed pages, unit and sign: AAPL and COST (52/53-week year), CP (Canadian dollar), GS (like a bank), CRSP
(losses), O (REIT); revenue, operating income, net income, operating cash flow and investments of the newest year. Kept as a test.

**Open, a question of method: an empty margin counts like a margin of zero.** The axis `ruleOfX` is growth times 2.3 plus the free cash flow margin
of twelve months, and it leaves the second term out when that margin is empty; the figure beside the overview does the same. That is the
scoring of today, for every record. In official records the margin is empty for 558 of the 1,321 scored firms, because one quarter without proof
empties it. For 238 of them the free cash flow of the newest year is known and positive (median 9.3 % of revenue): they stand lower than they
would with their margin. For 78 it is negative; there the term is left out anyway. For 242 it is not known. Not changed here.

**Learned values from vendor figures** (measured on the first run, 1,217 firms). The frozen calibration of the growth boards moves the scores of the same 1,217 firms by 3.3 points in
the median (90 % below 9.5, largest 21.8, 399 firms over 5 points); 125 axes are outside its drift limit. That mixes two causes, the other
source and the other population (worldwide against 1,217 US firms), and this run cannot separate them. The small-cap reference
(2026-10-31.1) acts on nothing: all 1,411 firms lie above its band. It cannot be learned again before small firms
have official statements.

## Newest year empty, an older one silently taken

The readers look for the first filled year. In this run the newest period is empty and an older one filled for: repurchases 131, free cash
flow 112, dividends 50, quarterly net income 37, net income 30, cash 29, equity 28, receivables 25, investments 24, depreciation 24, shares
20, fixed assets 16, operating income 16 (year) and 15 (quarter), selling cost 14, operating cash flow 13, revenue 12, share-based pay 11,
research 10, gross profit 8 (year) and 5 (quarter), liabilities 7, total assets 1.

Where (lines before the rule below was built): `src/scoring/engine.js` 112, 133, 134, 144; `lamps.js` 57, 74, 81, 84, 96, 162, 163, 183; `overview.js` 145, 146; `axes.js` 565;
`router.js` 126; `score.js` 772, 799 and the last line of `trackOf` (no figure at all counts as profitable).

Example ORCL: free cash flow 2026 is empty, 2023 (+8.47 billion USD) puts it on the profitable side, while its newest operating cash flow
minus investments is -23.7 billion. In 18 of the 87 firms where that check is possible the sign contradicts the older year.

**Built in the readers under `src/scoring`: the newest year decides, in official records only.** `norm()` returns eight annual series without
a figure when their newest year is empty: free and operating cash flow, operating income, net income, gross profit, share-based pay, cash,
receivables. The quarterly operating income is treated the same way, because the profit tier takes its first two figures for the newest quarters.
Revenue is left out, because an emptied revenue would read as a firm without revenue. Three readers would show an older revenue year as
today's, so they ask for the year themselves: the gross margin level (`marginLevel`) and the dilution lamp (`highDilution`) use the newest
year or stay empty, and the receivables lamp (`arDivergence`) compares the newest year with the one before in both series or stays empty.
In the records of the second run this empties the margin level of VICR and switches the lamp off for BKD, LHX, VICR (receivables) and DNLI, RVMD, SRRK
(dilution); the tier of XMTR no longer rests on older quarters. The two lamps for a peak margin (`peakMargin`, `cyclePeak`) still skip an empty
newest revenue year; no firm of that run is affected. The track then has a third result:

| Split by | Newest figure there | Missing |
| --- | --- | --- |
| Free cash flow | its sign | newest operating cash flow negative: unprofitable (investments only reduce it); else undecided |
| Operating income | its sign | sign of the newest net income, also where operating income is exactly 0; else undecided |

The report names what an undecided track lacks; an operating income of exactly 0 without a net income stands there as
`zero-operating-income`. An undecided firm is held back as `track-undecided`, in the boards and in the learning of the weights. The quality boards use no track.

| Second run against the first | Before | After |
| --- | --- | --- |
| Scored | 1,217 | 1,323: 172 more by the bound of the size, 66 fewer by the track |
| Track changed | | 2: ARWR and TNDM, to unprofitable by negative operating cash flow |
| Score of the 1,151 firms in both | | median change 0.58 points, 90 % below 2.1, largest 11.4 |

**How an official record is recognised.** The loader sets the stamp `officialRecord`; nothing else does, and one in the input is dropped. It
is checked against the evidence: every statement series the scoring reads through `norm()` is checked when read. A figure marked
`official-statement` without the stamp, a figure of another source or without a mark under the stamp, an unknown stamp, or a lower bound without
the stamp stops the run. Two things this does not see: a wrong market value or a wrong entry in `metrics` under the stamp, which carry no
mark, and a record that lost the stamp and all marks together; it reads like one of today's. None of the 16,155 stored snapshots that load
carries a stamp, an official mark or a bound. A second scoring of the 1,411 firms under invented tickers gives the same rows and the same board
files, so nothing looked up by the ticker reaches them.

**Today's boards.** For the corrected code, main (b58f210f) against this branch over the 16,155 snapshots of 2026-12-19 with a fixed clock: route,
track, lamps, data grade, valuation row, Rule of 40 check, provenance, the order between listings, the raw value of every axis, phase, profit
tier, profit streak and overview are the same. The full board run (`run-screener.js`) gave the same 49 files byte for byte before the review
corrections; for the corrected code, with the small caps in lists of their own, it is still due.

### Measured, not built: the sign despite a row that cannot be split

Idea: free cash flow has a known sign if operating cash flow minus the counted investments, and the same minus every undecided row as
printed, have the same sign. It would give the track only. Measured on the second run: 64 of its 88 undecided firms are split by free cash flow; 51 of them have such a row.

| Result | Firms |
| --- | --- |
| Sign decided | 50: 47 profitable; ORCL, SNDA, BATRA unprofitable |
| of these safe, the row holds payments only | 38, among them ORCL, JNJ, LLY, IBM, NFLX |
| of these not strictly safe, the row is net of money received or is an inflow | 12: MSFT, GOOGL, PFE, GMED, ISRG, ILMN, A, BLKB, COO, HAE, TDOC, VRSK |
| Still open | 1 (BKD: +16 or -290 million USD) |
| No row to decide | 13: no operating cash flow of the whole firm 10, no counted purchase of plant 3 (APP, PRVA, TVTX) |

In a net row the purchases can be larger than the printed amount. MSFT nets divestitures against them, but 65 billion USD would have to be hidden
behind a row of 1.7 billion. A rule needs a limit for this case, or leaves these firms out. For 6 of 42 firms the older year
had named the other track (ORCL, ATRC, PNTG, PODD, SAIL, TTWO).
companyfacts is not enough as the source: for 24 of the 50 at least one row carries the filer's own tag, which it does not hold; there the
amount came from the stored printed statement. Checked against the raw filed page, amount and sign of the operating cash flow, the
investments and the row: MSFT, ORCL, JNJ, LLY, IBM, GOOGL, NFLX, ADBE, HAE, BKD, SNDA; all agree.

## A lower bound instead of a market value

Plan 4.3. `marketCap` stays empty; the loader writes `marketCapLowerBound` with amount in USD, price day, count day and the classes behind it,
and refuses one that does not follow from its classes. The scoring reads it at one point, the size floor:

| Place | With a bound |
| --- | --- |
| Size gate and data grade | Above the floor: passed; `marketCap` stays on the list of missing fields. Below: `size-not-proven`, never "too small" |
| Small caps | Upper limit never proven: `smallcap-upper-limit-not-proven`; a bound above the band is out of band |
| Two listings of one firm | All earlier keys as before; then the listing with a market value before the one with a bound; between two bounds the ticker. The amount is not compared |
| Size class, band, ratios, enterprise value, weights, currency check | Empty or not run |
| Board row | `marketCapLowerBound` beside the empty `marketCap`; rows without one look as before |

`listedSharesValue` ("Wert der notierten Aktien") stands beside the bound for a firm with known claims beside its listed classes (`official-size.md`). The scoring never reads it.

Each reader in the list of finding P2-6 outside `src/scoring` has a check that it stays empty (`tests/official-scoring.test.js`, for the market internals
`tests/druckenmiller/missing-market-cap.test.js`; exports, filter list, Rule of 40, sales comparison,
history, list of the excluded, provenance, market internals, size guards). findash is another repository and not covered.
The sales comparison counts a row without a market value as `ohneBoersenwert`, no longer as below the floor; the count appears only on a day
with such a row, so today's file keeps its bytes. One thing to change before this arm goes live: findash needs a German text for the new
reasons and for "at least".

## Poison test

Every value of the stored snapshots outside the plan's allow list is falsified in 12 ways (removed, null, factor per firm, sign turned, 1 to 9 %
per period, dates shifted, texts swapped, shares times and divided by ten, verdicts set, verdicts deleted, all mixed). Over all 2,171 listings
(code and statements of the second run, to be repeated for the third) the records are the same bytes in all 12; the 34 output files were compared for the mixed way and are the same too. On 32 firms the test
compares records, scores and files for each way. Without any stored snapshot the scores stay the same; one note beside a board row changes, because the estimates are gone.
Switched off, the emptying is seen: once in the loader itself and once for each of eleven blocks. Three of them (`meta`, `annual`,
`timeseries`) stop the run, because the vendor's figures carry no official mark; the other eight give different records. A changed price changes the
market value. Time marks and status words of our own pull are not poisoned; they stand in the test as a list of their own.
Not covered: published files, the export and findash; they do not read this arm yet.

## Open definition questions

| Question | Proposal | Sure |
| --- | --- | --- |
| Sign of free cash flow despite a row that cannot be split | Take it for the track where the row holds payments only (38 firms); decide the 12 net rows separately | 85 % |
| Purchases of aircraft, rental goods or real estate as investments (112 firms; with the reviewer of #244) | Count what the firm uses or rents out itself; for REITs leave free cash flow empty | 65 % |
| Only profit before minorities is printed (80 firms) | Such firms stay held back for now | |
| Frozen calibration from vendor figures | Learn again on the official arm, once the starting list is official too | 90 % |
| Small-cap board | Leave it empty with the reason until small firms have statements | 90 % |
| Starting list from today's boards | Build statements for the 1,087 listings with a CIK first | 85 % |
