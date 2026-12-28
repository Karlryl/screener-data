# W17 step 11: the long annual series behind the switch

Effective only with the switch on (`W17_OFFICIAL_ONLY=1`). `W17_SWITCH` stays `0`.

## The gap

The cycle deduction (`cycleSeriesPair`, `cycleSignal` in `src/scoring/score.js`) needs changes of sign of the operating result and a fall of revenue over many years. Today about 160 firms bring 5 to 17 years from `external-data/sec-secannual*.json`, all others about four vendor years. With the switch on that store is skipped, because it was accepted against the vendor, and the official years end after seven: the stored statement pages begin with the filings of 2022, whose oldest column is fiscal 2019. Older years stand in companyfacts only, without a page.

## Rule (`lib/sec-long-years.js`)

`filedStatements` reads companyfacts at a depth of seventeen years, the deepest series the scoring uses today. `MAX_YEARS` stays 7; the depth is an option of the reader. A figure older than the printed years counts only when all of this holds:

1. **Printed.** It comes from a 10-K for that year or one of the two after it (balance sheets: one after it). Older years in a filing stand in notes. Of these the newest one counts, a figure the issuer withdrew does not.
2. **The same line.** In every printed year whose filing carries the tag, the tag holds the printed figure. One contradiction refuses the tag.
3. **One definition.** Another name of revenue joins where one year carries both names with one figure, or where the filing's own sum proves the total. A figure below another total of the same filing, and a zero, stay empty.
4. **One history.** Each 10-K repeats a figure of the year before as that year's own 10-K gave it. Where none is repeated, another business reported under the number; what was filed before is cut off.
5. **No gap.** Years follow each other by 340 to 390 days. The series ends with the oldest year that has both revenue and operating income.

Nothing is filled. A year the page refuses stays empty; only a year without any stored page is answered from companyfacts.

## Where it goes

The statement store carries `longYears` (`scripts/sec-official-report.js`): revenue, operating income, total assets and current liabilities with their filings. The loader writes `snapshot.secAnnual = { yearEnds, annualOpInc, annualRev }`, printed years first. A figure in another unit refuses the block.

Total assets and current liabilities stay in the store. With them `capitalEfficiency`, a weighted axis, would turn from seven to seventeen years: it moves for 750 of 1,149 firms, 160 of them by more than 0.05. The effect has two sides. The 1,014 firms that read four vendor years today move away from today's value (494 farther, 169 closer; median distance 0.014 with seven years, 0.024 with the long ones). The 125 firms that read the deep series today come closer to it (68 closer, 14 farther; 0.026 and 0.012). For those 125 this axis still loses depth with the switch on; see the open decisions. `roicStability` (weight 0) comes from the printed years for 454 firms, 108 of the same firms have it today; with the older balance sheets it would be 797.

## Result, data day 2026-12-19

- 901 of 1,448 admitted firms get older years. The rest: 207 print no operating result, 141 have fewer than seven years, 12 no printed year, for 187 nothing older could be joined under the five conditions.
- Against an independent reading of the printed rows since 2009 (draft pull request #304): revenue 6,374 of 6,374 equal, operating income 6,382 of 6,384 (Rayonier 2012 and 2013: the newer 10-Ks give the figures used here), assets 6,009 and current liabilities 5,851 without a difference.
- Statement store: 13.47 to 14.14 MB (2,168 firms, everything outside `longYears` unchanged). A snapshot with the block grows by 0.8 KB, all of them by 0.74 MB. The export does not show the series.
- Learned threshold of the growth boards: 0.143 today, 0.193 with seven official years, 0.304 with the long ones. Firms with a deduction: 377 (of a pool of 9,025), 141, 214 (of 1,406).
- Of the 42 firms that lost their deduction 6 have today's factor again, among them NRG, Boeing and Vertex. Of the others most see the same history as today but fall short of the higher threshold.

## Open decisions

- **Who gets the long series.** Built: all official firms (`takesLongSeries` in `lib/official-snapshot.js`). The other reading is only the 101 firms of the committed vendor list. Growth boards, 1,224 firms that stand in both runs, against today:

  | | threshold | with a deduction | weaker than today | stronger |
  |---|---|---|---|---|
  | today | 0.143 | 377 (pool of 9,025) | | |
  | seven official years | 0.193 | 141 | 42 | 76 |
  | long series for all | 0.304 | 214 | 40 | 141 |
  | long series for the list | 0.203 | 159 | 27 | 80 |

  The list stays closer to today, because the threshold is learned on mostly short series as it is now. It was picked by vendor figures, though, and cannot be continued without the vendor; two firms with the same history are then measured at different depths. With the series for all the depth follows from the filings alone, and the higher threshold is the price: Semtech, Lumentum and Extreme Networks keep no deduction.
- **A sold business looks like a fall.** The newest value counts for each year, so a restated year can stand beside an older one that no filing restated. 28 of the 214 deductions exist only through such a step, NRG among them (44 percent; 21 percent when growth is chained inside single filings), RTX, Pentair, Spectrum Brands. Today's series has the same trait. Chaining would be a change of method.
- **Old withdrawal notices.** A notice of non-reliance from before June 2025 that nobody has read drops every earlier filing. Reading them would give 50 firms more years.
- **Return on capital.** `capitalEfficiency` reads the seven printed years. The older balance sheets are in the store for the day this is decided; handing them over changes the axis for all firms, not only for the 125 that have the depth today.
- **Depth.** Seventeen years is the deepest series the scoring uses today, not all that companyfacts holds. With twenty years 902 firms get older ones, the threshold is 0.320 and 223 firms have a deduction.
