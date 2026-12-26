# W17 s5c-sektor: board from the official SEC industry code (shadow)

Data day 2026-12-19, map 2026-12-22.1, SEC codes fetched 2026-12-22. Nothing in scoring or export reads this. Listing = one ticker; the
2,168 linked board listings are 2,168 firms. Market cap is today's figure and only orders the lists.

## What exists

| File | Task |
| --- | --- |
| `configs/sic-board-map.json` | All 444 codes of the SEC list: 381 with sector and industry, 63 `ungeklaert`, each group with its reason |
| `lib/sic-sector.js` | Code + map -> sector, industry, state, reason; refuses a broken map |
| `scripts/sic-sector-report.js` | Runs the scoring's own routing twice per listing, today's words against the official ones |

The map was committed (56ba91a) before the first comparison. **No code was changed afterwards.**
`industryExact: false` marks a word that is right for the board only and must not be displayed.

## Result for the 2,168 linked board listings

| Same board | Other board | Newly excluded | Ungeklaert |
| --- | --- | --- | --- |
| 1657 | 259 | 11 | 241 |

511 of 2,168 (23.6 %) would not stay where they are. Not measured: 6,800 board listings with a foreign suffix and 3 without CIK (ATVK,
MCEM, RLLWF). Control: with today's words the routing run here gives the board of the live export for all 2,168.

| Board | Today | Stay | To other board | Excluded | Ungeklaert | From other board | From outside | Then |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| industrials | 362 | 268 | 52 | 0 | 42 | 60 | 0 | 328 |
| health-care | 325 | 290 | 14 | 0 | 21 | 6 | 1 | 297 |
| consumer-discretionary | 271 | 222 | 24 | 0 | 25 | 44 | 0 | 266 |
| software-comm-services | 257 | 135 | 59 | 1 | 62 | 13 | 3 | 151 |
| financials | 160 | 95 | 5 | 8 | 52 | 2 | 4 | 101 |
| energy | 155 | 118 | 25 | 0 | 12 | 6 | 0 | 124 |
| materials | 138 | 121 | 13 | 0 | 4 | 23 | 0 | 144 |
| real-estate | 125 | 117 | 5 | 2 | 1 | 3 | 6 | 126 |
| consumer-staples | 97 | 89 | 5 | 0 | 3 | 10 | 0 | 99 |
| tech-hardware | 94 | 63 | 28 | 0 | 3 | 35 | 0 | 98 |
| utilities | 76 | 68 | 3 | 0 | 5 | 8 | 0 | 76 |
| semiconductors | 66 | 52 | 13 | 0 | 1 | 10 | 0 | 62 |
| it-services | 42 | 19 | 13 | 0 | 10 | 39 | 0 | 58 |

Newly excluded: COF (balance-sheet-bank), STT (balance-sheet-bank), NTRS (balance-sheet-bank), PFG (insurer), CRBG (insurer), ALLY (balance-sheet-bank), VOYA (insurer), IHS (telecom), HTH (balance-sheet-bank), ZD (telecom), UNIT (telecom).
From outside, 14 of 1,084 linked listings on no board: ACT (insurer -> financials), HGTY (insurer -> financials), RITM (mortgage-reit -> real-estate), STWD (mortgage-reit -> real-estate), LION (no-sector -> software-comm-services), BXMT (mortgage-reit -> real-estate), ARR (mortgage-reit -> real-estate), HAPN (balance-sheet-bank -> financials), TRUP (insurer -> health-care), EFC (mortgage-reit -> real-estate), XZO (insurer -> software-comm-services), LADR (mortgage-reit -> real-estate), OIG (insurer -> financials), TV (telecom -> software-comm-services).
Of the other 1,070, 1,033 stay out and 37 are routed today already but left out by the export for another reason, mostly as a second share class.
Ungeklaert, codes with four or more listings: 7389 53, 6199 35, 7370 30, no code at the SEC 19, 4400 12, 3826 11, 4700 10, 8731 6, 3089 6, 4923 5, 1221 4, 4899 4, 7320 4, 3600 4. The 19 without a code are funds and lending companies such as ARCC, MAIN and PDI.

