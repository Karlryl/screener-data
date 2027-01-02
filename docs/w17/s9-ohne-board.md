# W17 s9: US listings without a board

Status 2026-12-26: draft for the review by the other AI, on top of `docs/w17/s4i-schulden-ungeteilt.md`. Nothing of it is live. Until now the official chain started with the listings the vendor had put on a board. A US firm the vendor files under a wrong industry, or without one, never reached the gate. This step makes the start list official and answers for every other US listing by name.

## The rule

1. **Start list** (`lib/us-start-list.js`, `scripts/us-start-list.js`): every listing with country United States and no exchange suffix. It starts unless official evidence names a reason against it. The vendor's reason is never read.
2. **Named reasons, all from SEC filings:** no SEC number, no longer in SEC's ticker list, second listing of a firm on a board, no common stock, fund (fund forms under a number 811- or 814-), no annual report yet, and bank, insurer or telecom where the title of the industry code alone says so.
3. **One firm, one listing.** A second share class stays out when the firm stands on a board with another class. Which class is kept is the rule in `src/scoring/score.js` and is not changed here.
4. **A started firm gets no privilege.** It passes the same six points of `docs/w17/official-admission.md`, and a board only by a released code or by two agreeing readings of its annual report (`docs/w17/board-criteria.md`, #242).

## Result, data day 2026-12-19

465 US listings stood on no board (471 on 2026-12-23). The full list with reason and evidence is `s9-ohne-board.csv`.

| | Listings |
| --- | --- |
| **pass all six points and get a board** | **5** |
| bank, insurer or telecom by the title of the industry code (141, 50, 8) | 199 |
| fund or business development company | 72 |
| no revenue in the official figures (41 in the facts, 6 on the read statements) | 47 |
| second listing of a firm on a board | 36 |
| delisted and deregistered, Form 25 and Form 15 | 25 |
| excluded by two readings of the annual report (mortgage trust 10, insurer 6, telecom 5, bank 1) | 22 |
| no annual report at the SEC yet, mostly new issues | 20 |
| not registered under this ticker at the SEC, mostly small banks | 12 |
| annual report read twice, no board certain (EchoStar, Rithm, Katapult, Trump Media, Exzeo, Porch, Light & Wonder) | 7 |
| old ticker of a renamed firm | 6 |
| registrant changed, history not cleared | 5 |
| official market value not proven | 3 |
| preferred share | 3 |
| figures withdrawn by the issuer (Hub Group), fund on Form 40-F, no longer in SEC's list | 3 |

| Comes in | Board | Official market value | Remark |
| --- | --- | --- | --- |
| Fiserv (FISV) | financials | 26.1 billion | its German line FIV.DE stands on it-services today, see limits |
| Corcept (CORT) | health-care | 8.7 billion | |
| NIQ Global Intelligence (NIQ) | software-comm-services | 4.8 billion | readers 75, 76 and 80 % sure |
| StepStone (STEP) | financials | at least 3.3 billion | the router's own figure check calls it a vehicle; scoring may still refuse it |
| Aterian (ATER) | consumer-discretionary | 0.81 billion | revenue of the quarter 31,000 dollars, floor 0.8 billion |

The covers and the share issues after the count day were read for these firms as for all others (`sec-cover-text-fetch.js`, `sec-new-shares-report.js`).

**Ranks:** the comparison of both runs on the same data day is still to come.

## Readings

50 annual reports were read twice; 49 are in `configs/annual-report-readings-s9.json` (Sprott's package had no text). The file has the format and the checks of `configs/annual-report-readings.json` and is kept apart so that it does not collide with #242. The stricter sums of #242 change one of them: Lionsgate has a board here and none there; it stays out in both cases. A third reader checked 73 firms blind, without code, vendor word or result: these 50 and 23 firms drawn from those excluded by code (seed `20261226-ohne-board`).

- No board that was given is contradicted.
- **Bank of New York Mellon**: code 6022 says bank, the third reader says financials (78 %), because fees are more than half of revenue. It stays out; a board would need two readings.
- **US Bancorp**: the reader could not decide, its package lacks the income statement.
- **Trupanion** and **Exzeo** show that a released code can be wrong. Code 6324 stands for health plans, but Trupanion insures pets; all three readers say insurer. Code 7372 stands for software, but all three readers call Exzeo an IT service, none surely. The readings keep both out. Whether the two codes may still decide alone belongs into the review of #230.

## Limits and open questions

- **Banks, insurers, telecoms and mortgage trusts stay out by the existing method**, not for lack of figures. To put them on a board would be another method.
- **Second listings:** the name rule of `score.js` finds nothing in official records, because their name, exchange and country are empty. Here the start list prevents double firms. The kept class still follows the vendor's market value (26 of 36 cases); for 13 admitted firms a rule by exchange and number of shares would pick another class (HEI-A, BF-B, UHAL-B and others). Proposal only.
- **Fiserv would stand on two boards** once official and vendor records are ranked together: FISV on financials and FIV.DE, the German line with vendor figures, on it-services. The name rule cannot join them, because the official record has no name. This has to be solved in the switch (#276) before FISV may go live. 426 admitted firms have foreign lines that only the name rule keeps off.
- **Light & Wonder** is on a board with its Australian listing only. Its US line is over the counter, its readings do not agree, and it stays out.
- **State Street** (6022) was read as financials by both readers in #242, so the code title bank is not always right. The rule here follows the code; BNY is the one drawn firm that may be affected.
- **Registrants with a changed history** stay out until someone has read the filing that names the accounting acquirer (`configs/sec-registrant-cleared.json`): Hornbeck (formerly Helix), Lionsgate, Pursuit, Treeline (formerly Standard BioTools), Tron. Treeline also fails on size. The same point holds back 41 listings that are on a board today.
- **Small remains of a sold business:** Aterian passes the gate with a quarterly revenue of 31,000 dollars. The figure is as filed.
