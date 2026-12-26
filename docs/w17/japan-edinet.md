# Japan: official figures from EDINET (W17, shadow)

State 26.12.2026. **Nothing on a board reads this.** No request with a key was made while it was built. What is marked "not proven" below has never been seen on a real filing.

| Part | File |
| --- | --- |
| Requests, key, errors | `lib/jp-edinet-client.js` |
| Code list, choice of the filing | `lib/jp-edinet-index.js` |
| Figures of one filing, draft list | `lib/jp-official-reader.js` |
| Run | `scripts/fetch-jp-official.js` |
| Start by hand | `.github/workflows/jp-edinet-shadow.yml` |
| Tests | `tests/jp-edinet-official.test.js` |

## Source, licence, source line
- EDINET, the disclosure system of the Financial Services Agency of Japan, API version 2, specification ESE140206 (June 2026). The key is free and is sent as the request parameter `Subscription-Key`, the only way the specification describes.
- Licence: Public Data License 1.0 (PDL1.0) according to the terms of the site. That it covers single figures taken from filings is our reading of its clause on numerical data; no ruling on filings was found.
- Attribution, printed word for word (constant `ATTRIBUTION`):

> 出典：EDINET閲覧（提出）サイト（https://disclosure2.edinet-fsa.go.jp/）、PDL1.0（https://www.digital.go.jp/resources/open_data/public_data_license_v1.0）。EDINET閲覧（提出）サイト（https://disclosure2.edinet-fsa.go.jp/）をもとにscreener-data作成（数値の抽出、前年同期比の計算）。

- The website itself is not read: its terms forbid automated access. Only the API and the official code list (`Edinetcode.zip`, no key) are.

## Firms
Joined by the securities code of the official code list, never by name: `7685.T` is `76850`. Measured on 26.12.2026 with an earlier board list of 760 Tokyo tickers: **724 join, 36 do not**; the board day 2026-12-26 has 761, of which 725 join. All 36 are REITs; they file as funds under another ordinance and are not in the code list. 18 of the joined firms are marked there as having no consolidated statements and will stay empty.

## Which filing
- Daily lists of the last 400 days, today's first: its presence says that the nightly update of the older days is done.
- Annual report 120 with corrections 130, half-year report 160 with corrections 170, only under ordinance 010. The half-year report is the newest one when its fiscal year is younger than that of the annual report. The list gives the fiscal year as the period of both; the days of the half-year stand only in the filing.
- A correction is read instead of its report, never mixed with it, and must name the report it corrects. A correction without data stops the firm. One that fits the newest report only in part (wrong parent number, other period, missing code, other ordinance) empties the firm with `correction-not-assigned-with-certainty`. One that certainly belongs to an older report or a fund passes and is named in `summary.md`; so is one that names neither a filer nor a known report.
- Withdrawn reports count as never filed, from the letter of withdrawal on. Entries edited by the agency count with the new values. A hidden report leaves the firm empty; no older report stands in.
- A day that fails is named, the run ends red and no list is written.
- A weekday whose list is empty is a Japanese holiday or a fault; the run has no calendar and cannot tell. It names these days, says "To be checked", and writes the list only as `official-view-to-be-checked.json`. Every firm could depend on such a day, so no single row can be cleared. A window of 400 days always holds holidays: **somebody has to compare the days once per run.** All lists empty, no report found or every filing refused ends red.
- Today's list and empty weekdays are asked for again on every start; a stored reading is used only while the lists say the same about its filing.

## Which figures
Revenue, operating income, net income of the owners, gross profit, for the newest period and the same period a year before, both from the same filing, in yen as printed. Only rows of the whole group; the rules for that are imported from `scripts/build-jpannual.js`. No conversion, no sum, no difference.

A cell is empty with a reason when the row is missing, has two values, is not in yen, disagrees with the same row in the statement, or when more than one revenue row is printed. The whole filing is refused when it names another firm, other days or another report than the list, or when group and single company cannot be told apart. Banks and insurers print no revenue row and stay empty.

Growth is formed only where the rounding of the two figures cannot move it by one percentage point.

## How long a report counts as the newest
| Kind | Days after the end of its period | Why | Reason afterwards |
| --- | --- | --- | --- |
| Annual | 240 | the next half-year ends after at most 184 days, plus 45 days to file its report = 229, plus 11 days of reserve | `half-year-report-expected` |
| Half-year | 285 | the next fiscal year ends after at most 184 days, plus three months to file the annual report: a half-year to 30 September is the newest until 30 June, 273 days, plus 12 days of reserve | `report-too-old` |

