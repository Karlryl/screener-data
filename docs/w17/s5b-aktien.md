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

Run of 24 December, after the fifth review: value 1,501, empty 667. Of the 1,501: within 0.1 % of today 1,341, 1 % 1,408, 5 % 1,461,
10 % 1,480; beyond 5 % 40. The counts are 3 to 141 days old (median 51, ninth decile 65). Within 1 %: 257 of 273 up to 45 days old,
1,140 of 1,216 at 46 to 90. The run before the reviews had 1,473 values; 37 firms gained one (rule for "Class A" below), 9 lost
theirs (BlackBerry and Vita Coco to a class missing on the cover, Southern Copper to its stock dividend, KLA, Sezzle, Amcor and Amphenol to
other dates beside a split, MidCap Financial and Korsana to a ratio the count does not show).

Empty: class not listed 263; receipts, ratio not proven 114 and receipts registered 17; count older than 200 days 109 (yearly filers;
the sum stands in `estimate`); class without a clear listing 24; corporate action after the count 49; no periodic report 24; one count under
a "Class A" title 22; class missing on the cover 13; count above the balance sheet 10; others 22.

Every guard also empties values that look right: of the 22 "Class A" cases 14 agree with today within 1 %, of the 49 corporate actions 24, of
the 17 with a class missing on the cover, under two names or under a second axis 10 (BlackBerry and Vita Coco name their only class twice in
different words).

## What was not read

"Nothing happened after the count" is only said where everything was looked at. `later-filing-not-read` empties a firm when its filing list is
missing, when a newer periodic report is known but was not read, when its later filings were not looked through from the day of the count,
or when one of their texts could not be loaded. On the boards this is Endeavour Silver (40-F/A of 13 April without figures of its own). The report stops when the texts end on another day than the run.

The texts reach back 120 days before the count, and further where a text was read before: an announcement must not drop out because a newer report
moves the day of the count. Older hits of the search that were never read are counted (`olderNotRead` in the events step), not hidden.

### When a change of the shares holds the value back, and until when (decision on question 3)

An announced split, consolidation or dividend in shares empties the value. A newer report ends that hold as little as the passing of time. It ends when

- a filing tells of the change as carried out, with a day before that of the count ("effected on November 14, 2025"), and the counts on both sides of
  that day do not contradict it. The new count is taken as it is and not multiplied again. A month without a day counts as its last day, a year as its end;
- a filing says that the change was called off (not that the board may call it off);
- the count itself changed by the ratio (within 12 %) after the announcement, or stands within 0.1 % of the number that the filing prints for the time after
  the change ("from approximately 608,527,305 to approximately 121,705,461", TOP Financial).

A change on the very day of the count stays open, because the order is not known. A change of a quarter or less proves nothing by the count alone, because new
shares and buybacks make it too. The counts come from the cover pages and, for firms with one class, from the older reports in SEC's company facts (`--facts`).

A split into more shares can only have made the old count too low. If everything that is open describes such a split (a ratio above one in words, the tags of
the report agreeing with it, and nothing about a reverse split, another unit or shares of another class), the events carry `oldCountIsLow`: the value stays empty
and the size step may use the old count for the lower bound, with a price from after the day of the count and without an offer of the firm for its own shares
(Sandisk, SiTime, Sezzle, Southern Copper). Without a ratio, or for a reverse split, there is no bound.

`configs/share-events-not-carried-out.json` holds by hand what no rule can read: a declared dividend of which a later filing says that no share is issued for
now. So far this is Meta's dividend in new Class C shares. The value stays empty as long as the entry stands; the counted class may carry the bound up to the last day
for which the proof speaks (the trial begins on 19 April 2027). Only the filings named there (`accn`, the proof, `toldIn`) are read as telling of this dividend; every
other filing is judged by itself and ends the bound if it speaks of a split.

