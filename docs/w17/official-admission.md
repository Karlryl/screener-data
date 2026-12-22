# W17 b3: the admission gate (shadow)

Data day 2026-12-19, filing list fetched 2026-12-22. Nothing live reads this. One gate says for every US listing, from official
evidence alone, whether it may enter a board, and names every reason why not. What is not proven is refused. Listing = one ticker;
in this input every listing is its own firm.

| File | Task |
| --- | --- |
| `lib/official-period.js` | `periodState`: was the newest filed report read; is the next one overdue. `yearAgoState`: is the year-ago period there |
| `lib/official-admission.js` | `admission`: the six points. `boardEvidence`: board from code or reading. `neededPeriods` |
| `scripts/official-admission-report.js` | All listings: `listings.json`, `dropped.csv`, `report.json` (command in its header) |

## The six points

| Point | Passes only if | Not a refusal, but a note |
| --- | --- | --- |
| identifier | one CIK in all inputs, no open registrant change, registration not ended (Form 15) | |
| period | the newest version filed by the data day, amendments included, is the one read (same accession number) | overdue with last day; overdue not known; results announced, report not filed |
| revenue | newest quarter from this report, or annual report minus nine months; or a real half-year; or proof of no revenue | quarterly axes empty; year-ago period does not exist / missing in our data / not usable / not known |
| size | proven at least 800 million USD, value and proof agree | the value is a lower bound |
| board | the industry code decides alone, or two readers of the annual report agree; no open exclusion | |
| withdrawn | no open notice, no withdrawn figure in the newest five quarters, in the twelve-month sums or in the growth | a settled notice, with the older figures that still stand |

- **Three different answers.** `overdue` is true only if the list was fetched on or after the data day and the data day lies after the last
  legal day with a timely extension. A failed or older fetch gives `null` and the state `fetch-failed`. A newer report on the list
  that was not read is `newer-report-unread`.
- **No revenue.** A filed zero passes. A statement without a revenue line passes only with a proof that the whole statement was read
  (`noRevenueLine`), which no input delivers yet. The reader's `not-on-statement` only means that it knows no line by name: Xencor has it
  beside an operating profit of 22.9 million USD, so revenue exists.
- **Reading result**, plain input by CIK: `{ openExclusion, readers: [{ reader, board, exclusion, accn, passage }] }`. Two readers must
  agree, of three a majority. A reading that contradicts a code that decides alone refuses the firm, because one counterexample makes
  the code ambiguous. That the document read is the newest annual report is not checked.

## Result

2,168 listings: **610 admitted, 1,558 refused.** An independent count from the raw inputs gives the same 610 tickers.

| Board | Admitted | Estimate on top | | Board | Admitted | Estimate on top |
| --- | --- | --- | --- | --- | --- | --- |
| industrials | 127 | 120 | | utilities | 42 | 12 |
| software-comm-services | 105 | 1 | | financials | 24 | 38 |
| consumer-discretionary | 68 | 128 | | tech-hardware | 23 | 65 |
| health-care | 66 | 157 | | real-estate | 1 | 14 |
| energy | 57 | 13 | | semiconductors | 0 | 52 |
| consumer-staples | 50 | 24 | | it-services | 0 | 38 |
| materials | 47 | 41 | | | | |

**The estimate is no admission.** 875 firms fail only because their annual report is unread. If the unread code mapping of step 5c were
right, 703 of them would pass (1,313 in all); for 172 that mapping names no board.

| Point | Refused | Only this point | Largest reasons |
| --- | --- | --- | --- |
| identifier | 42 | 0 | open registrant change 41, registration ended 1 |
| period | 371 | 0 | 20-F or 40-F not read 295, registrant unclear 41, no periodic report 21 |
| revenue | 456 | 33 | no figures or no judged period 363, total includes other income 20, not on statement 15 |
| size | 479 | 52 | count too old 115, receipts ratio 115, other classes 60 |
| board | 1,309 | 957 | code does not decide alone 1,290, no code 19; 95 of them also an open mortgage trust question |
| withdrawn | 367 | 0 | no figures to check 361, withdrawn figure in a needed period 4, open notice 2 |

1,042 firms fail on exactly one point. Overdue: DRVN (10 November) and GSHD (16 November), both also withdrawn. Period refusals of
firms that are otherwise read: AZO, BB, MU, TOL (report of 18 December not read), AZZ, BETA, IESC (amendment not read), SAH (the
filing list prints another period end than the report).

## Field differences between the size output and the brief

- `status`, `basis` and `reason` sit in `proof`, not on the listing; `reason` is also set when the size is proven; `basis` can be null.
- The amount sits in `evidence.marketCap.value` or `evidence.marketCapLowerBound.value`, the floor only in its `report.json`.
- A full market value carries no accession number, price day or count day there, a lower bound does.
- `today` is the vendor's market value. The script does not read it.
- It holds 4,317 listings, of which the gate uses the 2,168 of the filing list.

## Open

- The fetch day is not recorded per firm. It is an argument of the script and rests on the statement in `s2-fristen.md`.
- 15 admitted firms have a code that decides alone but another board in the older mapping (`admittedAgainstTheOlderMapping`): BALL, CCK,
  CVS, DBD, GEF, GPK, GRDN, NATL, PAR, PKG, REYN, SLGN, SON, SW, VYX. CVS (code 5912, consumer-staples) looks like a counterexample, since
  it also runs health plans and a drug benefit business. To be read before the switch.
- SLN and SSMR: the reader empties a printed zero with the reason `zero-revenue`; empty is never zero here, so they stay refused.
- A second half-year derived from an annual report is not allowed yet; the rule does not say it.
- 6-K notices of foreign filers are not in the withdrawal check, so foreign firms cannot pass that point yet.
- The number of quarters is not checked: 15 admitted firms have fewer than five in the needed span (young or new registrants).
- Score axes come later.
