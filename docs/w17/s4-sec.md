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
| `lib/sec-statement-page.js`, `scripts/sec-statement-fetch.js` | Reads the printed income and cash flow statement of the newest 10-Q and 10-K |
| `lib/sec-xbrl-instance.js`, `scripts/sec-instance-fetch.js` | Reads the filing's own XBRL where companyfacts lacks it |
| `scripts/sec-official-report.js` | Store, report, `pruefliste.csv`, `reihenabweichung.csv`, `statement-check.csv` in `outputs/sec-official/` (not committed) |
| `scripts/sec-official-boards.js` | Asks the scoring code what it can compute from official figures alone |

## Universe

8,971 board listings: 2,168 linked to a CIK; left out 6,800 with a foreign suffix and 3 without CIK (ATVK, MCEM, RLLWF).
Of the 2,168: 1,805 readable, 363 not (20-F 234, 40-F 61, changed registrant 41, no periodic report 21, no companyfacts 3,
statements withdrawn 2, several currencies 1).

## Newest quarter (2,168 listings)

| Line | Official | Empty | Within 1 % of today | Outside | Official is newer | Unexplained outside |
| --- | --- | --- | --- | --- | --- | --- |
| Revenue | 1,693 | 475 | 1,468 | 47 | 159 | 33 |
| Gross profit | 791 | 1,377 | 663 | 19 | 103 | 1 |
| Operating income | 1,487 | 681 | 1,292 | 8 | 143 | 2 |
| Net income | 1,676 | 492 | 1,502 | 12 | 158 | 4 |

Largest reasons beyond the 363: gross profit not in the filing 963, not a line of the income statement 33, label names another
line 7; operating income not in the filing 253, not on the statement 22, label 17; net income only as ProfitLoss 94 (66 with
minorities in the filing), profit before minorities 5, not on the statement 3.
Of the 8 operating incomes outside today's figure 3 are today's sign turned round (LB, MWH, SCSC: the filing prints a profit), of the
12 net incomes KNTK and USPH print the parent's share where today's figure is not that.
Eight quarters: revenue 1,399 / 769, net income 1,307 / 861, operating income 1,151 / 1,017, gross profit 648 / 1,520.
Twelve months: revenue 1,495 / 673, net income 1,420 / 748, free cash flow 709 / 1,459. Growth 1,606 / 562.

## Statement check (follow-up after an independent sample)

The sample: 106 filled figures, 95 found on the statement page, 7 of 8 year-less-nine-months quarters reproduced (RJF not found by the
script), no wrong figure. It also showed that companyfacts does not say where a figure stands: Parker Hannifin's operating income
is a segment total from the notes, Oppenheimer's is pre-tax income, Monarch's gross profit is income from operations.

Rule now: for the newest 10-Q and the newest 10-K the statement pages SEC renders are read (3,643 filings of 1,848 firms, 82 MB, none
missing). Operating income and gross profit are official only as a line of the income statement that prints a figure this filing
reports for the whole registrant, with a label that names it. Net income only as the parent's share. Older periods follow the newest
filing of their kind; a quarter taken from a year needs both filings. Reasons: `not-on-statement`, `label-names-another-line`,
`equals-operating-income`, `profit-before-minorities`, `separate-software-or-intangibles-line`, `statement-page-not-read`.

Counted at the time of this step, before withdrawn statements were kept out:

| Before to after (of 2,168) | Before | After |
| --- | --- | --- |
| Newest quarter: operating income / gross profit / net income | 1,462 / 830 / 1,687 | 1,488 / 790 / 1,677 |
| Eight quarters: operating income / gross profit / net income | 1,083 / 677 / 1,306 | 1,147 / 645 / 1,303 |
| Newest year: free cash flow | 1,220 | 872 |
| Complete sets: brief / quarters / full | 934 / 883 / 530 | 656 / 929 / 384 |
| Keeps a board | 1,728 of 2,167 | 1,727 of 2,168 |

- The arithmetic test no longer empties an operating income that the statement prints. Of the 237 newest quarters without a proof 228 are
  now on the statement and 9 empty. Of the 66 refused by sums or as unproven 51 are on the statement (43 and 8) and 15 stay empty.
  For 43 published ones the filing's own sums still give another figure (kept as `ownSums` for a reader).
