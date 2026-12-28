# W17 s4-sec: US statements from SEC filings alone (shadow)

Data day 2026-12-19. Nothing in scoring or export reads this. No vendor figure is an input, a fallback or a proof; today's
snapshot is only compared. Listing = one ticker on a board; here every linked listing is its own firm (2,168 = 2,168).

## What exists

| File | Task |
| --- | --- |
| `lib/sec-single-quarters.js` | Single quarters from filed facts, ported from PR 85 |
| `lib/sec-official-statements.js` | Quarters (13), years (7), balance, twelve-month sums, growth, margins; each value with its source or a reason |
| `lib/sec-registrant-history.js`, `configs/sec-registrant-cleared.json` | Holds back a CIK whose past may be another business |
| `lib/sec-withdrawn-statements.js`, `configs/sec-withdrawn-periods.json` | Keeps out statements the issuer has withdrawn (8-K item 4.02) |
| `lib/sec-printed-lines.js`, `configs/sec-line-readings.json` | Decides which printed row, or named sum of rows, is a line; the readings a person made of single filings |
| `scripts/sec-statement-sets.js` | Takes the printed statements of the filings out of SEC's public financial statement data sets |
| `lib/sec-statement-page.js`, `scripts/sec-statement-fetch.js` | Reads the printed income statement, cash flow statement and balance sheet of a filing the data sets do not hold yet |
| `lib/sec-xbrl-instance.js`, `scripts/sec-instance-fetch.js` | Reads the filing's own XBRL where companyfacts lacks it |
| `scripts/sec-official-report.js` | Store, report, `pruefliste.csv`, `reihenabweichung.csv`, `statement-check.csv` in `outputs/sec-official/` (not committed) |
| `scripts/sec-official-boards.js` | Asks the scoring code what it can compute from official figures alone |

## Universe

8,971 board listings: 2,168 linked to a CIK; left out 6,800 with a foreign suffix and 3 without CIK (ATVK, MCEM, RLLWF).
Of the 2,168: 1,805 readable, 363 not (20-F 234, 40-F 61, changed registrant 41, no periodic report 21, no companyfacts 3,
statements withdrawn 2, several currencies 1).

## The rule: only what the printed statement shows

The blind review of 2026-12-22 found wrong official figures. Every named firm was looked up in the filing first; all findings about figures were
reproduced, none was refuted. One cause for nearly all of them: only operating income, gross profit and net income were compared with the
printed statement, every other line came from a tag that can also sit in the notes. An earlier version of this note said that a first
sample had shown "no wrong figure". That sentence was wrong: the sample found only 95 of its 106 figures on the
statement page, and the review then read lines the sample's rule did not cover.

Rule now, for every line of quarters, years and balance: a figure is official only if the printed statement of that filing carries it as a row
whose meaning fits, or as a named sum of printed rows. Otherwise it is empty with its reason. Revenue is the printed total; it is empty beside a
larger or a second total, for a zero and for a total that holds other income. A quarter that is printed but refused does not come back as a
difference of longer periods. The figure must equal the printed one within half of the printed unit.

What the review named, and what the store carries now (USD million):

| Error class | Test firms | Now |
| --- | --- | --- |
| Contract revenue instead of the total | RSG, NI, UVV, DLTR, DDS | 16,591; 6,642.2; quarter 621.845; 19,411.8; DDS empty (its total holds other income) |
| Depreciation from the notes | CRM, F, PBF, ENOV, SOUN, CACI | 3,631; 7,834; 662.8; 294.378; 34.13; 245.899 |
| Capex: a part, or another purchase | KIM, SKYW, PPC, PLOW | empty; empty; 711.066; 11.133 |
| 10-K/A with pay tables only | NMRK, BGC, DVN | net income 126.186; 154.962; 2,642 |
| Debt: one bond instead of all rows | MAR, VNO, IART, ETSY, KNX | 16,843; 7,448.312; 1,826.588; 1,688.345; KNX empty (row includes leases) |
| Repurchases and dividends | XHR, LDOS, ASTH, DHI, MPWR, MAIN, AMT, KIM | 120.358; 944; 15.429; 3,523.8; 7.686; dividends 339.278; 3,157.2; 714.576 |
| Lessors' purchases left out of free cash flow | HRI, WSC, TRN, WLFC, MGRC, BNL | empty, see below |

Also mended: pre-tax income no longer accepts the domestic or foreign part; Sonic Automotive's ghost quarter is gone (SEC lists a wrong report date);
a missing page stops the reading; the five guards that stayed green have tests that go red.
While checking the new fills four more errors of the new code were found and mended before this state: American Express carried its non-interest
revenues, three brewers and distillers (BF-A, STZ, TAP-A) sales with excise tax and Cronos those without, five brokers the total
before interest expense, and a heading tagged like a total cut off part of the cash flow statement.

## Before and after (2,168 listings, data day 2026-12-19)

Before is commit 00d2a5a. "Kept" means the same figure. Nothing was looked up at another source to fill a gap.

| Line (q newest quarter, y newest year, b newest balance) | Before | After | Kept | Changed | Now empty | Newly filled |
| --- | --- | --- | --- | --- | --- | --- |
| q revenue | 1,693 / 475 | 1,719 / 449 | 1,649 | 9 | 35 | 61 |
| q grossProfit | 791 / 1,377 | 794 / 1,374 | 791 | 0 | 0 | 3 |
| q operatingIncome | 1,487 / 681 | 1,492 / 676 | 1,483 | 0 | 4 | 9 |
| q netIncome | 1,676 / 492 | 1,679 / 489 | 1,673 | 0 | 3 | 6 |
| q operatingCashFlow | 1,699 / 469 | 1,696 / 472 | 1,693 | 0 | 6 | 3 |
| q capex | 1,071 / 1,097 | 1,372 / 796 | 1,019 | 22 | 30 | 331 |
| q freeCashFlow | 789 / 1,379 | 1,268 / 900 | 680 | 13 | 96 | 575 |
| q depreciationAmortization | 1,125 / 1,043 | 1,485 / 683 | 943 | 95 | 87 | 447 |
| q dilutedShares | 1,618 / 550 | 1,386 / 782 | 1,385 | 0 | 233 | 1 |
| y revenue | 1,660 / 508 | 1,682 / 486 | 1,618 | 7 | 35 | 57 |
| y grossProfit | 783 / 1,385 | 785 / 1,383 | 783 | 0 | 0 | 2 |
| y operatingIncome | 1,461 / 707 | 1,465 / 703 | 1,460 | 0 | 1 | 5 |
| y netIncome | 1,634 / 534 | 1,635 / 533 | 1,631 | 0 | 3 | 4 |
| y operatingCashFlow | 1,719 / 449 | 1,719 / 449 | 1,716 | 0 | 3 | 3 |
| y capex | 1,236 / 932 | 1,593 / 575 | 1,191 | 24 | 21 | 378 |
| y freeCashFlow | 872 / 1,296 | 1,385 / 783 | 751 | 17 | 104 | 617 |
| y depreciationAmortization | 1,237 / 931 | 1,623 / 545 | 1,041 | 149 | 47 | 433 |
| y ebitda | 1,039 / 1,129 | 1,378 / 790 | 879 | 128 | 32 | 371 |
| y shareBasedCompensation | 1,550 / 618 | 1,581 / 587 | 1,520 | 2 | 28 | 59 |
| y researchDevelopment | 770 / 1,398 | 651 / 1,517 | 593 | 3 | 174 | 55 |
| y sellingGeneralAdministrative | 1,187 / 981 | 1,191 / 977 | 1,124 | 1 | 62 | 66 |
| y repurchases | 1,139 / 1,029 | 1,146 / 1,022 | 1,067 | 19 | 53 | 60 |
| y dividendsPaid | 900 / 1,268 | 945 / 1,223 | 854 | 8 | 38 | 83 |
| y dilutedShares | 1,665 / 503 | 1,421 / 747 | 1,421 | 0 | 244 | 0 |
| b cash | 1,644 / 524 | 1,713 / 455 | 1,613 | 3 | 28 | 97 |
| b shortTermInvestments | 472 / 1,696 | 515 / 1,653 | 442 | 1 | 29 | 72 |
| b longTermDebtNoncurrent | 891 / 1,277 | 1,245 / 923 | 837 | 28 | 26 | 380 |
| b longTermDebtCurrent | 659 / 1,509 | 679 / 1,489 | 485 | 12 | 162 | 182 |
| b shortTermBorrowings | 259 / 1,909 | 289 / 1,879 | 163 | 8 | 88 | 118 |
| b debtCurrent | 204 / 1,964 | 976 / 1,192 | 190 | 3 | 11 | 783 |
| b longTermDebtTotal | 732 / 1,436 | 1,269 / 899 | 460 | 158 | 114 | 651 |
| b assets | 1,801 / 367 | 1,799 / 369 | 1,798 | 0 | 3 | 1 |
| b currentAssets | 1,587 / 581 | 1,586 / 582 | 1,585 | 0 | 2 | 1 |
| b currentLiabilities | 1,587 / 581 | 1,586 / 582 | 1,585 | 0 | 2 | 1 |
| b liabilities | 1,447 / 721 | 1,444 / 724 | 1,444 | 0 | 3 | 0 |
| b equity | 1,666 / 502 | 1,656 / 512 | 1,655 | 0 | 11 | 1 |
| b receivables | 1,211 / 957 | 1,483 / 685 | 1,143 | 38 | 30 | 302 |
| b netPPE | 1,346 / 822 | 1,584 / 584 | 1,307 | 5 | 34 | 272 |

