# W17 s4-sec: US statements from SEC filings alone (shadow)

Data day 2026-12-19. Nothing in scoring or export reads this. No vendor figure is an input, a fallback or a proof; today's
snapshot is only compared. Listing = one ticker on a board; here every linked listing is its own firm (2,168 = 2,168).

## What exists

| File | Task |
| --- | --- |
| `lib/sec-single-quarters.js` | Single quarters from filed facts, ported from PR 85 |
| `lib/sec-official-statements.js` | Quarters (13), years (7), balance, twelve-month sums, growth, margins; each value with its source or a reason |
| `lib/sec-registrant-history.js`, `configs/sec-registrant-cleared.json` | Holds back a CIK whose past may be another business |
| `lib/sec-xbrl-instance.js`, `scripts/sec-instance-fetch.js` | Reads the filing's own XBRL where companyfacts lacks it |
| `scripts/sec-official-report.js` | Store, report, `pruefliste.csv`, `reihenabweichung.csv` in `outputs/sec-official/` (not committed) |
| `scripts/sec-official-boards.js` | Asks the scoring code what it can compute from official figures alone |

## Universe

8,971 board listings: 2,168 linked to a CIK; left out 6,800 with a foreign suffix and 3 without CIK (ATVK, MCEM, RLLWF).
Of the 2,168: 1,809 readable, 359 not (20-F 234, 40-F 61, changed registrant 39, no periodic report 21, no companyfacts 3,
several currencies 1).

## Newest quarter (2,168 listings)

| Line | Official | Empty | Within 1 % of today | Outside | Official is newer | Unexplained outside |
| --- | --- | --- | --- | --- | --- | --- |
| Revenue | 1,695 | 473 | 1,469 | 47 | 159 | 33 |
| Gross profit | 830 | 1,338 | 687 | 32 | 105 | 13 |
| Operating income | 1,462 | 706 | 1,260 | 13 | 141 | 6 |
| Net income | 1,687 | 481 | 1,506 | 18 | 158 | 7 |

Largest reasons beyond the 359: gross profit not in the filing 967 (431 of them name a cost line, 440 none,
96 have no official revenue to look beside); operating
income not in the filing 254, own sums give another figure 53; net income only as ProfitLoss 94 (66 with minorities in the filing).
Eight quarters: revenue 1,401 / 767, net income 1,306 / 862, operating income 1,083 / 1,085, gross profit 677 / 1,491.
Twelve months: revenue 1,496 / 672, net income 1,419 / 749, free cash flow 992 / 1,176. Growth 1,606 / 562.

## Newest fiscal year and its balance (official / empty; within / outside today)

| Line | Official | Empty | Within | Outside |
| --- | --- | --- | --- | --- |
| Revenue | 1,663 | 505 | 1,532 | 53 |
| Gross profit | 826 | 1,342 | 785 | 15 |
| Operating income | 1,430 | 738 | 1,367 | 23 |
| Net income | 1,642 | 526 | 1,560 | 41 |
| Operating cash flow | 1,722 | 446 | 1,670 | 3 |
| Capex (purchases of property, plant, equipment) | 1,237 | 931 | 870 | 325 |
| Free cash flow | 1,220 | 948 | 892 | 294 |
| Depreciation and amortization | 1,240 | 928 | 961 | 244 |
| Share-based compensation | 1,552 | 616 | 1,481 | 15 |
| Research and development | 770 | 1,398 | 571 | 16 |
| Selling, general, administrative | 1,188 | 980 | 1,045 | 94 |
| Repurchases | 1,141 | 1,027 | 881 | 131 |
| Dividends | 901 | 1,267 | 793 | 57 |
| Diluted shares | 1,668 | 500 | 1,519 | 106 |
| Cash | 1,627 | 541 | 1,544 | 41 |
| Assets | 1,761 | 407 | 1,709 | 5 |
| Current assets / current liabilities | 1,550 | 618 | 1,493 / 1,491 | 8 / 8 |
| Liabilities | 1,414 | 754 | 1,366 | 16 |
| Equity | 1,639 | 529 | 1,572 | 26 |
| Receivables | 1,212 | 956 | 1,007 | 171 |
| Net property, plant, equipment | 1,372 | 796 | 293 | 1,042 |

