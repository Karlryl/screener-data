# W17 b3: the admission gate (shadow)

Data day 2026-12-19, filing list fetched 2026-12-22. Nothing live reads this. One gate says for every US listing, from official
evidence alone, whether it may enter a board, and names every reason why not. What is not proven is refused. Listing = one ticker;
in this input every listing is its own firm.

| File | Task |
| --- | --- |
| `lib/official-period.js` | `periodState`: was the newest filed report read; is the next one overdue. `yearAgoState`: is the year-ago period there. `newestAnnualReport`, `unreadAmendments` |
| `lib/official-admission.js` | `admission`: the six points. `boardEvidence`: board from code or reading. `neededPeriods`, `neededFigures` |
| `lib/official-registrant.js` | `registrantChange`: another CIK than in the earlier SEC ticker map, and was that change read |
| `configs/registrant-changes.json` | the read changes, each with its filing |
| `scripts/official-admission-report.js` | All listings: `listings.json`, `dropped.csv`, `report.json` (command in its header) |

## The six points

| Point | Passes only if | Not a refusal, but a note |
| --- | --- | --- |
| identifier | one CIK in all inputs and in the earlier SEC map, or the change was read; no open registrant change; registration not ended (Form 15) | |
| period | the newest version filed by the data day, amendments included, is the one read (same accession number) | overdue with last day; overdue not known; results announced, report not filed; an older needed quarter has an amendment nobody read |
| revenue | newest quarter from this report, or annual report minus nine months; or, only on 20-F, 40-F or 6-K, a real half-year; or proof of no revenue | quarterly axes empty; year-ago period does not exist / missing in our data / not usable / not known |
| size | proven at least 800 million USD (`configs/market-cap-floors.json`), value and proof agree | the value is a lower bound |
| board | the industry code decides alone, or two readers of the newest annual report agree; no exclusion named by the code or by any reader | |
| withdrawn | a filer of 10-Q and 10-K; no open notice; at least one row checked; no withdrawn figure in the newest five quarters, the newest two years, the newest balance or anything derived | a settled notice, with the older figures that still stand |

- **Three different answers.** `overdue` is true only if the list was fetched on or after the data day and the data day lies after the last
  legal day with a timely extension. A failed or older fetch gives `null` and the state `fetch-failed`. A newer report on the list
  that was not read is `newer-report-unread`.
- **Changed CIK.** Compared with `external-data/sec-ticker-cik-map.json`, fetched 16 May 2026, 217 days before the data day. Ten listings
  differ. Read, with the old firm as the accounting predecessor: XOM (8-K12B 0001193125-26-291990), XPRO (0001104659-26-083106), UROY
  (0001493152-26-034947). Open: BIP, BN, CDLR, NVGS, PBT, SYY; SUPN is a ticker that passed to another firm. The 8-K12B of XOM and XPRO name
  the predecessor registrant, not an accounting predecessor; that rests on their 10-Q for September. 40 listings are not in the map, which
  is no finding. **Do not refresh that map without keeping the old one:** a fresh map shows no change, and the script only refuses one that is
  not older than the data day.
- **No revenue.** A filed zero passes, a zero that only results from year minus nine months does not. A
  statement without a revenue line passes only with a proof that the whole statement was read
  (`noRevenueLine`), which no input delivers yet. The reader's `not-on-statement` only means that it knows no line by name: Xencor has it
  beside an operating profit of 22.9 million USD, so revenue exists.
- **Reading result**, plain input by CIK: `{ openExclusion, readers: [{ reader, board, exclusion, accn, passage }] }`. Two readers must
  agree, of three a majority; one reader who names an exclusion is enough to refuse. Each `accn` must be the newest annual report in the filing
  list or its amendment. `openExclusion` is null for none, anything else is a name. A reading that contradicts a code
  that decides alone refuses the firm, because one counterexample makes
  the code ambiguous.

## Result

