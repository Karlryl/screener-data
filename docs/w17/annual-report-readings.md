# W17 5c: which board, read from the annual report by two readers (shadow)

22.12.2026. **Read by two Claude models, not by a person.** Nothing in scoring, export or the admission gate reads this file yet.

## What exists

| File | Task |
| --- | --- |
| `configs/annual-report-readings.json` | per firm (CIK): link to the filing, and from each reader the revenue rows with their board, a literal quote, a reason, a certainty |
| `lib/annual-report-readings.js` | adds the rows up by the written rule and compares the two readings; refuses a broken file |
| `docs/w17/board-criteria.md` | the criteria: 13 boards, six exclusions |
| `docs/w17/reading/rules-1.md`, `rules-2.md` | the two wordings as the readers got them; same criteria, different text, order and way of working |

The file holds answers, not results: the board is computed on every read, so a wrong sum cannot be stored.

## Who was read

Firms of the admission gate (data day 2026-12-19) that miss only the board, because their SEC industry code does not decide alone or is missing:
963. 16 of them have no readable excerpt (no annual report yet, or neither description nor revenue split found) and are not in the file.

## How

- **Material:** the evidence packs of `scripts/sic-reading-packs.js`, from the firm's newest annual report: the start of its description, the segment
  part, both revenue splits, without industry code, vendor word or board of today. One slip: a remark in the hard cases of `rules-1.md` says that today's
  vendor word puts packaging with consumer goods. The first reader saw it for all firms, the second for 140.
- **First reader** (Sonnet, `rules-1.md`): all firms.
- **Second reader** (Opus): 140 randomly drawn firms with `rules-1.md`, the others with `rules-2.md`, in another order. Saw no first answer.
- **Result:** a board only if both readings give the same one. A reading gives none if the reader leaves it open or is below 60 % sure, if the rows contradict the
  reader, if the lead is below 10 points of revenue, or if unplaced revenue could change the winner. Rows of more than the whole revenue overlap; the excess is taken
  off the lead. A second split of the same revenue ("Product" and "Service") is not unplaced: where the placed rows are the whole revenue (98 to 102 %) and
  the rows left out are at least the whole once more. An exclusion needs both too; if only one reader sees it, the firm has
  no board either. An entry under `objections` takes a board away (Casey's: no split, and nearly all stores sell fuel); it can never give one. No third reader so far; criteria rule 7 (a third reader decides) is still open for these firms.
- Every quote was compared by script with the excerpt the reader had. That proves the quote, not the board.

## Numbers (22.12.2026)

| 947 firms read twice | |
| --- | ---: |
| same board from both | 812 |
| same exclusion from both (12 investment vehicles, 5 lenders, 2 banks, 1 insurer, 1 telecom) | 21 |
| open: at least one reader left it open, was unsure, or the rows did not carry the answer | 103 |
| open: both decided, differently | 8 |
| open: objection (Casey's, Mettler-Toledo, Ulta) | 3 |

23.12.2026: 805 before the rule on second splits. It gave AMZN, CSCO, VYX, AMR, EYE, XPEL and ADEA the board both readers had named; no other firm changed.

Where both decided (844 firms) they agree in 836, 99.1 %. Of the 140 firms both read with the same wording 124 were decided by both, 122 of them with one
board or exclusion. The 8 that differ: MLI, BMNR, UGI, SXT, HAYW, STUB, SPH, SBET. For about 150 of the boards both readers used the description alone, so no
revenue sum stands behind them.

**Against today's board** (vendor word, looked at only after both readings): 732 stay, 80 move, 21 leave the boards, 2 more would have moved and are open since 23.12. (`reading/top-40.md`). Each of the 103 with its reason
in German: `docs/w17/boardwechsel-lesung.md`. None of these differences was examined further.

**Trial run of the admission gate** (#238 as it stands, input from `forAdmissionGate()`, same data day, output not stored here): 604 of 2,171 listings admitted
without the readings, 1,411 with them (counted before the two objections of 23.12.). Of the firms that miss only the board 119 stay open, 21 are excluded, 16 were not readable.

**Worth a second look before the switch** (named by a blind review, not shown to be wrong): StoneX (96.6 % of revenue is physical commodities), Energizer (the
criteria do not name batteries), Opendoor (buys and resells homes), Cryoport (lead of 11 points), Chewy (no split), and the six firms without a readable
description: GE, Weyerhaeuser, Cardinal Health, PulteGroup, Illumina, Herc (Herc is open).

## Second excerpt for the firms the first one left open (23.12.2026, written, not run over all firms yet)

91 listings miss only the board because the excerpt did not carry the deciding fact (87 of them beside American Express, Intel, McDonald's and Walmart).
`scripts/sic-reading-packs.js --detail --only <CIK,...> --out <new dir>` gives a second reading three more parts, straight from the report:

| Part | Example of what was missing |
| --- | --- |
| `detail.income`: revenue rows of the printed income statement, up to the first cost, with the heading of their group | American Express 2025: discount revenue 37,401, interest income 25,598 of 72,229 (USD million) |
| `detail.sales`: tables that split sales by goods and carry no segment or product axis | Walmart U.S. fiscal 2026: grocery 285,482 of 482,975 |
| `detail.nature`: the note on the nature of the business, or an overview, outside item 1 | McDonald's and Intel print only page references under item 1 |

A part that is not found says so. Amounts are the first two columns as the filer prints them. Without `--detail` a pack is unchanged, so the readings above
stay reproducible. Looked at by hand for eight reports (AXP, WMT, INTC, MCD, MS, MU, CRWD, APH); none of the 91 firms was read again yet. How many of them a second reading
decides is open: where two halves of a firm belong to two boards, a better excerpt does not help.

## What this does not show

- Both readers are Claude models with the same excerpt. An error they share, or one that the excerpt causes, is not visible in their agreement.
- Certainty is the reader's own estimate, not a measured rate.
- The readings hold for the filing they name. A new annual report needs a new reading; the admission gate checks that.