## Groups below 15 firms (US listings only)

| Group | Today | Official code | Of these with a board from s4-sec figures |
| --- | --- | --- | --- |
| tech-hardware / unprofitable | 19 | 10 | 8 |
| financials / unprofitable | 18 | 7 | 4 |
| software-comm-services / unprofitable | 32 | 15 | 10 |
| energy / unprofitable | 14 | 10 | 9 |
| utilities / unprofitable | 3 | 3 | 3 |

Two groups are below 15 today, four with the official code, five when the figures must be official too. The last column uses the s4-sec run at
a513b35 and today's track, so it is an estimate. That run lost CON: its snapshot is stored as `_CON.json` (Windows name rule).

## Which side fits: the 40 largest listings that change board

Read in the firm's own description (10-K item 1 unless named). Result: **today right 30, official right 4, undecidable 6.** The descriptions are
paraphrased, not quoted. The author of the map made the judgement, so an independent reader should repeat it. BN and VYLR have no annual report
under their new CIK yet. The 40 are the largest, so the shares do not carry over to the other 219.

| # | Ticker | bn USD | SIC | Today | Official | What the filing describes | Fits |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | PANW | 400 | 3577 | software-comm-services | tech-hardware | sells cybersecurity platforms ([10-K](https://www.sec.gov/Archives/edgar/data/1327567/000132756726000023/panw-20260731.htm)) | today |
| 2 | TMO | 264 | 3829 | health-care | tech-hardware | supplies life science, diagnostics and pharmaceutical customers ([10-K](https://www.sec.gov/Archives/edgar/data/97745/000009774526000018/tmo-20251231.htm)) | today |
| 3 | IBM | 261 | 3570 | it-services | tech-hardware | hybrid cloud, AI, software and consulting ([10-K](https://www.sec.gov/Archives/edgar/data/51143/000005114326000010/ibm-20251231.htm)) | today |
| 4 | LRCX | 246 | 3559 | semiconductors | industrials | makes wafer fabrication equipment for chip makers ([10-K](https://www.sec.gov/Archives/edgar/data/707549/000070754926000037/lrcx-20260628.htm)) | today |
| 5 | DIS | 221 | 7990 | software-comm-services | consumer-discretionary | entertainment group: film, television, streaming, sports, parks ([10-K](https://www.sec.gov/Archives/edgar/data/1744489/000174448926000066/dis-20261003.htm)) | today |
| 6 | KLAC | 199 | 3827 | semiconductors | tech-hardware | process control equipment for chip making ([10-K](https://www.sec.gov/Archives/edgar/data/319201/000031920126000027/klac-20260630.htm)) | today |
| 7 | QCOM | 181 | 3663 | semiconductors | tech-hardware | revenue mainly from integrated circuits ([10-K](https://www.sec.gov/Archives/edgar/data/804328/000080432826000128/qcom-20260927.htm)) | today |
| 8 | DHR | 164 | 3823 | health-care | tech-hardware | biotechnology, life sciences and diagnostics segments ([10-K](https://www.sec.gov/Archives/edgar/data/313616/000031361626000062/dhr-20251231.htm)) | today |
| 9 | FTNT | 139 | 3577 | software-comm-services | tech-hardware | cybersecurity; two thirds of revenue are services (4.58 of 6.80 billion, item 7) ([10-K](https://www.sec.gov/Archives/edgar/data/1262039/000126203926000007/ftnt-20251231.htm)) | today |
| 10 | ADP | 123 | 7374 | software-comm-services | it-services | payroll and human resources services run for clients ([10-K](https://www.sec.gov/Archives/edgar/data/8670/000000867026000030/adp-20260630.htm)) | official |
| 11 | ABNB | 110 | 7340 | consumer-discretionary | industrials | marketplace for stays and experiences ([10-K](https://www.sec.gov/Archives/edgar/data/1559720/000155972026000004/abnb-20251231.htm)) | today |
| 12 | GLW | 96 | 3357 | tech-hardware | industrials | glass, optical fiber and display glass ([10-K](https://www.sec.gov/Archives/edgar/data/24741/000002474126000124/glw-20251231.htm)) | today |
| 13 | MMM | 96 | 3841 | industrials | health-care | diversified; largest segment safety and industrial ([10-K](https://www.sec.gov/Archives/edgar/data/66740/000006674026000014/mmm-20251231.htm)) | today |
| 14 | HWM | 96 | 3350 | industrials | materials | jet engine components and airframe parts ([10-K](https://www.sec.gov/Archives/edgar/data/4281/000000428126000012/hwm-20251231.htm)) | today |
| 15 | BN | 92 | 6512 | financials | real-estate | global investment firm ([F-3ASR](https://www.sec.gov/Archives/edgar/data/2161815/000110465926135783/tm2630629d8_f3asr.htm)) | today |
| 16 | CTAS | 89 | 2320 | industrials | consumer-discretionary | uniform rental and facility services for businesses ([10-K](https://www.sec.gov/Archives/edgar/data/723254/000072325426000028/ctas-20260531.htm)) | today |
| 17 | ECL | 85 | 2840 | materials | consumer-staples | water treatment and hygiene for industrial and institutional customers ([10-K](https://www.sec.gov/Archives/edgar/data/31462/000110465926018357/ecl-20251231x10k.htm)) | today |
| 18 | SHW | 82 | 5200 | materials | consumer-discretionary | develops and makes paint and coatings, also sells them in own stores ([10-K](https://www.sec.gov/Archives/edgar/data/89800/000008980026000008/shw-20251231.htm)) | today |
| 19 | NGG | 80 | 4922 | utilities | energy | electricity transmission and distribution networks ([20-F](https://www.sec.gov/Archives/edgar/data/1004315/000100431526000006/nggtf-20260331.htm)) | today |
| 20 | VRT | 74 | 3679 | industrials | tech-hardware | power and cooling equipment for data centers ([10-K](https://www.sec.gov/Archives/edgar/data/1674101/000167410126000008/vrt-20251231.htm)) | today |
| 21 | KMB | 63 | 2670 | consumer-staples | materials | diapers, tissues and care products under consumer brands ([10-K](https://www.sec.gov/Archives/edgar/data/55785/000162828026007567/kmb-20251231.htm)) | today |
| 22 | LNG | 63 | 4924 | energy | utilities | liquefied natural gas plants and pipelines ([10-K](https://www.sec.gov/Archives/edgar/data/3570/000000357026000005/lng-20251231.htm)) | today |
| 23 | FAST | 60 | 5200 | industrials | consumer-discretionary | industrial and construction supplies, mostly to businesses ([10-K](https://www.sec.gov/Archives/edgar/data/815556/000081555626000009/fast-20251231.htm)) | today |
| 24 | AME | 55 | 3823 | industrials | tech-hardware | electronic instruments and electromechanical devices ([10-K](https://www.sec.gov/Archives/edgar/data/1037868/000103786826000016/ame-20251231.htm)) | undecidable |
| 25 | PCAR | 55 | 3711 | industrials | consumer-discretionary | commercial trucks ([10-K](https://www.sec.gov/Archives/edgar/data/75362/000119312526057025/pcar-20251231.htm)) | today |
| 26 | GRMN | 53 | 3812 | tech-hardware | industrials | GPS devices and wearables for consumers, aviation and marine ([10-K](https://www.sec.gov/Archives/edgar/data/1121788/000119312526056028/grmn-20251227.htm)) | today |
| 27 | ZS | 47 | 7371 | software-comm-services | it-services | cloud security platform ([10-K](https://www.sec.gov/Archives/edgar/data/1713683/000171368326000157/zs-20260731.htm)) | today |
| 28 | ROP | 45 | 3823 | software-comm-services | tech-hardware | vertical software and technology products ([10-K](https://www.sec.gov/Archives/edgar/data/882835/000088283526000009/rop-20251231.htm)) | today |
| 29 | LYV | 45 | 7900 | software-comm-services | consumer-discretionary | concerts, venues and ticketing ([10-K](https://www.sec.gov/Archives/edgar/data/1335258/000133525826000009/lyv-20251231.htm)) | undecidable |
| 30 | VYLR | 45 | 0100 | financials | consumer-staples | seed business spun off from Corteva; today filed under shell companies ([10-Q](https://www.sec.gov/Archives/edgar/data/2128626/000212862626000012/vylr-20260930.htm)) | official |
| 31 | VEEV | 44 | 7372 | health-care | software-comm-services | cloud software for the life sciences industry ([10-K](https://www.sec.gov/Archives/edgar/data/1393052/000139305226000014/veev-20260131.htm)) | official |
| 32 | ROK | 44 | 3829 | industrials | tech-hardware | industrial automation ([10-K](https://www.sec.gov/Archives/edgar/data/1024478/000102447826000048/rok-20260930.htm)) | today |
| 33 | TRI | 43 | 2741 | industrials | software-comm-services | content and technology for legal and tax professionals, news ([40-F, exhibit 99.1](https://www.sec.gov/Archives/edgar/data/1075124/000119312526094222/tri-ex99_1.htm)) | official |
| 34 | TKO | 40 | 7900 | software-comm-services | consumer-discretionary | sports and entertainment events and rights ([10-K](https://www.sec.gov/Archives/edgar/data/1973266/000119312526071651/tko-20251231.htm)) | undecidable |
| 35 | HLN | 40 | 2844 | health-care | consumer-staples | consumer health: oral care, vitamins, pain relief ([20-F](https://www.sec.gov/Archives/edgar/data/1900304/000110465926027443/hln-20251231x20f.htm)) | undecidable |
| 36 | PAYX | 39 | 8700 | software-comm-services | industrials | payroll technology and advisory services ([10-K](https://www.sec.gov/Archives/edgar/data/723531/000119312526307785/payx-20260531.htm)) | undecidable |
| 37 | WDAY | 39 | 7374 | software-comm-services | it-services | cloud platform for people and money management ([10-K](https://www.sec.gov/Archives/edgar/data/1327811/000132781126000014/wday-20260131.htm)) | today |
| 38 | NTAP | 39 | 3572 | software-comm-services | tech-hardware | storage systems and data management software ([10-K](https://www.sec.gov/Archives/edgar/data/1002047/000119312526259683/ntap-20260424.htm)) | undecidable |
| 39 | TER | 38 | 3825 | semiconductors | tech-hardware | automated test equipment, first of all for semiconductors ([10-K](https://www.sec.gov/Archives/edgar/data/97210/000119312526059002/ter-20251231.htm)) | today |
| 40 | TDY | 31 | 3812 | tech-hardware | industrials | imaging sensors and instruments are 76 % of sales ([10-K](https://www.sec.gov/Archives/edgar/data/1094285/000109428526000017/tdy-20251228.htm)) | today |

### Second reading by someone who did not build the map (22.12.)

One reader got the 40 firms with the two boards in hidden random order and read each firm's own report. **Today's board 30, official board 7, neither 3.**
The author above and this reader differ on 8 firms:

| Ticker | Author | Second reader (certainty) |
|---|---|---|
| IBM | today | neither: software-comm-services (65 %) |
| VYLR | official | neither: materials (50 %) |
| PAYX | undecidable | neither: it-services (60 %) |
| AME | undecidable | official: tech-hardware (62 %) |
| LYV | undecidable | official: consumer-discretionary (55 %) |
| HLN | undecidable | official: consumer-staples (52 %) |
| NTAP | undecidable | official: tech-hardware (82 %) |
| TKO | undecidable | today: software-comm-services (75 %) |

By the proposed rule (two readers, a difference leaves the firm unclear) these 8 would stay unclear until a third reading. BN was read from its
predecessor's 40-F; there private equity is the largest part of consolidated revenue, so financials (75 %) is not certain. The reader read the
business overview and the revenue split, not whole reports.

## Where the code is wrong for whole groups

- Software and cloud security: 7371, 7373 and 7374 name services, 3576 and 3577 name devices, but many firms there sell software. 28 firms move
  from the software board to IT services, 9 to hardware (3576, 3577 and other device codes).
- Chip equipment has no code of its own: of the 6 firms in 3559, 4 stand on the semiconductor board today; others sit in 3825 and 3827.
- 7389, 6199 and 7370 hold 118 of the 241 unclear listings, among them GOOGL, META, V, MA, AXP, ACN and UBER.
- Liquefied gas and pipelines: 6 of 12 firms in 4924 (gas distribution) are energy firms today.
- 6798 does not separate mortgage trusts: with 6500, 6 would enter the real estate board. Probe on filed balance sheets: buildings are at most 16 % of
  assets for those 6, and at least 50 % for 94 of the 108 others; 14 of the 108 stay open. A second official marker is therefore possible.
- Single firms carry a code far from their business: SPCX 7370, MMM 3841, GLW 3357. Why was not looked into.

## Open rule question (goes to the cross review, a method question)

The code alone puts too many large firms on the wrong board or on none: Alphabet, Meta and Visa would leave the boards, and among the 40
largest movers today's board fits the filing 30 times, the official one 4 times.

- A: code only. No reading, but many misplaced firms and 241 missing ones.
- B: code where its title is specific; where the title is generic ("NEC", "etc.", group headings) or no code exists, the business
  description in the firm's own annual report decides, with place and link. Proposal. Which firms are read follows from the code title,
  never from the difference to today's vendor board: a vendor value that picks the firms to be corrected would be a vendor source again.
  Each description is read twice, by readers who do not see today's board; if they differ, the firm stays unclear and off the boards.
- C: like B, but unclear firms stay off the boards until they are read.

Counterargument to B: reading is a judgement and can err, and wrong but specific codes stay unnoticed. It was not checked whether the 1,657
unchanged listings are right on both sides.

## Sample against EDGAR

Seed 20261222, the 20 smallest sha256("20261222:" + ticker): RMBS NN CAI FSM MORN GRBK NXDR CRSP MAIN ASR SAIL ISRG WBI FE IAM MT MYRG CLDX CDNS IESC.
The code printed on the index page of a recent filing equals the stored one in 20 of 20 (MAIN: none on the page, none stored; FE: a joint filing with
three registrants, all 4911).

## Not covered

- Foreign suffixes, and the quality and small-cap boards, which use the same router.
- Other readers of sector and industry (`lib/sub-profile.js` and several exports) were found but not tested.
- No scores or ranks were computed.

## All moves between boards

| From -> to | Listings | bn USD | Tickers, largest first |
| --- | --- | --- | --- |
| software-comm-services -> it-services | 28 | 390 | ADP ZS WDAY VRSN IOT RDDT TOST QNT GDDY RNG LFTO OTEX DOX PEGA JOYY LIF AGYS CARG NTCT ATHM INFQ PAGS FIVN EVTC STNE WRD OSPN UPWK |
| industrials -> consumer-discretionary | 15 | 296 | CTAS FAST PCAR CPRT ARMK AOS OSK FSS BLDR GHC ECG GEO UNF TH CODI |
| software-comm-services -> consumer-discretionary | 15 | 367 | DIS LYV TKO WMG LLYVA MSGK SPHR BATRA MANU MSGE MSGR GCT STUB GENI YELP |
| industrials -> tech-hardware | 12 | 252 | VRT AME ROK VLTO HUBB AEIS MRCY MIR PL NSSC EVLV TRNS |
| consumer-discretionary -> industrials | 11 | 154 | ABNB ROL FTDR ALH BC HNI HSAI TRS XPEL MLKN PLOW |
| tech-hardware -> industrials | 11 | 224 | GLW GRMN TDY ZBRA LFUS NOVT BDC AGLT OUST CRCT RUN |
| industrials -> materials | 11 | 186 | HWM ATI CRS MLI CMC HXL FBIN TREX LPX CSW WOR |
| energy -> industrials | 11 | 38 | FRO CMBT STNG DHT TRMD EFXT LPG TEN TK NVGS VTOL |
| tech-hardware -> semiconductors | 9 | 50 | FSLR NXT VIAV AAOI OSIS ENPH NLST SEDG SHLS |
| semiconductors -> tech-hardware | 9 | 453 | KLAC QCOM TER NVMI ONTO PI CAMT COHU AEHR |
| software-comm-services -> tech-hardware | 9 | 658 | PANW FTNT ROP NTAP FFIV ATEN PLUS XNDU MITK |
| energy -> materials | 8 | 69 | TS CCJ UEC DNN LEU UUUU FTK UROY |
| materials -> industrials | 6 | 41 | RS SSD MTRN ASH HWKN BCC |
| energy -> utilities | 6 | 137 | LNG CQP VG NFG UGP EE |
| software-comm-services -> industrials | 6 | 49 | PAYX NATL UPBD NN DBD PAR |
| real-estate -> consumer-discretionary | 5 | 10 | PK SHO XHR CCS HBNB |
| it-services -> industrials | 5 | 28 | GIB G EFOR CHRN VYX |
| semiconductors -> industrials | 4 | 255 | LRCX ACLS ACMR VECO |
| health-care -> industrials | 4 | 7 | NEO AZTA ASTH AMN |
| industrials -> health-care | 4 | 105 | MMM MSA CDRE CYRX |
| consumer-discretionary -> software-comm-services | 4 | 14 | GLBE MBLY MH COUR |
| tech-hardware -> it-services | 4 | 27 | IONQ RGTI QBTS PSQL |
| it-services -> software-comm-services | 3 | 3 | GDYN NABL BBAI |
| materials -> energy | 3 | 12 | SSL CLMT KWR |
| materials -> consumer-staples | 3 | 91 | ECL CTVA SCL |
| health-care -> tech-hardware | 3 | 429 | TMO DHR OMCL |
| health-care -> it-services | 3 | 21 | HNGE WAY DOCS |
| consumer-discretionary -> consumer-staples | 3 | 25 | DPZ FIVE MNSO |
| financials -> consumer-discretionary | 3 | 10 | FCFS EZPW GOLD |
| industrials -> it-services | 3 | 32 | VRSK FA HAWK |
| consumer-discretionary -> materials | 2 | 29 | IP AVY |
| health-care -> software-comm-services | 2 | 46 | VEEV CERT |
| consumer-staples -> consumer-discretionary | 2 | 2 | ENHA HELE |
| health-care -> consumer-staples | 2 | 41 | HLN GTBIF |
| it-services -> tech-hardware | 2 | 268 | IBM INGM |
| tech-hardware -> software-comm-services | 2 | 4 | IQMX QUBT |
| industrials -> software-comm-services | 2 | 44 | TRI LIME |
| industrials -> utilities | 2 | 7 | PAM OTTR |
| consumer-discretionary -> it-services | 1 | 7 | AUR |
| financials -> real-estate | 1 | 92 | BN |
| software-comm-services -> financials | 1 | 2 | BULL |
| it-services -> consumer-discretionary | 1 | 23 | CDW |
| industrials -> real-estate | 1 | 3 | CXW |
| industrials -> energy | 1 | 2 | DNOW |
| consumer-discretionary -> health-care | 1 | 1 | EYE |
| consumer-staples -> health-care | 1 | 2 | HLF |
| consumer-staples -> materials | 1 | 63 | KMB |
| it-services -> financials | 1 | 9 | MAAS |
| utilities -> industrials | 1 | 6 | MWH |
| utilities -> energy | 1 | 80 | NGG |
| tech-hardware -> consumer-discretionary | 1 | 5 | NSIT |
| it-services -> semiconductors | 1 | 3 | PENG |
| tech-hardware -> materials | 1 | 2 | ROG |
| industrials -> consumer-staples | 1 | 3 | SEB |
| materials -> consumer-discretionary | 1 | 82 | SHW |
| consumer-staples -> industrials | 1 | 2 | SPB |
| utilities -> consumer-discretionary | 1 | 1 | SPH |
| consumer-discretionary -> real-estate | 1 | 4 | VAC |
| consumer-discretionary -> energy | 1 | 5 | VVV |
| financials -> consumer-staples | 1 | 45 | VYLR |

## Which codes decide alone (`configs/sic-code-release.json`, 22.12.)

337 codes of the board listings, each `alone` (with a board) or `read`, with a reason and the page of the 1987 SIC Manual
(US Department of Labor, osha.gov). `lib/sic-release.js` checks the file; a code it does not name and a firm without a code are read.

| Side | Listings | Firms | Codes |
| --- | --- | --- | --- |
| Code decides alone | 859 | 859 | 149 |
| Firm is read | 1309 | 1309 | 188, and 19 firms without a code |

Definition read before deciding: of the 149 released codes 102 on the industry page and 47 on the major group page (group codes,
single-subject groups and health services). Of the 188 codes to be read 21 on the industry page, 68 on the major group page and
**99 not at all**: they were set to `read` on their title or a known counterexample, which can cost reading work and cannot
release a wrong board. Their reasons name the part elsewhere from general knowledge.

Limits: the judgement is one AI's and was not reviewed. The osha.gov pages were read through fetch tools, many of them as a
short summary of the page. A released code can still be wrong for a single firm (a registrant's code may be far from its
business); only reading or a second official marker would find that. Counterexamples were taken from the reading of filings
above; the list of moves against today's boards was not used.

**Release 2026-12-22.2, same day.** Two codes went from `alone` to `read` after their firms' annual reports had been opened: 5912 (CVS Health: pharmacy and consumer
segment 29 percent of the segment revenue before eliminations, the rest health insurance and drug benefit services) and 3578 (PAR Technology: 64 percent software subscriptions, 23 percent hardware).
Now 147 codes with 853 firms decide alone, 190 codes and 19 firms without a code, together 1,315 firms, are read, each with a pack. The tables above and below are
the state of release 2026-12-22.1.

## Evidence packs for the firms that are read (22.12.)

`scripts/sic-reading-packs.js` (SEC only, 3 requests per second) with `lib/sec-business-pack.js` wrote one pack per firm on the read side:
name, code and title, form, period, document, opening of the description, segment part, revenue by segment and by product from the filing's
XBRL instance. No vendor word and no board of today. The packs are kept outside the repository.

1,309 packs for 1,309 firms, none failed, none above 5,000 characters. The 859 firms whose code decides have no pack.

| Part | There | Not there |
| --- | --- | --- |
| Description | 1242 | 67: no annual report before 19.12. 44, item too short 13, heading not found 9, no 40-F information form 1 |
| Segment part | 444, and 210 named in the opening only | 655: none found 588, no filing or no description 67 |
| Revenue by segment | 716 add up, 126 are flagged as not adding up | 467: no one-dimension fact 381, no filing 44, no annual revenue fact 33, other 9 |
| Revenue by product | 527 add up, 243 are flagged | 539: no one-dimension fact 455, no filing 44, no annual revenue fact 33, other 7 |

At least one split that adds up: 925 firms; neither segment nor product rows: 224. Two departures from a plain reading of the task:
a fact tagged with segment plus "operating segments" counts as a one-dimension fact (marked `operatingSegmentsQualifier`), and a row that
equals the sum of other rows is taken out only if the split then adds up exactly (`subtotalLeftOut`, 90 firms).

Pilot: 20 firms (seed `20261222-packs`), 8 filings opened (Aptiv, Accelerant, Acuity, Ascendis, Chesapeake Utilities, Equinix, Sea, Viatris).
Compared segment and product values matched the printed ones, apart from rows the pack already flags or leaves out. Fixed afterwards: a 20-F
whose business overview is headed "B. Overview" had started at the company history, and a list of competitors had been taken as the segment
part. The 40-F firms were not compared with their documents.

Seen and not followed: openings that begin with corporate history or definitions say little about the business; some 40-F and a few other
openings start in a list or in strategy text; some filers put product revenue on other axes, which the pack reports as missing; segment rows
can hold reconciliation lines with negative values (20 firms have a negative row).