2,171 listings, 2,168 with a CIK and 3 without (ATVK, MCEM, RLLWF: `no-cik`): **604 admitted, 1,567 refused.** An independent count from the
raw inputs gives the same 604 tickers. Code release 2026-12-22.2. The count before was 610: codes 3578 and 5912 no longer decide alone in that
release (CVS, DBD, GRDN, NATL, PAR, VYX); no rule changed an admission.

| Board | Admitted | Estimate on top | | Board | Admitted | Estimate on top |
| --- | --- | --- | --- | --- | --- | --- |
| industrials | 127 | 124 | | utilities | 42 | 12 |
| software-comm-services | 105 | 1 | | financials | 24 | 38 |
| consumer-discretionary | 68 | 128 | | tech-hardware | 19 | 65 |
| health-care | 66 | 159 | | real-estate | 1 | 14 |
| energy | 57 | 13 | | semiconductors | 0 | 52 |
| consumer-staples | 48 | 24 | | it-services | 0 | 38 |
| materials | 47 | 41 | | | | |

**The estimate is no admission.** 881 firms fail only because their annual report is unread. If the unread code mapping of step 5c were
right, 709 of them would pass (1,313 in all); for 172 that mapping names no board.

| Point | Refused | Only this point | Largest reasons |
| --- | --- | --- | --- |
| identifier | 51 | 0 | open registrant change in the filings 41, CIK differs from the earlier map 6, no CIK 3 |
| period | 374 | 0 | 20-F or 40-F not read 295, registrant unclear 41, no periodic report 21 |
| revenue | 459 | 33 | no figures or no judged period 366, total includes other income 20, not on statement 15 |
| size | 482 | 52 | count too old 115, receipts ratio 115, other classes 60 |
| board | 1,318 | 963 | code does not decide alone 1,296, no code 19; 95 of them also an open mortgage trust question |
| withdrawn | 370 | 0 | no figures to check 364, foreign filer 296, withdrawn figure in a needed period 4, open notice 2 |

1,048 firms fail on exactly one point. Overdue: DRVN (10 November) and GSHD (16 November), both also withdrawn. Period refusals of
firms that are otherwise read: AZO, BB, MU, TOL (report of 18 December not read), AZZ, BETA, IESC (amendment not read), SAH (the
filing list prints another period end than the report).

## Field differences between the size output and the brief

- `status`, `basis` and `reason` sit in `proof`, not on the listing; `reason` is also set when the size is proven; `basis` can be null.
- The amount sits in `evidence.marketCap.value` or `evidence.marketCapLowerBound.value`, the floor only in its `report.json`.
- A full market value carries no accession number, price day or count day there, a lower bound does.
- `today` is the vendor's market value. The script does not read it.
- It holds 4,317 listings, of which the gate uses the 2,168 of the filing list and the three without a CIK. The others stand on no board today.

## Open

- The fetch day is not recorded per firm. It is an argument of the script and rests on the statement in `s2-fristen.md`.
- 9 admitted firms have a code that decides alone but another board in the older mapping (`admittedAgainstTheOlderMapping`): BALL, CCK, GEF,
  GPK, PKG, REYN, SLGN, SON, SW. To be read before the switch.
- 24 admitted firms have an amendment of an older needed quarter that no figure comes from (note `older-report-amended-not-read`). What these
  amendments change has not been read.
- A change of CIK before 16 May 2026 is seen only through the filing list, one together with a new ticker not at all by the map.
- The size proof is taken over with its price day and count day; the gate does not check how old they are.
- SLN and SSMR: the reader empties a printed zero with the reason `zero-revenue`; empty is never zero here, so they stay refused.
- A second half-year derived from an annual report is not allowed yet; the rule does not say it.
- 6-K notices of foreign filers are no input, so foreign firms fail the withdrawal point until they are (`withdrawals-on-6-K-are-no-input`).
- The number of quarters is not checked: 15 admitted firms have fewer than five in the needed span (young or new registrants).
- Score axes come later.
