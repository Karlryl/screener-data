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
Joined by the securities code of the official code list, never by name: `7685.T` is `76850`. Measured on 26.12.2026 with the board list of 760 Tokyo tickers: **724 join, 36 do not**. All 36 are REITs; they file as funds under another ordinance and are not in the code list. 18 of the 724 are marked there as having no consolidated statements and will stay empty.

## Which filing
- Daily lists of the last 400 days, today's first: its presence says that the nightly update of the older days is done.
- Annual report 120 with corrections 130, half-year report 160 with corrections 170, only under ordinance 010. The half-year report is the newest one when its fiscal year is younger than that of the annual report. The list gives the fiscal year as the period of both; the days of the half-year stand only in the filing.
- A correction is read instead of its report, never mixed with it, and must name the report it corrects. A correction without data stops the firm.
- Withdrawn reports count as never filed, from the letter of withdrawal on. Entries edited by the agency count with the new values. A hidden report leaves the firm empty; no older report stands in.
- A day that fails is named, the run ends red and no list is written.

## Which figures
Revenue, operating income, net income of the owners, gross profit, for the newest period and the same period a year before, both from the same filing, in yen as printed. Only rows of the whole group; the rules for that are imported from `scripts/build-jpannual.js`. No conversion, no sum, no difference.

A cell is empty with a reason when the row is missing, has two values, is not in yen, disagrees with the same row in the statement, or when more than one revenue row is printed. The whole filing is refused when it names another firm, other days or another report than the list, or when group and single company cannot be told apart. Banks and insurers print no revenue row and stay empty.

Growth is formed only where the rounding of the two figures cannot move it by one percentage point. A row leaves the list 285 days after the end of its period: a half-year to September is the newest report until the end of June. **The common format says 200 days; for Japan that would empty the list every spring. To be decided.**

## Proven and not proven
| What | State |
| --- | --- |
| Annual report, JGAAP and IFRS, the row names of `build-jpannual.js` | seen on real filings; three of them are test fixtures |
| Half-year report: contexts `InterimDuration` and `Prior1InterimDuration`; `Prior1YearDuration` is the last full year and is never used | known from the instance guide 5-4 and three official sample filings, **to be proven on the first real run** |
| US GAAP rows, revenue rows `OperatingRevenue1`, `OperatingRevenue2`, `GrossOperatingRevenue` | names from the taxonomy, **to be proven on the first real run** |
| Statement row when the summary has none | **to be proven on the first real run** |
| Form of the daily lists, withdrawals, edits, hidden reports, error 429 | from the specification, constructed in the tests, **not proven** |
| Correction filings as CSV | one official XBRL sample, no real CSV, **to be proven on the first real run** |

Unproven figures appear in `readings.json` for the check and never in the draft list (`to-be-proven-on-the-first-real-run`). On a day in late December nearly every firm with a fiscal year to March has a half-year report as its newest one. **The first draft list will therefore be short, and that is intended.**

## First real run
1. The owner of the repository adds the secret `EDINET_KEY`. Without it the run stops red before any request.
2. The workflow must be on main (GitHub starts only those by hand). Start "JP EDINET official figures (shadow)" with mode `sample`. It reads about 400 lists at one request every three seconds (20 minutes or more), then the reports of 20 firms.
3. Result: artifact `jp-edinet-shadow` with `summary.md`, `index.json`, `readings.json` and, when nothing failed, `official-view-draft.json`. Nothing is committed.
4. Up to five firms of the sample have yearly figures already stored from the same source. Where the document is the same, any difference holds the list back.
5. A run that stops (time, too many requests) goes on where it was when it is started again on the same Japanese day.

## Check before any use
1. At least 20 filings, compared by eye with the original PDF of the report: all four figures, both periods, days, unit, group. At least ten half-year reports, among them one IFRS, one bank or insurer, one without single-company rows; one US GAAP firm; one correction; one firm with another fiscal year end than March.
2. Someone other than the builder does it. One wrong figure stops the whole kind of report until the cause is found.
3. Only then may `'half-year'` be added to `PROVEN_KINDS`, or a row name be marked as proven, each with its docIDs as evidence in this file, and with real rows as fixtures.
4. Then a full run, a comparison with the supplier figures of today's boards, and the review that every change of figures needs.
