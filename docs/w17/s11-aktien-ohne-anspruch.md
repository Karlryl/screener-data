# W17 s11: a share count that holds shares without a claim on the profit (shadow, draft)

State: written on 2026-12-26 on base 200494f1. **The counts over all firms are not made yet.**

## At a glance

No wrong market value of this kind was found in the full values with several classes: 14 firms, 10 of them comparable, ratio of cover count to own average 0.94 to 1.07 (data day 2026-12-19). Bel Fuse, Biglari, Greif and U-Haul are not compared: three have no average under the names read here, for one it is too old. This rule closes the gap for the day such a class is listed or a count goes wrong in another way.

## The case

DraftKings prints 498,291,090 class A and 393,013,951 class B shares on the cover of its 10-Q for 2026-09-30 (0001883685-26-000041). Its average of that quarter is 496,932,000. The 10-K for 2025 (0001883685-26-000013) says why: note 2, Earnings (Loss) per share, leaves class B out of the average "as these shares have no economic or participating rights". Note 10 adds that the class takes no part in dividends and gets nothing in a liquidation.

`officialMarketValue` needs a price for every class, so DraftKings had no market value before this rule either (`class-not-listed`). Its lower bound rests on class A alone: 498,291,090 x USD 17.05 = USD 8.50 billion. No ratio is built on the sum.

## The rule

`lib/share-count-check.js` compares the sum of the classes with the firm's own diluted average of the newest quarter (company facts). It runs only when `scripts/official-size-report.js` gets `--facts <dir>`; without it the output does not change.

| State | When | Market value |
| --- | --- | --- |
| `fits` | count and average at most 1.2 times apart | stays |
| `issue-in-the-quarter` | one class, and the balance sheet of the same day shows the count within 5 % | stays |
| `proven-exchangeable`, `proven-issue`, `proven-split` | `configs/share-count-gaps.json` proves the gap for the count of this filing | stays |
| `fits-without-units` | a value by right of exchange (`lib/share-class-rights.js`) counts units that the average leaves out; only the shares without units are compared, so a wrong number of units is not found here | stays |
| `average-in-another-unit` | the average cannot be used: count and average are about a thousand or a million times apart, and net income over earnings per share of the same filing proves that the average is the wrong one (printed in thousands or millions, tagged as shares). Nothing is scaled; without that proof it stays a gap, because a cover count can be a thousand times too high as well | stays, not checked |
| `fits-without-convertible-notes` | the count fits once the shares that convertible notes would become (tagged in the same filing) are taken off the diluted average; the notes are debt and stand on no cover | stays |
| `count-gap-unexplained` | any other gap, in both directions | empty; a count below the average may still prove the size floor (`count-below-the-average`), a count above it proves nothing, because it may be too high |
| `not-compared` | no average, or one more than 200 days from the count | stays, named in the report |
| `no-facts-file` | no company facts of the firm on disk | stays, named in the report |

An empty market value leaves P/S, EV/sales and dividend yield empty, because they are built on it. A partnership whose second class can be exchanged for the first has the same words "no economic rights" in its report; the claim lies in the units beside the class. So these words alone prove nothing, and the proof is read per firm.

## Not covered

- An emptied value above the average also takes the proof of the size floor, so the firm can leave the boards. On 2026-12-19 no firm is left in this state: six had a full value and lost it to the check, and all six were false alarms. McDonald's prints 708.3 (millions), Cytokinetics 139,045 and Nutanix 294,602 (thousands), all tagged as shares; Euronet, Post and ProPetro count 8.0, 5.4 and 29.8 million shares of convertible notes in the diluted average.
- `not-compared` and `no-facts-file` keep the value. The firms are listed in `shareCountCheck.notCompared`. A folder without any company facts stops the run.
- The count of all shares in #275 (`shares.count`) still names 891 million for DraftKings. That is the number of shares, not the number that shares in the profit. That head is frozen and was not changed.
- A market value for DraftKings out of class A alone comes only with the switch `--class-rights` (`s11-frage-klasse-ohne-kurs.md`).
