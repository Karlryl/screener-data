# W17 s8: one foreign amount in a note, and a split between the share count and today

Status 2026-12-26: draft for the review by the other AI. Nothing of it is live. Two general rules for firms that lost their official record although the filings settle the point.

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

- an 8-K says that the firm filed the amendment to effect the split of its own common stock and, there or in the next sentence, that this "became effective" on one day, after the count and not after the filing itself. A plan, a proxy statement or an amendment for more authorised shares proves nothing;
- the report with the count was filed before that day, so its count cannot contain the split;
- every ratio named after the count is the same whole number, in the texts and in the XBRL of the reports. Numbers are read whole ("thirty-five", "1,500") or count as unread, and an unread one keeps the split open. A tag may give the added shares (Sandisk: 7) only where a text names them ("seven additional shares for each share held");
- it is a forward split into whole shares. No filing after the count speaks of a reverse split or a consolidation, however the ratio is written, nor of a split of preferred stock or of a subsidiary; three for two pays out fractions, so count times ratio is not exact;
- nothing else is open: no merger paid in shares, no change in control, no successor;
- the firm has one class of shares, and the price is of a day from which the shares trade adjusted for the split. The filings must name that one day; where none speaks of it, the day after the new shares were handed out counts. A record day alone is not enough.

Then the count is multiplied by the ratio. The printed count stays in `split.countBefore`, and the cover is searched for it (`printedCount`), the filing of the split goes along to the size step (`marketCap.splits`). Own shares on the cover and the filed precision belong to the printed count and are taken before the ratio.

The report that a split is in force is now also a sign by itself. Its sentence names the "Restated Certificate", which the reader took for an adjusted figure; without an earlier announcement the split would have been missed.

| Firm | Count, day, report | Ratio, in force, 8-K | Trades adjusted from | Price 2026-12-18 | Value |
| --- | --- | --- | --- | --- | --- |
| Sandisk (SNDK) | 142,289,365, 2026-10-26, 0001628280-26-068601 | 8, 2026-11-19, 0001628280-26-075127 | 2026-11-20 | 92.32 | USD 105.09 billion |
| SiTime (SITM) | 30,209,731, 2026-11-01, 0001451809-26-000077 | 3, 2026-12-04, 0001193125-26-488538 | 2026-12-07 | 175.14 | USD 15.87 billion |

30 firms have an open sign of a split; the other 28 stay as they were (reverse splits, proposals, foreign reports, receipts, two classes).

## Limits

- Neither firm is admitted by this: both lack a board reading (SNDK: the two readers disagree; SITM: nobody has read its annual report).
- Size evidence of the two, made from documents on disk: the cover passages name each count without own shares, and the step for new shares picks neither firm, because no filing after the count is a priced prospectus or an 8-K with item 3.02 or 2.01. The size report then proves both amounts in full.
- `scripts/official-size-report.js` leaves a firm without an entry in `--new-shares` as it is. Run the step for new shares again before the size report, otherwise a settled split passes without that check.
- `splitFacts` is written by `scripts/sec-share-events-fetch.js --step events` from the cached texts. An older `events.json.gz` lacks it, and every split then stays open.