- Of the figures now empty most are true gaps of the statement: 295 newest quarters print no diluted share count (only earnings per share), and
  174 of the research figures had come from the notes.
- Of the 1,719 newest revenues 1,491 are within 1 % of today's figure, 44 outside (32 without a known reason), 161 newer than today's; this is
  a count, not a proof in either direction.
- Eight quarters: revenue 1,434 / 734 (before 1,399), net income 1,316 / 852 (1,307), operating income 1,131 / 1,037 (1,151), gross profit 645 / 1,523 (648).
- Five years: revenue 1,526 / 642 (1,499), net income 1,457 / 711 (1,472), operating income 1,329 / 839 (1,334), gross profit 708 / 1,460 (707).
- Twelve months: revenue 1,528 / 640 (1,495), net income 1,420 / 748 (1,420), free cash flow 1,057 / 1,111 (709). Growth 1,646 / 522 (1,606).

| Set | Before | After | Incomplete | Only one group missing |
| --- | --- | --- | --- | --- |
| Brief: newest and year-ago revenue, twelve-month net income, free cash flow of the year | 657 | 1,051 | 1,117 | cash flow 264, net income 220, revenue 77 |
| Quarters: eight of revenue, operating income, net income | 931 | 938 | 1,230 | operating income 213, net income 136, revenue 52 |
| Full: quarters, five years, free cash flow, balance, shares | 384 | 560 | 1,608 | cash flow 103, shares 72, balance 43, net income 35 |

In each set 320 listings have no usable 10-Q/10-K, 41 are held back as changed registrants and 2 for withdrawn statements.

| Board | Listings | Brief | Quarters | Full | Keeps its board | Mean axis weight official (today) |
| --- | --- | --- | --- | --- | --- | --- |
| industrials | 362 | 180 | 167 | 95 | 313 | 0.864 (0.960) |
| health-care | 325 | 180 | 162 | 101 | 288 | 0.826 (0.901) |
| semiconductors | 66 | 46 | 46 | 39 | 57 | 0.968 (0.977) |
| materials | 138 | 51 | 35 | 19 | 83 | 0.859 (0.935) |
| real-estate | 125 | 15 | 25 | 3 | 116 | 0.602 (0.972) |
| energy | 155 | 53 | 49 | 17 | 98 | 0.788 (0.948) |
| utilities | 76 | 32 | 26 | 15 | 59 | 0.881 (0.943) |
| financials | 160 | 57 | 36 | 11 | 115 | 0.645 (0.783) |
| consumer-staples | 97 | 51 | 46 | 24 | 79 | 0.924 (0.949) |
| tech-hardware | 94 | 68 | 58 | 44 | 85 | 0.935 (0.951) |
| software-comm-services | 257 | 145 | 144 | 95 | 206 | 0.893 (0.966) |
| consumer-discretionary | 271 | 153 | 126 | 83 | 225 | 0.873 (0.973) |
| it-services | 42 | 20 | 18 | 14 | 31 | 0.896 (0.907) |

Run through the scoring code, 1,755 of 2,168 listings keep a board (before 1,725), 413 do not: no usable report 320, changed registrant 41,
no current revenue 36, data grade D 5, no axis 5, revenue not operating 4, statements withdrawn 2. 674 have every weighted axis (before 657,
today 1,654). Energy falls from 109 to 98 mainly because oil and gas firms print one total with other income.
No formula has a mandatory axis; a missing one is dropped and the score shrunk. Hard conditions are market value, sector, a current revenue
figure, data grade above D and one axis.

## Calculation rules decided in the plan (7a)

| Rule | State |
| --- | --- |
| a. Oil and gas revenue: the printed complete total with hedging results | Built. Hedging rows inside the total are named at the figure (CRC, BKV quarter). A total that holds other income stays empty |
| c. Free cash flow: operating cash flow less plant, less separately paid software and long-term intangibles, each once | Built. The rows taken off are named at the figure; a row that mixes them with company purchases empties free cash flow, operating cash flow stays |
| d. Newest matching version, never mixed | As before |
| h. The meaning of a row, for a filing a person read | Built for CARG (operating income), MTX and GBX (gross profit) in the read filings only. SPG, CPRI, GFF, MIDD stay empty |
| i. Net income before minorities | Built: accepted where the statement prints minorities of zero. **Proposal of 2026-12-25, not reviewed:** also where the page itself proves the parent's profit, in three ways (`amtliche-ansicht.md`, last section); 44 more firms in the list. Where minorities and preferred dividends are both taken off it stays empty |
| j. Unaffected quarters of a withdrawn year | Not built. The stricter state stays: a named year empties all its quarters |

Until step 4c free cash flow was empty at these firms, because it was not decided how purchases of aircraft, rental or leased equipment and real
estate count (134 in the newest year, 144 with the newest quarter). The rules are in "Decided definitions" below:
AAL AAT ABG ACI ADC AHR AKR ALGT ALK ALLY ALX AMH APA APLE ARE BATRA BETA BFS BKD BNL BRX BURL BXP CAR CAT CBL CBRE CDP CHH CMS CPT CSR CTOS CTRE
CUBE CURB CUZ DAL DE DEA DEI DHC DLR DOC EGP EPRT EQH EQPT ESBA ESRT ESS EXE EXR FANG FCPT FIVN FOUR FR FRHC FRT FTAI GATX GIII GLPI GM GNL GTY
HCC HIW HR HRI HTH IIPR INVH IRT IVT JBGS JBLU JLL KIM KMTS KNX KR KRC KRG LEN LTC MAC MGRC MPT NHI NHP NNN NTST O OHI OSK PCAR PDM PEB PFG PLD
PLUG PRG PSA PSTL REG RIOT RLJ RVLV RYN SBRA SEDG SEI SHO SKT SKYW SLG SMA SNDA SNDR STAG TH TNC TPL TRN TRNO UAL UDR UE UHAL UMH UPBD URI UTHR
VICI VNO VOYA VTR WHR WLFC WPC WSC XHR
The words of the row decide, so the list also holds rows a reader may clear one by one: lease buyouts (ACI, KR), leasehold and property purchases of
oil and gas firms (APA, EXE, FANG), first lease costs (BURL, FIVN, GIII), "excludes assets placed under finance lease" (CMS).

## Rounding limit (one constant, `MAX_ROUNDING_SHARE`; 1 % in force, 0.5 % for twelve-month sums)

