# W17 s10: margin trajectory only over quarters on one basis

Status 2026-12-26: draft, for the decision of the other AI on 2026-12-29, because it moves scores. Nothing of it is live. The scoring formula is unchanged.

## The fault

`marginTrajectory` (`src/scoring/axes.js`) takes the operating margin of the newest quarter less that of the oldest one it is given. A firm that shows a sold or split-off business as discontinued prints its new quarters, and the ones of a year ago, without it. The older filings still count it in. The reader leaves the quarters with two versions empty, the ones before and after them stay, and the difference mixes both bases.

S&P Global, data day 2026-12-19: the quarter to September 2026 (10-Q 0000064040-26-000058) has 3,678 million USD of revenue and a margin of 53.2 %. The same filing gives the quarter a year ago with 3,443 million; 3,888 million had been reported. The quarters to March and June 2026 come from older filings (48.0 and 43.7 %). The three stored quarters add up to 11,995 million, the newest filing says 11,074 million for the nine months. The trajectory reads +18.4 points over the 13 stored quarters, or +16.7 over the newest eight. How much of it is trend, the record cannot say.

## The rule

1. **Reader** (`lib/sec-official-statements.js`): each quarter says in `yearAgo` whether its filing gives the figure of a year ago as the newest filing before it did: `unchanged`, `moved`, or `not-checkable`.
2. **Feeding side** (`quartersOnOneBasis` in `lib/official-snapshot.js`): the window of quarters ends one, two or three years before the newest quarter, so both ends lie in the same season. The newest quarter proves the one a year before, that one the next. Revenue and operating income both have to hold. A quarter printed in the same filing as the one a year after it is proven as well. A line that two filings give under different names counts, because the reader compares the printed line.
3. A quarter that is only too rough proves nothing against its basis. The chain goes on, but the window cannot end there. Where a filing contradicts the older ones of the same year (`settledByNewestFiling`), the window ends on this side of it, also when the newest filing gives the year before unchanged. That is caution and can cost a window that could stand. It goes before rule 2, also where one filing prints both quarters.
4. Where a filing prints the year before anew, that is the cause (`year-ago-moved`). Otherwise a business that left without being shown as discontinued (`exit` in `configs/sec-business-exits.json`) between the start of the older end and the end of the newer one ends the window: `business-left-within-the-window`.
5. The quarters behind the window leave `timeseries.opIncQ` with the reason `not-proven-on-one-basis-with-the-newest-quarter:<cause>`. The shadow report counts in `marginTrajectoryBasis` how many quarters the firms keep and the causes; firms without quarters or without a newest margin stand apart.

The quarters between two proven ones are not proven by this. The trajectory does not use them; the profit tier and the lamp do.

A record made before this step has no `yearAgo` and gets the cause `statements-without-this-check`. The statements have to be read anew before the count.

## Limits

- A quarter that a later filing prints with a change above 0.02 % has two versions and is empty in the reader. The window then ends before it (`year-ago-quarter-in-two-versions`), whether the change is mere rounding or a restatement; the cause does not tell them apart. The limit of the reader was not touched.
- A business that is sold without being shown as discontinued is not recast by any filing. Only the table of exits stops it, and that table begins in summer 2026: older sales, and ones too small for an 8-K with item 2.01, are not recognised. An 8-K with item 2.01 that nobody has read yet is not asked either, although `businessExit()` knows it. **Before the boards switch, the firms with such a filing inside their window have to be counted.**
- The table does not weigh a sale: a small one (22 buildings of Rexford) ends the window like a whole segment. A row stays `exit` even when a later report shows the business as discontinued (the Rangers, from the quarter to December 2026); a year later it would cut a window that could stand. The comment of the table says to change the kind then.
- The margins over twelve months (`operatingMargin`, `fcfMarginTTM`) still add quarters of both bases. This change does not touch them.
- A firm that moved its fiscal year has no quarter four rows back that ends a year before; the cause then says `no-quarter-of-a-year-ago`.
- The records of real firms in the tests are older than `yearAgo`. They prove the feeding, not this rule.
- The window is one year long for one firm and three for another within one ranking. Newest less oldest is the definition of the formula; a fixed span would be a decision of method.
- `scripts/sec-official-boards.js` is an older comparison and does not check the basis; its report says so in `note`.

## What else reads `opIncQ`

- `profit-tier.js`: settled by the method decision of 2026-12-28, point 6, for official figures only. A loss in the newest fiscal year and the newest quarter are two statements, each with its period and both after one definition of profit (`profitState`: operating income, or net income where the newest year has no operating income, and the sentence says which). "Close to profit" is a forecast; no tested rule stands behind it, so no firm gets that label from official figures, neither from a positive quarter nor from shrinking losses. When the newest quarter is unknown and only an older one is positive, the label is empty and the sentence says that the newest quarter is not proven. On the trial of 2026-12-19: 269 of 1,449 firms with a loss in the year, 131 of them with a profit in the newest quarter (115 operating income, 16 net income), 137 with a loss, 1 unknown with an older profit (Adient). 151 firms lose "close to profit". The label moves no score and no rank. `lossYearOneQuarter` counts the loss years the cut leaves with one quarter.
- `lamps.js` (`newestQtrSuspect`): needs three older margins, otherwise it says nothing. This lamp excludes a firm from the boards (`data-suspect`), so **a firm that was excluded before can be ranked now**. It was made for quarters a vendor invented; whether it is right on filed figures is a question of method. The before/after has to list these firms by name.
- `run-screener.js`: a small cap whose covered weight falls below the floor of 0.58 **leaves the small-cap board** as `smallcap-thin-coverage`; the lost axis can cause that. The before/after has to count these firms apart from mere changes of the score.
- An empty axis is not neutral: the other axes are weighted anew and the score is pulled toward the median of the group. The lower clamp of margins and the percentiles are learned from all firms, so scores of firms outside this rule can move a little too.
- `methods/data-quality.js`: one check of the grade fails with fewer than two quarters. `scripts/write-board-history.js` would report the lost axis as decay; that has to be settled before a switch.

Revenue keeps its quarters. Whether growth over restated quarters is safe is not looked at here.

## Checks

A first blind reading of 8ef402bb (2026-12-26) found the window ending in another season, empties for mere rounding and causes that no report counted. A second one of 67f4273e5 (2026-12-26) found the false label of the profit tier, sales that nothing recasts, proven quarters emptied for a new name, wrong causes and a count that called firms without a trajectory complete. A third and last one of 713e0c7f7 (2026-12-26) found no recast quarter that passes; it found the effects on the boards named above, a count that missed firms, a wrong order of causes and gaps in the tests. The answers to it have been read by nobody but the builder; the release reads the final head.

The reader is shared with the daily run (`lib/sec-latest-report.js`, `lib/sec-quarter-series.js`). Both copy named fields and `yearAgo` is not among them, so no published figure moves and `READER` stays at 1.

## Not proven yet

How many listings mix two bases, how many of them stand on a board, and how many lose the trajectory only for lack of proof is not counted. The count and the effect on scores follow. The S&P Global figures above were read from the stored record by the builder and not by the blind reader.
