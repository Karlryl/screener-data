# A missing free cash flow margin: before and after

Switch: `W17_MARGIN_GAP=1`. It is **off**; merged as it is, no board number changes (50 of 50 output files identical to `main` 14b4bd31).

## What was wrong

The axis `ruleOfX` ranks `alpha * revenue growth + free cash flow margin`. Where the trailing margin was missing, the margin term fell away and
the firm was ranked by growth alone among firms that carry one, as if its margin were zero. For a firm with a good margin that is too low.

## The rule (`src/scoring/margin-gap.js`)

1. The margin of the newest fiscal year stands in where it is proven: free cash flow and revenue of the same twelve months in the same currency,
   not older than the age limit of the trailing margin (450 days), no newer year known, at most 100 percent, with the sign that decides the track.
2. Otherwise the growth rank of the firm stands in for its rank on this axis, among at least 15 firms of the same industry whose margin is settled
   (it counts, or it is proven negative and left out on purpose); first in the own track, then in both.
3. Otherwise the axis is empty with a reason, and its weight goes to the other axes.

A stand-in is never shown as a margin, and no other firm is ranked against a stand-in rank. Every row names what happened
(`axisBreakdown[].note`, `overview.companionNote`, `overviewCompanionNote`; only while the switch is on).

## Test with known margins

The trailing margin of 4,015 firms was hidden in five folds; the score without it was compared with the score with it (data day 2026-12-19).

| | mean error | mean distance | 90 % within | largest |
|---|---|---|---|---|
| before (counted as zero) | -0.99 | 1.08 | 2.58 | 18.1 |
| rule, all | -0.01 | 0.35 | 0.78 | 15.0 |
| of these, year margin (3,955) | +0.01 | 0.33 | 0.75 | 11.0 |
| of these, growth rank (60) | -1.23 | 1.66 | 4.56 | 15.0 |
| the same 60 before | -1.79 | 1.95 | 5.09 | 15.5 |

The year margin does nearly all of the work. The growth rank is only a little better than before, on few firms. What the test does not show: firms
whose margin is really missing may differ from those whose margin was hidden here (most of them are foreign and report twice a year).

## Boards before and after

Same data day (2026-12-19), same snapshots, same firms; 8,966 scored rows on the 13 boards, none appears or disappears.

| How the margin enters | rows | mean change | largest |
|---|---|---|---|
| nothing missing (only the comparison group moves) | 6,951 | -0.28 | 2.5 |
| year margin | 1,846 | +0.86 | 21.2 |
| growth rank | 169 | +0.36 | 6.6 |
| axis empty | 0 | | |

- 784 rows move by more than one point, 64 by more than five. Most of the large moves are power producers and real estate trusts outside the US with
  high cash margins, for example China Yangtze Power 43.0 to 60.4 (margin of 2025 counted for the first time).
- One newcomer in the 26 top tens (300672.SZ), five in the top twenties (COUR, IOC.BO, EMR.AX, 688702.SS, VEDPOWER.NS), two in the overview of 200
  (6777.T, 3653.TW).
- Of the 2,015 rows with a missing margin 1,966 are listed outside the US (ticker with a suffix), 49 are not.
- Quality boards: no score changes. Small-cap boards: unchanged, see below.

## Before switching on

- The small-cap boards rank against the frozen `configs/smallcap-reference.json`. They take the rule only with the first reference frozen with it
  (`scripts/freeze-smallcap-reference.js` run with the switch on), so a forgotten renewal leaves them as they are instead of emptying them.
- findash has to show the notes.
- 1,036 rows have a trailing margin that contradicts the sign of the years. The rule leaves them as before; they are a question of their own.
- The snapshots carry no quarterly operating cash flow, so a sign that turned after the fiscal year is not seen.
- The expected values of the switching day go into `data-health/erwartungen/` with the change that switches it on.