Counted at the step before the statement rule; not touched since.

| Limit per derived quarter | Quarters set | Revenue | Operating income | Net income |
| --- | --- | --- | --- | --- |
| 0.5 % | 892 | 1,399 | 1,101 | 1,256 |
| 1 % | 931 | 1,399 | 1,151 | 1,307 |
| 2 % | 973 | 1,402 | 1,180 | 1,352 |
| 5 % | 1,002 | 1,405 | 1,196 | 1,390 |
| none | 1,025 | 1,405 | 1,211 | 1,413 |

## Twelve months beside a restated quarter (2026-12-26)
Where the newest filing prints a quarter itself and an older filing does not fit to it, the printed quarter stands and the older ones are the disputed ones. They stay on the board side as filed then, but no sum of twelve months joins the two versions: it is empty with `later-filing-gives-another-sum`. Found by a blind reading: at Digital Turbine the sum was 75.5 instead of 73.6 million (operating income), at Compass Diversified 104.9 instead of 115.2. Measured on 2026-12-19: 26 sums of 14 firms are empty for it, among them revenue at RSG, GRBK and ABCL and the cash flow of McDonald's, and with them 12 margins. At a fiscal year end the printed year joins nothing and stands as before if its quarters fit to it (BitMine). The rule is coarse: at RSG (net income) and Xometry (operating income) the quarters add up to the nine months of the newest filing, so the sum was right and is empty all the same. A finer rule (empty only where the year to date of the newest filing gives another sum) would bring those back; it is not built. `scripts/filed-precision-report.js` follows the same rule.

## Changed registrants

41 listings are held back: 38 by a change of name since October 2024 with an 8-K of item 2.01 or 5.01 within 45 days (all 38 are among
the 62 candidates; the other 24 are not on a US board here), BLK because its short filing list starts after the change, and PBT and INR because a
successor registration (8-K12B) is newer than all their own reports. For PBT those are an empty shell's; INR filed as an operating
firm before, so a reader can probably clear it in `configs/sec-registrant-cleared.json`. Many of the 38 are
plain changes of name (MarketAxess, Rocket Lab, Cavco), so each needs a reader. Supernus is the proven case: 356.0 million of the
former Indivior against 226.8 million.
Second list, far-apart older quarters (at least two and half of those that meet, 25 %): compared 1,804, not comparable 364. Named:
CG, NOG, TPG, UWMC, and of the 41 held back CBIO, GPGI, SUPN. It would thus have caught only 3 of the 41, and it needs today's
vendor series; it is no replacement for the rule.

## Withdrawn statements

An 8-K with item 4.02 says that filed statements can no longer be relied on. From its filing day every period it names is empty
(`withdrawn-by-issuer`) until the 10-K, 10-K/A, 10-Q or 10-Q/A that corrects it; then only figures filed since that report count for that
period. The periods were read from the 19 notices of the 17 firms since June 2025 and stand in `configs/sec-withdrawn-periods.json` with the
correcting report. A notice since June 2025 that is not in the list, or an incomplete entry, holds the whole firm by itself.
Held today: DRVN (review still open, further errors possible) and GSHD (every year and quarter since 2023 named). Both have no correction yet.

All figures in USD million; the last column is what the store carries now. No named period of the 15 other firms still shows a figure filed
before its correction (3,764 filled values of these firms checked by filing day, 0 found).

| Firm | 8-K filed | Named periods | Corrected by | Withdrawn, then corrected | Store |
| --- | --- | --- | --- | --- | --- |
| AAON | 2026-11-09 | Q1, Q2 2026 | two 10-Q/A, same day | net income Q1 39.8, 36.5; Q2 56.7, 67.1 | 36.5; 67.1 |
| APMD | 2026-11-13 | Q2 2026 | 10-Q/A, same day | none of our lines changes (net income 125.9) | 125.9 |
| AVAV | 2026-06-22 | quarter to Jan 2026 | 10-Q/A, same day | operating income -179.0, -268.4 | -268.4 |
| CENX | 2026-03-03 | 2023, 2024, Q1 to Q3 2024 and 2025 | 10-K 2025, same day | gross profit 2024 185.0, 172.0 | 172.0 |
| CLMT | 2025-11-07 | Q1, Q2 2025 | two 10-Q/A, 2025-11-10 | operating cash flow Q1 -110.6, -29.3 | -29.3 |
| CODI | 2025-05-07, 2025-06-25 | 2022 to 2024 | 10-K/A 2024, 2025-12-08 | revenue 2024 2,198.2, 1,788.0; net income 12.8, -208.9 | 1,788.0; -208.9 |
| CORZ | 2026-03-02 | 2024, Q2 and Q3 2024, Q1 to Q3 2025 | 10-K/A and three 10-Q/A, same day | net income 2024 -1,315.0, -1,437.9 | -1,437.9 |
| DCO | 2026-05-01 | 2024, 2025, Q2 and Q3 2024, Q1 to Q3 2025 | 10-K/A 2025, 2026-05-08 | net income 2025 -33.9, -37.4 | -37.4 |
| DRVN | 2026-02-25 | 2023, 2024, Q1 to Q3 2025 | 10-K 2025, 2026-05-19 | operating income 2024 -140.2, 199.8; withdrawn again | held |
| DRVN | 2026-11-03 | 2023 to 2025, Q1 and Q2 2026 | none yet | | held |
| GRBK | 2026-04-29 | 2023 to 2025, Q1 to Q3 2025 | 10-K/A 2025, 2026-05-11 | revenue 2025 2,098.5, 2,040.0 | 2,040.0 |
| GSHD | 2026-11-09 | 2023 to 2025, all quarters to Q2 2026 | none yet | | held |
| MPWR | 2026-02-27 | 2024, Q1 to Q3 2025 | 10-K 2025, same day | net income 2024 1,786.7, 1,592.1 | 1,592.1 |
| NUTX | 2025-08-21 | 2024, Q1 2025 | 10-K/A 2024 and 10-Q/A, 2025-11-18 | net income Q1 2025 14.6, 21.2 | 21.2 |
| PACS | 2025-06-16 | Q1, Q2 2024 | 10-K 2024, 2025-11-19 | net income Q1 2024 49.1, 34.8 | 34.8 |
| SEZL | 2026-02-25 | 2024, Q1 to Q3 2024 and 2025 (cash flow) | 10-K 2025, 2026-02-26 | operating cash flow 2024 40.9, 130.6 | 130.6 |
| SWX | 2026-01-09 | Q2, Q3 2025 | 10-K 2025, 2026-02-25 | net income Q2 -12.9, -40.2 | -40.2 |
| WMK | 2026-02-20 | 2022 to 2024, Q1 to Q3 2025 | 10-K 2025, 2026-03-12 | net income 2024 109.9, 106.0 | 106.0 |

- Before this rule the corrected quarters mostly stood empty as two versions of one period, so no withdrawn quarter of AAON was shown;
  the year lines already took the newest filing. What was shown wrongly were DRVN and GSHD and older periods nobody had filed again.
- A named period is empty in all its lines, also where the notice names one statement only (SEZL and CLMT cash flow, GRBK income). A named
  year takes its quarters along. Price of that: MPWR and SEZL lose their eight quarters, CENX those of revenue, GRBK those of net income,
  until the quarters of 2024 drop out of the window. For MPWR the notice itself shows that only the fourth quarter of 2024 was wrong.
- GRBK revenue of Q1 to Q3 2025 stays empty: its 10-K/A and its 10-Q of the same day print different corrected figures (484.5 and 489.3
  for Q1). WMK 2022 has no corrected income statement and stays empty.
- Notices before June 2025 are not in the list (242 notices counted by listing). There a figure filed before the notice is dropped unless a
  later report prints the same period again; two versions that differ are treated as everywhere else. This empties the fifth
  year shown of 10 firms (ARHS AXON BBAI BMNR EVLV INVX MRVI QUBT SKYH WULF) and opens nothing in the newest quarter.