The rest of "official" has no figure today. 46 firms have no annual report yet. Capex outside is mostly definition: today's figure
adds software or intangibles. Net property outside was not classified (today's line probably includes leased assets).

## Complete sets (of 2,168)

| Set | Complete | Incomplete | Only one group missing |
| --- | --- | --- | --- |
| Brief: newest and year-ago revenue, twelve-month net income, free cash flow of the year | 934 | 1,234 | cash flow 344, net income 181, revenue 70 |
| Quarters: eight of revenue, operating income, net income | 883 | 1,285 | operating income 225, net income 137, revenue 55 |
| Full: quarters, five years, free cash flow, balance, shares | 530 | 1,638 | cash flow 144, balance 70, net income 41 |

In each set 320 listings have no usable 10-Q/10-K and 39 are held back as changed registrants. The quarters set was 961 before the
two newest rules: the registrant rule took 15, the operating income rule 63. The brief's set lost 15 and 0.

| Board | Listings | Brief | Quarters | Full | Keeps its board | Mean axis weight official (today) |
| --- | --- | --- | --- | --- | --- | --- |
| industrials | 362 | 149 | 160 | 85 | 313 | 0.863 (0.960) |
| health-care | 325 | 185 | 157 | 104 | 290 | 0.826 (0.900) |
| consumer-discretionary | 271 | 132 | 121 | 77 | 226 | 0.877 (0.973) |
| software-comm-services | 257 | 146 | 141 | 103 | 206 | 0.898 (0.966) |
| financials | 160 | 41 | 35 | 13 | 92 | 0.670 (0.783) |
| energy | 155 | 42 | 44 | 12 | 110 | 0.788 (0.948) |
| materials | 138 | 39 | 33 | 18 | 82 | 0.875 (0.935) |
| real-estate | 125 | 14 | 12 | 2 | 110 | 0.593 (0.972) |
| consumer-staples | 97 | 50 | 47 | 25 | 79 | 0.935 (0.949) |
| tech-hardware | 94 | 57 | 56 | 39 | 85 | 0.935 (0.951) |
| utilities | 76 | 17 | 17 | 7 | 47 | 0.854 (0.943) |
| semiconductors | 66 | 43 | 42 | 32 | 57 | 0.967 (0.977) |
| it-services | 42 | 19 | 18 | 13 | 31 | 0.899 (0.907) |

What a board really needs, run through the scoring code: 1,728 of 2,167 listings (one has no snapshot) keep a board, 439 do not:
no usable report 320, no current revenue 50, changed registrant 39, revenue not operating 19, data grade D 9, no axis 2. 667 have
every weighted axis (today 1,653). Axes missing most: gross profit growth 915, margin trajectory 319, capital efficiency 316,
dilution 242.
No formula has a mandatory axis; a missing one is dropped and the score shrunk. Hard conditions are market value, sector, a current
revenue figure, data grade above D and one axis. All thirteen boards use revenue growth (newest and year-ago quarter), revenue
acceleration (six quarters or three years), gross profit growth (two years), rule of X (growth; cash flow margin optional), margin
trajectory (operating income and revenue of two quarters), capital efficiency (operating income, assets, current liabilities of a
year), dilution (share-based pay and revenue of a year); tech-hardware also the gross margin level.

## Rounding limit (one constant, `MAX_ROUNDING_SHARE`; 1 % in force, 0.5 % for twelve-month sums)

| Limit per derived quarter | Quarters set | Revenue | Operating income | Net income |
| --- | --- | --- | --- | --- |
| 0.5 % | 847 | 1,401 | 1,036 | 1,255 |
| 1 % | 883 | 1,401 | 1,083 | 1,306 |
| 2 % | 922 | 1,404 | 1,110 | 1,352 |
| 5 % | 950 | 1,407 | 1,125 | 1,390 |
| none | 975 | 1,407 | 1,142 | 1,413 |

The rule opened these newest quarters: revenue 11, operating income 33, net income 29, gross profit 7. 93 growth rates rest on
a derived quarter with a rounding uncertainty; none of them is below three times that uncertainty, so an exclusion would touch 0.

## Changed registrants

39 listings are held back: 38 by a change of name since October 2024 with an 8-K of item 2.01 or 5.01 within 45 days (all 38 are among
the 62 candidates; the other 24 are not on a US board here), and BLK because its short filing list starts after the change. Many are
plain changes of name (MarketAxess, Rocket Lab, Cavco), so each needs a reader. Supernus is the proven case: 356.0 million of the
former Indivior against 226.8 million.
Second list, far-apart older quarters (at least two and half of those that meet, 25 %): compared 1,808, not comparable 360. Named:
CG, NOG, TPG, UWMC, and of the 39 held back CBIO, GPGI, SUPN. It would thus have caught only 3 of the 39, and it needs today's
vendor series; it is no replacement for the rule.

## Rule questions, not decided here

1. Rounding limit, see the table.
2. Two filed versions of one quarter stay empty. If the newest printed version won, eight quarters of revenue would be 1,438 instead of
   1,401, net income 1,335 / 1,306, operating income 1,103 / 1,083. For 78 of 1,663 firms the newest 10-K year is shown although a later
   10-Q recast revenue of one of its quarters.
3. Operating income: 53 newest quarters are refused because the filing's own sums (costs, gross profit, pre-tax result, interest) lead
   elsewhere, 13 of financial and real estate firms because nothing proves them. 45 of the 66 agree with today's figure, 15 do not
   (among them Walt Disney, Cousins Properties, Digital Realty). 237 stay published with `proof: none`.
4. Capex: only the property, plant and equipment line counts, so 416 firms with another concept (mostly productive assets) are empty, and
   firms that book software apart show a small capex and a high free cash flow (PAY 0.4 against 37.1 million today).
5. Net income: 94 firms name only ProfitLoss; 28 of them show no minority line.
6. Revenue with derivative or investment results: 66 firms name such a line above 5 % of a total that is not contract revenue
   (derivatives 33, investments 33). Contract revenue plus the line gives the total for 4 (BSM, GPRE, MTDR, RRC); 20 file contract
   revenue beside further parts (AR, CRC and others); for 42 only the total and the line exist, and XBRL does not say that the line
   is inside the total (NOG, CNX, EQT, GPOR, KRP, CG, BX, KKR, IEP). By SIC group: 13 oil and gas 17, 62 brokers 11, 49 utilities 10,
   67 holding and real estate 8, 61 credit 5, others 15. Company-specific tags are not in companyfacts and are not counted. DEC is held
   back as a changed registrant.
7. Totals of banks and utilities (`RevenuesNetOfInterestExpense`, `RegulatedAndUnregulatedOperatingRevenue`) are not used yet.
8. Depreciation concepts, liabilities as assets less equity (337 firms name only the other side's total), total debt from its parts.
9. Quarters of 16 or 17 weeks (Kroger, PepsiCo, AutoZone, Costco) fall outside the 110 days of the ported code.
10. Reports companyfacts lacks outside the 57 firms read from their own filing; new registrants without history (XOM, SYY).
11. PR 85 contains the same derivation; one of the two has to go.

## Filings read directly

57 firms lacked their newest report in companyfacts; 92 filings (18.2 MB) were read from their XBRL instance and every figure from them
carries `route: filing-instance`. Check on 7 filings present in both: 2,143 facts equal, none different.

## Sample for an independent reader

`pruefliste.csv`: 26 unexplained differences (gross profit, operating income, net income) and 30 firms drawn by seed 20261222, four
figures each: ALSN AMBA BDX BRX COHR DMLP FIVN GIS GOLF HAE ICFI LASR MC MSFT MTX NABL REXR RJF SAIC SANM SNPS SO SRE SWBI TSLA TTEK
UUUU WDFC WMT WRBY. The author of this step did not check them against the printed filings; the result is open.