- 149 listings change in a profit line or gross profit, 362 in free cash flow; every change stands in `statement-check.csv`.
- Board changes: CON is new (it was missed because its snapshot is stored as `_CON.json`), INR and SMA lose theirs.

Every firm that changes in the newest quarter or year:

- Operating income empty, not on the statement: AOS APA HON HONA LEA MOG-B NGVT PH PPG SLVM SSD VTOL
- Operating income empty, label names another line: APEI APLD BIO CARG CLOV CPB CPRI CURLF DAN ELS GFF KODK MIDD MWA OPY PVH SPG TARS TFX TOP TW
- Operating income now filled: AAT ADC AKR AORT ARW ASTE AXGN BKV CARR CBOE CI CIFR CLSK CSR DECK DLR ECG ECL ECVT ENTG EPR EPRT ESAB ESS EXR FRT GOLF GTY
HHH HPK HRL HUM HWM IIPR ITT ITW KIM LAZ LIVN LKQ LPG LSTR MAN MPC MRVI MRVL MTZ NNN NXPI ONC OPFI OTIS PK PRG QURE RBA RYZ
SBUX SEB SIG SMA SR SSD TGLS URGN VCYT WMG WMK WY XYZ
- Gross profit empty, not on the statement: AAT APPS AROC AVAH BKD BXP CNC CPNG CTAS DAR DDS DEI DLTR DRI EMR ESS FCN GPRE GRBK HL HLI INNV INOD IT JOE LEA LQDT NHP OLN
OPK PAYC PDFS RGLD SBAC SEIC SIRI SMA UTHR WULF
- Gross profit empty, label names another line: ENVA and FCFS "Net revenue", GBX "Margin", MCRI "Income from operations", MTX "Production
  margin", NDAQ "Revenues less transaction-based expenses", SNEX "Operating revenues". CBOE stays: "Revenues less cost of revenues".
- Net income empty: APLD CCC ELS GLXY LKQ file the profit before minorities, BBDC SRE SUI print no such line
- Free cash flow empty, separate line for software or intangibles (362 listings, 348 in the year and 317 in the quarter; software 116, intangibles 198,
  both 48):
AAOI ACAD ACEL ACHR ACIW ACMR ADBE ADEA ADMA ADSK ADT AGL AIN AKAM ALG ALGM ALKT ALMR ALRM AMN AMPH AMPL AMRX ANDG ANET ANIP
AOSL APPF ARCB ARQT ASAN ASO ASTS ATEC ATR AVAV AVPT AVY AXGN BB BBAI BBIO BGC BHC BHE BIIB BILL BJRI BL BLKB BLLN BMRN BOOT
BOX BR BRZE BYD CAI CAKE CALM CARG CBOE CDNA CDNS CERT CHRW CIFR CLH CMPR COHR CON CORZ CPB CRCL CRH CRON CRSR CRUS CRWD CTKB
CURLF CWST CXM CYRX CZR DAR DASH DAVE DBX DDOG DK DKL DKNG DLB DNLI DOCN DOCS DPC DT DUOL DXC ENB ESTA ETON ETSY EVCM EVTC EW
FA FICO FIG FIVN FLNC FLUT FLYW FN FOUR FRHC FRSH FSLY FTAI FWRG G GDDY GMED GO GOLD GOLF GRND GSHD GTES GTLB GWRE HAS HAYW
HGV HLIO HLT HNGE HQY HROW HSY HUBS HURN IART IBM IBRX IBTA ICE ICUI IDCC IDXX IFF IMAX INIO INTA INTU INVA IONS IOVA IPAR
IREN IRM IRMD JAZZ JKHY KDP KHC KNTK KTB KVYO LIF LIFE LITE LMRI LRN LSCC LUNR LVS LYV M MA MAIR MARA MAX MCK MDGL MGNI MIAX
MIDD MIRM MKC-V MLAB MMSI MNST MPWR MQ MRNA MRVL MSCI MTSI MXL NABL NATL NAVN NCNO NET NMRK NN NOW NPO NRG NTCT NTRA NTRS NTSK
NXPI OCTV OGN OKLO OKTA OLED OMCL ONC OSIS OSPN PAR PATK PAY PAYC PAYO PAYS PCOR PCTY PD PDFS PFGC PFSI PGY PI PII PL PLAB
PLSE PM PODD POWL PRM PTCT PUBM QBTS QNST QTWO RARE RBA RBLX RBRK RDVT RDW REAL RELY RGEN RGR RH RHLD RIOT RMD RNG RPC RPD RSI
RTX RXRX RYTM S SAIL SARO SBET SEDG SEIC SEZL SG SHOP SITE SITM SLB SMPL SMTC SN SNOW SOLS SOUN SPCX SRPT SSMR SSNC STGW STUB
SVV SWBI SWK SWKS SYNA TARS TDC TDOC TEM TENB TNDM TREX TRLV TSLA TTAN TTD TW TWST TXG TXRH TYL U UPST UPWK UTHR UTI UUUU VCEL
VERA VIA VIRT VRNS VRT VRTX VSEC VST W WBTN WDAY WEST WEX WGS WINA WK WLY WMG WMK WOLF WT WU WYNN XMTR XNCR XPEL YETI YOU YUMC
ZBH ZETA ZG ZLAB ZM ZS ZYME