"Stock dividend" is not a dividend in shares where the sentence lists dividends on a named stock in money per share (Strategy: "STRC Stock Dividend: ... dividends on its STRC
Stock: ... Dividend (USD/Share)").

Dates stay the net for what is not told as carried out. Which of several dates belongs to a split is not guessed: near the split words any date after the count
empties the value, elsewhere in the same sentence any within a year, also abbreviated, in figures, or without its day or year, and in the two sentences that follow
if they speak of shares and of something taking effect. Not seen: a split without a ratio whose date is written otherwise ("11/20", "in three weeks") or
stands further down, and an older announcement that was never read. The price: Sezzle is held by a slide of its history without a date.

The search has to bring every hit SEC announces, or it stops. The order of the hits can change between two pages: in the first run one hit of August came
twice and another not at all, which the total alone did not show. The search now repeats such a month, takes
a round only if it is complete by itself under one announced total, and stores nothing that is incomplete; a stored
search from before this rule is refused. Repeated on 24 December: 15,251 different hits, all 2,493 texts read.

## Listings called "Class A" with one class outstanding

A count without a class beside a title that names
one now gives a value if the filing proves that no other common class is outstanding (`onlyClass` in the lib, kept in the result):

| Proof, always with a count of the class within 15 % of the cover of the same filing | Listings |
| --- | --- |
| Another class is tagged with zero shares beside the listed one (15 values) | ACI, AMRX, BRZE, CRWD, FOUR, FSLY, GDDY, GTLB, LYFT, MGY, MLTX, PR, PRMB, TWLO, VERA; ACHR stays empty for its merger paid in shares |
| The printed balance sheet has one line of common stock, and it names the listed class and no other (25 values) | AMC, AMTB, ANF, APH, BAH, BKR, BOX, BXMT, CBRE, COTY, CTSH, EPAC, FND, GME, GPGI, HR, IOND, IRWD, KMI, MAR, NTNX, OKLO, SBAC, WGS, ZBRA |

The newest annual report answers when the quarterly report is silent (ACI, ANF, APH, BRZE, PRMB). It does not answer when the
quarterly count does not fit, when it prints several lines of common stock, or when the last known count of another class is above zero.
The wording comes from `--faces` (SEC's rendered pages, read by `lib/sec-statement-page.js`, taken unchanged from step 4) and `--print`
(store of the quarterly data sets); without both only the first proof works.

What is no proof: class A tagged alone (Sonic Automotive leaves out 12.0 million class B, tag and all); a line of partners' capital
(Plains GP prints only class A there); a "Class A-1" (Accel: up to 3.3 million class A-2 stand in the notes only).

Three of the 40 are not on the boards (AMTB, BXMT, MLTX). Of the 37 on the boards 34 are within 0.1 % of today. The others: GDDY +6.6 % (two accelerated buybacks were running; not shown to be the cause),
HR -2.5 %, MGY -2.0 % (its class B went to zero in 2026). Still empty on the boards (22):

| What is missing | Listings |
| --- | --- |
| No balance sheet row in the store (yearly filers) | AGI, BBUC, BTDR, DLO, GSL, ONON, TRMD |
| The balance sheet says "common stock" or "ordinary shares" without a class | ALH, AON, EVLV, LCID, MDLZ, VEEV, VRT |
| Partnership, class B outside the balance sheet | HESM, PAGP |
| Another class is named without a zero count | P (class B authorized), STGW (classes A and B in one line) |
| The balance sheet counts issued shares only | AIN, MSM |
| The cover counts 28 % more than the balance sheet | CRGY |
| Class A-1 | ACEL |

Read against the filing on www.sec.gov: CRWD, FOUR, PR, MGY and ZBRA (cover count equal, other classes "no shares issued and outstanding", none
named by ZBRA). The 10-Q of AMC, BKR, GDDY, GPGI, HR, IOND, MAR, NTNX and OKLO names no other class that is outstanding. For the other
listings of the second proof the notes were not read, so a class that stands in the notes only, as at Accel, would not be seen there.

## Beyond 5 % (40)

| Cause | Firms |
| --- | --- |
| Vendor adds partnership units or classes the cover does not count (18) | OPFI, BX, BFS, CNH, TAP-A, AAT, DEI, UDR, BXP, PECO, LINE, UE, VNO, BLBD, XHR, ESS, AKR, DOC |
| Vendor count higher (10); PRME equals its offering of November to the share | CBIO, INN, PRME, KYMR, CHRN, ORA, ATEN, VIR, WLFC, IBP |
| Vendor values both classes at one price (4) | HEI, RUSHB, UHAL, NWS |
| Vendor count lower (4): buyback after the count (BLKB), shares held by a subsidiary (ASTH, NBR), LLY by exactly 50,000,000 | |
| Vendor value twice its own count (1) | CSR |
| Not explained (3), the first two with a prospectus after the count | CLDX, DNTH, GDDY |

Wrong today by the filings: CSR (16.8 m shares, vendor value for 34.5 m), OPFI (cover: 0 class V), CNH (370 m special voting shares
counted). Wrong here by later events: PRME, BLKB. A prospectus, own tender offer or unregistered sale after the count goes
with 13 of 151 firms beyond 5 %, no such filing with 27 of 1,350; it does not empty a value.

## Unlisted classes

263 firms stay empty because a class has no listing, 13 more because it is missing on the cover. Share of all shares: up to 0.1 % 11,
1 % 13, 5 % 29, 20 % 92, above 118. The vendor values them at the listed price in 216 cases. Largest: GOOGL (6.7 %), SPCX (39.3 %), V, MA, PLTR.

## The limit of 800 million USD

Kept today, official figure below: OPFI 485 m (vendor 820 m), BFS 691 m (970 m, partnership units), INN 752 m (1,036 m) and PRME 757 m
(928 m) (both sold shares after the count), WLFC 797 m (859 m), off the boards CODQL (0.105 USD a share); as estimates from yearly counts
ADSE 689 m (857 m), GPRK 390 m (808 m). Kept with an official figure above and a vendor value below: none, and none is possible,
because the snapshots hold survivors only. 2,393 of 4,317 US listings in the store have no official figure.

The manifest gives only the number 1,440. The log of the daily run names all with a value rounded to 10 million; 884 have no suffix (US).
Official value for 458 (35 of the 67 logged at 700 m or more; of the 166 logged at 100 m or more 159 agree within 5 %), above 800 m for one: BV 842 m, but it bought back 10,000,000 shares on 9 December, so today's 750 m stands.
GCMG (logged 770 m) has 61.3 m class A and 141.7 m unlisted class C shares; at the listed price all would be 2.56 bn.
Empty 426, among them 177 without a periodic report (funds and others) and 42 without CIK.

## Sample

Seed 20261222, drawn by the first run before any result was read: 25 firms (8 with several classes, 5 with a split since 2025, 3 with
receipts, 9 others), 40 counts. 40 of 40 equal the printed cover page (`s5b-aktien-sample.csv`). One date differs: IRT prints 28 October
and tags 20 October.
