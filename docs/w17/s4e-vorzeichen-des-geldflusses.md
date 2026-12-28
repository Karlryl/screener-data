# W17 s4e: the proven sign of a free cash flow whose amount is unknown

Status 2026-12-24: draft for the review by the other AI. Nothing of it is live. The rules act only on the official statement store and on records that `lib/official-snapshot.js` builds; no daily run writes or reads those.

**Since 2026-12-28 (method decision, point 1) the twelve months to the newest report decide, not the fiscal year.** The section "Twelve months" below holds the rule and its before and after, the section "Second round" what the decision of the same evening changed; the numbers further down are those of the draft of 2026-12-24.

## Why

Several boards split their firms into a profitable and an unprofitable group by the free cash flow of the newest fiscal year. One investing row that mixes purchases of plant or rights with takeovers leaves the amount empty, and the firm then stands in no group and gets no score. In the shadow run before this change 89 firms were missing for that reason, five of them among the 69 largest US listings.

## Rules

1. **The sign (method verdict of 2026-12-24, point 3).** Upper end: operating cash flow minus the purchases that are certain. Lower end: the upper end minus every undecided payment in full. Both above zero prove a positive sign. An upper end below zero proves a negative one.
   - A row that sets receipts off against payments, a row named only by a remainder ("other"), a deposit or release, and a receipt under the name of a payment can hide larger purchases. Such a row gives no lower end, so it never proves a positive sign.
   - The rounding of the printed rows counts against the proof. Zero proves nothing.
   - No sign without at least one certain purchase, for rental vehicles, or where print and filed figure differ.
2. **What the sign does.** `freeCashFlowSign` holds the sign and the end of the twelve months. The scoring takes the group from it when the free cash flow of the newest year has no amount; no operating cash flow of a year decides instead. It is never an amount or a margin, fills no field and moves no axis of the firm. The loader refuses a sign that does not follow from its own two ends or belongs to another period.
3. **Purchases a name decides.**
   - "Investment in (capitalized, developed, internal-use) software", "website development" and "intangible assets" are purchases of intangibles.
   - Purchases and proceeds of securities in one row are no purchase of plant.
   - A bare "Acquisitions" filed as the purchase of businesses is a takeover, except for mining, oil and gas (SIC 1000 to 1499: fields) and real estate and finance vehicles (6500 to 6799: buildings).
   - A firm's own tag that names a purchase of productive assets, capital improvements or intangible assets keeps the amount open where the printed name does not explain the row, also where it is printed as a receipt (Wendy's: "Franchise development fund"). A printed sale stays a sale (Liberty Energy).
   - "Intellectual property" in a mixed row takes nothing from the printed purchases of property and equipment.

## Twelve months (method decision of 2026-12-28, point 1)

- **Period.** When the fiscal year ends with the newest report, the year itself. Otherwise the year, plus the months since, less the same months a year before; the last two from one 10-Q, and the older months as they were in the year. A later version of them proves nothing, unless it differs by no more than the rounding of the newest print, which counts against the proof anyway (Jazz printed 42.023 million first and 42 a year later). If a part is missing, there is no sign. The year alone never stands in.
- **Ends.** What is subtracted enters with its opposite end: lower end = lower end of the year + lower end of the months since - upper end of the months a year before; the upper end the other way round. The rounding of every printed row behind an end counts against the proof. A negative lower end proves nothing. An upper end or an operating cash flow of the twelve months below zero proves a negative sign.
- **Complete payments only.** The lower end is refused as well when a row for certain purchases sets receipts off ("net of disposals", "Purchases of property and equipment, net", "Other") and when the statement prints no row for plant.
  - A row counts as net by its name, by SEC's tag, or by a tag of the firm's own that names both ways: Boston Scientific's "Payments for investments and acquisitions of certain technologies" (own tag `ProceedsFromPayments...`) were 180 million in the autumn of 2025 and are 240 paid beside 60 received a year later.
  - "Payments related to sale of ..." is a payment, not a receipt set off (Jazz: 77.2 million on a voucher it sold). It counts in full as an undecided payment.
  - A row for plant that is printed without an amount in one column is a bound for nothing paid, with the rounding of the section, only where the printed rows of the section give its total to the digit without it and no row beside it can hold the purchase: "other", unknown content, or a receipt for plant (Harmony; not Franklin, whose net row is filed as a sale in months with more receipts, and not H2O America, where the row is a heading). The amounts in the store stay empty as before; only the sign uses it.
