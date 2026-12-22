# W17 official size, shadow only

## At a glance

The official result for each US firm is either a full USD market value or a separately named lower bound on its priced, listed economic classes. The bound never fills `marketCap.value` and never establishes that a firm is small. This module has no scoring, export, daily-run or existing-reader caller.

## Inputs and meaning

`sizeEvidence(record, { asOf, decimalsByCount, prices })` consumes a prior `officialMarketValue` firm result. It uses only official cover counts and the own USD price of each listed class. The optional quote map is a price input, not a company figure. A class is counted once even if it has several symbols, and all tickers of the same firm receive the same firm evidence. The report reads the frozen `shares.ndjson.gz` firm results, `listings.json`, `report.json`, and the monthly SEC FSN cover facts. Today's provider market value is attached only after `sizeProof` finishes and appears solely in the report column `today`.

The FSN `num.dcml` is the filed XBRL decimals attribute. `32767` means exact, `0` means whole units, `-3` means thousands, and `-32768` or an empty field means not stated. For a stated rounded count, `countLow = count - 0.5 × 10^(-decimals)`; an exact count is unchanged. For unstated decimals, the same half-unit subtraction uses the largest trailing power of ten, capped at one million, and the class says `roundingBasis: trailing-zeros-assumed`. A finer actual precision or an exact count would make this subtraction lower, not raise, the priced subset; a coarser power of ten is incompatible with the printed integer's trailing zeros. The filed precision, when available, takes priority. The reported bound is a priced subset at the count date, with `unverifiedSince` and `ageDays` carried through. A later buyback could reduce actual shares, so it is not a guaranteed present-day market value.

Only `class-not-listed` and `class-missing-on-cover` can produce a bound, and then only when at least one listed class has a valid count and its own fresh USD price. An unlisted class contributes zero; its listed neighbour's price is never assigned to it. Missing cover classes may leave the bound empty when the frozen record has no dated class quote. Prospectuses and unregistered sales are retained as `issueSigns`; their unknown effect does not become an amount.

Every other empty-value reason also empties the bound. A later split, share-paid merger or control change can alter the count; an old count can be overtaken by buybacks or issuance; a count that contradicts the balance sheet or another cover count is unreliable. Receipts need an unproven conversion ratio, and a shell's count need not describe the listed business. An unclear class listing, an unexcluded second class, or a listing that is not common stock does not prove which economic shares the quote prices. A missing, old, non-USD or conflicting class quote cannot price the subset. No periodic report, no readable count, and a missing count date provide no usable denominator. These reasons remain visible instead of producing an inferred number.

`sizeProof` returns `proven-at-least-floor`, `below-floor`, `above-ceiling`, or `not-proven`, together with `basis` and `reason`. A full value may prove either side of a floor or ceiling. A bound below the floor is `not-proven`; one at or above the floor proves only that floor. With a ceiling, a bound above the ceiling proves `above-ceiling`, while a bound between the two limits is `not-proven`. No size band, class, ratio, or market value is calculated from a bound.

## Frozen input check, 2026-12-19

Command: `node scripts/official-size-report.js --shares C:/Users/Anwender/.codex/t/sd-amtlich/w17-eingaben/shares --fsn C:/Users/Anwender/.codex/t/sd-amtlich/s5b-aktien/fsn --as-of 2026-12-19 --floor 800000000 --out outputs/official-size`.

The 2,168 CIK-linked board listings split into 1,468 full values at or above USD 800 million, 5 full values below it, 230 bounds at or above it, 19 bounds below it, and 446 without either amount. The five categories total 2,168; 465 are `not-proven`, including all 19 bounds under the floor. The prior value and reason were preserved on all 4,317 frozen US listing records, and no record has both a full value and a bound. Nineteen firms with a bound use the trailing-zeros assumption. Across the frozen US listing store, the comparison with today's gate has 0 entrants and 7 exits, of which 5 are board listings; `outputs/official-size/report.json` names them and gives both amounts. The store contains survivors of the earlier gate, so zero entrants is a property of that input, not a proof that no omitted US firm would enter.