- Limit: SEC's short list of filings starts after June 2025 for CRWV, GS, JEF and MS; their older lists were read once and hold no
  such notice. For such firms the short list reaches back one year only, so a notice must be entered here before it drops out of it.

Counted when this step was built, before the statement rule:

| All 2,168 listings | Before | After |
| --- | --- | --- |
| Newest quarter: revenue / gross profit / operating income / net income | 1,694 / 790 / 1,488 / 1,677 | 1,693 / 791 / 1,487 / 1,676 |
| Eight quarters: the same lines | 1,400 / 645 / 1,147 / 1,303 | 1,399 / 648 / 1,151 / 1,307 |
| Five years: the same lines | 1,510 / 712 / 1,347 / 1,483 | 1,499 / 707 / 1,334 / 1,472 |
| Complete sets: brief / quarters / full | 656 / 929 / 384 | 657 / 931 / 384 |
| Keeps a board | 1,727 | 1,725 |

## Sign of payments (2026-12-22)

Capex, investment, repurchases and dividends took the sign most rows of a page print. SEC's data sets lose it on single rows, so 14 quarters
mixed plus and minus (MOS Q4 2025: 2,369 million in a year of 1,359) and others were empty as negative. Now the filed sign decides. Only a firm
that files its payments as negative amounts, just as it prints them, is turned (SAH's annual reports). As for years, a quarter is empty when a
filed period behind it is negative in a line that cannot be. Rows for restricted, unvested or participating shares are no net income (AAT).

| Changed cells against the state before | filled | corrected | emptied |
| --- | --- | --- | --- |
| Capex, quarters / years | 90 / 33 | 28 / 0 | 6 / 0 |
| Free cash flow, quarters / years | 103 / 33 | 2 / 0 | 3 / 0 |
| Repurchases / dividends, years | 33 / 24 | 0 | 0 |
| Depreciation, quarters (CSWC HTGC AMP EVR) | 0 | 0 | 21 |
| Net income, quarters / years (AAT) | 0 | 0 | 12 / 7 |

Newest quarter filled: free cash flow 1,268 to 1,274, net income 1,679 to 1,678, revenue 1,719 as before. 204 of the 208 changed capex, repurchase
and dividend cells were computed again from companyfacts and all agree; ETR and KMT (4) were checked by hand. 29 capex quarters stay negative
because the filed cumulative amount really shrinks; they give no free cash flow.

Years took the newest filing also where it only lost a sign. A yearly value that at least as many filings give as the exact opposite is now empty
(`sign-differs-between-filings`): operating cash flow of EPC 2023 and KMT 2022, operating income of ONTO 2020 and 2021. For EPC the filing's own
cash statement adds up only with the plus (216.1 - 50.5 - 146.5 + 8.6 = 27.7). Where more filings carry the new sign it stays (FOR 2020, HL 2022).
Quarters were guarded before. A sign that is wrong in the only filing of a period is not seen; the sum of the three cash flows would show it.

## After the first blind review (2026-12-23)

- Sign of a profit: revenue, gross profit, operating income, net income and operating cash flow need the same sign in print and in the filing, else
  the cell is empty (`printed-and-filed-sign-differ`). A row named after a loss alone may print it without a minus; a profit under such a name
  counts only when a filed loss in the same row shows how the row prints. In "Loss (income)" the bracket marks the profit.
- Currency: a row printed in another currency than the firm's proves nothing (`printed-in-another-currency`). On a page the column headings name it
  (CNI), else the title.
- A reading in `configs/sec-line-readings.json` holds only for the filing it was read in. CARG, GBX and MTX need a reading for each other filing.
- The run ends red when the printed statements of a firm's newest report are missing altogether (`newestNotRead` in the report, see the second review). Now none.

71 cells of 12 firms change. Sign: 12 profit cells emptied (ACMR 6, KODK 2, CMS, JMKE, NEOG, SWIM) and EBITDA of the same 6 years; 12 cash flow
cells of PVH and SBUX filled, because the one filing with the turned sign no longer disputes the others; one quarter of IE filled. Readings: 37
cells of CARG, GBX and MTX emptied, 3 of CARG filled.
Newest quarter: gross profit 794 to 792, operating income 1,492 to 1,491, revenue 1,719 and net income 1,678 as before; complete sets unchanged.
Open from the same review, handled in step 4b: totals printed beside their parts, a total of one kind of debt, small share changes without a reading.

## After the second blind review (2026-12-23)

- A row named after a loss or cash used alone: the other columns of the same row show how it prints one, plainly or with a minus. When the
  amount in question is printed the other way, print and filing contradict each other and the cell is empty. The rule now holds for both kinds of name.
- The currency of a column: a code counts with or without brackets ("CAD $", "CAD"), and a sign other than the bare dollar sign without a code
  ("C$", a euro sign) is unnamed and proves nothing. A column that names a currency never takes that of the title. In the 9,630 stored
  pages every column heading is "USD ($)" or "CAD ($)"; the gap was open but not used.
- The run ends red (`newestNotRead`, with what is lacking) when SEC lists a newer report whose figures were not read, or when one of the three
  printed statements of the newest report is missing. Its first full run found one: State Street calls its balance sheet "Statement of Condition",
  a title the page list did not know; now it does (the only one among 3,659 stored filings).
- A quarter is disputed when a later filing prints it, or a period it was calculated from, under the same concept with another amount in a row
  that could not be taken (`later-filing-prints-another-figure`). A turned sign alone disputes nothing, nor does a single row of a sum. Years already
  followed the newest filing. Another amount is one more than half the rougher unit of the two prints away: two prints in the same unit have to be
  equal, a correction by one unit is no rounding. Only for a quarter calculated from two periods the roundings add up. The unit is the one really
  printed (`pageHalf`): many pages "in Millions" print a decimal, which counts when a third of the amounts have it.
- A total that stands under the quarter and the year with one amount shows that the quarter column carries the year (L3Harris filed its revenue of
  2025, 21.9 billion, under the dates of the last quarter; also AZZ, NiSource, HF Sinclair, American Superconductor in single filings). That column
  answers for no quarter (`year-printed-as-a-quarter`); where the year itself is printed the quarter comes from year minus nine months.
- A second net behind it: every quarter whose revenue reaches 80 percent of a year's is listed in the report (`quartersNearYear`; 75 of 20,752 before
  this change, nearly all growth or single payments of drug firms). Refused as `quarter-as-large-as-a-year` is only a quarter printed in an annual
  report that has no figure for the year itself; before the rule above that was L3Harris alone.

Against the state of round 2 (same data day) 102 cells of 32 firms change: 14 are filled (AZZ, L3Harris, NiSource, First Watch, American Superconductor,
TKO, Innovex) and 88 emptied; no figure is replaced by another one. On top comes State Street's balance sheet of the newest quarter.
Of the emptied ones, 21 quarters and 12 years are operating cash flows (with the free cash flow behind them): the row is called "used", print
and filing both show a positive amount, and no other column decides. Some of these figures are true (Brunswick, Comfort Systems, CRH); the sum of the
printed cash flow statement can prove their sign, rule 9 below. 13 operating incomes named "Income from continuing operations"
are restated by a later filing in a row that no longer counts (CarGurus, Griffon, Middleby, Capri), and three revenues by one with another total
(Crane 2023, Comstock 2025). J & J Snack Foods' second quarter of 2025 is empty because the later filing misses the thousands.

### After the third blind review (Codex, 2026-12-23)

Not passed with four findings, all made up by the reviewer, all reproduced and fixed. None of the four fixes changes a figure of the 2,168 listings;
the check they made stricter found two real gaps, whose repair fills 15 cells and brings two balance figures to the newer filing.

- One total with the same amount in the quarter and the year raises a suspicion; revenue, costs or cash flows that differ between the two columns
  now speak for a true quarter. A year that earns as much as its last quarter no longer empties that quarter.
- `quarter-as-large-as-a-year` needs an annual report that prints no such line for the year. A year that is printed but could not be taken says
  nothing against the quarter.
