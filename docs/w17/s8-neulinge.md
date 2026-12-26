# W17 s8: one foreign amount in a note, a split between the share count and today, and a firm with two registrants

Status 2026-12-26: draft for the review by the other AI. Nothing of it is live. Three general rules for firms that lost their official record although the filings settle the point.

## 1. The currency of a filing whose facts carry several

Until now a second currency among the core lines of the newest report withheld every figure of the firm (`several-currencies-in-one-filing`). CECO Environmental files 750 million euros as `Revenues` in every report since 2024; no statement prints that amount.

The printed statements now decide. The firm is read in the one currency of its statements if

- income statement, cash flow statement and balance sheet of that report were all read,
- every amount on them stands in the same currency, and
- a core line of the report's own period is filed in that currency.

Statements in two currencies, a missing statement, or facts without printed statements keep the old answer.

Result, data day 2026-12-19: CECO was the only firm of the store with this status. It is read now and passes the admission gate (industrials). 90 other firms run beside it, among them the three with another currency than the dollar, are byte for byte as before.

## 2. A split after the share count

A split after the count emptied the market value, because nobody knew whether the count contained it. `settledSplit` (`lib/sec-share-events.js`) settles it from the filings alone. All of this must hold:

- an 8-K says, with the filer as subject at the head of the sentence, that it filed the amendment to effect the split of its own common stock and, there or in the next sentence, that this "became effective" on one day, after the count and not after the filing itself. The filer is "the Company", "we" or its name in SEC's list. A plan, a proxy statement or an amendment for more authorised shares proves nothing;
- the report with the count was filed before that day, so its count cannot contain the split;
- every ratio named after the count is the same whole number, in the texts and in the XBRL of the reports. Numbers are read whole ("thirty-five", "1,500") or count as unread, and an unread one keeps the split open. A tag may give the added shares (Sandisk: 7) only where a text names them;
- no document after the count speaks of fewer shares ("reverse", "combined", "into one"), of preferred stock, a subsidiary or another firm beside a split, of a further split or of a dividend in shares, and none filed after the proof names a split again. This refuses harmless texts too;
- nothing else is open: no merger paid in shares, no change in control, no successor, no document that was wanted and not loaded (`document-not-read`; no firm on 2026-12-19);
- the firm has one class of shares, and the price is of a day from which the shares trade adjusted for the split. That day must stand with the split-adjusted trading itself; a day of an announcement in the same sentence, two days or "on or about" leave it open. Where no filing speaks of that trading, the day after the additional shares were handed out counts;
- the price fell with the split: the first price at hand from the first ten trading days (a holiday counts as one), times the ratio, lies within 40 % of the last price before them, else `price-did-not-fall-with-the-split`. Both come from the daily price files, which keep a price as it was noted then; the vendor's long series is adjusted backwards. Where no file holds a price of those ten days, the price in use counts if it is one of them. The price of today is never the measure otherwise. If a price is lacking, the check is not possible: `split.priceCheck` names what is lacking, and the value stands.

Then the count is multiplied by the ratio. The printed count stays in `split.countBefore`, and the cover is searched for it (`printedCount`), the filing of the split goes along to the size step (`marketCap.splits`), and the label of the market value names ratio, day and 8-K. Own shares on the cover and the filed precision belong to the printed count and are taken before the ratio.

The report that a split is in force is now also a sign by itself. Its sentence names the "Restated Certificate", which the reader took for an adjusted figure; without an earlier announcement the split would have been missed.

| Firm | Count, day, report | Ratio, in force, 8-K | Trades adjusted from | Price 2026-12-18 | Value |
| --- | --- | --- | --- | --- | --- |
| Sandisk (SNDK) | 142,289,365, 2026-10-26, 0001628280-26-068601 | 8, 2026-11-19, 0001628280-26-075127 | 2026-11-20 | 92.32 | USD 105.09 billion |
| SiTime (SITM) | 30,209,731, 2026-11-01, 0001451809-26-000077 | 3, 2026-12-04, 0001193125-26-488538 | 2026-12-07 | 175.14 | USD 15.87 billion |

Price check: SiTime 424.31 on 2026-12-04, first price 132.28 on 2026-12-08, times three 6 % below. Sandisk: not possible, no daily file from before 2026-11-20 is at hand.

A split or a dividend in shares is a sign in more wordings than before ("two-for-one split", "dividend of one additional share", "100% common stock dividend", a declared stock dividend). Over the 1,317 documents of 2026-12-19 value and reason of all 3,015 firms stay the same.

30 firms have an open sign of a split; the other 28 stay as they were (reverse splits, proposals, foreign reports, receipts, two classes).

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

- An 8-K filed before the count day is not read, although its split or dividend in shares can be carried out after it (Southern Copper, ServisFirst). A completed split told only with the day of an announcement before the count is no sign either.
- The pages with the revenue before hedging (`breakdown`, industry code 1311) are read only under the new CIK. Neither firm joined here has that code.
- Section 2 admits neither firm: both lack a board reading (SNDK: the two readers disagree; SITM: nobody has read its annual report).
- Size evidence of the two, made from documents on disk: the cover passages name each count without own shares, and the step for new shares picks neither firm, because no filing after the count is a priced prospectus or an 8-K with item 3.02 or 2.01. The size report then proves both amounts in full.
- `scripts/official-size-report.js` leaves a firm without an entry in `--new-shares` as it is. Run the step for new shares again before the size report, otherwise a settled split passes without that check.
- `splitFacts` is written by `scripts/sec-share-events-fetch.js --step events` from the cached texts. An older `events.json.gz` lacks it, and every split then stays open.
