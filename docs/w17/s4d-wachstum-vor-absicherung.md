# W17 s4d: growth of oil and gas producers before price hedges

Status 2026-12-24: formula draft for the review by the other AI. Nothing of it is live. The rule acts only on records that `lib/official-snapshot.js` builds, and no daily run writes or reads those.

## Rule

Method verdict of 2026-12-24, point 1. Some producers count the result of their price hedges in revenue, others print it below operating income. Every swing of the oil price then looks like revenue growth of the first group.

- **Who:** firms with SEC industry code 1311. Traders, lenders, insurers, pipelines and refiners are left alone. On the energy board no firm with another code prints a hedging row inside revenue as a plain row; rows that a filer tags by product were not looked for there.
- **What:** in both periods the whole separately printed hedging row leaves the revenue, realised and unrealised.
- **Where:** growth level, acceleration, the growth part of rule-of-X and the growth components of the boost. Revenue, margins, profit and cash flow stay as reported.
- **Proof:** the rows printed on the page of the income statement add up to exactly the revenue taken. SEC's data sets leave out rows tagged by product (EOG and Antero print their hedges that way), so the page itself is read (`scripts/sec-statement-fetch.js --breakdowns yes`). Revenue from contracts with customers cannot hold a hedge by the accounting standard.
- **A calculated quarter** (year minus nine months) takes the hedging of its parts with the same signs.
- **No proof, no growth:** the reported rate never steps in. A proven fiscal year may, as everywhere else on the boards. The row says why it is empty.
- **Shown:** where a hedge was left out, the row carries the hint `ohne-preisabsicherung` with the rate the reported revenue gives.

## Checks

- 32 producers, 635 quarters and years. 444 are proven, 245 of them hold a hedge. Of the other 191 most had no released revenue to begin with (Comstock, Murphy, SM, Expand, CNX, APA).
- In all 46 fiscal years with four proven quarters the hedging of the quarters adds up to the one of the year. Fourth quarters are mostly calculated from the year, so this compares the three printed quarters with the printed nine months; it does not prove a fourth quarter on its own.
- The rest of the statement store is unchanged: 0 of 2,168 firms differ apart from the new field.
- 46 deliberate breaks, none stays unnoticed. A record without the new field passes through as the same object, so today's boards cannot change.

## Before and after, data day 2026-12-19

Same store, prices, list of firms and code except for this rule. 1,335 firms are scored before and after, no row comes or goes. Amounts in USD million; place on the energy growth board, profitable group.

| Firm | Newest quarter: revenue / hedge in it | Year-ago quarter | Growth before | Growth after | Score before | Score after | Place |
|---|---|---|---|---|---|---|---|
| NOG | 346 / -359 | 557 / 71 | -37.9 | 45.2 | 24.9 | 59.5 | 69 -> 17 |
| BSM | 100 / -30 | 132 / 27 | -24.7 | 23.5 | 40.5 | 66.6 | 46 -> 8 |
| MNR | 319 / -60 | 273 / 25 | 17.1 | 53.0 | 25.3 | 49.1 | 68 -> 32 |
| MTDR | 1163 / -228 | 939 / 24 | 23.8 | 52.0 | 50.2 | 66.4 | 29 -> 9 |
| KRP | 86 / -13 | 81 / 3 | 7.1 | 28.9 | 34.5 | 49.4 | 57 -> 31 |
| AR | 1563 / 189 | 1214 / 39 | 28.7 | 17.0 | 56.1 | 45.8 | 23 -> 37 |
| CRC | 421 / -675 | 855 / -23 | -50.8 | 24.8 | 32.9 | 42.5 | 61 -> 45 |
| RRC | 843 / 58 | 748 / 93 | 12.6 | 19.7 | 43.9 | 34.6 | 41 -> 56 |
| DVN | 6860 / -914 | 4331 / 80 | 58.4 | 82.9 | 70.9 | 76 | 4 -> 2 |
| EQT | 1770 / 100 | 1959 / 136 | -9.6 | -8.4 | 38.9 | 35 | 49 -> 55 |
| GPOR | 362 / 39 | 380 / 67 | -4.5 | 3.5 | 23.3 | 24.9 | 71 -> 69 |
| OVV | 2602 / 27 | 2066 / 26 | 25.9 | 26.2 | 32.4 | 32.7 | 62 -> 60 |
| EOG | 8549 / 105 | 5847 / 116 | 46.2 | 47.3 | 38.3 | 38.5 | 50 -> 49 |

- Without a hedge in revenue, growth unchanged: PARR, TTI, DMLP, CHRD, FANG, TALO.
- Kosmos loses its growth rate (31.9 % before) and falls from 55.9 to 38.3 points: it prints one revenue row and names no hedge in it, and its hedges stand among the costs, but the page does not prove that revenue holds none.
- The other firms of the energy board fall by about 2 points because others passed them. Outside energy 2 rows move, by at most 0.2 points, through the bounds learned over all firms.

## Limits

- Realised hedges are part of what a producer earns for its oil. Growth before hedges can be higher than what is left after them. That is the strongest argument against the rule.
- Occidental and Kosmos stay empty until a filing separates the hedge from sales.
- It is revenue growth before hedges, neither volume growth nor organic growth.