- A later filing disputes an older quarter as soon as the two printed amounts differ by more than their rounding (before: by more than 0.1 percent).
- The run ends red when a statement of the newest report lacks the column of its own period, or the income statement lacks revenue or costs, or a
  row for the result after tax. It found:
  - Red Rock Resorts' newest quarter was empty, because the column heading carries a unit of the filer ("Casino_Property") that was taken for a part
    of the firm. It is the only such heading in 9,631 stored pages.
  - Clarivate's newest balance sheet was empty, because SEC's page sets "9 Months Ended" above its dates (nVent's page too, but its figures come from
    the data sets). A balance sheet now always shows days. Its receivables and fixed assets of 2025-12-31 now follow that filing (696.8 and 52.0
    million, before 821.7 and 52.7).

Fourth review, the same day: not passed with two more made-up cases, both fixed, again without effect on a figure. A zero beside another amount counts
as a difference between quarter and year (a firm that has closed its business).

Fourth to sixth review: the check whether the newest report was read whole asked for names of rows and failed each time on another made-up firm (a
landlord, a holding), never on a figure. It asks for no name of a row any more, two plain questions remain:

- `newestNotRead`, always red: each of the three statements has three amounts in a column that ends on the report's day.
- `newestOffPage`: the amounts the filing itself files for revenue, net income, operating cash flow and total assets stand on the statement as read,
  in the column of the same length. Single firms are only listed, more than 1 % of the firms turn the run red: then the reader loses rows.

On 2026-12-23 no firm of 1,805 fails the first question and four the second, all with revenue: Capital One, Fannie Mae, BKV and Watermark
Utilities file a revenue that their income statement does not print under that amount.

## Decided definitions (step 4c)

Every filled cell names its rule in `proof`, its rows in `label`, and in `beside` the printed amounts that prove it or were left out.

| Rule | What counts | `proof` | Empty when |
| --- | --- | --- | --- |
| 1. Aircraft | Aircraft, flight equipment and the deposits on them reduce free cash flow; a whole airline bought does not | `with-aircraft-rental-equipment-or-building-work` | a printed total does not fit the rows above it |
| 2. Equipment for rent | Equipment bought for rent or operating lease reduces it. Vehicles for rent are undecided: Avis, Ryder, U-Haul (industry codes 7510 to 7519), the leased cars of GM and Ally, the leased trucks of Paccar. Loans, securities and shares in ventures do not | as rule 1 | the row also holds things for sale or receivables, or sales are taken off ("net change in operating leases"); `purchases-of-vehicles-for-rent-undecided` |
| 3. Real estate | Construction, renovation, improvement and, since 2026-12-28, finished properties reduce it, with the deposits on them. `propertyPurchases` names the finished ones once more | `with-finished-properties` | in `propertyPurchases` alone: `real-estate-row-cannot-be-split` |
| 4. Mixed rows | Never estimated. A mixed row that is the printed sum of rows beside it is passed over | | `investment-row-cannot-be-split`; since 2026-12-28 also `acquisition-content-unclear`, `collective-row-other`, `row-sets-receipts-off` (section "Second round") |
| 5. Excise tax | Sales after the tax, when both totals and the tax are printed and fit | `after-excise-tax` | `sales-before-and-after-excise-tax` |
| 6. Interest expense | Banks, lenders and brokers (industry codes 6000 to 6299): total after it. All others: before it. Both totals must be printed and the interest row must be the difference | `after-interest-expense`, `before-interest-expense` | `two-revenue-totals-on-the-statement` |
| 7. Other income | The printed rows of operating revenue with hedging results; they and the rows left out must add up to the total | `operating-revenue-rows` | `total-includes-other-income`: one row may be both |
| 8. Own names | Gross profit: revenue less the printed total cost of revenue is exactly the next row, and operating expenses follow. Operating income: gross profit less the printed total of operating expenses is exactly the next row | `revenue-less-cost-of-revenue`, `gross-profit-less-operating-expenses` | `label-names-another-line` |
| 9. Sign of the operating cash flow | Printed and filed without a minus under a name that speaks only of cash used: the three totals, the currency effect and discontinued rows must give the printed change in cash with one combination of signs | `cash-flow-adds-up` | `printed-and-filed-sign-differ`: no combination fits, or several do |

One definition per firm: the newest filing decides. An older period that is printed only under another one is empty
(`printed-only-under-another-definition`), and so is a growth rate that would cross the two. Where both filings give the same amount for the
same period, or one filing prints both, it is the same figure under another name.

Within rounding means: half a printed unit for every row of the sum. The data sets do not name the unit; there it is the largest power of ten
that divides every amount of the statement.

Measured by two full runs of 2026-12-23 over 2,168 firms on the same data day, step 4b against this step: 4,624 cells of 184 firms differ; both
runs end without a firm whose newest report was not read. Calculated again on 2026-12-24 with step 4b after its fifth review: the same 4,624 cells differ. With the later rule for
"cash paid for an assumed lease" it is 4,623 cells of 183 firms.

Rules 5 to 7: 356 revenue cells of 20 firms are filled, 4 corrected (RRC, VICR) and 25
emptied. 20 of the emptied ones are StoneX: it prints two totals, and more than interest stands between them. Five are older periods of Range
Resources. Rule 8: 54 cells of gross profit (MTX, GBX, FCFS) and 30 of operating income (CARG, CPRI, CURLF, GFF, HL, MWA,
OSIS, Z) are filled, and 13 of EBITDA follow.

Rules 1 to 4 and 9: 1,482 cells of free cash flow at 128 firms are filled, 10 emptied (Oshkosh, ePlus: the newest filing prints
the leased equipment apart or no longer, so older periods stand under another definition). Quarters with a free cash flow go from 15,184 to 16,079,
years from 8,920 to 9,497. By rule: aircraft 114 (9 firms), equipment for rent 298
(27), building work 588 (42), finished properties apart 336 (33), sign 17 (9), others 129 (24: rows of loans, bank stock, shares in ventures
or mineral rights that were taken for real estate). `propertyPurchases` has 986 cells at 80 firms. Capital expenditures: 39 filled, 25 changed (mineral and field
purchases of APA, Expand Energy, Warrior now count, as at other drillers), 45 emptied where the row is only a part (EPR, Broadstone, American
Homes 4 Rent, two of APA). Rule 4 fills nothing in the stored data; a first version filled four cells where small rows fitted by chance.
Rule 9 fills 33 cells of operating cash flow at 11 firms: Brunswick 10, Centrus 10, Clearway, CRH, Comfort Systems and Amplitude 2 each, Ionis,
IREN, Jones Lang LaSalle, Latham and StandardAero 1 each. Every page sum behind them was recomputed from the printed rows, outside the reader. Comfort Systems, six months of
2026: 1,528.254 - 467.464 - 187.894 = 872.896; the second quarter is 1,139.426 and the third 1,010.126.
58 more filled cells, drawn at random (16 of them only from newest quarters and years), agree with the printed rows of their filings.

Six of the 184 firms are not among those whose rows are named by a rule: Schwab, Hilltop and Hawaiian Electric (a row of Federal Home Loan Bank stock
or the like was taken for real estate), Upbound and PROG (goods for rent stand in the operating section, the purchase of their own plant is the only
row), and Innovex. Its operating cash flow of the third quarter of 2025 (48.4 million) is lost although both filings behind it agree: rule 9 reads
one more older filing, and with it the reader sees that the half-year of 2024 was restated from -13.4 to 35.4 million
(`basis-changed-between-filings`). Hawaiian Electric's `investment` is empty in five quarters for the same kind of reason.

Still without a free cash flow because of these rules, all firms, quarters / years: rows that cannot be split 1,442 / 934, rows not understood 303 / 220, real estate that may be
purchase or work 248 / 148, payments for leases 224 / 127, vehicles for rent 65 / 34
(GM, Ally, Paccar, Ryder, U-Haul, Avis).

## Second round: what a purchase row holds (method decision of 2026-12-28, points 3 and 4)

