# W17 s10: margin trajectory only over quarters on one basis

Status 2026-12-26: draft, for the decision of the other AI on 2026-12-29, because it moves scores. Nothing of it is live. The scoring formula is unchanged.

## The fault

`marginTrajectory` (`src/scoring/axes.js`) takes the operating margin of the newest quarter less that of the oldest one it is given. A firm that sells or splits off a business prints its new quarters, and the ones of a year ago, without it. The older filings still count it in. The reader leaves the quarters with two versions empty, the ones before and after them stay, and the difference mixes both bases.

S&P Global, data day 2026-12-19: the quarter to September 2026 has 3,678 million USD of revenue and a margin of 53.2 %. The same filing gives the quarter a year ago with 3,443 million; 3,888 million had been reported. The quarters to March and June 2026 come from older filings (48.0 and 43.7 %). The three stored quarters add up to 11,995 million, the newest filing says 11,074 million for the nine months. The trajectory reads +18.4 points over the 13 stored quarters, or +16.7 over the newest eight. How much of it is trend, the record cannot say.

## The rule

1. **Reader** (`lib/sec-official-statements.js`): each quarter says in `yearAgo` whether its filing gives the figure of a year ago as it had been reported: `unchanged` (rounding aside), `moved`, or `not-checkable`.
2. **Feeding side** (`lib/official-snapshot.js`): a filing that leaves the figure of a year ago unchanged is on the basis of the filing of that time, and so is every filing between the two. So the newest quarter proves the four before it. Each older one is proven by the quarter a year after it. Revenue and operating income both have to hold, and the first gap ends the chain. Where a filing contradicts the older ones of the same year (`settledByNewestFiling`), the chain ends as well.
3. Quarters without that proof leave `timeseries.opIncQ` with the reason `not-proven-on-the-basis-of-the-newest-quarter`. With fewer than two margins the trajectory is empty and the formula drops it as it does today.

A record without `yearAgo`, made before this step, proves nothing: only its newest quarter stays. The statements have to be read anew before the count.

## What else reads `opIncQ`

- `profit-tier.js`: a firm at a loss can only be "close to profit" with a second quarter. Without proof it is "not profitable".
- `lamps.js` (`newestQtrSuspect`): needs three older margins, otherwise it says nothing. It then neither accuses a firm falsely nor finds a wrong quarter.
- `write-rule40-export.js`: checks the sum of four quarters against another one; without them that check is not made.

Revenue keeps its quarters. Whether growth over restated quarters is safe is not looked at here.

## Not proven yet

How many listings mix two bases, how many of them stand on a board, and how many lose the trajectory only for lack of proof is not counted. The count and the effect on scores follow.
