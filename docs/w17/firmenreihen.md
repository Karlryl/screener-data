# W17 step 2c: official quarters per US company (`v1/sec/quarters/`)

Revenue, gross profit, operating income and net income of the newest eight discrete quarters, for findash's company page. **Display only: no board, score or rank reads it.** The figures come unchanged from the statement reader (`docs/w17/s4-sec.md`); this step only passes them on.

| File | Task |
| --- | --- |
| `lib/sec-quarter-series.js` | Reader record to firm file, the folder, its check, the daily step for one firm |
| `scripts/write-sec-quarter-series.js` | `write` (from a store of the full reader), `check` |
| `scripts/sec-latest-report.js` | `update --series-state` keeps the series beside the box, `quarters` fetches what older reports are missing and writes the folder |
| `scripts/sec-quarter-series-seed.js` | The first kept series, from raw SEC data on disk; run by hand |
| `tests/sec-quarter-series.test.js` | Rules on Apple's real figures and pages, with a made-up SEC server |

## Format
One small file per listing, `<cik>-<ticker>.json` (Windows knows no file named CON or PRN), and `index.json`. Take the file name from the index. Run days stand only in the index: a firm file stays byte for byte the same until something about the firm changes.
```json
{ "schema": "sec-quarter-series-index/v1", "asOf": "", "generatedAt": "", "indexedThrough": "last filing day known", "counts": {},
  "rows": [ { "ticker": "", "file": "", "newestFiled": "" } ], "without": [ { "ticker": "", "reason": "" } ] }
{ "schema": "sec-quarter-series/v1", "ticker": "", "cik": "0000000000", "currency": "USD", "newestFiled": "", "newestUrl": "",
  "quarters": [ { "start": "", "end": "", "revenue": {}, "grossProfit": {}, "operatingIncome": {}, "netIncome": {} } ] }
{ "value": 0, "unit": "USD", "label": "as printed", "derivation": "reported-3M", "form": "10-Q", "filed": "", "accn": "", "url": "" }
{ "value": null, "reason": "" }
```
- `start` and `end` are included days and hold for all four cells. A figure of another period is empty with `period-differs-from-the-quarter` (one cell today: WAT, net income 2024-12-31).
- `derivation`: `reported-3M` is printed. `YTD-minus-YTD`, `year-minus-9M` and `year-minus-three-quarters` are calculated and also carry `uncertainty`, the rounding of the printed figures in whole currency units: half the unit of each filing it was calculated from, added up (CoreWeave prints its year in millions and nine months in thousands).
- `form`, `filed`, `accn` and `url` of a calculated cell name the filing with the longer period (for a fourth quarter the annual report). `basis` (`form`, `filed`, `accn`, `url`) names the second one; it may be the newer of the two when the next year's report printed the nine months again.
- `filed` is the day SEC received the filing named beside it, taken from companyfacts. The day on the reader's own calculated cells is another one (the day the last part was filed again, right for a backtest) and is not used. `basis` is absent where the record knows no single second filing: both amounts from one filing, or three quarters from three filings (`year-minus-three-quarters`).
- Newest first, at most eight, and no two overlap: where two quarters overlap after a changed fiscal calendar, the series keeps the one on the calendar of the newest quarter, so that the quarter a year before stays comparable (Ferguson: July to September, not August to October; Greif, J&J Snack Foods). An older quarter that overlaps nothing stays on the old calendar (Ferguson 2024-10-31, Greif 2024-07-31). Two quarters that touch by up to three days are one calendar (YETI). A quarter the reader does not know is not in the list, so two neighbours are then more than 100 days apart. An empty quarter whose first day is not known is left out the same way. Only the newest quarter stays, with `start: null` (today FDX alone).
- One currency per firm, that of the newest report.
- Lists with a `ticker` field, never tickers as keys: the guard over the public tree forbids the key `pep`.

