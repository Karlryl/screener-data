# Question of method for Codex: a class without a price that can be exchanged into the listed one

Written on 2026-12-26. **Nothing is switched on.** Codex decides from 29.12. on.

## The question

May an unlisted class be valued at the price of the listed class when the newest annual report says that it can be exchanged one to one into that class?

## What the present rule costs

`officialMarketValue` needs an own price for every class. Data day 2026-12-19, stored run of 2026-12-25, US firms on the boards:

- 268 firms have no market value because a class has no listing (`class-not-listed`). 189 of them are among the 1,424 admitted firms; 195 admitted firms have no market value at all.
- 100 of the 189 stand in the first 50 of an industry board: 80 in a list of profitable firms, 20 in a list of unprofitable ones.
- Without a market value they show no P/S, EV/sales or dividend yield, and no P/E.
- Alphabet belongs to the 189 and has no score in this run. Meta does not belong here: it is not admitted, and its value is empty because of the stock dividend announced on 2026-10-21 (`corporate-action-after-count:split-in-8-K`).

Places (u: list of unprofitable firms). All 189 with their classes: `s11-klasse-ohne-kurs.csv`.

| Board | Firms | Ticker and place |
| --- | ---: | --- |
| consumer-discretionary | 13 | CVNA 3, RVLV 7, ABNB 10, DKNG 10u, UAA 14u, FIGS 15, H 15u, F 16u, SG 17u, PLNT 35, DASH 39, BROS 45, RSI 46 |
| consumer-staples | 6 | COKE 21, CHWY 31, TSN 43, IMKTA 46, HSY 47, EL 50 |
| energy | 8 | PBF 5u, SUN 7, WBI 12, WHD 15, KRP 31, SEI 34, VG 36, FLOC 39 |
| financials | 21 | TOP 1u, VIRT 2, CHYM 3u, CRCL 4u, LIFE 4, NP 6, MA 10, FHI 13, V 14, BWIN 15, BGC 24, CME 33, TW 34, EVR 38, HOOD 39, MC 40, APAM 41, HLI 46, HLNE 47, ERIE 49, OWL 50 |
| health-care | 8 | REGN 6, ANIP 14, CLOV 17u, BFLY 18u, OSCR 23, BLLN 34, KNSA 36, HNGE 43 |
| industrials | 10 | XMTR 7u, EQPT 8, LUNR 8u, LGN 10, VOYG 11u, ANDG 15u, FPS 18, FLNC 21u, SMR 23u, WTS 37 |
| it-services | 1 | ACN 11 |
| real-estate | 4 | MRP 6, NMRK 8, LB 16, SPG 19 |
| semiconductors | 1 | ACMR 21 |
| software-comm-services | 24 | PLTR 1, VIA 2u, MSGE 3, CRWV 4u, SHOP 4, YOU 5, NAVN 6, BATRA 7u, APPN 9, PL 10, DDOG 11, AMPL 16, DLB 17, TEAM 19, NET 25, RBLX 26, RDDT 30, FIG 33, NYT 37, WMG 39, PATH 40, BSY 47, WK 48, EVER 50 |
| tech-hardware | 3 | VICR 3, DELL 23, MIR 28 |
| utilities | 1 | CWEN 12 |

## What speaks for it

- The other source values it this way. All classes at the listed price come within 5 % of its market value for 161 of the 189 firms; the listed classes alone for 44. Where the unlisted classes are more than 5 % of the shares (142 firms), 122 fit only with all classes. This is a comparison, no proof.
- The reports state the right in one sentence. Mastercard, 10-K 2025 (0001141391-26-000013), part on class B conversions: "Shares of Class B common stock are convertible on a one-for-one basis into shares of Class A common stock". Restaurant Brands, 10-K 2025 (0001618756-26-000017): the partnership units are exchangeable "at any time, at the option of the holder [...] on a one-for-one basis for our common shares".

## What speaks against it