The filing periods (45 days, 60 for some financial firms; three months) are general knowledge and were **not looked up** in the law. A firm with 60 days could drop out for a few days, which is the safe side. The common format says 200 days, which would drop correct figures of both kinds. **The final limits are still to be decided.**

## Proven and not proven
| What | State |
| --- | --- |
| Annual report under JGAAP, general industry (`CTE`), row names of `build-jpannual.js` | row names seen on ten real filings; the industry code was checked on the two that are test fixtures |
| Annual report under IFRS, general industry | seen on **one** real filing (4373.T): four rows, both years. The excerpt kept as a fixture holds no revenue row of the statement, so the cross-check of IFRS revenue has never been seen at work |
| Any filing with a second sales row of the group in the summary | **to be proven on the first real run** |
| Industry forms: construction, railways, banks, securities, insurance and all others than `CTE` | figures are read when the rows are there, **to be proven on the first real run** |
| Entries edited, hidden or shown again by the agency | **to be proven on the first real run** |
| Half-year report: contexts `InterimDuration` and `Prior1InterimDuration`; `Prior1YearDuration` is the last full year and is never used | known from the instance guide 5-4 and three official sample filings, **to be proven on the first real run** |
| US GAAP rows, revenue rows `OperatingRevenue1`, `OperatingRevenue2`, `GrossOperatingRevenue` | names from the taxonomy, **to be proven on the first real run** |
| Statement row when the summary has none | **to be proven on the first real run** |
| Form of the daily lists, withdrawals, error 429 | from the specification, constructed in the tests, **not proven**. A report stays in the list when only its correction was withdrawn, and an older report counts as the newest when the newer one was withdrawn |
| Correction filings as CSV | one official XBRL sample, no real CSV, **to be proven on the first real run** |

Unproven figures appear in `readings.json` for the check and never in the draft list (`to-be-proven-on-the-first-real-run`). In late December nearly every firm with a fiscal year to March has a half-year report as its newest one, and an annual report to March is past its 240 days. **The first draft list will therefore be short or even empty, and that is intended.** What the first run is for stands in `readings.json`.

## First real run
1. The owner of the repository adds the secret `EDINET_KEY`. Without it the run stops red before any request.
2. The workflow must be on main (GitHub starts only those by hand). Start "JP EDINET official figures (shadow)" with mode `sample`. It reads about 400 lists at one request every three seconds (20 minutes or more), then the reports of 20 firms.
3. Result: artifact `jp-edinet-shadow` with `summary.md`, `index.json`, `readings.json` and, when nothing failed, `official-view-to-be-checked.json` (because of the holidays). Nothing is committed.
4. Up to five firms of the sample have yearly figures already stored from the same source. Where the document is the same, any difference holds the list back.
5. A run that stops (time, too many requests) goes on where it was when it is started again on the same Japanese day.

## Check before any use
1. At least 20 filings, compared by eye with the original PDF of the report: all four figures, both periods, days, unit, group. At least ten half-year reports, among them one IFRS, one without single-company rows, one construction and one transport firm (the code list shows no bank or insurer among the joined firms); one US GAAP firm; one correction; one firm with another fiscal year end than March.
2. Someone other than the builder does it. One wrong figure stops the whole kind of report until the cause is found.
3. Only then may `'half-year'` be added to `PROVEN_KINDS`, an industry form be added, or a row name be marked as proven, each with its docIDs as evidence in this file, and with real rows as fixtures.
4. Then a full run, a comparison with the supplier figures of today's boards, and the review that every change of figures needs.

## Known limits
- A correction with a wrong parent number that happens to be the number of an older report of the same firm, and without a period, passes as one of that older report. It is named in `summary.md`.
- A letter of withdrawal that names no document has no effect on the figures of that day. It is named in `summary.md`; from the next day on the withdrawn entry itself is empty.
- `processDateTime` of an older list is not compared with the day of the run; whether the nightly update really renews it was never seen.
- The unit in words and the column of the relative year are not compared; the unit code and the context are.
- Two "fiscal years" of six months, one year apart, would pass as annual if the cover data said so.
- A correction of a correction whose cover names the first correction leaves the firm empty.
- The size of an answer is not limited while it is loaded, only what a ZIP unpacks to.
- "Only on main" holds for the workflow file on main. A person with write access could start a changed file from another branch; a GitHub environment limited to main would close that. Only the owner can set it up.
- The stop after ten failed documents in a row and the order of reading are not held by a test. They cost time, not figures.
