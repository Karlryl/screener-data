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
  reader, if the lead is below 10 points of revenue, or if unplaced revenue is as large as the lead, so that a tie is possible. Rows of more than the whole revenue
  overlap; the excess is taken off the lead. A second split of the same revenue ("Product" and "Service") is not unplaced, but only for a firm under `secondSplits`,
  where somebody checked the amounts of the filing; sums that happen to fit prove nothing. The entry carries a mark of the filing and its rows (`rowsMark`), and the file is
  refused as soon as either changes. The exclusions count together, so unplaced revenue must not be able to carry all of them past the board either. For a bank or lender net interest has to lead all other income together by
  10 points. An exclusion needs both too; if only one reader sees it, the firm has
  no board either. An entry under `objections` takes a board away (Casey's: no split, and nearly all stores sell fuel); it can never give one. No third reader has decided anything so far (objections come from third readers, but only take away); criteria rule 7 (a third reader decides) is still open for these firms.
- Every quote was compared by script with the excerpt the reader had. That proves the quote, not the board.

## Numbers (readings of 22., 25. and 28.12.2026, rules of 24.12.2026)

| 1,005 firms read twice | |
| --- | ---: |
| same board from both | 880 |
| same exclusion from both (12 investment vehicles, 5 lenders, 3 banks, 2 insurers, 1 telecom) | 23 |
| open: at least one reader left it open, was unsure, or the rows did not carry the answer | 89 |
| open: both decided, differently | 8 |
| open: objection (Casey's, Mettler-Toledo, Ulta, NetScout, Rockwell) | 5 |

**Read again on 25.12.2026:** 126 firms with the second excerpt (below), again by two readers who did not see each other. 94 of them replaced an entry, 32 are new. 21 firms
that were open now have a board, none lost one; 29 of the 32 new ones have a board. Casey's was among them: neither reader gives it a board any more, its objection stays.
None of the nine second splits belongs to a firm that was read again. Sandisk stays open: the second of its two readers leaves it open, and a third, whose answer has no
rows, named another board than the first.

**Read on 28.12.2026:** 29 firms with the second excerpt and the rules of 25.12.; how the answers count was written down before any existed. 26 are new here: 20 boards, one
bank (Capital One) and five without a board (BlackRock, Interactive Brokers, Royalty Pharma, IonQ, Liberty Live), which stand here so that nobody reads them a third time.
Target, Dollar Tree and Principal Financial had an entry already; it was not replaced. The new pair leaves the first two open as before. For Principal Financial both name an
insurer, as the first pair did, but the rows do not carry it by the rule of this file, so it stays open with that question.

**Not in this file:** SiTime (CIK 0001451809). Two readers gave it a board on 26.12., but only the result was kept, not the rows, the certainty and the reason this file needs.

The file is put together from three states that stood side by side until 27.12. `tests/annual-report-readings-guard.test.js` names every second split and every
objection, so that none of them disappears again unseen.

Second splits: nine firms have an entry (AMZN, CSCO, VYX, AMR, EYE, XPEL, ADEA, Allegro, Genpact), each checked with the amounts of its filing; without it they are open. 24.12.2026: NetScout and
Rockwell lost their board, because both readers had answered beyond their excerpt (found by a blind review of 30 firms, 28 of which agreed).

On 23.12. both had decided 844 firms and agreed in 836, 99.1 %. Of the 140 firms both read with the same wording 124 were decided by both, 122 of them with one
board or exclusion. The 8 that differ: MLI, BMNR, UGI, SXT, HAYW, STUB, SPH, SBET. For about 150 of the boards both readers used the description alone, so no
revenue sum stands behind them.

**For the admission gate** an open firm is handed over, not left out: with two readings that name no board, or, where the two decided differently, with both boards, which the gate takes as disagreement. Left out it would look unread, and an industry code that decides alone would give it a board.
An exclusion that a reader named and that did not become the result is an open question there and no finding (Schwab, Principal Financial, Hercules Capital, BitMine, Sharplink). PennyMac and HA Sustainable
were such firms too; since 25.12. both of their readers leave them open without naming an exclusion.

**Against today's board** (947 firms of 22.12., not counted again; vendor word, looked at only after both readings): 732 stay, 80 move, 21 leave the boards, 2 more would have moved and are open since 23.12. (`reading/top-40.md`). Each of the 103 with its reason
in German: `docs/w17/boardwechsel-lesung.md`. None of these differences was examined further.

**Trial run of the admission gate** (#238 as it stands, input from `forAdmissionGate()`, same data day, output not stored here): 604 of 2,171 listings admitted
without the readings, 1,411 with them (counted before the objections of 23. and 24.12.). Of the firms that miss only the board 119 stay open, 21 are excluded, 16 were not readable.

**Worth a second look before the switch** (named by a blind review, not shown to be wrong): StoneX (96.6 % of revenue is physical commodities), Energizer (the
criteria do not name batteries), Opendoor (buys and resells homes), Cryoport (lead of 11 points), Chewy (no split), and the six firms without a readable
description: GE, Weyerhaeuser, Cardinal Health, PulteGroup, Illumina, Herc (Herc is open).

## Second excerpt for the firms the first one left open (23.12.2026; 126 firms read with it on 25.12.)

91 listings miss only the board because the excerpt did not carry the deciding fact (87 of them beside American Express, Intel, McDonald's and Walmart).
`scripts/sic-reading-packs.js --detail --only <CIK,...> --out <new dir>` gives a second reading three more parts, straight from the report:

| Part | Example of what was missing |
| --- | --- |
| `detail.income`: revenue rows of the printed income statement, up to the first cost, with the heading of their group | American Express 2025: discount revenue 37,401, interest income 25,598 of 72,229 (USD million) |
| `detail.sales`: tables that split sales by goods and carry no segment or product axis | Walmart U.S. fiscal 2026: grocery 285,482 of 482,975 |
| `detail.nature`: the note on the nature of the business, or an overview, outside item 1 | McDonald's and Intel print only page references under item 1 |

A part that is not found says so. Tables are given as the filer prints them, row by row with every column, the years, units and group headings; the script reads
no amount out of them. `detail.marks` explains every sign it adds: an empty cell, a cell that reaches over several columns or down from the row above, a raised note mark
(`100 [note 1]`, not 1001), a small number that is raised but alone in its cell (`12 [raised]`: an amount or a note), two digits from two pieces of the page (`100¦1`: nothing
says whether the second is a note), a table that ended before its first row of amounts (`[next table]`), and rows left out. A mark counts as raised only if no other rule of the page's style sheet contradicts it. "$" and brackets that stand in
cells of their own are put to their amount. Amounts, and years in columns, never come from two tables; `end` says where they stop: at the first cost, at the end of the table, or before rows that
are left out. The digits of each copied table are compared with those of the page; if one is missing, or if a table with amounts of its own holds another table, the whole
table is left out and a line says so. What the comparison does not show: a note mark that is neither raised nor in a piece of its own.
Tried on 100 annual reports (99 10-K, one 10-K/A; drawn from the firms read, 60 of them open): 12,037 tables that are not empty, none left out, no two-piece amount in an excerpt; income rows found in 91.
Without `--detail` a pack is unchanged, so the readings above stay reproducible. The reading of 25.12. used it; its counts stand above. Where two halves of a firm belong to two boards, a better excerpt does not help.

## What this does not show

- Both readers are Claude models with the same excerpt. An error they share, or one that the excerpt causes, is not visible in their agreement.
- Certainty is the reader's own estimate, not a measured rate.
- The readings hold for the filing they name. A new annual report needs a new reading; the admission gate checks that.