Accenture (ACN) is one listed Class A with **670,964,297** shares on its 2026-12-03 cover, and an unlisted Class X with **300,673** shares. The Class A quote is USD **222.15** on 2026-12-18. The December cover is later than the available monthly FSN files; its decimals attribute is absent from the frozen share result, so the assumed low count is 670,964,296.5. One multiplication, with no second count of Class A or use of the Class X price, yields a bound of USD **149,054,718,467.475**. The `today` column is USD **131,021,692,928**, which is lower. The cover of that filing (https://www.sec.gov/Archives/edgar/data/1467373/000146737326000057/acn-20261130.htm) says why: the count "includes 81,174,983 issued shares held by the registrant". Without them 589,789,314 shares remain, at USD 222.15 about USD 131.02 billion, the `today` value.

## Own shares inside the cover count

Some covers print a count that includes shares the company holds itself (Accenture, 81,174,983 of 670,964,297). The bulk data carry only the number, so the sentence on the cover is read. `scripts/sec-cover-text-fetch.js` reads the start of each main document and keeps the passage around each count (at most 600 characters: 250 before, 350 after) and the URL, never the document. `lib/sec-cover-own-shares.js` judges each class:

| State | Meaning | Effect |
| --- | --- | --- |
| `none` | passage found, nothing about own, treasury, repurchased or subsidiary-held shares | none |
| `included` | the sentence ties an exact number of own shares to exactly this count | deducted; a full value is recomputed; printed count and deduction stay side by side |
| `excluded` | the sentence says the count is without them | none |
| `unclear` | such shares are mentioned, but inclusion, number or class is not settled | amount empty, `own-shares-unclear`, no bound |
| `not-found` | the count is not printed as filed | amount empty, `cover-passage-not-found`, no bound |

A subsidiary, trust or employee plan alone settles nothing when the sentence says the count includes their shares (`unclear`); when it says the count is without them, nothing is deducted.

`node scripts/official-size-report.js ... --cover <dir>/cover.ndjson` applies this and lists the states and deductions. Without `--cover` the output is byte for byte as before. A listing outside the boards has no passage and stays empty as `cover-not-read` when `--cover` is given.

### Run of 2026-12-22 (inputs of data day 2026-12-19)

All 1,758 board firms with a full value or with `class-not-listed` or `class-missing-on-cover` have a state (per firm the worst of its classes): 1,715 `none`, 32 `excluded`, 6 `unclear`, 4 `included`, 1 `not-found`.

| Firm | Printed count | Own shares | Result |
| --- | --- | --- | --- |
| Accenture (ACN), Class A | 670,964,297 | 81,174,983 | 589,789,314 |
| Lazard (LAZ) | 109,783,028 | 12,120,709 | 97,662,319 |
| Astrana Health (ASTH) | 55,800,063 | 6,132,802 | 49,667,261 |
| MakeMyTrip (MMYT), ordinary shares | 90,448,984 | 1,686,012 | 88,762,972 |

`unclear`: BEKE, GCT, NBR, PAGS, RNW, SRAD. `not-found`: JBS, whose filed counts are a thousand times the printed ones. On the boards, at the USD 800 million floor, this changes 1,468 / 5 / 230 / 19 / 446 (full above, full under, bound above, bound under, neither) to 1,467 / 5 / 228 / 19 / 449. 301 listings outside the boards become `cover-not-read`.

The reading was compared by hand with the document for 10 firms (smallest sha256 of `20261222-cover:CIK`, all `none`) and for the 4 deductions: no difference.

### What is not solved

- Only the passage is judged. A footnote or a second sentence farther than about 350 characters behind the count is not seen, and such a firm reads `none`.
- The wording rules were tuned on the passages of this run. Ten random documents do not measure how often an unseen wording is missed.
- The 1,715 `none` passages were not all read by a person; they were searched for treasury, repurchase, holder, "including" and "excluding" wording.
- "shares issued" without any word on own shares counts as `none`.
- Listings outside the boards are not read.
- Nothing calls this: no scoring, export or daily run.
