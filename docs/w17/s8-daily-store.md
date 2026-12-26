# W17 step s8/s10: building the official figures every data day

Built on 2026-12-26 as a draft, off, nothing published, never run on GitHub and never against SEC. Only the stand-in tests speak for the programs; a trial on raw data has not reached its end (see "Trial"). It answers open point 1 of `s7-schalter.md`: the switch reads a finished store, and that store existed on one computer only.

## What runs
| Step | Program | What it does |
|---|---|---|
| read | `scripts/official-store-inputs.js`, rules in `lib/official-store-inputs.js` | keeps one input folder with a manifest: per firm which file, which report, which day, sha256. Reads only what is new, goes on where it stopped |
| build | `scripts/official-store-build.js` | runs the existing reports in order, always over all firms: statements, rounding, dates, sector, shares, new-shares, size, readings, admission, records, eps, cash. Stops at the first exit that is not 0 and at a part of another day |
| pack | `scripts/official-store-pack.js` | checks the parts and packs `official-store-YYYY-MM-DD.tar.gz`, its checksum and the pointer `official-store.json` (name, asOf, sha256, size, commit). `--verify` checks a downloaded archive against the pointer |
| all | `.github/workflows/official-store.yml` | the three in one job, the publishing in a job of its own |

New small steps: `scripts/annual-report-readings-input.js` (the readings in `configs/` for the admission gate) and `scripts/sec-precision-fetch.js` (the cutter for the rounding of the filed figures). The size part now carries price, currency and price day of each listing once (`price`), and what is known since the day of the share count (`sinceCount`: a corporate action, new shares, the filings that say so). `eps.json` rests on the same price; a store in which the two differ is refused.

**Reading.** The list is the watch list joined with the ticker list of SEC, never the published filter file. More than 200 missing firms are read by byte range from the two bulk archives, fewer one by one. After that the daily index of SEC names who filed; any form leads to a new filing list, any form that can carry figures to new facts. All programs share one limiter (at most 6.7 requests a second, 30 seconds and more of rest after 403, 429 or 5xx, end after four refusals in a row; requests that were on their way together count as one refusal, and a 404 is an answer about one file and none) and one budget of minutes and requests (exit 3, the next start goes on). The contact goes to addresses of sec.gov only and over no redirect. A name out of an answer of SEC becomes part of a path only when it has the form of an accession number, a CIK or a plain file name; otherwise its firm is refused with that reason.

**Fetching and calculating are not separate.** Which printed pages, cover texts and issue filings are needed is known only from the statement, rounding and share reports. The reading therefore runs those reports in a scratch folder and calls the folder complete after the last pass only.

**Open list.** A firm whose new filing is in the index and not yet in the filing list, the facts or the printed pages is refused alone. It stays on the list with its first day and the reason, and `build.json` names it. Facts that lack the newest report for more than 3 days are read from the XBRL file of the filing itself.

**Corrections.** A 10-K/A or 10-Q/A may replace figures of any earlier report. When the filing list has one with XBRL and companyfacts does not, the firm is on the open list for 3 days and is asked for each day. After that it comes back with the figures there are, `store.json` names the correction (`notInFacts`), and the firm is asked for until 30 days after the filing. It cannot wait for ever: of 167 such corrections in the 400 days before 2026-12-19 the raw facts still lacked 15, 2 of them of admitted firms. The same holds for original reports (91 of admitted firms, mostly reports filed jointly with another registrant).

**A filing the filing list never shows** (deleted at SEC, or older than the part of the list that is read) holds its firm for 30 days; then the firm comes back and `store.json` names the filing (`notListed`). Letters to and from SEC and ownership reports hold no firm.

**A day without an index** is believed when a later index is there. An index with fewer than 100 rows counts like none, whatever its head says: the newest day stops the run until the next start, an older day is named. Such a day is looked at again for ten days, because SEC may publish out of order, and stands in `store.json` (`daysWithoutIndex`) until its index has come.

**Pages stored in part.** At every start the reading compares the list of pages of each stored filing with the files. A filing that lacks one is deleted, read again as a whole, and the folder is not complete before; the build refuses such a folder as well. If SEC does not deliver a page, the store does not stand still and the firm keeps no old figure: the firm goes on the open list with the page as its reason, is left out of this store and is asked for again every day. The limit: with more than 10 % of the firms on the open list nothing is packed (`too-many-open-firms`), and yesterday's store stays, for at most five days by the rule of the switch.

