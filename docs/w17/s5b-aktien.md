# W17 s5b-aktien: market value from official share counts (shadow)

Data day 2026-12-19. Nothing in scoring or export reads this. From a frozen snapshot only the price enters; the vendor's market value
and counts are read afterwards, to describe the difference. Listing = one ticker; the 2,168 linked US board listings are 2,168 firms.

## Source

companyfacts drops the share class of a count. The monthly SEC "Financial Statement and Notes" data sets (tables sub, num, txt, dim)
keep it, together with the symbol and title of each registered class. Twelve months (2025-12 to 2026-11) are read; reports filed
later come from the filing's own XBRL instance, which gives the same rows (8 of 8 filings compared). `ddate` is rounded to a month
end there; the real date is `ddate` minus `datp` days (108 of 108 against companyfacts). Shown on GOOG/GOOGL (A 5,888 m, B 827 m,
C 5,579 m), BRK-A/BRK-B, META, BF-A/BF-B, HEI and the sample below.

| File | Task |
| --- | --- |
| `scripts/sec-cover-fetch.js` | Reads the needed rows of the bulk months |
| `scripts/sec-share-events-fetch.js` | Later reports, ticker list, filing lists, receipts, texts that name a split or merger (SEC full-text search) |
| `lib/sec-official-shares.js` | Counts per class, listing of each class, market value or a reason |
| `lib/sec-statement-page.js` | Reads the rendered balance sheets (from step 4) |
| `lib/sec-share-events.js` | Splits, mergers paid in shares, successor, change in control after the count |
| `scripts/sec-official-shares-report.js` | Store and report in `outputs/sec-shares/` (not committed) |

## Result on the boards (2,168)

Value 1,473, empty 695. Of the 1,473: within 0.1 % of today 1,313, 1 % 1,382, 5 % 1,434, 10 % 1,452; beyond 5 % 39.
The counts are 3 to 141 days old (median 51, ninth decile 65). Within 1 %: 250 of 266 up to 45 days old, 1,121 of 1,195 at 46 to 90.

Empty: class not listed 274; receipts, ratio not proven 115 and receipts registered 17; count older than 200 days 115 (yearly filers;
the sum stands in `estimate`); one count under a "Class A" title 60; class without a clear listing 27; no periodic report 24; corporate
action after the count 25; class missing on the cover 11; count above the balance sheet 10; others 17.

Every guard also empties values that look right: of the 60 "Class A" cases 48 agree with today within 1 %, but Hess Midstream, Archer,
On Holding, Bitdeer, Plains GP, Crescent, GoDaddy and BBUC do not, and no tag tells them apart. Of the 25 corporate actions 9 agree within 1 %.

## Listings called "Class A" with one class outstanding

The figures above are from the run before this rule; the report has not been run again. A count without a class beside a title that names
one now gives a value if the filing proves that no other common class is outstanding (`onlyClass` in the lib, kept in the result):

| Proof, always with a count of the class within 15 % of the cover of the same filing | Listings |
| --- | --- |
| Another class is tagged with zero shares beside the listed one | ACI, BRZE, CRWD, FOUR, FSLY, GTLB, LYFT, MGY, PR, PRMB, VERA |
| The printed balance sheet has one line of common stock, and it names the listed class and no other | AMC, ANF, APH, BAH, BKR, BOX, CBRE, COTY, CTSH, EPAC, FND, GDDY, GME, GPGI, HR, IOND, IRWD, KMI, MAR, NTNX, OKLO, SBAC, TWLO, WGS, ZBRA; ACHR stays empty for its merger paid in shares |

