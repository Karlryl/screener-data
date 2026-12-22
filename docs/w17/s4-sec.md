# W17 s4-sec: US statements from SEC filings alone (shadow)

Data day 2026-12-19. Nothing in scoring or export reads this. No vendor figure is an input, a fallback or a proof; today's
snapshot is only compared. Listing = one ticker on a board; here every linked listing is its own firm (2,168 = 2,168).

## What exists

| File | Task |
| --- | --- |
| `lib/sec-single-quarters.js` | Single quarters from filed facts, ported from PR 85 |
| `lib/sec-official-statements.js` | Quarters (13), years (7), balance, twelve-month sums, growth, margins; each value with its source or a reason |
| `lib/sec-registrant-history.js`, `configs/sec-registrant-cleared.json` | Holds back a CIK whose past may be another business |
| `lib/sec-statement-page.js`, `scripts/sec-statement-fetch.js` | Reads the printed income and cash flow statement of the newest 10-Q and 10-K |
| `lib/sec-xbrl-instance.js`, `scripts/sec-instance-fetch.js` | Reads the filing's own XBRL where companyfacts lacks it |
| `scripts/sec-official-report.js` | Store, report, `pruefliste.csv`, `reihenabweichung.csv`, `statement-check.csv` in `outputs/sec-official/` (not committed) |
| `scripts/sec-official-boards.js` | Asks the scoring code what it can compute from official figures alone |

## Universe

8,971 board listings: 2,168 linked to a CIK; left out 6,800 with a foreign suffix and 3 without CIK (ATVK, MCEM, RLLWF).
Of the 2,168: 1,807 readable, 361 not (20-F 234, 40-F 61, changed registrant 41, no periodic report 21, no companyfacts 3,
several currencies 1).

## Newest quarter (2,168 listings)

| Line | Official | Empty | Within 1 % of today | Outside | Official is newer | Unexplained outside |
| --- | --- | --- | --- | --- | --- | --- |
| Revenue | 1,694 | 474 | 1,469 | 47 | 159 | 33 |
| Gross profit | 790 | 1,378 | 662 | 19 | 103 | 1 |
| Operating income | 1,488 | 680 | 1,292 | 8 | 143 | 2 |
| Net income | 1,677 | 491 | 1,503 | 12 | 158 | 4 |

Largest reasons beyond the 361: gross profit not in the filing 965, not a line of the income statement 33, label names another
line 7; operating income not in the filing 253, not on the statement 22, label 17; net income only as ProfitLoss 94 (66 with
minorities in the filing), profit before minorities 5, not on the statement 3.
Of the 8 operating incomes outside today's figure 3 are today's sign turned round (LB, MWH, SCSC: the filing prints a profit), of the
12 net incomes KNTK and USPH print the parent's share where today's figure is not that.
Eight quarters: revenue 1,400 / 768, net income 1,303 / 865, operating income 1,147 / 1,021, gross profit 645 / 1,523.
Twelve months: revenue 1,495 / 673, net income 1,415 / 753, free cash flow 707 / 1,461. Growth 1,605 / 563.

## Statement check (follow-up after an independent sample)

The sample: 106 filled figures, 95 found on the statement page, 7 of 8 year-less-nine-months quarters reproduced (RJF not found by the
script), no wrong figure. It also showed that companyfacts does not say where a figure stands: Parker Hannifin's operating income
is a segment total from the notes, Oppenheimer's is pre-tax income, Monarch's gross profit is income from operations.