Reasons for a whole firm: `files-20-F`, `files-40-F`, `registrant-history-unclear`, `no-periodic-report`, `no-companyfacts`, `several-currencies-in-one-filing`, `withdrawn-by-issuer`, `newest-report-not-read-yet`, `older-report-not-read-yet`, `not-calculated-again-yet` (all reports are read, the calculation of a newer version of this program is still open), `business-left-after-the-report`, `company-was-bought`, `deal-not-read-yet`, `report-not-readable`, `no-figure-in-any-quarter`, `not-in-sec-ticker-list`, `series-check-failed`.
Reasons of a cell are those of the reader, plus `period-differs-from-the-quarter`, `currency-differs-from-the-newest-report`, `source-incomplete`, `line-not-built` and `label-names-another-line`: net income is the parent's, so a figure printed under the name of another line (comprehensive income, continuing operations, including minority interest) is empty.

**Net income stands before the claims of the firm's own preferred holders** (2026-12-28, `claimsOf` in `lib/sec-printed-lines.js`). Neither the filed concept nor an equal amount proves that: Sunoco files the 133 million left for its common units as `NetIncomeLoss`, 137 less 4. Where the row is named after some of the holders, or a row with such claims stands above it, the statement has to lead to it without them: from a total above it, over rows that are the share of others or nobody's (tax, business given up). A row that nobody can place proves nothing, and where the statement also adds up with a claim or such a row, that speaks against it. A row below proves nothing either: what it is less by can be another claim of the same size (since `READER = 3`). Otherwise the cell is empty: `only-profit-after-preferred-dividends-on-statement` when it only adds up with them, `unclear-whether-after-preferred-dividends` when both or neither add up (Enterprise Products: one million for its preferred units, printed in millions). With printed minorities of zero the profit of all is the parent's and takes its place, if nothing but such claims stands between the two (Sunoco: 137). A profit that is still to be shared is not the parent's, whatever its name and concept: `only-profit-before-minorities-on-statement` where others take their part below it (Galaxy Digital; L3Harris since the quarter to 2026-07-03, whose 600 million still give 14 to the preferred stock of a subsidiary). Hawaiian Electric files 27.144 million as `NetIncomeLoss`, and 0.473 of it belong to the preferred stock of its subsidiaries; its quarters to 2025-09-30 are empty. The profit of the time before a listing or of a predecessor is another holder's. The preferred stock of a subsidiary with its dividends, and units of the firm's partnership, belong to the minorities; where a name says that in words of two kinds, the cell is empty (SL Green, next paragraph). The last step asks once more: a name like "common stockholders" without that proof is `label-names-another-line`, here and in the box.

