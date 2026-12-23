# W17 step 6: the official US parts put together and scored once (shadow)

Data day 2026-12-19, SEC filing list fetched 2026-12-22. Nothing in the daily run, the export or the boards reads this. Listing = one
ticker; in this run every listing is its own firm. Numbers come from one local run and are not released figures.

| File | Task |
| --- | --- |
| `scripts/official-snapshot-shadow.js` | Collects the parts per listing, calls the one loader, writes the records, runs the unchanged scoring on them; refuses an output folder inside a checkout |
| `lib/official-parts.js` | Adapters where a part has another shape than the loader takes, and the optional rule below |
| `scripts/official-poison-run.js`, `tests/official-poison.test.js` | Poison test of plan 4.8 number 2, over all listings and on 28 firms |

## What is filled from where

| Fields | Source | Empty when |
| --- | --- | --- |
| Revenue, profit lines, cash flow, investments, balance sheet, shares per year, all their end dates | Statements in 10-K and 10-Q (`lib/sec-official-statements.js`) | The line is not on the statement or not understood; the reason is kept per field |
| Twelve months, growth, margins | Recalculated from those figures by the loader | One quarter is missing |
| Quarters calculated from rounded totals | Emptied by the rounding list (`scripts/filed-precision-report.js`) | 653 figures in 129 listings |
| Market value | Share count of the filing times own class prices (`lib/official-size.js`) | Only a lower bound is proven |
| Sector, industry | Industry code; the board of the annual report where that decided the admission | No board admitted |
| Exchange rate | ECB (`lib/official-fx.js`); two admitted firms report in Canadian dollars | Rate older than 10 days |
| Price, price target, recommendation, estimates, `forwardPE` | Yahoo, unchanged | |
| Name, country, exchange, region, currency doubts, origin of operating income | No store yet | Always |

The Yahoo hand tables and the stored SEC annual series (accepted against Yahoo) are never attached to this arm.

Adapters: (1) the admission gives a board without the sector words the router reads; (2) the rounding rule is not wired into the
statement reader, so its list of changes is applied afterwards; 9 figures it would add are only counted, not added.

## Numbers of the run

4,317 US listings are in the size list; 2,171 went through the admission. The other 2,146 have no statements built (1,087) or no CIK
(1,059). **The 2,171 are the listings of today's boards, so the starting list is still the vendor's choice.** Admitted 1,411, scored 1,217.

| Board | Listings | Admitted | Held back | Scored |
| --- | --- | --- | --- | --- |
| health-care | 239 | 234 | 5 | 217 |
| materials | 134 | 88 | 46 | 87 |
| industrials | 292 | 256 | 36 | 230 |
| financials | 83 | 76 | 7 | 47 |
| tech-hardware | 68 | 64 | 4 | 61 |
| consumer-discretionary | 199 | 178 | 21 | 153 |
| real-estate | 92 | 91 | 1 | 85 |
| consumer-staples | 96 | 74 | 22 | 65 |
| software-comm-services | 199 | 157 | 42 | 97 |
| semiconductors | 46 | 46 | 0 | 44 |
| it-services | 16 | 16 | 0 | 15 |
| utilities | 70 | 50 | 20 | 47 |
| energy | 126 | 81 | 45 | 69 |
| no official board | 511 | 0 | 511 | 0 |

Held back, listings per point (in brackets: held back by this point alone): board 511 (156), size 482 (52), revenue 459 (33), period 374 (0),
withdrawn 370 (0), identifier 51 (0). A listing can fail several.

Admitted but not scored: 192 firms whose size is proven only by a lower bound (186 because a share class has no listing, 6 because of new
shares after the count), among them GOOGL, V, MA, AMD and DELL; the scoring leaves out every firm without a market value. 2 have no official year (HONA, XOM).

Groups below the 15 firms the scoring needs (it then uses the wider group), all unprofitable: consumer-discretionary 14, energy 8,
financials 8, software-comm-services 7, tech-hardware 5, utilities 1.

Scoring inputs of the 1,411 admitted firms, newest period:

| Field | Has it | Only an older one | None | Main reasons |
| --- | --- | --- | --- | --- |
| revenue per quarter | 1411 | 0 | 0 | |
| `totalAssets` | 1394 | 1 | 16 | no official year 15 |
| `annualRev` | 1374 | 12 | 25 | no official year 15 |
| `annualOCF` | 1365 | 13 | 33 | only continuing operations printed 19 |
| `annualNetIncome` | 1293 | 30 | 88 | only profit before minorities printed 80 |
| `annualSBC` | 1265 | 11 | 135 | not on the statement 114 |
| `currentLiabilities` | 1261 | 0 | 150 | not on the statement 133 |
| `marketCap` | 1219 | 0 | 192 | share class not listed 186 |
| `opIncQ` | 1207 | 15 | 189 | not on the statement 183 |
| `annualOpInc` | 1192 | 15 | 204 | not on the statement 182 |
| `annualFCF` | 1091 | 112 | 208 | aircraft, rental or real estate undecided 112; row cannot be split 105 |
| `fcfMarginTTM` | 777 | 0 | 634 | same as `annualFCF`, in one of four quarters |
| `annualGP` | 658 | 8 | 745 | not on the statement 727 |
| `grossMargin` | 591 | 0 | 820 | not on the statement 662 |