- **The counterexample is refused.** Cash flow 100, plant 20, intangibles of 110 bought and sales of 100 set off in one row of 10: free cash flow -30, not at least 70 (`tests/sec-cash-sign.test.js`).
- **Alphabet** stays open: 73,266 + (-4,804) - 48,715 = 19,747 million before the collected rows, -14,523 with them.

Before and after, statements of 1,449 firms from the files on disk (data day 2026-12-19): only the sign fields differ, no figure moved. A sign had 86 records of the trial `neu3`, now 67. On the two boards that group by free cash flow 31 firms rested on the sign of the year:

- **Seven lose their rank** (`track-undecided`, all health care). Johnson & Johnson, Medline, Exelixis, Viatris, Acadia: a row for certain purchases is printed net or as "Other". Boston Scientific: a row was net in the year and in the autumn report of 2025; the split into payments and receipts exists only for the nine months, so the subtraction has no common basis before the report for 2026. Travere: the year prints no row for plant, and counted in full the licence payments turn the sign (-27 against +86 million).
- **Two that a first version of this rule refused keep it:** Jazz (lower end 1,372 million) and Harmony (272 million). The refusal went further than the decision: a payment read as a receipt, a coarser print read as a restatement, a blank cell read as a missing row.
- **Two change their group** from unprofitable to profitable: OrthoPediatrics (lower end 0.35 million) and Liquidia (288 million); their fiscal year was negative.
- The other 20 keep it. American Electric Power gets a negative sign again (88.9 million, later printed as 89); its board does not group by it. Nobody gains a rank.

## Second round (method decision of 2026-12-28, points 1 to 4)

Rules for the purchases themselves: `s4-sec.md`, section "Second round". For the sign and the group:

- **The branch board alone needs the group.** Health care and software split by free cash flow; a firm without a proven sign gets no score and no rank there (`track-undecided`), and `reasonText` names the split as the cause. The quality boards do not split by it and keep the firm; the amount stays empty, nothing stands in for it and no weight changes (`tests/official-scoring.test.js`, six firms).
- **The twelve months decide the group, also where the year has an amount.** The year decides only where it is these twelve months. `freeCashFlowSign` stands beside a known amount too.
- **One payment in both periods cancels out** where it is one row by name and tag in the year and in the months a year before. An equal amount in another row proves nothing.
- **A net row gives an upper end and no lower one.** It can prove a loss (Madrigal: 0.467 million of plant net of disposals and 3.000 of intangible assets, at most -193.0 million in 2025), never a profit.
- **Nothing paid for plant** is a bound with the rounding of the section. One more row that nobody can place destroys the proof.

Before and after, 1,449 firms, data day 2026-12-19, against the state of the first round (`7dfe1ebd`). Statements, records and snapshots by the real code, boards by a light run in memory with the admission of the run `union1`; not a full scoring.

| | Firms | Which |
|---|---|---|
| Amount of the year emptied | 50 | 38 printed net of sales (Tesla, Morgan Stanley, CME, Synopsys, Cigna), 9 with an unclear acquisition (Abbott, Cloudflare, Robinhood, Garmin, Astrana, Peloton, Perrigo, Symbotic, Essential Utilities), 3 with a collective row (Las Vegas Sands, Patrick, TKO) |
| Amount of the year filled | 24 | research projects bought (Lilly 5,964 million, Biogen 1,969), finished buildings (Ventas, Extra Space, Vornado) |
| Amount of the year changed | 42 | Welltower 1,360 to -12,554 million, Gilead 9,456 to 8,386, Equinix -400 to -1,394, Halozyme 645 to 357 |
| Twelve months | 52 emptied, 29 filled, 29 changed | three of the emptied only because one quarter cannot be told: American Express, Green Plains, Digital Turbine |
| Rank lost | 32 | all `track-undecided` on the two boards: 14 printed net of sales, 1 collective row, 5 with an unclear acquisition, 12 because the year no longer stands in for the twelve months (Danaher, Zoetis, Alnylam) |
| Rank gained | 1 | Travere, unprofitable group |
| Group changed | 21 | 11 to the profitable one, 10 to the unprofitable one |
| Rule of 40, all rows | 156 to 153 | leave: Xeris, Madison Square Garden Entertainment, Gilead, Cloudflare, Synopsys, ANI, Targa; enter: Kulicke & Soffa, MACOM, Hims & Hers, Innoviva |