- The unlisted class has no price of its own. The rule in `official-size.md` says so on purpose: "its listed neighbour's price is never assigned to it". The result would be a calculated value and would need that name.
- One to one is not the rule everywhere. Visa converts its class B at a rate that changes with its litigation escrow; counted one to one, the sum would be wrong.
- Some classes have no claim. DraftKings class B only votes (10-K 2025, notes 2 and 10): all classes at the listed price would be USD 15.2 billion instead of 8.5. Six more firms fit the other source only without the unlisted class: APAM, AVEX, BROS, CWEN, LUNR, MC. Their reports were read since, except AVEX, which is not among the first 100: the results stand below.
- "No economic rights" stands in the reports of partnership structures too, where the claim lies in units beside the class. The words alone decide nothing in either direction.
- Shares held by the firm itself may stand on the cover as a class of their own (Airbnb class H: 9.0 million issued, none outstanding in the balance sheet of the 10-K for 2025).
- Where units of a partnership are counted as shares, net income has to be the one before the part of other owners. EV/sales adds that part at book value today and would count it twice.

## Proposal

`lib/share-class-rights.js` holds the rule. It is switched off: only `scripts/official-size-report.js --class-rights <file>` uses it.

1. Value = price of the listed class x (its shares + the shares the other classes can be exchanged into). Of several listed classes each keeps its own price; an unlisted class takes the price of the class it can be exchanged into.
2. Each class has one of these results; every other one leaves the value empty. `count-fixed`: a constant rate stands in the report, and the holder may exchange when he wants or has the same claim to dividends and liquidation. A class that has no claim itself counts when it is given up together with a unit at that rate (`unit`, 46 classes); some of these exchanges are open on fixed dates only (Ares, Core & Main, SOLV Energy, TPG). `count-published`: the rate moves and the report with the count prints it (Visa); the rate of another report does not count. `no-claim`: the class takes no part in the profit and cannot be exchanged, or only against a payment like an option (ANI, USD 90.00 a share); it adds nothing. `held-by-firm`: the report says that the whole class lies with the firm or its wholly owned subsidiaries; like own shares it adds nothing. `sum-of-classes`: the line on the cover is the total of the other classes (Kiniksa); it adds nothing as long as it is exactly their sum.
3. One class without a proof, units outside the cover page, or an alarm without a cause leaves the value empty. The reason stands beside the old one (`rightsReason`). The lower bound stays as it is today.
4. A proof ends with the next annual report, when a new class stands on the cover, and when shares were issued after the count. Seven firms have no annual report yet and were read in a 10-Q; their proof ends after 180 days, before the first 10-Q behind their first annual report. The switch needs the checks of own shares and of new shares (`--cover`, `--new-shares`); a firm that was not checked gets no value.
5. The source label names the calculation and the report with the rights.

## What the reports say: all 189 firms

Every unlisted class was read twice, the second reader without the first result; differences were settled in the full text. Table: `s11-klassenrechte.csv` (sentence, section, accession number), for the code `configs/share-class-rights.json`.

| Result | First 100 | Other 89 | Names of the empty ones |
| --- | ---: | ---: | --- |
| every class proven, value can be formed | 80 | 75 | see the table |
| every class proven, but the value waits for a report that prints the rate | 0 | 1 | RRR |
| empty: units outside the cover page | 10 | 6 | NMRK, SPG, HLNE, BROS, EVR, MC, PBF, OWL, CVNA, ACN; AMH, ESRT, LAMR, MDLN, PJT, RYAN |
| empty: same claim, but no exchange with a rate | 3 | 3 | TOP, SUN (class D), FHI (class A); BAM, OPY, ROAD |
| empty: a class not proven | 4 | 3 | F, CME, CWEN, ANDG; STZ, WTTR, ARXS |
| empty: more than 5 % apart from the other source, cause not found | 3 | 1 | LGN, YOU, RSI; KNTK |

"First 100" are the firms in the first 50 of an industry board.

- Ford: class B becomes common stock one for one only for a sale, and the order in a liquidation differs.
- CME: classes B-1 to B-4 (3,138 shares) cannot be converted; the dividend is equal per share, the sentence on a liquidation names no share per share.
- Clearway: class B leads into class A, and class A is not on the cover.
- Andersen: about 1 % of class B stands beside option-like units with a hurdle price; no sentence covers the whole class.
- Constellation Brands: class 1 becomes class A one for one, but only when the share received is sold at once, and its cash dividend is lower.
- Select Water: the small documents name neither the exchange of class B with its unit nor a rate.
- Arxis: the "Convertible Common Stock" (one share) becomes class B by a rate that no document read prints.
- Red Rock: the rate moves; the annual report prints 0.908, the newest quarterly report prints none. The class is proven, but the value stays empty until a report with the count prints the rate.
- Universal Health: the report does not say "at any time". Classes A, C and D are convertible share for share and "substantially similar except that each class has different voting rights"; that is read as the same claim.