One rule for the amount and for its sign; it replaces rule 3 as far as finished properties go, and the counts above are those of the older rules.

- **Net rows (`row-sets-receipts-off`).** A purchase printed less the sales is no amount of the purchases. Capital expenditures, free cash flow, its margin and everything made of
  them are empty. The net figure was paid at least, so it still gives an upper end: where that is negative, the loss is proven. Where more came in than went out it gives none.
  - It counts as net by its name ("net of sales", a bare "net") or by a tag that counts both ways. What a row is net of decides, not the word: "net intangible assets", "net of cash
    acquired", "net of payables", of deposits, loans, refunds or grants for the thing itself are payments.
  - A bare "net" is a payment in full where the same section prints the sales of the same kind of thing in a row of its own (Analog Devices, Green Plains). A row that says "net of
    sales" is one only together with the sales the filing files for the period (American Express).
- **Rows "and other" (`collective-row-other`).** Collective by the tag (`...AndOther...`, other investing) and by the name. They prove neither what they hold nor an end, unless they are pure
  payments: then they bound the purchases in them. "Purchases of property and equipment and other" under the tag of property alone keeps counting.
- **Acquisitions (`acquisition-content-unclear`).** "Net of cash acquired" proves no takeover. A row is one when its name or tag says business, company, merger or business combination and
  neither speaks of a single asset. It is a purchase when it names rights or research projects and nothing else, in whatever shell they came. Every other row is unclear: no amount, and
  no lower end either where cash that came along was taken off.
- **Readings.** `configs/sec-line-readings.json`, line `acquisition`: what the note of the named filing says the row bought (`holds`: purchase, business, unclear), for this firm, tag, exact
  name and the months `from` to `until`. **A new report needs a new look: past `until` the row is unclear again.** Biogen's entry proves in addition that a page lost a minus.
- **The year as the twelve months.** Where the newest report is the annual report, the free cash flow it prints for its year is that of the twelve months, also when one quarter cannot be
  told (not derivable, printed on another basis, net of sales in the 10-Q). One newer quarter, read or only filed, ends that, and a quarter that contradicts the year empties it.
- **Nothing paid for plant (Harmony).** A bound, no zero: the rounding of the section stays in the lower end, and one more row that nobody can place destroys the proof. A net row beside it gives no lower end by itself.

## Questions about rules (the fields stay empty until decided)

1. Leasing commissions, prepaid leases and purchases of rights of use (`payments-for-leases-undecided`): do they reduce free cash flow? Rules 1 to 3
   do not name them. Most landlords print such a row, some in one row with improvements (Prologis, Realty Income).
2. Vehicles for rent (`purchases-of-vehicles-for-rent-undecided`): the purchase without the constant resale of the old ones would give a
   misleadingly low free cash flow. Should the net proceeds from the sale of the firm's own rental fleet be set against it?
3. A tax collected for the state inside revenue, with no revenue after it on the statement: should revenue be shown after the tax, as rule 5 does
   where both are printed? Nothing is changed. Counted over every income statement filed since 2025 (1,850 of 2,168 firms have one), tax as a
   share of revenue in the year 2025 / the third quarter of 2026. Surely such a tax, four firms:

   | Firm | Printed as | 2025 | Q3 2026 |
   | --- | --- | --- | --- |
   | Altria | cost row "Excise taxes on products" | 3,140 of 23,279 million, 13.5 % | 11.3 % |
   | Murphy USA | note "Includes excise taxes" | 2,366 of 19,384 million, 12.2 % | 9.1 % |
   | Valero | note "Includes excise taxes on sales by certain of our foreign operations" | 6,748 of 122,687 million, 5.5 % | 3.6 % |
   | Imperial Oil | cost row "Federal excise tax and fuel charge" | 1,715 of 46,918 million, 3.7 % | 0 % |

   Three rows name a tax that may be one or the firm's own: ExxonMobil "Other taxes and duties" (Q3 2026 4.6 %), Northwest Natural "Revenue taxes"
   (3.7 %), WEC "Property and revenue taxes" (2.9 %). 42 more firms, mostly utilities and producers, print "taxes other than income taxes"
   without saying which (Consolidated Edison 22.2 %, the others up to 9.5 % in the year); the statement does not settle them. Not counted: excise taxes on the income
   of investment companies and fuel taxes that truckers pay themselves. Boston Beer prints a net revenue after the tax, but its revenue is empty
   (`several-revenue-rows-without-a-total`).
4. Purchases of oil and gas fields count as plant at every driller, also under the name "Property acquisitions". Diamondback's free cash flow of 2025
   is so -703 million (8,758 less 3,523 of drilling and 5,938 of acquisitions). It stays as built unless decided otherwise.
5. A manufacturer's "purchase of real estate" goes to `propertyPurchases` like a landlord's, "purchase of a building" is plant as before. Both reduce free cash flow since 2026-12-28.
6. Debt rows that include finance leases empty the debt of 60 firms (AAL ACI DAL KNX KR LRCX NUE TSLA UPS VLO and others). Do leases belong to debt?
7. 37 firms add back only depreciation in the newest year (GOOGL MRTN PAG UNP and others): is that the line, or is the amortisation missing?
   50 more print it in one row with other items.
8. Net income before minorities: 116 firms at the time, see rule i; a later proposal proves part of them from the page itself (`amtliche-ansicht.md`). Net income after preferred dividends only: 10.
9. Diluted shares not on the statement: 295 newest quarters. The notes hold them; the rule forbids taking them from there.
10. Two filed versions of one quarter stay empty. If the newest printed version won, eight quarters of revenue would be 1,470 instead of 1,434, net
   income 1,336 / 1,316, operating income 1,148 / 1,131.
11. Rule j, and who reads a new notice of withdrawal; until someone has, the firm is empty.
12. Quarters of 16 or 17 weeks (Kroger, PepsiCo, AutoZone, Costco), reports companyfacts lacks, new registrants without history (XOM, SYY).
13. Changed registrants: 41 need a reader.
14. PR 85 contains the same derivation; one of the two has to go.

## Noticed for the large check, not changed

- Deferred turnaround costs (PBF, IEP) and purchases of oil and gas property (AR) count as plant.
- DLTR's operating cash flow is that of continuing operations only. LNG prints capex net of commissioning proceeds and is empty.
- NVDA and AMCR print intangibles inside their capex row. CAR's debt includes its vehicle programs.
- Treasury purchases of ULTA and ROST may be shares withheld for staff tax; TRIP's repurchase came with a merger; INGM bought shares of a subsidiary.
- Capex or repurchases empty because rows carry opposite signs: APAM CRK DGII DOCN GTY HPK OMF RRR.
- ETR adds its own row "Payment for purchase of plant and assets" to capex from Q3 2026: is that an acquisition?
- KMX prints a wrong name for its capex row in SEC's data set.
- From the review, not in this step: figures per share before a split (P3-5) and years of 13 or 14 weeks more or less (P3-6).

## Filings read directly

57 firms lacked their newest report in companyfacts; 92 filings (18.2 MB) were read from their XBRL instance and every figure from them
carries `route: filing-instance`. Check on 7 filings present in both: 2,143 facts equal, none different.

## Sample for an independent reader

None was read for this state. The large comparison with the filings follows once over the finished US part, before the switch.
The tests hold rows of about 40 named filings; every guard was broken once on a copy and the tests went red.

## Share counts across a stock split (b6, 2026-12-22)

The diluted share series mixed counts from before and after a split (CRWD 257.9 next to 1,044.5 million). Rule now, in
`lib/sec-splits.js`: a series stands on the basis of the newest report known on the data day. A cell filed before the split takes
the value a later filing restates. Without one it is multiplied only with a reading in `configs/sec-splits.json` (ratio,
effective date, filing, quote); the effective day itself settles nothing. A ratio tag or a period restated together with its
earnings per share, with no reading behind it, empties what was filed before as `split-basis-unknown`. A split that takes
effect after the newest report is only marked (`splitAfterNewestReport`). The statements carry no basic shares and no earnings
per share series, so the diluted shares and their two growth rates are all that moves.

