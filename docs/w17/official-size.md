# W17 official size, shadow only

## At a glance

The official result for each US firm is either a full USD market value or a separately named lower bound on its priced, listed economic classes. The bound never fills `marketCap.value` and never establishes that a firm is small. This module has no scoring, export, daily-run or existing-reader caller.

## Inputs and meaning

`sizeEvidence(record, { asOf, decimalsByCount, prices })` consumes a prior `officialMarketValue` firm result. It uses only official cover counts and the own USD price of each listed class. The optional quote map is a price input, not a company figure. A class is counted once even if it has several symbols, and all tickers of the same firm receive the same firm evidence. The report reads the frozen `shares.ndjson.gz` firm results, `listings.json`, `report.json`, and the monthly SEC FSN cover facts. Today's provider market value is attached only after `sizeProof` finishes and appears solely in the report column `today`.

The FSN `num.dcml` is the filed XBRL decimals attribute. `32767` means exact, `0` means whole units, `-3` means thousands, and `-32768` or an empty field means not stated. For a stated rounded count, `countLow = count - 0.5 × 10^(-decimals)`; an exact count is unchanged. For unstated decimals, the same half-unit subtraction uses the largest trailing power of ten, capped at one million, and the class says `roundingBasis: trailing-zeros-assumed`. A finer actual precision or an exact count would make this subtraction lower, not raise, the priced subset; a coarser power of ten is incompatible with the printed integer's trailing zeros. The filed precision, when available, takes priority. The reported bound is a priced subset at the count date, with `unverifiedSince` and `ageDays` carried through. A later buyback could reduce actual shares, so it is not a guaranteed present-day market value.

A bound comes only from a reason that leaves open what else belongs to the firm, not what the listed class is worth: `class-not-listed`, `class-missing-on-cover`, `other-classes-not-excluded`, `class-counted-under-two-names`, `count-with-a-second-axis`, `units-beside-the-cover`, `count-below-the-average`, `new-shares-after-count` and `new-shares-not-settled` (`boundPossible`). Then at least one listed class needs a valid count, its own fresh USD price and a proof that the count is its own (`classProof`, below). What speaks against the count itself (`against`: a balance sheet that contradicts it, an unread later filing, a corporate action after it) empties the bound. An unlisted class contributes zero; its listed neighbour's price is never assigned to it. Prospectuses and unregistered sales are retained as `issueSigns`; their unknown effect does not become an amount.

Every other empty-value reason also empties the bound. A later split, share-paid merger or control change can alter the count; an old count can be overtaken by buybacks or issuance; a count that contradicts the balance sheet or another cover count is unreliable. Receipts need an unproven conversion ratio, and a shell's count need not describe the listed business. An unclear class listing or a listing that is not common stock does not prove which economic shares the quote prices. A missing, old, non-USD or conflicting class quote cannot price the subset. No periodic report, no readable count, and a missing count date provide no usable denominator. These reasons remain visible instead of producing an inferred number.

`sizeProof` returns `proven-at-least-floor`, `above-ceiling`, or `not-proven`, together with `basis` and `reason`. Both the value of every listed class and a bound are parts of all claims on the firm (methode3 A8): at or above the floor they prove the floor, above a ceiling they prove `above-ceiling`, and below the floor they are `not-proven` (`listed-value-under-floor`, `lower-bound-under-floor`), never "too small". Such a firm stays out all the same. A bound at or above the floor proves only that floor. With a ceiling, a bound above the ceiling proves `above-ceiling`, while a bound between the two limits is `not-proven`. No size band, class, ratio, or market value is calculated from a bound.

## Which class does a count belong to?

`proveClasses` in `lib/sec-cover-own-shares.js` writes the proof beside every listed class; without one the bound is empty (`class-assignment-not-proven`). Neither the size of a number nor another source nor the title of the listing alone proves anything. Four proofs, all from the filing of the count:

- `class-tagged-with-the-count`: the count is tagged with the class that the title of the listing names, or count and title stand under the same member, or the common stock carries a tag of its own beside lettered classes with theirs (Aktis Oncology). The printed cover must not name another class beside the number.
- `class-printed-beside-the-count`: the cover prints the class of the title at the number ("252,403,844 shares of Class A common stock", Mobileye). This is the only proof for an untagged count beside a title with a class, and for a count with a second axis.
- `one-title-and-no-class-printed`: the cover lists one common title, which names no class, prints none beside the number, and the balance sheet counts no lettered class (Arrow Electronics, BlackBerry).

`classBeside` reads only what ties one class to one number. It leaves open: several classes, numbers told apart by "respectively", a class that belongs to the next row or to the number before, and every clause with included, excluded, treasury, exchangeable or convertible shares or receipts. So one count of all classes beside a title of class A stays empty (dLocal prints "294,931,956 Class A and Class B common shares", Bitdeer, Compass, Nuvation, Lucid), and so do Brookfield Business, whose count is that of the partnership units, and Inter & Co, whose count under a neutral name is printed as class B. After a label that ends in its number, a heading in capitals begins the next part of the page (Aon). One symbol at two counted classes gives no bound (`one-listing-for-two-classes`). Checked against 2,099 printed counts on file: of 583 counts with a tagged letter 414 read the same letter, 15 read none, 154 stay open, 0 read another.

## A split into more shares after the count

`oldCountIsLow` on a record says that nothing but a split into more shares is open after the count (`docs/w17/s5b-aktien.md`). The market value stays empty; the old count may carry the lower bound under the same class proof, with a price from after the day of the count (`price-basis-open` otherwise) and without an offer of the firm for its own shares (`count-can-have-fallen`).

## Two values

Settled on 2026-12-28. The market value of a record (`marketCap`) is the **value of the listed common stock** ("Börsenwert der notierten Stammaktien", `marketCap.label`): every class on the cover x its own price. What the **whole equity** is worth, with other owners, units and preferred stock and without debt, is a field of its own, `equityValue` ("Vollständiger Eigenkapital-Vergleichswert", `lib/official-ratios.js`). It is empty with its reason until every claim is proven, and it never repeats the listed value.

- Figures of the whole group are divided by the full value only: P/S and `cp` in `filter/bewertung.json`. `scripts/official-export-check.js` refuses them over the listed value.
- Every other figure is divided by, or compared with, its own claims (methode3 A2):
  - EV/sales is a named convention, "EV/Umsatz mit Fremd- und Vorzugsanteilen zu Bilanzwerten" (`metrics.enterpriseToRevenue.label`): listed value, net debt, and other owners and preferred stock at their balance sheet amounts. It needs total, debt and equity printed for that day and adding up to one printed unit. A missing row is no zero, and preferred shares outstanding whose row is missing, zero or only the par value keep it empty.
  - P/E and dividend yield are figures of one class: the cover names one class of common stock and this listing is it. Near share counts (the limit of 1.25) can contradict that, never prove it. A firm with several classes shows neither. Where the classes of the cover were not read, the reason says that and nothing about the firm. The classes come from the share report (`coverClasses` in `eps.json`, `lib/cover-classes.js`) and not from the cash file, which leaves firms out for reasons of its own: 38 firms, Chevron among them, would have lost their P/E for that alone. The dividend yield needs no earnings per share, but a printed average number of shares: it is the only check for a split after the quarter.
  - `ep` and `bp` in `filter/bewertung.json` use the part of the common holders (`commonHolders` in the record): the printed income available to the common stock, or the net income (less printed preferred dividends) that the basic earnings per share give again; the holders' own equity less preferred stock at its liquidation value. That there is no preferred stock has to be printed as a count of zero, or follow from equity rows that add up without any. Else the figure is empty and the record says why. This point is derived from A2 and not yet confirmed by the method.