Two defects found on the way: a 10-K/A with only the pay tables took the place of the annual report (GNK, ANAB, CRTO), and
PBT (Land & Minerals) filed its only 10-Q as an empty shell before it took over the trust; it is held back now.

## Newest fiscal year and its balance (official / empty; within / outside today)

| Line | Official | Empty | Within | Outside |
| --- | --- | --- | --- | --- |
| Revenue | 1,660 | 508 | 1,530 | 53 |
| Gross profit | 783 | 1,385 | 755 | 3 |
| Operating income | 1,461 | 707 | 1,408 | 11 |
| Net income | 1,634 | 534 | 1,557 | 37 |
| Operating cash flow | 1,719 | 449 | 1,668 | 3 |
| Capex (purchases of property, plant, equipment) | 1,236 | 932 | 871 | 324 |
| Free cash flow | 872 | 1,296 | 782 | 60 |
| Depreciation and amortization | 1,237 | 931 | 959 | 243 |
| Share-based compensation | 1,550 | 618 | 1,480 | 15 |
| Research and development | 770 | 1,398 | 571 | 16 |
| Selling, general, administrative | 1,187 | 981 | 1,045 | 93 |
| Repurchases | 1,139 | 1,029 | 881 | 131 |
| Dividends | 900 | 1,268 | 793 | 57 |
| Diluted shares | 1,665 | 503 | 1,517 | 106 |
| Cash | 1,624 | 544 | 1,542 | 41 |
| Assets | 1,758 | 410 | 1,707 | 5 |
| Current assets / current liabilities | 1,547 | 621 | 1,492 / 1,490 | 8 / 8 |
| Liabilities | 1,411 | 757 | 1,364 | 16 |
| Equity | 1,636 | 532 | 1,570 | 26 |
| Receivables | 1,211 | 957 | 1,007 | 171 |
| Net property, plant, equipment | 1,370 | 798 | 293 | 1,040 |