**Every row beside the figure has to be known** (since `READER = 4`, 2026-12-28, `lib/sec-profit-rows.js`). Three blind readings each found another wording that turned a share of somebody else into the profit of the parent. So what is unknown now empties the cell. Between the profit of all holders and earnings per share, every row with an amount has to be one of these kinds, and the rows have to add up to the figure shown. A row is known by all words of its name (or the firm's own name in it, `namesOf`), and its filed concept must not say something else.

| Kind | What it is | Cells with such a row | Example |
| --- | --- | --- | --- |
| `all` | Profit of all holders | 4,767 | Net income including noncontrolling interests |
| `parent` | Profit of the parent's holders | 132 | Net income attributable to Aptiv |
| `common` | What is left for the common holders | 1,105 | Net income available to common stockholders |
| `others` | Share of others: minorities, holders of a subsidiary, the time before a listing | 4,290 | Less: net income attributable to noncontrolling interests |
| `claim` | Claims of the firm's own preferred, participating or restricted holders, and what a redemption value takes | 802 | Preferred stock dividends |
| `part` | The profit once more by business | 163 | Loss from discontinued operations, net of tax |
| `beside` | Comprehensive income and retained earnings, nobody's share | 1,241 | Foreign currency translation adjustments |

The kinds come from the names that 1,790 firms print there. 6,192 of the 12,304 net income cells have such a row in a statement they were read from, 6,112 have none; with those nothing changes. No shown cell has a row that is on no list. The rule stands behind the one on the wording above and can only empty a cell. A refused figure still takes part when the filings of a firm are compared, and is taken out last, so that no older version takes its place. Two new reasons, with the texts proposed for findash:

| Reason | When | Cells today | German text |
| --- | --- | --- | --- |
| `row-beside-net-income-not-known` | A row beside the figure is on no list, has words of two kinds in its name or is filed as something else (Millrose: 39.806 million, then 24.960 "Adjustment for expenses from pre-spin periods", then 64.766 for the shareholders) | 207 | Im Bericht steht neben dem Gewinn eine Zeile, die wir nicht sicher zuordnen können. Deshalb zeigen wir hier keine Zahl. |
| `net-income-does-not-add-up` | The rows are known and do not lead from the profit of all to the figure, or a claim stands between the two (State Street: 1,090 million, and less for the common holders without a row that says why) | 88 | Die Zeilen im Bericht führen nicht eindeutig zu diesem Gewinn. Deshalb zeigen wir hier keine Zahl. |

**A business that has left takes the whole series away**, by the rule and the table of the box (`docs/w17/letzte-meldung.md`, section "A business that has left"): Corteva's quarters hold the seed business it spun off on 2026-10-01, all eight of them. A purchase takes nothing away. The series comes back with the first report whose period begins on or after that day, or as soon as a reader has seen in the newest report that this business is shown as discontinued operations. It goes again with an annual report whose year began before that day, unless a reader has entered the deal as discontinued. Affected on 2026-12-22: the eleven firms named there (CTVA, IP, CNP, YUM, SGRY, COLD, REXR, CSR, NHP, MOD, MSGK); some of them have no series for another reason. When the series is back, older quarters can still hold the business; where a later filing shows it, they are empty (next section).

**A quarter another filing of the same firm contradicts is empty** (`lib/sec-later-filings.js`, since 2026-12-25; found by a blind reading of #256). The reader judges the printed income statements. What else a firm files can speak against a quarter without printing it there. The rule compares the filed amounts of the same concept in the filings that carry statements; it never puts another figure in.

| Reason | When | Cells today | Example |
| --- | --- | --- | --- |
| `parts-on-two-bases` | A calculated quarter takes its year and its nine months from two versions of the books, or the year before and the nine months after the share of others | 6 | Green Brick 2025: 518.2 of revenue, on one basis 536.8 million USD |
| `own-filing-gives-another-quarter` | The filing behind the quarter files the quarter itself with another amount | 5 | Post Holdings, fourth quarter 2026 |
| `later-filing-gives-another-figure` | A later filing gives the quarter, or a period it was calculated from, anew | 29 | Digital Turbine, second quarter of 2026: -11.3, now -13.3 million |
| `later-filing-gives-another-sum` | The quarters no longer add up to the half year, nine months or year of a later filing | 142 | Honeywell, Resideo: a business was taken out |

An empty quarter is tried with every amount filed for it and with the half year less the newest quarter of one report; it counts as a contradiction only when none fits.

What it leaves alone: a difference below the printed unit or a thousandth of the quarter; sums up to twice their rounding (Crescent's own columns miss each other by more than their rounding); a sign turned round; an amount under a wrong date, if one filing says so (next paragraph); a sum that a still later filing corrected (AeroVironment); an amount the later filing gives for the same period under another concept of the line, revenue or the shareholders' net income, because then only the concept moved to another row (Ensign, Bel Fuse). An empty quarter does not end the check of a sum: every amount any filing gives for it is tried, with either sign (OPKO: -51.0 and -7.0 million filed, the later half year is -50.0). Where a later filing repeats some of the quarters unchanged, only the others are emptied. The newest quarter stands: it is that of the filing itself. Where no filing gives an amount for the empty quarter, the quarter beside it is emptied only if its own report repeats, as the quarter a year before, an amount a later filing contradicts, and nothing filed since then repeats it (AnaptysBio, first quarter of 2026). **What the rule cannot see:** a change that no later filing gives an amount for, a quarter beside such an empty one in every other case, and a total whose parts moved while the total stayed the same.

**When a date counts as wrong** (2026-12-28, stricter since `READER = 4`). Where a later filing gives another amount for a period, the old figure is empty. That a filing gives one amount for two periods proves nothing against it: two quarters can both be corrected to 90. The figure stands only where one single filing, the same one or one as new, says outright what the quarters here say: it gives the same period with that amount, or all its parts, or a longer period and the whole rest of it. If it gives several such statements, all have to agree. Amounts from filings of different days are never put together, for each can come from another correction. That costs 13 cells more than before: net income of Tractor Supply (2025-03-29, 2025-06-28, 2025-09-27, 2025-12-27), revenue of NiSource (2024-12-31 to 2025-12-31, five quarters) and operating income of L3Harris (2025-03-28, 2025-06-27, 2025-10-03, 2026-01-02). They are probably right (the filing put a year or half a year under the dates of its last quarter), but no single filing proves it. With reader 3 eight others had gone for the same reason: net income of H&R Block (2025-03-31, 2026-03-31), American Superconductor (2025-03-31, 2026-03-31) and LandBridge (2024-12-31), revenue of HF Sinclair (2024-12-31), revenue and operating income of L3Harris (2025-01-03).

`quarter-of-sixteen-weeks` names a printed first quarter that is too long for this list (KR, FLO, AAP, ACI, CAVA); it used to read as if the figure were missing from SEC's data.

Three reasons are new with the reader after its second review (23.12.2026). Texts proposed for findash:

| Reason | When | Cells today | German text |
| --- | --- | --- | --- |
| `later-filing-prints-another-figure` | A later filing prints this quarter, or a period it was calculated from, with another amount that could not be taken over | 11 (CARG 3, GFF 3, CRK, HL, IRT, JJSF, MIDD) | Ein späterer Bericht der Firma nennt für diesen Zeitraum eine andere Zahl, deshalb zeigen wir hier keine. |
| `year-printed-as-a-quarter` | The report filed its whole year under the dates of the last quarter | 4 (LHX 2, NI 2) | Der Bericht führt hier die Zahl des ganzen Jahres unter dem Quartal, deshalb zeigen wir keine Quartalszahl. |
| `quarter-as-large-as-a-year` | A quarter printed only in an annual report is about as large as a whole year, and the report has no figure for the year | 0 | Die gemeldete Quartalszahl ist fast so groß wie ein ganzes Jahr und deshalb unglaubwürdig, wir zeigen sie nicht. |

L3Harris had 21,865 million as revenue of the quarter to 2026-01-02, which is its year 2025. The cell is now empty.

**Quarters of 16 weeks are empty.** The reader accepts quarters of about 80 to 110 days. Costco's fourth quarter (2026-05-11 to 2026-08-30) stands in the list with `quarter-not-derivable`, and its end is 112 days after the one before. The same goes for AZO, PEP and DPZ (fourth quarter) and KR, ACI, CAVA, FLO and AAP (first quarter). The page has no four quarters in a row for them.

## Coverage (2,168 US listings of the boards, 2026-12-19)
1,802 with a file, 366 without: 234 file 20-F, 61 file 40-F, 41 registrant history unclear, 21 no periodic report, 3 no companyfacts, 3 no figure, 2 withdrawn, 1 several currencies.
Newest four quarters without a gap: revenue 1,528, net income 1,416, revenue and net income 1,287, operating income 1,236, gross profit 691.

## Daily step
`sec-latest` already learns from SEC's daily index who filed and reads companyfacts and the printed pages of the newest report. The kept state holds, per firm, the printed income statements of the last 1,520 days (two years, the fiscal year of the oldest quarter and its comparison year). The new page joins them and **the full reader runs again over all of it**, with that day's companyfacts, filing list, withdrawals and names. So nothing is patched onto an old series: a restatement, a withdrawal or a changed registrant is judged as the full reader judges it.
- No further request to SEC for a normal filing.
- From the moment the index names a filing until it is read, the firm has no series, also not the old one.
- An older report that is missing (new listing, lost state) is fetched by `quarters`, after the box is saved. Until then: `older-report-not-read-yet`. Never a silent hole. The
  same reason stands when only the series is missing or belongs to another filing list while the box shows the newest report. When all pages are there and only the version is older, it is `not-calculated-again-yet`.
- The newest quarter and the box are two readings of one report. Where both give revenue or net income for the same days, they must agree, otherwise the firm
  has no file (`series-check-failed`). On the box of 23.12.2026: 2,925 pairs of 1,465 firms, no difference.
- An error in the quarters of a firm leaves its box as it is. What only the quarters lack is never fetched while the box is being updated, but by `quarters` afterwards; until then the firm has no series.
- A series made by an older `READER` or `SERIES`, or one that waits to be read again, is not published, whatever it holds.
- When the reader or a hand table changes, raise `READER` (not for `configs/sec-business-exits.json`: the next run looks at every firm whose rows there changed, and until then it has no series); when a cell of this file changes, raise `SERIES`. Each firm is then read again, with the pages already kept. The kept pages are parsed ones: when the parsing changes (`lib/sec-statement-page.js`, `fromPage`), make a new start state and a new cache key instead. `READER` is 4 since 2026-12-28 (2: net income before preferred dividends; 3: only the statement above the row proves that, and no older amount proves a wrong date; 4: every row beside the figure has to be known, and one single filing has to prove a wrong date). The cache keys carry the number (`-v4-`), so that a state of an older reader is not taken up; `tests/sec-quarter-series.test.js` holds the keys and the start states to it.
- The start state, `external-data/sec-quarter-series-state.ndjson.gz` (11.8 MB, 2,168 firms as of 2026-12-18), was made with the reader after its fourth review (lib/ as in 837ee77a, 23.12.2026). Its 1,772 series equalled the full reader. The seed itself read no correction (10-Q/A, 10-K/A): it now leaves such a firm waiting. The 317 corrections of 212 firms were gone through at SEC afterwards with the code of the daily step (24.12.2026): 217 were read and hold no figure of the four lines (kept as an empty mark), 99 carry no figures at all, and one was not read, because its firm (CIK 0001561032) is without a series for another reason. No figure changed; two firms changed their reason or lost the series for another cause (CIK 0001561032, a business that left; 0001726978, withdrawn), so 1,771 series are in the file. Against the box's own start state (2026-12-21) 55 firms are left to read in the first run: new listings, reports filed since, and reports that were not on disk. Without a start state the first fill would take some 50,000 requests (estimate), several days within the budget. It still holds the series of most firms whose business has left; the first `update` takes them away, because their rows in the table are new to it, so this file need not be made again for that. `write` works from a store without filing lists and does not know this rule: its folder is for comparisons, not for publishing. **Make this file again, for all firms, when the reader changes, before anything is wired**: the last change moved the figures of one firm (RRR) but the kept pages of three.
- **Made again for reader 2 (2026-12-28).** 1,818 of the 2,168 firms have kept pages. 1,817 of them were read again from these and the filed facts, among them every one of the 1,770 series; one waits for an older report, and the other 350 have no pages and no figures. Pages, signatures and marks stayed the same. 42,323 filled cells became 42,309, net income 12,603 became 12,589, in 1,770 series. Emptied, 14 cells of three firms: Enterprise Products (all eight quarters), SmartStop (2024-12-31, 2025-03-31, 2025-06-30, 2025-12-31), Invesco (2024-12-31, 2025-03-31). Changed: Sunoco 2025-09-30, 137 instead of 133 million, and Independence Realty 2025-12-31, 33.266 instead of 33.265 million: its page leads to the row only for the year, so the quarter is calculated. Three amounts stay and come from another place of the filings (DuPont, American Water, Eaton). No cell was newly filled, and the rule for wrong dates changes none.
- **Made again for reader 3 (2026-12-28).** The same 1,817 firms read again. 42,309 filled cells became 42,295, net income 12,589 became 12,578; one series is gone (Galaxy Digital, `no-figure-in-any-quarter`), 1,769 are left. No amount changed and none was newly filled. Emptied, 14 cells of seven firms. Six were not the parent's profit, or not provably: Hawaiian Electric (2025-03-31, 2025-06-30, 2025-09-30: 27.144, 26.558 and 31.218 million before the preferred dividends of its subsidiaries, 26.671, 26.085 and 30.747 after them), Galaxy Digital (2024-12-31, 117.521 with the share of the Class B units) and L3Harris (2026-07-03 and 2026-10-02: it files 600 and 632 as net income, of which 14 and 19 go to the preferred stock of a subsidiary). Eight rested on a date only older amounts spoke for (see "When a date counts as wrong"). **A right figure that stays empty:** SmartStop 2025-12-31, 2.782 million. The year (-1.547) and the nine months (-4.329) both stand after the same 7.211 million of claims, which cancel out; each of the two alone is unproven, and the reader takes no quarter from two unproven sums.

- **Made again for reader 4 (2026-12-28).** The same 1,817 firms read again. 42,295 filled cells became 42,012, net income 12,578 became 12,304; 1,768 series instead of 1,769, for Synchrony has no figure left. No figure changed and none is new. Emptied: 283 cells of 86 firms, 274 of them net income (177 by a row that is on no list, 85 because the rows do not add up, 8 that were calculated from such a figure, 4 by the rule for wrong dates), and by the same rule 5 of revenue (NiSource) and 4 of operating income (L3Harris). Most of them are probably right and stay empty because the statement does not prove them. By what stands on the page: less is left for the common holders and no row says why (56 cells, 13 firms, State Street, Synchrony, Ally); minorities in one row with somebody else or under a rare name (44, 13, Ares, Kinetik); an adjustment to the redemption value of minorities, partly in one row with them (39, 10, PagerDuty, 3M); preferred units or dividends of a subsidiary or partnership (34, 5, Extra Space, LyondellBasell); two registrants or an LLC beside the firm in one name (32, 8, Federal Realty, Vornado); rows that contradict each other (23, 9, Mosaic, Caterpillar); a special step to the common holders (15, 10, Millrose, SailPoint); single rows of other kinds (14, 11); a name the rows do not explain, short or new (13, 4, Ultra Clean, Honeywell); and the date rule (4, 1). Wrong in the state before, checked against the filing: net income of Millrose (2025-03-31, 39.806 million, 64.766 for the shareholders), Amneal (2026-09-30, -21.695 after the accretion of redeemable minorities) and Genesis Energy (2025-12-31, 19.871 with a row of the business given up).

**How fresh:** the run after SEC's daily index for the filing day is out, plus the deploy. The data run starts at 02:17 UTC from Tuesday to Saturday, so one or two runs after the filing; a report filed on Friday can wait until Tuesday.

### Daily steps against the full reader
Method: start state as of 2026-10-02, then the real `update` and `fillSeries` for each data run up to the target day, against a made-up SEC that serves the raw files on disk as they stood the evening before. At the end every cell is compared with the full reader, which gets everything at once. Nothing ran over the network.

| Run (23.12.2026) | State |
| --- | --- |
| All 2,168 firms, 55 runs to 2026-12-19. **Reader before the correction, and this step before the fix of the filing day** | Complete. 2,114 firms equal, in series or reason. 55,531 of 55,556 cells equal; the other 25 (7 firms) had the right figure and a wrong filing day in the `basis` of the full variant. That led to the fix. 47 firms differed as a whole: the daily step held them back, 46 because a page or XBRL file was not on disk, one (SBR) without companyfacts |
| All 2,168 firms, reader 7d6eff12, present code of this step, 56 runs, in parts of 108 or 217 firms | Complete. **55,556 of 55,556 cells equal, 1,760 of 1,760 firm files byte-identical to those of the full reader.** 2,121 firms equal in series or reason. The daily step held back the other 47: 46 because a page or XBRL file was not on disk, one (SBR) without companyfacts |

The split changes nothing: 30 firms in one run and in two halves gave the same files, reasons, cells and changes per day.

The reader changed once more after this run (lib/ as in 837ee77a). The simulation was not repeated with it. What was compared: the start state made with it equals the full reader for all 1,772 series, and against the start state before it 2,165 of 2,168 rows are the same. RRR gains its newest quarter; two firms (CIK 0000030305 and 0002127043) keep one more day column that no figure uses.

In this run 1,833 firms filed a report. Between two neighbouring runs 0 to 287 firm files changed, appeared or went, median 10; the peak is the run of 2026-11-06.

## Steps in the data run
In `sec-latest`: the kept series is restored from its own cache entry (`sec-quarter-series-`) and passed to the update of the box
(`--series-state`, `--series-seed`; 30 minutes at most). The box is saved and uploaded. Only then `quarters` fetches missing older reports
(10 minutes at most) and writes the folder. **What was read is kept from then on, whether or not the folder passes its check**, which is a step of
its own; only a folder that passes is handed on. After a raised `SERIES` a day brings back some 350 firms, so the folder stays
below half of the listings for about three days; after a raised `READER` it is back on the first day, because the update of the box reads the same
firms; after a lost cache with a start state of twelve weeks ago it took four (replayed on 2026-12-25 with made-up answers of SEC). The list of
official figures can come back a day after the folder. Without this order each of those days would have been thrown away. It also means: what a
faulty reader has read is kept even if its folder was never published, so its correction needs a new version number every time; when the pages themselves were read wrongly, a new start state and a new cache key (see "Daily step"),
because a kept page is not read again.

A firm that was tried in vain goes behind all others the next time (`tried`, the day, in its kept entry). Before, five firms that SEC refuses every
day would have stopped the run each day before the firms behind them. The cache is asked a second time, after a minute and a half, when the first answer names no entry: one
failed answer would make the start state count, and what is saved from it would replace the good state. The key carries the attempt, so a repeated
run can save too. When the box and the newest quarter disagree, the firm has no quarters (`series-check-failed`) and the log names it.

In `scoring`, behind the check of the box and before the guard over the public tree: the folder is
fetched to a place outside that tree, checked again, and renamed into it only when it is good (a refused one leaves a mark for the list of official figures,
`docs/w17/amtliche-ansicht.md`). Each of the seven steps for `v1/sec` ends after one minute at the latest, a check after 45 seconds (3 to 7 seconds on a desktop); the job's
limit is 62 minutes for that. `tests/scoring-step-limits.test.js` turns red for a new step without a limit. All steps are fail-soft, and `sec-latest` stays out of the `needs`
of `scoring`.

Both artifacts carry the number of the attempt in their name, and `scoring` takes only those of its own attempt. A repeated run therefore never
publishes what an earlier attempt built. If only `scoring` is repeated, there is no such artifact, and `v1/sec` stays away until the next run
(one of the 60 newest data runs was repeated). Not tried on a real second attempt on GitHub.

## What the folder means for the deploy
1,803 files, 15.7 MB; the largest firm file has 11.7 KB, the index 149 KB. Measured on a Windows desktop on 23.12.2026, not on GitHub:
- **Rehearsal with the real deploy block of `daily-pull.yml`** against a repository on disk, with a real board export of 19.12.2026 (18 files): without the folder, with it, a next day with 285 changed files, a folder with a missing file, a folder with a file cut off. The deploy ended with exit 0 each time, the 18 board files were identical each time, and both broken folders were removed by the check.
- Time of the block: 6 s without the folder, 28 s on the first day, 21 s on the next. `scoring` has 62 minutes (55 until 2026-12-28).
- Upload: 1.4 MB on the first day, 0.3 MB on a day with 281 changed files.
- The guard over the public tree passes with the folder in place and turns red when a forbidden key is put into it. Its check for guarded terms was not armed here (the terms are secrets of the workflow); `check` looks for the same terms.
- Not measured: the time on GitHub's machines, upload and download of 1,803 files as an artifact, the size of the whole `gh-pages` branch.
