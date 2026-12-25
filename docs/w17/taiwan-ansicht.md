# W17, Taiwan: listings with official figures only (`tw-official-view/v1`)

Status 2026-12-25: draft on top of #262 (337ae877) and #226 (93c71fbf). Read once blind by another Claude session (findings below), not reviewed by the other AI, not merged, not live, no step in the data run. No board reads the file. Same strict rule as the US list (`amtliche-ansicht.md`): a company appears only if every company figure shown comes from an official report. All amounts are in Taiwan dollars, the currency of the reports; nothing is converted.

## The source and its terms
| Used for | Dataset | Page |
| --- | --- | --- |
| Income statement, listed firms (TWSE) | `t187ap06_L_ci` | [data.gov.tw 91998](https://data.gov.tw/dataset/91998) |
| Income statement, over the counter (TPEx) | `mopsfin_t187ap06_O_ci` | [94853](https://data.gov.tw/dataset/94853) |
| Monthly revenue, listed | `t187ap05_L` | [18420](https://data.gov.tw/dataset/18420) |
| Monthly revenue, over the counter | `mopsfin_t187ap05_O` | [56510](https://data.gov.tw/dataset/56510) |
| Half-year revenue and profit, listed (confirmation) | `t187ap14_L` | [20756](https://data.gov.tw/dataset/20756) |
| Names | `t187ap03_L`, `mopsfin_t187ap03_O` | [18419](https://data.gov.tw/dataset/18419), [25036](https://data.gov.tw/dataset/25036) |

- Publisher: the two exchanges for the Securities and Futures Bureau. Every page of the first five names "授權方式 政府資料開放授權條款-第1版" and "計費方式 免費". No account.
- [Licence](https://data.gov.tw/license): use "不限目的、時間及地域、非專屬、不可撤回、免授權金", passing on included, and users may license others in turn (2.1, 2.2). Duty: name the source; without it the licence never existed (3.2). `attribution` has the form its annex asks for: agency (every page names 金融監督管理委員會證券期貨局), year, names of the datasets, the sentence, the address. **A page that shows the list must print it as it stands.**
- **Not used: the websites of the exchanges.** Their [terms](https://www.twse.com.tw/zh/terms/use.html) forbid downloads by program without consent (6) and publishing the content (8), except what is released as open data. Whether they also bind the reporting portal MOPS is not settled. Therefore no figure of this list comes from MOPS. The stored `exchange-quarters/tw.json`, which an older job fills from MOPS, is used once: to take a firm OUT (below); so are the prints in the public collection, likewise from MOPS, which showed which kept half years are out of date.
- Unit: thousand New Taiwan dollars. No description of the open data says so; proven in #226 against printed reports and share capital, and again below. Currency: every printed report read says New Taiwan dollars, two foreign-registered firms (-KY: 4958, 4966) included; a third (6781) was read in its presentation.
- Only the newest state is served. An older one must have been kept by somebody.

## How a single quarter arises
The statements are year to date. Quarter = newest state minus the state before it.
- Newest state (nine months 2026): own collection of 2026-12-22 (`income.json`).
- Half year 2026, over the counter: the official file as kept by the Internet Archive on 2026-09-10.
- Half year 2026, listed: the archive holds only the short file `t187ap14_L` of 2026-09-17 (revenue, profit after tax incl. minorities). The full rows come from a public collection of the same open data ([user01ju/tw-financial-report](https://github.com/user01ju/tw-financial-report), commit in `half-year.json`) and count only where revenue, operating income AND profit equal the archived official file to the last digit. 1,047 do, one (6534) does not and is left out.
- **Open decision:** gross profit and the parent's share of these firms (173 of the 209 rows) stand in no archived official file. They come through a private copy of the open data, and nobody can prove that every row of it is a true copy. For it speak: every compared cell equals the official files (about 22,700), and the quarters equal the prints. Such a state carries `copy: true` in `basis`, the address is in `copyOfTheHalfYear`. If that is not enough, these rows drop out until the first quarter of 2027.
- `scripts/build-tw-half-year.js` checks the sha256 of every archived file and of the copy and builds `half-year.json`. It never fetches.
- **A half year restated afterwards.** If the newest report corrected the half year, nine months less the kept state is no quarter. For revenue the monthly reports show it. For profit nothing in the open data does. So all 1,927 firms with both states were compared once with the prints of the third quarter: 24 differ in operating income, the parent's profit or gross profit (on the boards 2915 and 3711; 3711 by 0.01 percent). They are marked in the script, reason `earlier-state-restated-since`. **The next second and third quarter need the same comparison.** Until it was made and the quarter stands in `compared` of the store, no such quarter is shown (`earlier-state-not-compared`). The fourth quarter is always year less nine months, corrections of the auditor included, as in the US list.

**Net income** is the parent's share. A firm without minorities prints no split; then the total is the parent's.

**Revenue a year before.** No open statement of 2025 was found. The monthly revenue reports print, beside each month and year to date, the same of the year before. Three months = year to date in September less year to date before July. It counts only if the same sum of THIS year gives the revenue of the statement within 0.05 percent: then the firm's monthly report measures the same revenue. Growth = statement of this year over monthly reports of last year.

**Restated year before.** The monthly reports show last year as first reported. Where the stored print of the newest report shows another amount for that quarter (more than 0.05 percent), the listing is out (`year-before-restated-in-the-report`); where no print is stored, it is out too (`year-before-not-checked`). For the fourth quarter the print is year less nine months. Below that limit the figure may differ from the newest print; the cell says so in `uncertainty`. 40 differ, at most 0.05 percent, and four growth rates by 0.1 point.
**If MOPS must not be used for this check, no year before is checked, and the list is empty.** Then somebody has to decide whether the figure may stand as "first reported": of 219 listings 10 would come in, one of them (6949) with a growth more than one point off.

## Who stands in it, board listings of 2026-12-19
| | Listings |
| --- | --- |
| Taiwan listings on the boards | 265 |
| **in the list** (one, 1808, without growth: 35 million the year before, 2.9 billion now) | **209** |
| monthly reports differ from the statement | 37 |
| year before restated in the newest report | 10 |
| other industry form (2 holdings, 2 mixed, 1 securities firm): columns shifted or not read | 5 |
| preferred share without own report (1312A) | 1 |
| half year restated since (2915, 3711) | 2 |
| no earlier state kept (7856) | 1 |

Every listing outside stands in `without` with `reason`, and `detail` where there is more to say.

Four English short names stand for two firms each (EMC, GBM, NTC, TRI): a page must show the code beside the name.

## Format
As `sec-official-view/v1`, with these differences: `code`, `exchange` (TWSE or TPEx), `nameLocal`, `sourceDate` (day this state was served: date of the archived table, or the day our collecting first read it; not the filing day) instead of `cik`, `file`, `newestFiled`, `newestUrl`; top level `currency` and `attribution`. Amounts are whole Taiwan dollars. A calculated cell carries `derivation: "difference-of-year-to-date"`, `uncertainty` (1,000, rounding alone) and `basis` with both states; the year before `"sum-of-monthly-reports"`. `label` is the Chinese row name. Gross profit is the row 營業毛利（毛損）, before unrealised sales to affiliates; the row after them (淨額) differs by up to 0.4 percent in 12 firms of the list. `write` puts nothing in place of the last good file unless the check passes; a quarter that ended more than 200 days ago is no newest one (one missed quarter alone does not show that way).

## How it was checked
- **Printed reports.** 38 of the listings were drawn (seed 20261225). Three readers, who did not know our figures, looked for the report on each company's own website. Found: 28 financial reports (three-month columns) and 2 presentations; 8 were not found or not reachable. Two firms outside the list were read as well. All 144 amounts compared are the same but for three: the year before of 9921 (0.036 percent), 4966 (0.033) and 3406 (0.009), first reported against newest print. Currency New Taiwan dollars in all of them.
- **The whole market** against the third quarter in the public collection (print of the portal): after the marks above no operating income and no parent's profit differs by more than 2 thousand; gross profit differs only where the print uses the row after unrealised sales.
- **A blind reading** recalculated all amounts from the raw files without a difference and found the restated half year of 3711, the guard that stopped silently without a print, wrong days of later states, a check that accepted an old or empty list, and the short attribution. All are changed and have a test. Its second look at the correction found gross profit left out of the comparison (6126, 8421, on no board); that is changed too.

## Next quarters
The fourth quarter needs the year-end state (due by 31 March) and the monthly report of December (due by 10 January, replaced a month later). October is already kept. So the collection of #226 has to run regularly from January on; it now also stores last year's columns of the monthly reports and the two company names.