- That no other claim is named proves nothing. A balance sheet that adds up with the holders' own equity alone is told apart (`claimsProof()`: `sheet-adds-up`) but not accepted; `PROVES_ALL` in `lib/official-ratios.js` is the one place to change once the method says so. Today no firm has a full value.
- Size floor, size class (`mcapKlasse`), the small-cap list and the dedup of share classes use the listed value. This is a definition: a firm is as large as its listed common stock, whatever else belongs to the group. A bound proves the floor and gives no size class.
- The records and `mc` / `marketCap` of the export keep their names; in a file with `figuresSource: "official"` they mean the listed value.

## Claims beside the listed classes

Some firms have claims that no count on the cover stands for, mostly partnership units held by others. `configs/share-class-rights.json` names them with the sentence of the report (`unitsBeside`): Blackstone and the 16 firms of `s11-klassenrechte.csv`. For these firms, always and without `--class-rights`:

- the market value is that of the listed common stock, as for every other firm; the units are no part of it. Only Blackstone has one, the 16 others have a class without a price, which leaves it empty;
- the lower bound may still prove the floor, under the class proof above;
- beside an empty market value `evidence.listedSharesValue` holds what the listed classes are worth, labelled "Wert der notierten Aktien", with price day, count day and the number of shares where one class is listed. It is missing while the count is known to be too low (an open split, new shares). In a record it stands as `listedSharesValue`; no size check, score or board row reads it;
- P/E and dividend yield follow the rule of one class above; the units do not matter for them.

An entry does not end by itself: a new report says nothing about units, so it goes only when a report shows that they are gone. Firms that are not in the table are not found by this rule.

A class on the cover without a price (`class-not-listed`) empties the market value the same way and leaves the bound of the listed class.

EV/sales adds the other owners at book value. A value that counts units by their right of exchange (`--class-rights`, off) can already hold them, so it gives no EV/sales while the balance sheet shows other owners.

## Frozen input check, 2026-12-19

Command: `node scripts/official-size-report.js --shares C:/Users/Anwender/.codex/t/sd-amtlich/w17-eingaben/shares --fsn C:/Users/Anwender/.codex/t/sd-amtlich/s5b-aktien/fsn --as-of 2026-12-19 --floor 800000000 --out outputs/official-size`.

The 2,168 CIK-linked board listings split into 1,468 full values at or above USD 800 million, 5 full values below it, 230 bounds at or above it, 19 bounds below it, and 446 without either amount. The five categories total 2,168; 465 are `not-proven`, including all 19 bounds under the floor. The prior value and reason were preserved on all 4,317 frozen US listing records, and no record has both a full value and a bound. Nineteen firms with a bound use the trailing-zeros assumption. Across the frozen US listing store, the comparison with today's gate has 0 entrants and 7 exits, of which 5 are board listings; `outputs/official-size/report.json` names them and gives both amounts. The store contains survivors of the earlier gate, so zero entrants is a property of that input, not a proof that no omitted US firm would enter.

