# Question of method for Codex: a class without a price that can be exchanged into the listed one

Written on 2026-12-26. **Nothing is changed by this page.** Codex decides from 29.12. on.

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
- Some classes have no claim. DraftKings class B only votes (10-K 2025, notes 2 and 10): all classes at the listed price would be USD 15.2 billion instead of 8.5. Six more firms fit the other source only without the unlisted class: APAM, AVEX, BROS, CWEN, LUNR, MC. Their reports are not read yet.
- "No economic rights" stands in the reports of partnership structures too, where the claim lies in units beside the class. The words alone decide nothing in either direction.
- Shares held by a subsidiary may be a class of their own (Airbnb class H, 9.2 million; the reason is not read yet).
- Where units of a partnership are counted as shares, net income has to be the one before the part of other owners. EV/sales adds that part at book value today and would count it twice.

## Proposal

Allow it only with a proof per class in `configs/share-count-gaps.json`: accession number of the newest annual report, section, sentence, rate. Rate exactly one, exchange at the choice of the holder or on sale, class with a claim on the profit or tied to a unit that has one. The source label names the calculation. Without a proof the value stays empty. Before the release: the double count in EV/sales is solved, and a second reader confirms the sentences. Confidence that this is right as a method: 80 %.

A smaller step needs no such decision: for 21 of the 189 firms the unlisted classes are at most 1 % of the shares. Their lower bound is close to the whole value and could be shown as "at least".

## Beside the question

The share report ties the symbol QSR to the partnership units (102,926,279) and leaves the common shares (348,350,731) without a listing. No full value comes from it, but the lower bound of USD 8.1 billion names the wrong class; with the common shares it would be about USD 27.4 billion. The place is `linkListings` in `lib/sec-official-shares.js` (`only-class-without-letter`). That head is frozen; nothing was changed.