### The alarm

The sentence proves the claim of a class, not that the cover names every share. So the sum is compared with the other source. It is an alarm only: it can empty a value, it never enters one. More than 5 % apart and no cause written down: no value (`apart-from-the-other-source-without-a-cause`). No value to compare: no value either. A firm with several listings is compared once for each class with a price of its own, and every comparison has to pass; all its listings get the same answer. A cause holds for the deviation it was found for, give or take 5 points.

A cause is written down only when the other source's number of shares can be rebuilt out of filed counts to within two shares, and the filings speak for the sum of the cover:

| Firm | Apart | What the other source counts |
| --- | ---: | --- |
| LUNR | +31.0 % | class A only |
| APAM | +14.2 % | class A only |
| AVEX | +83.2 % | class A only |
| TRLV | +13.0 % | class B one for one; the report says 100 listed shares for each |
| CENT | -8.6 % | all three classes at the price of the common stock (35.00; class A 31.33) |
| TW | +8.4 % | all but class C (18,000,000) |
| FLNC | -5.2 % | class B-1 of a year before (51,499,195; now 41,432,781) |
| BATRA | -5.2 % | all three series at the price of series A |
| KRP | -15.8 % | class B twice: 18,752,185 and 23,307,606 (13,807,606 + 9,500,000 issued) |
| SEI | -19.7 % | class B with two older counts together: 19,655,171 + 10,734,852 |
| VIRT | -28.4 % | class D twice (60,091,740), class C with 7,970,185 |

Not rebuilt, so empty. In the first three the firm's own table of the partnership fits the cover, which speaks against units outside of it:

- LGN, -30.1 %: the 10-Q for September 2026 lists all units, 77,037,919 of the firm and 31,171,134 of the others, together 100 %. The other source fits a second counting of class B (46,680,762 of the listing) only to about 60,000 shares.
- YOU, -13.0 %: other owners 24.21 % by the 10-Q, 24.1 % by the cover.
- RSI, -5.3 %: other owners 50.10 % by the 10-Q, 50.2 % by the cover. The other source's number of class V (128,620,693) lies between the covers of April and July 2026, so it is probably an older count.
- KNTK, -5.7 %: 79,936,866 class C shares on the cover of November 2026; the other source has 9.8 million more shares than the cover, no filed count fits. Units are still being redeemed one for one.

Questions for the decision: is 5 % the right line? And is the firm's own table of all units enough in place of a cause? Then LGN, YOU and RSI would have a value, and KNTK as well (its notes print an equal number of units and class C shares).

## Second question of method: the same claim without an exchange

TOP Financial: class A and class B "rank pari passu with one another and have the same rights, preferences, privileges and restrictions" except for voting and conversion (exhibit 4 of the annual report), but class B cannot be converted into class A. Sunoco: the class D units are "economically equivalent" to the common units, and no exchange is mentioned. May such a class be counted at the price of the listed one? Until this is decided the result is `same-claim-not-convertible` and the value stays empty.

The same holds for Brookfield Asset Management (class B, equal in dividends and in a liquidation), Oppenheimer (class B, equal but for the vote) and Construction Partners (class B, convertible, but the documents read print no rate). Federated Hermes belongs here too.

## Third question of method: units that stand outside the cover page

Some firms have units of the partnership below that can be exchanged for shares, but no share on the cover stands for them. The cover then proves every class and the sum is still too low.

Found in the first 100 firms: Newmark (limited partnership units, 69.8 million on average in 2025), Simon Property (units of the operating partnership), Hamilton Lane (class C units of HLA), Dutch Bros (units the co-founder kept after surrendering 23 million class B shares), Evercore, Moelis, PBF Energy (862,780 units, 0.7 %), Blue Owl (29.5 million incentive units), Carvana (2 million class B units as adjusted), Accenture (579,052 exchangeable shares of Accenture Canada, under 0.1 %). In the other 89: American Homes 4 Rent and Empire State Realty (units of the operating partnership; Empire State owns 61.4 % of them), Lamar (1.4 % of the units with others), Medline (incentive units), PJT Partners (its 128 class B shares are votes only and do not count the units), Ryan Specialty (class C incentive units).