A new split needs a new reading; until then the older cells stay empty. A split that neither a ratio tag nor a restated period
shows is not seen.

## Rows that only stand near a line (step 4b, 2026-12-22)

A check of findash's company report against the filings found rows whose amount is filed as shown but belongs to another item.
The reader now refuses them by name, tag or place; a line without its own row stays empty.

- Capital expenditures: costs of removal (H2O America, CMS), loans granted, contributions to partnerships and customer relationships (the
  pattern for ships hit both) are none; "Other, including capital expenditures" cannot be split. Alliant's utility business, Mattel's
  tools, Host Hotels' renewals count. A printed total stands for its parts (Alaska Air). Where the main row is
  filed only for parts of the firm, the line is empty as `printed-only-for-parts-of-the-firm` (CMS, years 2021 to 2025; Antero Midstream).
- Dividends: payments to other owners of a subsidiary, to a parent, to holders of a firm taken over or as withholding tax are none.
- Short-term investments: `printed-among-noncurrent-assets` when tag or place says so (Fair Isaac, Royal Gold, Eversource).
- Debt: loan costs beside a loan printed net of them, and liabilities "other than long-term debt" (ONE Gas), are none.
- Buybacks: shares of a subsidiary are not the firm's own (ACM Research).

### A part of the debt never stands for the whole

A second check found balance sheets where one kind of loan was shown as the debt. The census over 40,430 printed balance sheets
(rows filed as debt that the reader passed over) gave the names below.

- A printed total stands only for rows whose sum it is, or for smaller rows of its own term. Vulcan's "Total short-term debt" does not
  cover the maturities above it.
- Read as debt now: asset-backed and asset-based debt (Opendoor, Warner Music), securitization and warehouse facilities (TransDigm, Corpay,
  JLL, Block), "Securities due within one year" (Southern, Dominion), "current maturities" alone (Grainger, Chesapeake Utilities),
  subordinated, term, promissory and exchangeable notes.
- A printed total takes the place of exactly the rows above it that add up to it, understood or not. Where leases or short-term debt are
  among them, the rows stay and the total goes. A total of leases alone is `debt-together-with-leases` (Watsco).
- `debt-row-not-understood`: a nonzero row is filed as debt, its name does not say what it is, and no printed total takes it up. A heading
  of the loans above it says what it is (Ormat's "Full recourse"). Only the lines the row can belong to are empty (Thor: the short-term
  ones). A filled debt line stands for the rows of its own term whose name or concept speaks of a loan;
  it does not vouch for what the balance sheet calls otherwise, nor for the names below.
- Where capital is printed first (American States Water, Essential Utilities), the current rows are those that add up to the total of the
  current liabilities; the same name above them is long-term debt.
- Rows of a page printed only below an axis (related party, kind of loan) make the lines `printed-only-for-parts-of-the-firm`, as the data
  sets already did (RH, AutoNation). It empties only the lines of its term, and none of the current ones when the printed current rows add up
  to their total (Air Products, Avista). Columns without an amount do not count, nor do statements of subsidiaries on the same page.
- `only-the-due-part-on-statement`: a utility prints its long-term debt only within a total of the capitalization
  (Chesapeake Utilities). Where it stands below the equity, it is read there (MGE).
- Not debt by name, although some filers tag them so: royalty and revenue-interest obligations, tax receivable agreements, other liabilities.
  Performance bonds and guaranty funds of clearing houses (CME, Miami International) and payables to loan owners (Figure) are none either.
  Whether securities of consolidated securitization vehicles are debt of the firm is open; the line stays empty (SL Green).
  Leases, sale-and-leaseback financing and repurchase agreements stay outside; whether they belong in is a definition question for the review.


### Payments that are not understood, and two rows for one line

- `investment-row-not-understood`: beside the purchases stands a payment that the reader cannot place by its name (NiSource's milestone payments,
  nuclear fuel, deposits for sites, MARA's advances to vendors, Smithfield's breeding stock).
  Then `investment` and the free cash flow are empty and `lines` names the rows; `capex` stays.
- Capital expenditures of one subsidiary beside those of the others in a mixed row are `part-of-the-purchases` (NextEra), as is a row "other"
  beside redevelopment (Federal Realty). Hangars (AAR) and computer hardware (IREN) count; solar systems for customers (Sunrun) count since step 4c.
- Short-term investments are the sum of their printed rows among the current assets (Stryker, Axon, Varonis), where the printed total of
  the current assets proves that each row counts once: all rows from the cash down to that total have an amount, add up to it, and no other
  reading adds up too. The proof starts at the cash also where that is nothing; a page that prints no amount for the cash, or on which only a
  part of the firm fills a row of current assets, proves nothing. Where the rows add up only without one, that row stands for the others if
  its name says it is their total and covers their kind (securities hold no deposits, equity securities no "non-equity" ones). Everything else is `several-rows-of-this-name`, also a page that lacks a row or an amount (ACM
  Research, other receivables: amounts that were right are empty since the third review; a sum that falls short proves nothing).
- "Capital investments in ...": what stands behind it decides. Shares, interests and ventures are no plant; an object the reader does not
  know is `investment-row-not-understood`.
- Debt: a printed total stands for a loan only if its name covers it. It names no kind of loan, or both halves of a pair ("secured and
  unsecured"), or the kind the loan names too; a word the reader does not know (a currency, a lender) counts as a kind. An equal amount
  replaces none of that. Names are compared by whole words, brackets included, one form for singular and plural; "non-" belongs to its word.
  What stands behind "excluding" is a loan that the total does not hold, unless it is a cost, a due part or a lease; it is read before the pairs and the
  general words ("secured debt other than unsecured debt", "excluding notes payable"). Square brackets are read as well, but for footnotes and the
  taxonomy's own words. Costs, discounts, dates
  and a footnote's letter say nothing about the kind. A total filed under a concept for all loans (GATX), or one that lists several kinds, needs each of its words in one
  of the rows it adds up. Names that contradict each other (secured and unsecured, recourse and nonrecourse, senior and subordinated, fixed
  and floating) are never the same loan. Whatever fails here empties the line; it is never added on top.

These three rules came out of the second to fifth review, whose examples were invented. Compared with the rules before the second, on the
40,513 filings of SEC's data sets (1,835,690 cells), 43 cells of three firms change, all from short-term investments to a gap: ACM Research
lacks a row, NAPCO (March 2024) and Dave (2022 to 2024) print a row without an amount. No debt cell and no purchase changes. In a full
recalculation of all 2,168 firms the same three lose 12 amounts: ACM Research six, among them the newest, Dave five and NAPCO one, all older.
What the fourth and the fifth review added (the cash, whole words, brackets, loans left out, deposits paid) changes none of the 1,835,690 cells and none of the 31,532 on the pages fetched
one by one (1,858 of 3,659 filings; for the others the page files are not on disk), so the stored statements were not calculated again.

Against the state before, 2,753 cells of 194 firms change (117 firms without investment and the free cash flow, which follow from other rows):
552 cells of the purchases and 551 of the free cash flow become empty, mostly for payments that are not understood; of the five debt lines 769 are filled, 487
corrected and 178 become empty.

### Third reading: which term a loan has, and purchases passed over in silence

- Floor plan payables are short-term borrowings, trade and non-trade together, also where the row does not say "notes" (AutoNation, Custom
  Truck, Champion Homes, ePlus). "Accounts and notes payable" in either order is `debt-together-with-other-payables` (FedEx).
- Convertible and senior notes that fall due are maturities of long-term debt, also as "Short-term convertible senior notes" (Palo Alto), and
  so is a row filed as the current part of long-term debt under the name "Short-term debt" (MACOM, Booking, Mastercard).
- A current row whose name and concept do not say of which term it is fills `debtCurrent` alone; the other lines are
  `short-term-and-long-term-debt-in-one-row` (CoreWeave, Oracle, Adobe). With a row of its own for the maturities it is short-term.
  A concept that says short-term is believed (Johnson & Johnson).
- A row that the data prints behind the last total is read where its amount is just what the rows of a total lack (Crane, Seagate).
- Capital expenditures beside building work on real estate are `part-of-the-purchases` (Howard Hughes, Ventas, Prologis),
  as are Welltower's improvements beside its acquisitions. Beside aircraft, a rental fleet or bought property the general row stands.
- Purchases are now: software to be sold, prepayments for plant, projects net of refunds, investments "in" land, buildings or technology,
  acreage, water systems, distribution and product rights, and capitalized interest beside the building cost it belongs to.
  Since step 4c equipment under operating leases counts, vehicles for rent stay undecided; investments in homesites (Millrose) stay empty. Not to be split: technology bought together with shares in firms (Boston Scientific, Baxter).
- Payments for a contingent liability, a casualty, a sale or to former owners buy nothing.
- The reason of an empty cash flow line comes from the longest column of the filing, not from the few figures of its three months.

Against the state before, 2,847 cells of 205 firms change (180 firms without investment and the free cash flow): 705 filled, 516 corrected,
1,626 emptied. The emptied ones are mostly `shortTermBorrowings` (771) and `longTermDebtTotal` (416) of firms whose current row names no term.
In 3,098 further empty cells only the reason changes. In the newest periods 267 cells of 109 firms change; each was read on the statement.

### Findings of the review of #224 that belong here (2026-12-23)

- A row that is the total of the other rows of its line stands alone: it equals their sum in every printed column, or it says total and stands
  behind them with at least their sum. Before, total and parts were added up.
- The change in value of investments is no depreciation.
- Share counts restated by the ratio of a small split or share dividend (5 for 4, 5 percent), in every period alike and with the earnings per share
  moved against them, stand on another basis: the older cells are empty until someone has read the filing (`split-basis-unknown`; Southern Copper).
- A current row called short-term debt but filed as due long-term debt can hold both (`short-term-and-long-term-debt-in-one-row`), and so can
  "current debt" where the filing's cash flow moves commercial paper that no current row names (Tapestry).

The whole step against #224 with the same reader (both full runs of 2026-12-23): 5,719 cells of 392 firms differ (322 firms without `investment` and the
free cash flow, which follow from other rows): 1,313 filled, 1,202 corrected, 3,204 emptied. Emptied are mostly `shortTermBorrowings` (764),
`longTermDebtTotal` (655), `investment` (642) and the free cash flow (639). Revenue, gross profit, operating and net income keep their number of filled firms.