Rule now: for the newest 10-Q and the newest 10-K the statement pages SEC renders are read (3,643 filings of 1,848 firms, 82 MB, none
missing). Operating income and gross profit are official only as a line of the income statement that prints a figure this filing
reports for the whole registrant, with a label that names it. Net income only as the parent's share. Older periods follow the newest
filing of their kind; a quarter taken from a year needs both filings. Reasons: `not-on-statement`, `label-names-another-line`,
`equals-operating-income`, `profit-before-minorities`, `separate-software-or-intangibles-line`, `statement-page-not-read`.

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
| Revenue | 1,662 | 506 | 1,532 | 53 |
| Gross profit | 783 | 1,385 | 755 | 3 |
| Operating income | 1,463 | 705 | 1,409 | 12 |
| Net income | 1,635 | 533 | 1,558 | 37 |
| Operating cash flow | 1,721 | 447 | 1,670 | 3 |
| Capex (purchases of property, plant, equipment) | 1,237 | 931 | 871 | 325 |
| Free cash flow | 872 | 1,296 | 782 | 60 |
| Depreciation and amortization | 1,239 | 929 | 960 | 244 |
| Share-based compensation | 1,551 | 617 | 1,481 | 15 |
| Research and development | 770 | 1,398 | 571 | 16 |
| Selling, general, administrative | 1,188 | 980 | 1,045 | 94 |
| Repurchases | 1,141 | 1,027 | 882 | 131 |
| Dividends | 901 | 1,267 | 794 | 57 |
| Diluted shares | 1,667 | 501 | 1,519 | 106 |
| Cash | 1,626 | 542 | 1,544 | 41 |
| Assets | 1,760 | 408 | 1,709 | 5 |
| Current assets / current liabilities | 1,549 | 619 | 1,493 / 1,491 | 8 / 8 |
| Liabilities | 1,413 | 755 | 1,366 | 16 |
| Equity | 1,638 | 530 | 1,572 | 26 |
| Receivables | 1,211 | 957 | 1,007 | 171 |
| Net property, plant, equipment | 1,372 | 796 | 293 | 1,042 |