The year counts as the twelve months where it ends on the day of the newest report and is that report's own figure (`QUARTER_NOT_TOLD` in `lib/sec-official-statements.js`): then its free cash flow stands although one of its quarters cannot be told. That holds for ten firms (Analog Devices, EZCORP, Kulicke & Soffa, Tyson, Spectrum, Tetra Tech, Greenbrier, MACOM, Twist, Adient) and moves no rank. A quarter that contradicts the year still empties it, and all other lines keep their gap.

No sign contradicts an amount, no quality board moves, and outside the cash flow lines the 1,449 statements are the same.

The reasons beside an empty amount are `capex:<reason>` for a year and `quarter-N:capex:<reason>` for the twelve months: `row-sets-receipts-off` (printed net of sales), `collective-row-other` (a collective row), `acquisition-content-unclear` (what was bought is not told), `quarter-not-derivable` and `basis-changed-between-filings` (twelve months cannot be put together).

## Before and after of the draft, data day 2026-12-19

Same prices, list of firms, dates and code except for this change (`statements-regeln-g` against `statements-regeln-l`).

| | Before | After |
|---|---:|---:|
| Firms admitted | 1,424 | 1,424 |
| Firms with a score | 1,335 | 1,369 |
| Without a group | 89 | 55 |
| Of the 69 largest US listings on a board, with a score | 43 | 48 |

- **Statement store:** 31 firms get the amount of the newest fiscal year, 108 the sign alone (75 positive, 33 negative). No figure was replaced and no firm lost the amount of its newest year. Some older ones became empty: in eight firms (Armstrong, Cummins, Haemonetics, Edwards, Enpro, Vertiv, First Watch, Core Scientific) quarters for which two filings now give two amounts, at Wendy's and Liberty Energy older years and quarters with a row nobody can place.
- **Newly scored, 34:** 11 through an amount, 23 through the sign. Large ones: Johnson & Johnson 45.9, Eli Lilly 73.9, Pfizer 50.2, IBM 46.3, Netflix 55.8, Adobe 55.9, Boston Scientific 35.0, Oracle 61.8 in the unprofitable group.
- **The others:** no firm lost its score or changed its group. 438 scores moved by 0.05 points or more because the new firms joined their comparison group, 44 of them by more than 1 point, almost all in health care, where 25 firms came in. Largest: Ingersoll Rand 36.9 to 40.8, through its own new free cash flow.
- **Poison run:** twelve kinds of falsified vendor figures changed 0 records.
- 52 deliberate breaks, none stays unnoticed.

## The 55 that stay without a group

- 15: the mixed row nets receipts or the span crosses zero, among them Microsoft and Alphabet.
- 15: no fiscal year in the store, among them ExxonMobil, whose years stand under its former registrant number.
- 11: operating cash flow missing (only continuing operations printed, or the filing is not in companyfacts yet).
- 14: single cases, listed by reason in the shadow report.

## Sample against the filings

An independent reader took 30 cash flow statements from the SEC's own pages, 20 with a sign and 10 with an amount, without seeing our figures. 29 agree. **Wendy's was wrong:** 243 million against 204, because the row "Franchise development fund" is a payment although it is printed without a minus. The rule on a firm's own tag above came from this case; Wendy's now has no amount, and no other firm of the store lost the amount or the sign of its newest year by it. The sample was drawn before that rule and was not repeated.

## Limits

- With a positive sign and no margin the axis rule-of-X ranks the firm by growth alone, as today, until the rule for missing margins (#258) is switched on. **When both meet, a proven negative sign must drop the margin term and must not get the stand-in rank.** That join is not built yet.
- The sign says nothing about the size of the cash flow. A firm just above zero stands in the same group as one far above it, as it does with a known amount.
- A row "other investing, net" is no purchase, in the amount as in the sign. A purchase inside it stays unseen: 7 firms of the sample have such a row that is not zero, in all of them the amount or sign holds at the printed size. Repayments of finance leases are not counted as purchases.
- The reading of a row still rests on its name. A purchase of plant booked under a name of an investment in securities would stay unseen.