**Rule (decided on 2026-12-28):** the value stays empty, with or without `--class-rights`, and every ratio built on it; the listed classes may prove the size and stand as "Wert der notierten Aktien" (`official-size.md`, Claims beside the listed classes). With `--class-rights` the record names `units-outside-the-cover-page` beside it. The proof table names the sentence in the report (`unitsBeside`).

Open for the decision:

1. May the units be added when the same report prints their number and their exchange rate? For Newmark only averages were found in the pages read, for Hamilton Lane the class C units are not printed apart from class B.
2. If not: may the sum of the cover be shown as a lower bound? For Newmark and Simon Property it lies 26 % and 15 % below the other source.
3. Is there a size below which units do not matter (Accenture under 0.1 %, PBF 0.7 %)? Without a rule from Codex these firms stay empty as well.

Options, restricted share units and warrants are not part of this question: they are no claim today, and the market value of a firm with one class leaves them out too.

## Fourth question of method: an exchange without the same claim

15 classes are counted because the holder can exchange them at a fixed rate, although the texts do not prove the same claim. Whoever can exchange when he wants owns at least the listed share; that is the reason. It is looser than "same claim to dividends and liquidation", so it needs a decision.

- The texts name another claim (6): Astronics, Coca-Cola Consolidated, Hershey, Ingles and Tyson (lower cash dividend on the unlisted class or none higher), Erie (2,400 class A shares for one class B share, dividends at another ratio).
- The texts leave a part open (9): A. O. Smith, Atlanta Braves, Clover, Circle, Doximity, EverQuote, Fervo, Liberty Formula One, Roblox.
- For Atlanta Braves, Circle, Erie, Liberty Formula One and Tyson the text says "at the option of the holder" or "may convert", but not "at any time".

If the answer is no, these 15 firms stay empty. A test holds the list, so no further firm joins it unseen.

## Fifth question of method: preferred shares that convert into the listed class

Visa prints three series of preferred stock beside its common classes, as converted 6, 1 and 2 million class A shares of 1,867 million (10-K for September 2026, note 15). The cover does not name them, and the value here leaves them out: 9 million shares, about USD 3.9 billion or 0.5 %. Hinge Health, Intuitive Machines and RingCentral have convertible preferred stock as well.

The value leaves preferred stock out for every firm, also for those with one class; EV/sales adds it at book value. So Visa keeps its value here. But exchangeable units of a similar size empty Accenture (under 0.1 %) and PBF (0.7 %). Should preferred stock that takes part as converted be treated like such units?

## What has to change in the ratios before it is switched on

They stand in `lib/official-ratios.js` of #276 and were not touched here.

- **EV/sales today** adds to the market value the net debt, the part of other owners (`MinorityInterest` and the redeemable rows) and preferred stock, all at book value. For the firms of this page it is empty, because `everyClassPriced` of the cash file is false. So nothing is counted twice today.
- **Rule needed:** when units that can be exchanged for shares are in the market value (`byRight` with `unit`), the part of other owners that belongs to these units must not be added again. The part of owners of other subsidiaries still has to be added. Where the balance sheet prints only one amount for both, EV/sales stays empty.
- `everyClassPriced` must stay false for these firms until that rule exists.
- **P/E and dividend yield** compare market value / price with the diluted shares behind the earnings per share and empty the ratio above 1.25. With units in the market value the comparison has to use the shares without units; otherwise both stay empty although price and earnings per share fit.
- **P/S** needs no change: the units belong in the value, because the revenue is the one of the whole firm.

## Beside the question

The share report ties the symbol QSR to the partnership units (102,926,279) and leaves the common shares (348,350,731) without a listing. No full value comes from it, but the lower bound of USD 8.1 billion names the wrong class; with the common shares it would be about USD 27.4 billion. The place is `linkListings` in `lib/sec-official-shares.js` (`only-class-without-letter`). This branch corrects it: a listing titled as shares is never tied to units. In the stored input of 2026-12-19 this changes Restaurant Brands only (read off the class names of all firms with units on the cover, not run).