The rest of "official" has no figure today. 45 firms have no annual report yet. Capex outside is mostly definition: today's figure
adds software or intangibles. Net property outside was not classified (today's line probably includes leased assets).

## Complete sets (of 2,168)

| Set | Complete | Incomplete | Only one group missing |
| --- | --- | --- | --- |
| Brief: newest and year-ago revenue, twelve-month net income, free cash flow of the year | 656 | 1,512 | cash flow 621, net income 135, revenue 57 |
| Quarters: eight of revenue, operating income, net income | 929 | 1,239 | operating income 178, net income 145, revenue 64 |
| Full: quarters, five years, free cash flow, balance, shares | 384 | 1,784 | cash flow 333, balance 53, net income 27 |

In each set 320 listings have no usable 10-Q/10-K and 41 are held back as changed registrants.

| Board | Listings | Brief | Quarters | Full | Keeps its board | Mean axis weight official (today) |
| --- | --- | --- | --- | --- | --- | --- |
| industrials | 362 | 124 | 169 | 78 | 313 | 0.859 (0.960) |
| health-care | 325 | 123 | 166 | 70 | 291 | 0.822 (0.901) |
| consumer-discretionary | 271 | 100 | 124 | 55 | 226 | 0.867 (0.973) |
| software-comm-services | 257 | 53 | 143 | 40 | 206 | 0.892 (0.966) |
| financials | 160 | 26 | 35 | 9 | 92 | 0.656 (0.783) |
| energy | 155 | 36 | 47 | 11 | 109 | 0.783 (0.948) |
| materials | 138 | 37 | 33 | 17 | 82 | 0.847 (0.935) |
| real-estate | 125 | 14 | 23 | 4 | 109 | 0.599 (0.972) |
| consumer-staples | 97 | 39 | 49 | 22 | 79 | 0.929 (0.949) |
| tech-hardware | 94 | 47 | 59 | 36 | 85 | 0.927 (0.951) |
| utilities | 76 | 15 | 17 | 7 | 47 | 0.854 (0.943) |
| semiconductors | 66 | 29 | 46 | 25 | 57 | 0.968 (0.977) |
| it-services | 42 | 13 | 18 | 10 | 31 | 0.880 (0.907) |

What a board really needs, run through the scoring code: 1,727 of 2,168 listings keep a board, 441 do not:
no usable report 320, no current revenue 49, changed registrant 41, revenue not operating 19, data grade D 9, no axis 3. 656 have
every weighted axis (today 1,654). Axes missing most: gross profit growth 957, capital efficiency 345, margin trajectory 294,
dilution 241.
No formula has a mandatory axis; a missing one is dropped and the score shrunk. Hard conditions are market value, sector, a current
revenue figure, data grade above D and one axis. All thirteen boards use revenue growth (newest and year-ago quarter), revenue
acceleration (six quarters or three years), gross profit growth (two years), rule of X (growth; cash flow margin optional), margin
trajectory (operating income and revenue of two quarters), capital efficiency (operating income, assets, current liabilities of a
year), dilution (share-based pay and revenue of a year); tech-hardware also the gross margin level.

## Rounding limit (one constant, `MAX_ROUNDING_SHARE`; 1 % in force, 0.5 % for twelve-month sums)

| Limit per derived quarter | Quarters set | Revenue | Operating income | Net income |
| --- | --- | --- | --- | --- |
| 0.5 % | 890 | 1,400 | 1,097 | 1,252 |
| 1 % | 929 | 1,400 | 1,147 | 1,303 |
| 2 % | 971 | 1,403 | 1,176 | 1,348 |
| 5 % | 1,000 | 1,406 | 1,192 | 1,386 |
| none | 1,023 | 1,406 | 1,207 | 1,409 |

The rule opened these newest quarters: revenue 11, operating income 34, net income 29, gross profit 6. 93 growth rates rest on
a derived quarter with a rounding uncertainty; none of them is below three times that uncertainty, so an exclusion would touch 0.

## Changed registrants

41 listings are held back: 38 by a change of name since October 2024 with an 8-K of item 2.01 or 5.01 within 45 days (all 38 are among
the 62 candidates; the other 24 are not on a US board here), BLK because its short filing list starts after the change, and PBT and INR because a
successor registration (8-K12B) is newer than all their own reports. For PBT those are an empty shell's; INR filed as an operating
firm before, so a reader can probably clear it in `configs/sec-registrant-cleared.json`. Many of the 38 are
plain changes of name (MarketAxess, Rocket Lab, Cavco), so each needs a reader. Supernus is the proven case: 356.0 million of the
former Indivior against 226.8 million.
Second list, far-apart older quarters (at least two and half of those that meet, 25 %): compared 1,805, not comparable 363. Named:
CG, NOG, TPG, UWMC, and of the 41 held back CBIO, GPGI, SUPN. It would thus have caught only 3 of the 41, and it needs today's
vendor series; it is no replacement for the rule.

## Decisions needed

Waiting for the other AI:

1. Rounding limit, see the table: 1 % in force, quarters set 929 of 2,168.
2. Two filed versions of one quarter stay empty. If the newest printed version won, eight quarters of revenue would be 1,437 instead of
   1,400, net income 1,332 / 1,303, operating income 1,169 / 1,147. For 78 of 1,663 firms the newest 10-K year is shown although a
   later 10-Q recast revenue of one of its quarters (counted before the statement check).

Definitions:

3. Capex and free cash flow: decided for now that only the property, plant and equipment line counts and free cash flow is empty beside a
   separate software or intangibles line (348 newest years). It is the largest gap: the brief's set falls from 934 to 656. The line also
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
13. Property and depreciation definitions: net property is outside today's figure for 1,042 of 1,372, depreciation for 244 of 1,239.
14. Changed registrants: 41 need a reader; without the rule 11 more would have the brief's set, 14 the quarters.
15. PR 85 contains the same derivation; one of the two has to go.

## Filings read directly

57 firms lacked their newest report in companyfacts; 92 filings (18.2 MB) were read from their XBRL instance and every figure from them
carries `route: filing-instance`. Check on 7 filings present in both: 2,143 facts equal, none different.

## Sample for an independent reader

The first sample (30 firms, seed 20261222, drawn before the statement check) was read by someone else; the result stands under
"Statement check". `pruefliste.csv` now holds 7 unexplained differences (CBOE DLR GNL GLP SLG USPH VYLR) and 30 newly drawn firms;
the pool changed, so the same seed draws others. That second sample is not read yet. By the author, not independently: for DLR, GLP, SLG,
USPH and VYLR the printed statement shows the official figure; CBOE and GNL were not opened for this.