Accenture (ACN) is one listed Class A with **670,964,297** shares on its 2026-12-03 cover, and an unlisted Class X with **300,673** shares. The Class A quote is USD **222.15** on 2026-12-18. The December cover is later than the available monthly FSN files; its decimals attribute is absent from the frozen share result, so the assumed low count is 670,964,296.5. One multiplication, with no second count of Class A or use of the Class X price, yields a bound of USD **149,054,718,467.475**. The `today` column is USD **131,021,692,928**, which is lower. The cover of that filing (https://www.sec.gov/Archives/edgar/data/1467373/000146737326000057/acn-20261130.htm) says why: the count "includes 81,174,983 issued shares held by the registrant". Without them 589,789,314 shares remain, at USD 222.15 about USD 131.02 billion, the `today` value.

## Own shares inside the cover count

Some covers print a count that includes shares the company holds itself (Accenture, 81,174,983 of 670,964,297). The bulk data carry only the number, so the sentence on the cover is read. `scripts/sec-cover-text-fetch.js` reads the start of each main document and keeps the passage around each count (at most 600 characters: 250 before, 350 after) and the URL, never the document. `lib/sec-cover-own-shares.js` judges each class:

| State | Meaning | Effect |
| --- | --- | --- |
| `none` | passage found, nothing about own, treasury, repurchased or subsidiary-held shares | none |
| `included` | the sentence ties an exact number of own shares to exactly this count | deducted; a full value is recomputed; printed count and deduction stay side by side |
| `excluded` | the sentence says the count is without them | none |
| `unclear` | such shares are mentioned, but inclusion, number or class is not settled | amount empty, `own-shares-unclear`, no bound |
| `not-found` | the count is not printed as filed | amount empty, `cover-passage-not-found`, no bound |

A subsidiary, trust or employee plan alone settles nothing when the sentence says the count includes their shares (`unclear`); when it says the count is without them, nothing is deducted.

`node scripts/official-size-report.js ... --cover <dir>/cover.ndjson` applies this and lists the states and deductions. Without `--cover` the output is byte for byte as before. A listing outside the boards has no passage and stays empty as `cover-not-read` when `--cover` is given.

### Run of 2026-12-22 (inputs of data day 2026-12-19)

All 1,758 board firms with a full value or with `class-not-listed` or `class-missing-on-cover` have a state (per firm the worst of its classes): 1,715 `none`, 32 `excluded`, 6 `unclear`, 4 `included`, 1 `not-found`.

| Firm | Printed count | Own shares | Result |
| --- | --- | --- | --- |
| Accenture (ACN), Class A | 670,964,297 | 81,174,983 | 589,789,314 |
| Lazard (LAZ) | 109,783,028 | 12,120,709 | 97,662,319 |
| Astrana Health (ASTH) | 55,800,063 | 6,132,802 | 49,667,261 |
| MakeMyTrip (MMYT), ordinary shares | 90,448,984 | 1,686,012 | 88,762,972 |

`unclear`: BEKE, GCT, NBR, PAGS, RNW, SRAD. `not-found`: JBS, whose filed counts are a thousand times the printed ones. On the boards, at the USD 800 million floor, this changes 1,468 / 5 / 230 / 19 / 446 (full above, full under, bound above, bound under, neither) to 1,467 / 5 / 228 / 19 / 449. 301 listings outside the boards become `cover-not-read`.

The reading was compared by hand with the document for 10 firms (smallest sha256 of `20261222-cover:CIK`, all `none`) and for the 4 deductions: no difference.

### What is not solved

- Only the passage is judged. A footnote or a second sentence farther than about 350 characters behind the count is not seen, and such a firm reads `none`.
- The wording rules were tuned on the passages of this run. Ten random documents do not measure how often an unseen wording is missed.
- The 1,715 `none` passages were not all read by a person; they were searched for treasury, repurchase, holder, "including" and "excluding" wording.
- "shares issued" without any word on own shares counts as `none`.
- Listings outside the boards are not read.
- Nothing calls this: no scoring, export or daily run.

## New shares after the cover count (plan rule 7a f, shadow)

`lib/sec-new-shares.js` reads prospectuses, 8-K and 6-K filed after the count day. Only a completed issue (closed, or a priced and underwritten offering whose delivery date has passed by the data day) or a statement of issued shares makes the count old. Offers, agreements, registrations, at-the-market programmes, sales by existing holders, notes and preferred stock change nothing. A statement that cannot be dated or settled is `unclear`. No new shares are added: the full value becomes empty (`new-shares-after-count`, `new-shares-not-settled`, `new-shares-unclear`, `new-shares-fetch-failed`). The first two keep the old count as a lower bound, because an issue only raises the count; the other two keep none. A value that is already empty keeps its reason, so a merger paid in shares is reported once.

`new-shares-not-settled` is the narrow part of `unclear` (an addition of 2026-12-28 to the method verdict, for its final reading). The firm had a full value, every filing chosen was read, and every open statement names a number of shares that the firm issued, sold or offered; only how many came after the count is open. Nothing in the period speaks against it:

- no words in the statement on an exchange, a conversion, a cancellation, a repurchase, a redemption, a merger, a tender or a reverse split (`NOT_ONLY_MORE`);
- no split or change of the shares in a filing that was read, a prospectus included, and none found by the events step (such a firm had no full value);
- no filing from the count day on that can lower or exchange the count: SC TO, SC 14D9, SC 13E3, S-4, F-4, DEFM14, PREM14, 8-K12, 25, 15, or 8-K items 3.01, 3.03, 5.01 and 5.03 (`isAgainst`);
- a form 425 only where its head says that the firm itself filed it about another company (`isBuyer`): GameStop about eBay. An unread one speaks against the bound.

`against` in the file names what forbade it. On the data day this gives a bound to AHR (14.7bn), AIR (4.4bn), DLR (65.4bn), GLUE (0.86bn), GME (10.8bn), TRNO (7.0bn) and USAR (1.9bn), each read in the filings; no firm stays `new-shares-unclear`.

`node scripts/official-size-report.js ... --new-shares <new-shares.json>` applies this; the file holds the `combineFirm` result per CIK. Without the option the report and listings are byte for byte as before.

### Run of 2026-12-22 (inputs of data day 2026-12-19, filings up to 2026-12-18)

`scripts/sec-new-shares-report.js` builds that file from the filing lists. It reads a board firm with an amount at stake if a priced prospectus, an 8-K item 3.02 or an 8-K item 2.01 was filed from the count day to the data day, both included. Item 2.01 matters because a merger paid in registered shares needs no item 3.02. A filing that was not read stands under `failed`, never as "no new shares", and the program ends red.

Run of 2026-12-22 with this program: 197 firms, 170 `no-new-shares`, 21 `new-shares`, 6 `unclear`, 0 unread. It adds 18 firms with item 2.01 only and the filings of the count day itself, all without new shares; the emptied listings are the same as in the first run described next, which also covered firms without an amount. Not seen: foreign firms that file only 6-K and give no sign, and issues reported in the next quarterly report only.

240 board firms with a sign in their filing list: 192 `no-new-shares` (one of them, SECZ, has no document in the input), 39 `new-shares`, 9 `unclear`, 0 `fetch-failed` (both failed MRX documents were read again). The full value becomes empty for 21 listings: AHR, AIR, DLR, GLUE, TRNO, USAR (`unclear`), AMD, ATEN, CBIO, CHRN, CLDX, DNTH, GRAL, IBP, INN, KDP, KYMR, LTH, ORA, PRME, VIR (`new-shares`; the bound of INN and PRME is under USD 800 million). The other `new-shares` and `unclear` firms had no full value before.

Own reading of 40 of the 48 `new-shares`/`unclear` firms (and 10 `no-new-shares` with an equity prospectus), chosen by the smallest sha256 of `20261222-issue:CIK`, found wrong statements that were then fixed (own shares issued to a subsidiary, a rights-offering maximum read as the number sold, a balance date read as the event day). The 10 negatives held. This tests the parser; it is no search for other wrong values.

### Not covered

- Shares sold under a running at-the-market programme show up only in the next report.
- Conversions and option or warrant exercises are not covered. Where a filing words one as an issue it may still count.
- The input holds only firms whose filing list showed a sign, and 8-K only with items 1.01, 3.02, 7.01, 8.01.
- A 6-K or other report longer than 40,000 characters was read in its beginning only, unless it was an equity prospectus without a settled state or already `unclear`.
- Treasury shares sold or transferred (GSK) are not read as an issue.
- The wording rules are fitted to these filings; a wording they do not know is missed and leaves the value full.

## Origin of a full value

`evidence.marketCap` carries `source`, `accn` (the filing with the counts), `countDay` and `priceDay` (the oldest of each behind the sum) when it has a value; what is not known is null. The amounts did not change.