**Refusals of the package:** a part missing, of another day or not complete; inputs not complete; another open list or exchange rate table than at the build; a data day that is not over; statements of another day or without an admitted firm; rounding over another number of firms; earnings or cash of another firm; two prices; more than 10 % of the firms on the open list; fewer than 1,000 admitted firms; fewer than 80 % of the admitted listings with a cash row or fewer than 70 % with cash or operating cash flow (93, 88 and 84 % on 2026-12-19); no row in the rounding file (706 on that day); a price that is not in US dollars (statements may be in another currency, 3 of 1,424 were in Canadian dollars); fewer than 90 % of the firms or of the figures of the store before, or figures that in the middle are more than twice or less than half of those before (market value, earnings per share, newest quarterly revenue, cash, operating cash flow; the factor two is a wide bound chosen by hand); three or more market values ten times as large or small; three or more firms whose newest period went back (see below); a firm of the open list admitted; a market value on a later close than the price; no store before without saying so; a dated archive that is already there.

The package does not compare other files of the input folder. The build compares facts and filing lists with the manifest and looks whether every printed page is there; the sha256 of notes data, printed sets, pages and XBRL files are written down and compared by nobody.

**One firm whose newest period goes back** goes out alone: in the package it is not admitted, with the reason `newest-period-went-back`, and `store.json` keeps the period it had (`wentBack`). It stays out until that period is reached again, also when the store before already holds the older one or the firm had no figures for some days (`lastPeriods`). One or two market values that jump tenfold are named in `store.json` (`valueJumps`) and stay in. Only periods that a store showed count, and none after its own day. From three firms on the package is refused and the refusal names the listings. If they are right, for instance after a change of the reader, a hand start with exactly these names in `went_back` (`--went-back`) lets them go out together; every other check and the memory of the other firms stay. A start with `first: true` skips every comparison with the store before; it is for the first store only and needs somebody to look at the figures; `store.json` then says `scaleCompared: false`.

## The readings of annual reports expire
806 of 1,424 admitted firms rest on two readings of their annual report, and a reading counts only for the newest one. Every build writes `lapsedReadings` into `build.json`: listing, firm, the report that was read, and whether this is the only reason against the firm. The firm is refused until its new report is read. No new rule was made; whether an old reading may carry over for a while is a question of method for the second AI.

## Lines for the switch
For the owner of #276. In the step "Official figures only" of `daily-pull.yml` these three lines

```bash
gh release download official-store --pattern store.tar.gz --pattern store.tar.gz.sha256 --dir "$RUNNER_TEMP"
(cd "$RUNNER_TEMP" && sha256sum --check --strict store.tar.gz.sha256)
tar -xzf "$RUNNER_TEMP/store.tar.gz" -C "$store"
```

become

```bash
gh release download official-store --pattern official-store.json --dir "$RUNNER_TEMP"
name=$(node -p "JSON.parse(require('node:fs').readFileSync(process.argv[1], 'utf8')).name" "$RUNNER_TEMP/official-store.json")
[[ "$name" =~ ^official-store-[0-9]{4}-[0-9]{2}-[0-9]{2}\.tar\.gz$ ]]
gh release download official-store --pattern "$name" --dir "$RUNNER_TEMP"
node scripts/official-store-pack.js --verify "$RUNNER_TEMP/$name" --pointer "$RUNNER_TEMP/official-store.json"
tar -xzf "$RUNNER_TEMP/$name" -C "$store"
cp "$store/official-fx.json" external-data/official-fx.json   # the rates the store was built with, in this checkout only
```

The rest of the step stays. `official-new-reports.js` keeps guarding the days between the store and the run.

## When and how much
The schedule is 05:11 UTC on Wednesday to Saturday and on Sunday, for the newest day of `board-history/` before today, because the index of a day appears during the night. A store of Tuesday is ready on Wednesday after the daily pull has started, so the pull uses it on Thursday: the store is usually two days old, on Tuesday three and on Wednesday four. The switch accepts five.

Expected per run, counted from the raw data of 2026-12-22 and not measured on GitHub. Those raw data were read for the 2,168 US listings on the boards; the list of the run is larger (watch list and ticker list of 2026-12-22: 3,776 listings of 3,532 firms), so a first reading may need up to 1.7 times of the figures here, near the budget of 60,000 requests and probably in two starts:

| | first reading | a usual day |
|---|---|---|
| Size of the input folder | about 1.35 GB (facts 576 MB, notes data 218 MB, printed sets 152 MB, printed pages 115 MB, filing lists 66 MB, the rest texts and instances) | grows by the new filings |
| Requests | about 35,000 (15,400 pages of 4,638 filings, 6,900 for new shares, 5,900 for share events, 1,800 cover texts, the archives in blocks) | the filing list and facts of the firms that filed, their pages, the two or three index files |
| Time for the reading | at least 1.5 hours at the limit of 6.7 requests a second; the pauses of the older programs (350 to 500 ms) make it more, by a rough estimate from 3.4 hours up; the budget is 240 minutes, the rest follows at the next start | not measured |