Checked by hand against the filed pages, unit and sign: AAPL and COST (52/53-week year), CP (Canadian dollar), GS (like a bank), CRSP
(losses), O (REIT); revenue, operating income, net income, operating cash flow and investments of the newest year. Kept as a test.

**Learned values from vendor figures.** The frozen calibration of the growth boards moves the scores of the same 1,217 firms by 3.3 points in
the median (90 % below 9.5, largest 21.8, 399 firms over 5 points); 125 axes are outside its drift limit. That mixes two causes, the other
source and the other population (worldwide against 1,217 US firms), and this run cannot separate them. The small-cap reference
(2026-10-31.1) acts on nothing: 1,219 firms lie above its band, 192 have no market value. It cannot be learned again before small firms
have official statements.

## Newest year empty, an older one silently taken

The readers look for the first filled year. In this run the newest period is empty and an older one filled for: repurchases 131, free cash
flow 112, dividends 50, quarterly net income 37, net income 30, cash 29, equity 28, receivables 25, investments 25, depreciation 24, shares
20, fixed assets 16, operating income 15 (year) and 15 (quarter), selling cost 14, operating cash flow 13, revenue 12, share-based pay 11,
research 10, gross profit 8 (year) and 5 (quarter), liabilities 7, total assets 1.

Where: `src/scoring/engine.js` 112, 133, 134, 144; `lamps.js` 57, 74, 81, 84, 96, 162, 163, 183; `overview.js` 145, 146; `axes.js` 565;
`router.js` 126; `score.js` 772, 799 and the last line of `trackOf` (no figure at all counts as profitable).

Example ORCL: free cash flow 2026 is empty, 2023 (+8.47 billion USD) puts it on the profitable side, while its newest operating cash flow
minus investments is -23.7 billion. In 18 of the 87 firms where that check is possible the sign contradicts the older year.

**Proposed rule (85 %): the newest year decides. Is it empty, no older year stands in for it, and a firm whose track cannot be decided is
held back with that reason instead of counting as profitable.** `--newest-year-decides` imitates it in the shadow run, off by default:

| | Off | On |
| --- | --- | --- |
| Scored | 1,217 | 1,143 |
| Held back, track undecided | 0 | 96 (older year 51, no figure 25, only operating cash flow 20) |
| Older years emptied | 0 | free cash flow 65, cash 29, net income 25, operating income 12, gross profit 6 |
| Warning lamps that fall away | | burning 12, short runway 10, unprofitable 3, low ROIC 2, peak margin 1, cycle peak 1 |

74 of the 96 are scored without the rule, among them ORCL, MSFT, JNJ, IBM and LLY. For the 1,143 the track never changes; the score moves by
0.14 points in the median, 10.7 at most, more than 1 point for 122 firms. Strongest argument against it: large firms disappear because
one investment row is not understood. One addition would be safe: a negative newest operating cash flow proves a negative free cash flow;
that decides 8 of the 96, and 2 of these stand on the profitable side today. The real change belongs into the readers under `src/scoring`,
which need a result "undecided", not into this script.

## Poison test

Every value of the stored snapshots outside the plan's allow list is falsified in 12 ways (removed, null, factor per firm, sign turned, 1 to 9 %
per period, dates shifted, texts swapped, shares times and divided by ten, verdicts set, verdicts deleted, all mixed). Over all 2,171 listings
the records are the same bytes in all 12; the 34 output files were compared for the mixed way and are the same too. On 28 firms the test
compares records, scores and files for each way. Without any stored snapshot the scores stay the same; one note beside a board row changes, because the estimates are gone.
Switched off, the emptying turns the test red: once in the loader itself and once for each of ten blocks. A changed price changes the
market value. Time marks and status words of our own pull are not poisoned; they stand in the test as a list of their own.
Not covered: published files, the export and findash; they do not read this arm yet.

## Open definition questions

| Question | Proposal | Sure |
| --- | --- | --- |
| Newest year empty | The rule above, with the addition for negative operating cash flow | 85 % |
| Firm admitted by a lower bound of its size, scoring wants a market value | Score it, show the size as "at least"; the amount enters no growth score, only the filter and ties between listings | 80 % |
| Purchases of aircraft, rental goods or real estate as investments (112 firms) | Count what the firm uses or rents out itself; for REITs leave free cash flow empty | 65 % |
| Only profit before minorities is printed (80 firms) | Take it for the sign of the track only, never as net income | 60 % |
| Frozen calibration from vendor figures | Learn again on the official arm, once the starting list is official too | 90 % |
| Small-cap board | Leave it empty with the reason until small firms have statements | 90 % |
| Starting list from today's boards | Build statements for the 1,087 listings with a CIK first | 85 % |