Known gaps: Fluor's common dividends of 2019 and 2020 (one row for preferred and common, the name says which year is which); Empire State's
improvements since `part-of-the-purchases` applies; a year on a new basis beside one on the old basis gives a wrong growth rate for whoever
divides older years (AppLovin 2023). The derived growth here compares the newest period with the year-ago one only.

## Which balance sheet answers for a day (method question 9, decided by the second AI on 2026-12-28)

Later reports repeat a few rows of an older day: opening amounts of the cash flow and equity statements, segment totals, tables of corrected figures.
SEC's data sets put them into the balance sheet under the older day. Until now the newest filing with more than two such rows answered for the day, so
Dow's 2025-06-30 and 2025-03-31 stood empty beside their complete sheets, and some figures were wrong. Now (`lib/sec-balance-days.js`):

- **The newest whole sheet answers.** Whole is shown by the content, never by a number of rows: total assets and the other side (funds: liabilities and
  net assets) are printed and equal, and either the rows of both sides add up, or no row is missing that the whole sheet before it prints. A row the
  filing no longer uses for its own newest day is not missing, and share counts are no amounts. A sheet the issuer has withdrawn gives no figure, but
  its replacement is measured against it. The first report that prints its own day needs no proof.
- **Every later part is held against it row by row**; the newest part that prints a row decides. Another amount empties the row
  (`later-filing-prints-another-figure`) and the sums that contain it, unless the part prints the sum again unchanged (`depends-on-a-restated-figure`).
  Two cases are named apart, and just as empty: `later-filing-prints-a-close-figure-rounding-not-proven` (up to one unit of a later sheet in a rougher unit away, or, without a
  stated accuracy, its right rounding of up to one percent: the figure may well be right, but nothing proves it) and `later-filing-prints-another-measure`
  (read by a person, `configs/sec-other-measures.json`; Welltower: principal beside the carrying amount). What rests only on such rows says
  `depends-on-a-figure-without-proof`.
  Equal equity excuses nothing. A repeat is no change within half the rougher unit of the two sheets, so in the same unit only when it is equal (Chemours, CSX and NCR Voyix corrected sums by
  one million), or within the accuracy the later filing states for
  that amount (SEC's notes data sets, `lib/sec-stated-accuracy.js`; whole dollars count as the accuracy of a filing when a tenth of its amounts state them; Avnet prints 12,209.1 for 12,209.147 and states tenths of a million). A page in millions that prints a decimal is as
  fine as its decimal (`pageHalf`). A firm's own rows are `own:X` in the data sets and carry the firm's prefix in the pages (`apmd:X`); pages are read with the name of
  the data sets (`ownConcepts`, only when a filing has exactly one prefix that is no standard one), else a corrected filing would seem to lack the row and a later change
  of it would not be seen (Apnimed). Zeros at the end
  prove nothing: Ally Financial's 192,877 became 192,800 by a restatement. Without a stated accuracy (filings before July 2023) a rougher repeat empties
  the row. An amount that is the total of another day is a wrong date and is ignored.
- A day known only from a part has no figure (`only-a-part-of-the-sheet-printed`), with one exception (decision of the second AI, 2026-12-28): where the issuer
  withdrew the day and a person has read the final column of the correction, its totals stand alone (`correctedTotals` in
  `configs/sec-withdrawn-periods.json`: total assets, current assets, liabilities, current liabilities, equity). Both totals must be printed and equal and each
  line be one printed row. No row beside them is filled, and what needs one stays empty.

Wrong figures this takes out of the store, each looked up in the data sets of both filings (total assets in USD million; before: the total of another day under this day):

| Firm | Day | Before | Printed |
| --- | --- | --- | --- |
| Commercial Metals | 2023-11-30; 2024-02-29; 2024-05-31 | 6,817.839 | 6,695.169; 6,662.265; 6,710.231 |
| Seaboard | 2024-06-29; 2024-09-28 | 7,665 | 7,698; 7,534 |
| Levi Strauss | 2025-03-02 | 6,848.8 | 6,198.2 |
| Watts Water | 2023-09-24 | 2,309.4 | 2,017.6 |
| Tetra Technologies | 2024-03-31; 2024-06-30 | 605.195 | 491.325; 499.725 |
| Darden | 2024-08-25; 2024-11-24 | 12,759.6; 12,940.2 | 11,355.5; 12,519.2 |
| DiamondRock | 2024-03-31; 2024-06-30 | 3,172.251 | 3,238.797; 3,248.652 |
| Mesa Laboratories | 2024-12-31 | 433.348 (a whole sheet with other amounts) | 437.148 |

What this cannot see, and what it costs:
- A move between two rows that no later part prints stays unseen; the older figure stands as the last one filed for its row.
- About a fifth of the real sheets do not add up in the data sets, because rows printed per share class or subsidiary are left out there. Therefore the
  second proof exists. A later sheet that adds up neither way counts as a part, and the older whole sheet stays.
- Weis Markets and Century Aluminum withdrew sheets and corrected them in tables of the changed rows only. Read in both 10-Ks (0000105418-26-000024,
  0001628280-26-013788): each table has the columns as previously reported, adjustment, as restated; in the XBRL file the first two carry the restatement
  axis, the last none, and they add up. 36 totals of 11 days stand now. Century's equity stays empty there: only the total with minorities is printed.
- A later row can carry a wrong amount under the right name (Dominion's property on 2024-09-30: 18 for 65,422). It empties a right figure; only its size
  gives it away, so no exception was made. The same holds for issuers who cut off a repeat (Primoris: 1,534.5 for 1,534.559).