- **Cache.** The input folder is saved under a key with the data day and the run, also after an incomplete run, because a key cannot be overwritten. The repository has 10 GB for all caches; the job `tidy` keeps the two newest folders, so that the caches of the daily pull are not pushed out. If the folder is lost, the next run reads everything again.
- **Exchange rates.** `external-data/official-fx.json` is refreshed in the input folder and copied into the checkout of the run, never committed. Someone who runs the reports by hand from the repository still sees the old file.

## How to switch it on and off
1. Hand start without publishing: `first: true`; repeat until the run is complete (warning "not complete yet").
2. The first public upload needs the yes of the person in charge: hand start on main with `publish: true`.
3. Repository variable `W17_STORE` = `1`: the schedule reads and builds. It never publishes; that needs one more decision (the condition of the job `publish`).
4. Off: delete the variable or set it to `0`. A bad store: put the pointer of the store before back, the dated archives stay. `W17_SWITCH` is a switch of its own.
5. If a publishing stops between archive and pointer, the pointer still names the store before, and that day stays unpublished, because a dated archive is never written over. The next day goes on as usual.

## Trial
State of 2026-12-26: not finished. The build ran on the raw data of 2026-12-22 for the data day 2026-12-19 up to the part shares (statements 299 s, rounding 55 s, dates 48 s, sector 18 s, shares 14 s) and stopped at the part new-shares, because those raw data lack six filings of two firms. Nothing was packed and no part was compared with the finished ones yet. Until that is done, only the stand-in tests (`tests/official-store.test.js`, `tests/official-store-fetch.test.js`) speak for the programs.

## Open
1. **`cash.json`.** `scripts/official-cash-balance.js` is in draft #275 and needs `official-view.json` of the same day (#260). Without both the build stops at the part cash and there is no store. The workflow reads the published view as it is at that hour. The store runs after the pull of the next day has published its own view, so on Wednesday to Saturday the view would be a day too new and the build would stop at the part cash; only Sunday fits. **To be settled before the job is switched on:** the view has to come from the daily pull whose snapshots are used (as an artifact of that run), and #260 does not upload it yet. The file also carries the clock time of its making, so two builds of the same day differ in it.
2. **Never run against SEC.** Not proven: that the listing of the index folder has the form the reader expects (`index.json`), the time of the per-firm steps, that none of the addresses redirects (a redirect ends the run with its address; the present scripts read the same addresses with a client that follows none, but the ticker list, the two bulk archives and the data sets were not looked at again), and that the bulk archive and the single file of a firm hold the same content.
3. Not seen by the delta: a change of the facts at SEC without a filing, a correction that reaches the facts more than 30 days after its filing, and an index published more than ten days late. A full reading (empty folder) now and then is the only remedy.
4. A firm that is new on the watch list has no figures of the older data sets; its printed pages are read instead, which gives fewer years of rounding.
5. A split that is announced but takes effect after the data day is not in `sinceCount`. In the daily run the price check of the switch catches it on its day.
6. The answers on new shares are kept for good; the file only grows.
7. The age of the store is still checked inside the scoring job. A stop there also skips the ticker map and the history entry of the day.
8. The switch adds a second scoring and export to a job with 5 minutes of reserve; to be measured before switching on.
9. A publishing job of an older day that is started again after a newer one moves the pointer back; nothing compares the two days.
10. A single market value ten times too large in one firm is named, not stopped, and in the first store there is nothing to compare with.
11. **The store and the daily pull must not read SEC at the same time:** 6.7 and 8 requests a second are more than the 10 SEC allows, and both send the same contact. The schedule does not keep them apart: the pull is set for 02:17 UTC and has started between 07:18 and 08:53, the store is set for 05:11 and may read for more than four hours. To be settled before the job is switched on (the store waits while a pull runs, or a slower limit).
12. **A correction the facts still lack** lets its firm back after 3 days with the figures as they were before it. Only `build.json` and `store.json` say so (`notInFacts`, `notListed`); the switch (#276) does not read them, so the boards show no mark. For the newest report the admission gate refuses the firm.
13. **The name of the archive** does not fit the switch as it stands: `daily-pull.yml` asks for `store.tar.gz`. #276 has to take the lines above ("Lines for the switch"); without them the download stops, loudly.
14. A period end after the data day in an admitted firm is packed without a word (none in 1,805 firms on 2026-12-19).
15. If SEC answers 403 and not 404 for a single missing file, three of them in a row still stop a run. An unread page of receipts gives an empty field without an entry on the open list.
16. Second AI: on the programs, then on the switch.