The newest annual report answers when the quarterly report is silent (ACI, ANF, APH, BRZE, PRMB). It does not answer when the
quarterly count does not fit, when it prints several lines of common stock, or when the last known count of another class is above zero.
The wording comes from `--faces` (SEC's rendered pages, read by `lib/sec-statement-page.js`, taken unchanged from step 4) and `--print`
(store of the quarterly data sets); without both only the first proof works.

What is no proof: class A tagged alone (Sonic Automotive leaves out 12.0 million class B, tag and all); a line of partners' capital
(Plains GP prints only class A there); a "Class A-1" (Accel: up to 3.3 million class A-2 stand in the notes only).

Applied to the stored data of the 60 board listings with this reason (53 file 10-K and 10-Q, 7 file 20-F or 40-F), with the guards for
receipts and corporate actions: 36 values, 33 of them within 0.1 % of today. The others: GDDY +6.6 % (two accelerated buybacks were running; not shown to be the cause), HR -2.5 %, MGY -2.0 %
(its class B went to zero in 2026). Still empty:

| What is missing | Listings |
| --- | --- |
| No balance sheet row in the store (yearly filers) | AGI, BBUC, BTDR, DLO, GSL, ONON, TRMD |
| The balance sheet says "common stock" or "ordinary shares" without a class | ALH, AON, EVLV, LCID, MDLZ, VEEV, VRT |
| Partnership, class B outside the balance sheet | HESM, PAGP |
| Another class is named without a zero count | P (class B authorized), STGW (classes A and B in one line), AMRX (two lines in the 10-Q, class B not counted) |
| The balance sheet counts issued shares only | AIN, MSM |
| The cover counts 28 % more than the balance sheet | CRGY |
| Class A-1 | ACEL |

Read against the filing on www.sec.gov: CRWD, FOUR, PR, MGY and ZBRA (cover count equal, other classes "no shares issued and outstanding", none
named by ZBRA). The 10-Q of AMC, BKR, GDDY, GPGI, HR, IOND, MAR, NTNX and OKLO names no other class that is outstanding. For the other
listings of the second proof the notes were not read, so a class that stands in the notes only, as at Accel, would not be seen there.

## Beyond 5 % (39)

| Cause | Firms |
| --- | --- |
| Vendor adds partnership units or classes the cover does not count (18) | OPFI, BX, BFS, CNH, TAP-A, AAT, DEI, UDR, BXP, PECO, LINE, UE, VNO, BLBD, XHR, ESS, AKR, DOC |
| Vendor count higher (10); PRME equals its offering of November to the share | CBIO, INN, PRME, KYMR, CHRN, ORA, ATEN, VIR, WLFC, IBP |
| Vendor values both classes at one price (4) | HEI, RUSHB, UHAL, NWS |
| Vendor count lower (4): buyback after the count (BLKB), shares held by a subsidiary (ASTH, NBR), LLY by exactly 50,000,000 | |
| Vendor value twice its own count (1) | CSR |
| Not explained (2), both with a prospectus after the count | CLDX, DNTH |

Wrong today by the filings: CSR (16.8 m shares, vendor value for 34.5 m), OPFI (cover: 0 class V), CNH (370 m special voting shares
counted). Wrong here by later events: PRME, BLKB. A prospectus, own tender offer or unregistered sale after the count goes
with 12 of 147 firms beyond 5 %, no such filing with 27 of 1,326; it does not empty a value.

## Unlisted classes

274 firms stay empty because a class has no listing, 11 more because it is missing on the cover. Share of all shares: up to 0.1 % 13,
1 % 13, 5 % 33, 20 % 95, above 120. The vendor values them at the listed price in 226 cases. Largest: GOOGL (6.7 %), SPCX (39.3 %), V, MA, PLTR.

## The limit of 800 million USD

Kept today, official figure below: OPFI 485 m (vendor 820 m), BFS 691 m (970 m, partnership units), INN 752 m (1,036 m) and PRME 757 m
(928 m) (both sold shares after the count), WLFC 797 m (859 m), off the boards CODQL (0.105 USD a share); as estimates from yearly counts
ADSE 689 m (857 m), GPRK 390 m (808 m). Kept with an official figure above and a vendor value below: none, and none is possible,
because the snapshots hold survivors only. 2,410 of 4,317 US listings in the store have no official figure.

The manifest gives only the number 1,440. The log of the daily run names all with a value rounded to 10 million; 884 have no suffix (US).
Official value for 458 (35 of the 67 logged at 700 m or more; of the 166 logged at 100 m or more 159 agree within 5 %), above 800 m for one: BV 842 m, but it bought back 10,000,000 shares on 9 December, so today's 750 m stands.
GCMG (logged 770 m) has 61.3 m class A and 141.7 m unlisted class C shares; at the listed price all would be 2.56 bn.
Empty 426, among them 177 without a periodic report (funds and others) and 42 without CIK.

## Sample

Seed 20261222, drawn by the first run before any result was read: 25 firms (8 with several classes, 5 with a split since 2025, 3 with
receipts, 9 others), 40 counts. 40 of 40 equal the printed cover page (`s5b-aktien-sample.csv`). One date differs: IRT prints 28 October
and tags 20 October.