The rest of "official" has no figure today. 45 firms have no annual report yet. Capex outside is mostly definition: today's figure
adds software or intangibles. Net property outside was not classified (today's line probably includes leased assets).

## Complete sets (of 2,168)

| Set | Complete | Incomplete | Only one group missing |
| --- | --- | --- | --- |
| Brief: newest and year-ago revenue, twelve-month net income, free cash flow of the year | 657 | 1,511 | cash flow 624, net income 135, revenue 58 |
| Quarters: eight of revenue, operating income, net income | 931 | 1,237 | operating income 179, net income 145, revenue 65 |
| Full: quarters, five years, free cash flow, balance, shares | 384 | 1,784 | cash flow 332, balance 52, net income 27 |

In each set 320 listings have no usable 10-Q/10-K, 41 are held back as changed registrants and 2 for withdrawn statements.

| Board | Listings | Brief | Quarters | Full | Keeps its board | Mean axis weight official (today) |
| --- | --- | --- | --- | --- | --- | --- |
| industrials | 362 | 125 | 171 | 79 | 313 | 0.859 (0.960) |
| health-care | 325 | 123 | 167 | 70 | 291 | 0.822 (0.901) |
| consumer-discretionary | 271 | 100 | 124 | 54 | 225 | 0.867 (0.973) |
| software-comm-services | 257 | 53 | 144 | 40 | 206 | 0.892 (0.966) |
| financials | 160 | 26 | 33 | 9 | 91 | 0.654 (0.783) |
| energy | 155 | 36 | 47 | 11 | 109 | 0.783 (0.948) |
| materials | 138 | 37 | 33 | 17 | 82 | 0.847 (0.935) |
| real-estate | 125 | 14 | 23 | 4 | 109 | 0.597 (0.972) |
| consumer-staples | 97 | 39 | 49 | 22 | 79 | 0.929 (0.949) |
| tech-hardware | 94 | 47 | 59 | 36 | 85 | 0.927 (0.951) |
| utilities | 76 | 15 | 17 | 7 | 47 | 0.854 (0.943) |
| semiconductors | 66 | 29 | 46 | 25 | 57 | 0.968 (0.977) |
| it-services | 42 | 13 | 18 | 10 | 31 | 0.880 (0.907) |

What a board really needs, run through the scoring code: 1,725 of 2,168 listings keep a board, 443 do not:
no usable report 320, no current revenue 49, changed registrant 41, revenue not operating 19, data grade D 9, no axis 3,
statements withdrawn 2. 657 have
every weighted axis (today 1,654). Axes missing most: gross profit growth 955, capital efficiency 346, margin trajectory 293,
dilution 240.
No formula has a mandatory axis; a missing one is dropped and the score shrunk. Hard conditions are market value, sector, a current
revenue figure, data grade above D and one axis. All thirteen boards use revenue growth (newest and year-ago quarter), revenue
acceleration (six quarters or three years), gross profit growth (two years), rule of X (growth; cash flow margin optional), margin
trajectory (operating income and revenue of two quarters), capital efficiency (operating income, assets, current liabilities of a
year), dilution (share-based pay and revenue of a year); tech-hardware also the gross margin level.

## Rounding limit (one constant, `MAX_ROUNDING_SHARE`; 1 % in force, 0.5 % for twelve-month sums)

| Limit per derived quarter | Quarters set | Revenue | Operating income | Net income |
| --- | --- | --- | --- | --- |
| 0.5 % | 892 | 1,399 | 1,101 | 1,256 |
| 1 % | 931 | 1,399 | 1,151 | 1,307 |
| 2 % | 973 | 1,402 | 1,180 | 1,352 |
| 5 % | 1,002 | 1,405 | 1,196 | 1,390 |
| none | 1,025 | 1,405 | 1,211 | 1,413 |

The rule opened these newest quarters: revenue 11, operating income 34, net income 29, gross profit 6. 93 growth rates rest on
a derived quarter with a rounding uncertainty; none of them is below three times that uncertainty, so an exclusion would touch 0.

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

| All 2,168 listings | Before | After |
| --- | --- | --- |
| Newest quarter: revenue / gross profit / operating income / net income | 1,694 / 790 / 1,488 / 1,677 | 1,693 / 791 / 1,487 / 1,676 |
| Eight quarters: the same lines | 1,400 / 645 / 1,147 / 1,303 | 1,399 / 648 / 1,151 / 1,307 |
| Five years: the same lines | 1,510 / 712 / 1,347 / 1,483 | 1,499 / 707 / 1,334 / 1,472 |
| Complete sets: brief / quarters / full | 656 / 929 / 384 | 657 / 931 / 384 |
| Keeps a board | 1,727 | 1,725 |

## Decisions needed

Waiting for the other AI; points 3 (software and intangibles in free cash flow), 4 and 6 (labels) and 7 (the 28 firms with only
ProfitLoss) go to Codex together with 1 and 2, and those figures stay empty until then:

1. Rounding limit, see the table: 1 % in force, quarters set 931 of 2,168.
2. Two filed versions of one quarter stay empty. If the newest printed version won, eight quarters of revenue would be 1,432 instead of
   1,399, net income 1,333 / 1,307, operating income 1,170 / 1,151. For 78 of 1,663 firms the newest 10-K year is shown although a
   later 10-Q recast revenue of one of its quarters (counted before the statement check).

Definitions:

3. Capex and free cash flow: decided for now that only the property, plant and equipment line counts and free cash flow is empty beside a
   separate software or intangibles line (347 newest years). It is the largest gap: with the statement check the brief's set fell from 934 to 656. The line also
   catches one-off purchases (SLB exploration data, NRG emission allowances, CPB routes, BYD licences, COIN crypto assets). Option: count
   software lines (164 of the 362 listings have one), let pure licence or patent purchases pass, name both on the page.
   245 more years are empty because the firm files purchases of productive assets instead.
4. Operating income under another name stays empty (18 listings in the year). Candidates for the same line, not checked: SPG "Operating income before other
   items", TARS "Loss from operations before other income", CARG, CPRI, CLOV, CURLF, GFF, MIDD "Income (loss) from continuing operations". Earnings before interest and taxes (APEI, CPB, DAN, KODK, PVH, TFX) is another line.
5. Operating income that the statement prints but the filing's own sums do not reproduce: 43 newest quarters are published, as the
   brief of the follow-up asks. Why the sums differ was not read firm by firm. Of the 51 newly filled newest quarters 44 agree with
   today's figure, 2 do not (DLR, MTZ), 4 are newer than today's and 1 has none today.
6. Gross profit called "Margin" (GBX) or "Production margin" (MTX) stays empty; CBOE's "Revenues less cost of revenues" stays filled.
7. Net income: 94 firms name only ProfitLoss; 28 of them show no minority line and could be filled. 5 newest quarters are empty as
   profit before minorities, 3 because the statement prints only another line (SRE, SUI: common shareholders; BBDC: net assets).
8. Revenue with derivative or investment results: 65 firms name such a line above 5 % of a total that is not contract revenue
   (derivatives 32, investments 33). Contract revenue plus the line gives the total for 4 (BSM, GPRE, MTDR, RRC); 19 file contract
   revenue beside further parts (AR, CRC and others); for 42 only the total and the line exist, and XBRL does not say that the line
   is inside the total (NOG, CNX, EQT, GPOR, KRP, CG, BX, KKR, IEP). By SIC group: 13 oil and gas 16, 62 brokers 11, 49 utilities 10,
   67 holding and real estate 8, 61 credit 5, others 15. Company-specific tags are not in companyfacts and are not counted. DEC is held
   back as a changed registrant.
9. Totals of banks and utilities (`RevenuesNetOfInterestExpense`, `RegulatedAndUnregulatedOperatingRevenue`) are not used yet.
10. Depreciation concepts, liabilities as assets less equity (337 firms name only the other side's total), total debt from its parts.
11. Quarters of 16 or 17 weeks (Kroger, PepsiCo, AutoZone, Costco) fall outside the 110 days of the ported code.
12. Reports companyfacts lacks outside the 57 firms read from their own filing; new registrants without history (XOM, SYY).
13. Property and depreciation definitions: net property is outside today's figure for 1,040 of 1,370, depreciation for 243 of 1,237.
14. Changed registrants: 41 need a reader; without the rule 11 more would have the brief's set, 14 the quarters.
15. PR 85 contains the same derivation; one of the two has to go.
16. Withdrawn year: whether its quarters may stay when the notice itself shows that they were right (MPWR), and who reads a new notice; until
    someone has, the firm is empty.

## Filings read directly

57 firms lacked their newest report in companyfacts; 92 filings (18.2 MB) were read from their XBRL instance and every figure from them
carries `route: filing-instance`. Check on 7 filings present in both: 2,143 facts equal, none different.

## Sample for an independent reader

The first sample (30 firms, seed 20261222, drawn before the statement check) was read by someone else; the result stands under
"Statement check". `pruefliste.csv` now holds 7 unexplained differences (CBOE DLR GNL GLP SLG USPH VYLR) and 30 newly drawn firms;
the pool changed, so the same seed draws others. That second sample is not read yet. By the author, not independently: for DLR, GLP, SLG,
USPH and VYLR the printed statement shows the official figure; CBOE and GNL were not opened for this.
