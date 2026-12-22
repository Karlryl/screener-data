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
  part, both revenue splits. No vendor word, no industry code, no board of today.
- **First reader** (Sonnet, `rules-1.md`): all firms.
- **Second reader** (Opus): 140 randomly drawn firms with `rules-1.md`, the others with `rules-2.md`, in another order. Saw no first answer.
- **Result:** a board only if both readings give the same one. A reading gives none if the reader leaves it open or is below 60 % sure, if the rows contradict the
  reader, if the lead is below 10 points, or if unplaced revenue could change the winner. An exclusion needs both too; if only one reader sees it, the firm has
  no board either. No third reader so far; criteria rule 7 (a third reader decides) is still open for these firms.
- Every quote was compared by script with the excerpt the reader had. That proves the quote, not the board.

## Numbers (22.12.2026)

| 947 firms read twice | |
| --- | ---: |
| same board from both | 811 |
| same exclusion from both (12 investment vehicles, 5 lenders, 2 banks, 2 insurers, 1 telecom) | 22 |
| open: at least one reader left it open, was unsure, or the rows did not carry the answer | 106 |
| open: both decided, differently | 8 |

Where both decided (841 firms) they agree in 833, 99.0 %. Of the 140 firms both read with the same wording: 124 decided by both, 122 of them with one
board or exclusion. The 8 that differ: MLI, BMNR, UGI, SXT, HAYW, STUB, SPH, SBET.

**Against today's board** (vendor word, looked at only after both readings): 729 stay, 82 move, 22 leave the boards. Each of the 104 with its reason
in German: `docs/w17/boardwechsel-lesung.md`. None of these differences was examined further.

**Trial run of the admission gate** (#238 as it stands, same data day, output not stored here): 604 of 2,171 listings admitted without the readings, 1,415 with
them. 114 firms that miss only the board stay open, 22 are excluded, 16 were not readable.

## What this does not show

- Both readers are Claude models with the same excerpt. An error they share, or one that the excerpt causes, is not visible in their agreement.
- Certainty is the reader's own estimate, not a measured rate.
- The readings hold for the filing they name. A new annual report needs a new reading; the admission gate checks that.
