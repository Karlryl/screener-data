# W17 s8: one foreign amount in a note, more signs of a split after the share count, and a firm with two registrants

Status 2026-12-26: draft for the review by the other AI. Nothing of it is live. Sections 1 and 3 give firms their official record back where the filings settle the point; section 2 only finds more reasons to leave a size empty.

## 1. The currency of a filing whose facts carry several

Until now a second currency among the core lines of the newest report withheld every figure of the firm (`several-currencies-in-one-filing`). CECO Environmental files 750 million euros as `Revenues` in every report since 2024; no statement prints that amount.

The printed statements now decide. The firm is read in the one currency of its statements if

- income statement, cash flow statement and balance sheet of that report were all read,
- every amount on them stands in the same currency, and
- a core line of the report's own period is filed in that currency.

Statements in two currencies, a missing statement, or facts without printed statements keep the old answer.

Result, data day 2026-12-19: CECO was the only firm of the store with this status. It is read now and passes the admission gate (industrials). 90 other firms run beside it, among them the three with another currency than the dollar, are byte for byte as before.

## 2. A split after the share count

A split after the count leaves the size empty, as before (`corporate-action-after-count:split-…`). The count is never multiplied. A rule that did so was built and taken out again: three readings by the other AI each found wordings that proved a split wrongly. It is kept as a proposal on the branch `amtlich/s8-vorschlag-split`.

Sandisk (SNDK, count of 2026-10-26, 8-for-1) and SiTime (SITM, count of 2026-11-01, 3-for-1) therefore have no size until a report with a count after the split is filed.

What stays from that work are further signs. Each can only empty a size:

- splits and dividends in shares told without the words "stock split": "two-for-one split", "dividend of one additional share", "100% common stock dividend", a declared stock dividend, "every eight shares exchanged for one";
- the day on which an amendment, a certificate or the split "became effective", "will become effective" or is "effective as of", also in another sentence than the split (`daysInForce`, stored as `inForce` by the events step). The document must name a split with a ratio or an amendment to effect one;
- a day of the split equal to the day of the count;
- a document that was wanted and could not be loaded (since the union with step 5b: `later-filing-not-read`, also for one filed in the 120 days before the count).

Measured on 2026-12-19: 1,317 documents, 3,015 firms, value and reason of every firm as before this branch. The size report over 4,317 listings is byte for byte the one of the state before.

## 3. One firm, two registrants

After a reorganisation the new parent files under a new CIK, whose files begin without an annual report; the board then cannot tell whether the firm earns money (`track-undecided`). `lib/sec-registrant-join.js` joins the old registrant's reports to it. All of this must hold:

1. `configs/registrant-changes.json` names exactly this pair, read in the 8-K12B, the day of the change is not after the data day, and the accounting predecessor is the old registrant.
2. From the old registrant count only reports filed up to the day of the change, from the new one only later ones. The number in front of the accession number decides nothing: 0000034088-26-000093 is filed under both registrants of Exxon Mobil and counts under the new one.
3. Total assets of the newest balance date that 10-K or 10-Q of both sides carry agree to the unit, in the same currency. One dollar off, or two amounts on one side, keeps the two apart.
4. The old registrant's own history is clear and no withdrawn report of it is unread.
5. Every figure keeps the CIK (`cik`, `ciks`) and the accession number it was filed under; links lead there.

Otherwise the firm keeps its own reports alone, and `predecessor.reason` says why: `several-predecessors`, `another-accounting-predecessor`, `predecessor-not-on-disk`, `no-figures-of-the-new-registrant`, `no-common-balance-date`, `predecessor-figures-differ`, or `predecessor:` with the finding on the old registrant.

| Firm | Total assets 2025-12-31, filed by both | Before: quarters, years | After | Year 2025, operating cash flow | Net income |
| --- | --- | --- | --- | --- | --- |
| Exxon Mobil (XOM) | USD 448,980 million | 4, 0 | 13, 7 | 51,970 million, 0000034088-26-000045 | 28,844 million |
| Expro (XPRO) | USD 2,259.435 million | 6, 0 | 13, 7 | 210.172 million, 0001437749-26-004727 | 51.686 million |

Both go from `track-undecided` to the profitable side of the energy board. Uranium Royalty stays apart (`predecessor-not-on-disk`; it filed 40-F before); its figures and those of six firms beside it are unchanged. Without the option every output file is byte for byte as before (nine firms).

Call: `scripts/sec-official-report.js ... --predecessors <dir>`. The folder holds `facts/<old CIK>.json.gz` and `subs/<old CIK>.json.gz` (companyfacts and submissions), `print/<old CIK>/` (`scripts/sec-statement-sets.js --zips <sets> --ciks <{"ciks":{"<old CIK>":["<ticker>"]}}> --out <dir>/print`) and, for a report the quarterly sets do not hold yet, `face/<old CIK>/<accession number>/`. All later steps take the result as before.

The rounding step (`scripts/filed-precision-report.js`) looks for the instance of a report in the folder of the registrant that filed it. Until those instances are fetched, it does not know the precision of the old reports and empties the quarters derived from them.

## Limits

- Since the union with step 5b the 8-Ks of the 120 days before the count are read as well (`docs/w17/s5b-aktien.md`); Southern Copper and ServisFirst are not measured again yet. A completed split told only with the day of an announcement before the count is no sign either.
- A split ratio in the XBRL of a report dated to the very day of the count is no sign; an older test fixes that. Only the words of an 8-K or 6-K count for that day.
- The signs are word patterns; a split told in yet another wording is missed.
- The pages with the revenue before hedging (`breakdown`, industry code 1311) are read only under the new CIK. Neither firm joined here has that code.
- An `events.json.gz` written before this branch lacks `inForce`, and one written before the union lacks the sentences that follow a split and stops the size step; run `scripts/sec-share-events-fetch.js --step events` again, it reads the cached texts.
