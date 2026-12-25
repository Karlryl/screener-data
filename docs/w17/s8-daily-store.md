# W17 step s8: building the official figures every data day

PROPOSAL of 2026-12-25, nothing of it runs yet. Second version, after a blind reading of the first. It answers open point 1 of `s7-schalter.md`: the switch reads a finished store, and that store exists on one computer only.

## What the run opens
One packed file. `store.json` names the day all parts were built for; a part of another day is refused.

| Part | File that is read | Built by | In the repository |
|---|---|---|---|
| statements | `statements.ndjson.gz` | `sec-official-report.js` | yes; the loader of company facts, filing lists and `ciks.json` is not |
| dates | `listings.json` | `report-dates-report.js` | yes |
| size | `listings.json` | `sec-official-shares-report.js`, `official-size-report.js`, with covers and share events | yes |
| rounding | `changes.csv` | `filed-precision-report.js` | yes; the cutter of the data sets of the SEC is not |
| admission | `listings.json`, `report.json` | `official-admission-report.js`, after `sic-sector-report.js` | yes; the step that turns the readings in `configs/` into its input is not |
| ciks | `ciks.json` | ticker list of the SEC | no |
| eps | `eps.json` | `official-eps-report.js`, from the records of `official-snapshot-shadow.js` and the company facts | yes |
| cash | `cash.json` | `official-cash-balance.js` | no, in the work of the small-company boards |
| packing | tar file, checksum, `store.json` | nobody yet | no |

The reports are public material of the SEC. Exchange rates come from the ECB and the Federal Reserve; no workflow refreshes `external-data/official-fx.json` yet, and after 10 days the figures of firms reporting in another currency go empty. No company figure of the vendor is in the store; prices are.

## Stage 1, bridge
The store is built on the computer that has the caches and uploaded at least twice a week. The run accepts a store of at most 5 calendar days (default of `scripts/official-corpus.js`). Conditions before it may be used:

1. **New reports since the store day: built.** `scripts/official-new-reports.js` reads the company index of the SEC from the store day on. A firm with a new annual or quarterly report (amendments too) keeps its figures with their period and gets no rank, with a sentence in the filter. If the index cannot be read in full, the run stops. Tried for 2026-12-19 to 2026-12-24: 4 of the 1,424 firms (A, KMX, KRMN, PAYX). Not seen: a notice that old figures can no longer be relied on (8-K item 4.02) and reports on form 6-K, because the index names no items. The as-of day of a store has to be over when the store is built.
2. **Splits since the store day: built.** Older closes are recalculated after a split. When the close of the store day in today's price series no longer fits the price of that day (more than 4.5 %), or is missing, the market value and every ratio on it are withheld (`toPriceOfDay`). On 2026-12-25 all 1,228 market values of 2026-12-19 passed; the largest distance was a dividend of 3.9 % (WU). A special dividend above 4.5 % withholds a right value until the next store.
3. **One price.** The store carries price and price day of each listing once, where the market value is built; a store in which `eps.json` and the size rest on different prices is refused.
4. **Upload.** Dated names, never overwritten, downloaded again and compared; then a small pointer file is changed. The checksum lies in the pointer.
5. **Stopping early.** The age of the store is checked in a small job before the scoring. Today the step sits inside the scoring job, and a stop there would also skip the ticker map and the history entry of that day, which cannot be made up.
6. **Time.** The switch adds a second scoring and export to a job with 5 minutes of reserve; to be measured before switching on.

## Stage 2, every data day on GitHub
The job `sec-latest` already learns who filed and reads those reports. It keeps the statement store as a further state: start state once, then only firms with a new filing are read again; dates, industry, rounding and admission follow from it in the same job. Rules from the reading:

- **List of firms.** It must not come from the published filter file: with the switch on, a firm without official figures has no board there, so the list could only shrink. Source: the watch list of the run joined with the ticker list of the SEC.
- **Open list.** A firm stays on it until its filing stands in the facts, in the filing list and in the printed pages. That firm is refused, not the whole store.
- **Comparison.** Number of admitted firms against the day before and against a fixed reference, so that a slow loss shows too; no newest period may go back.
- **Alternative for the facts.** Reading the two bulk archives of the SEC by byte range took 9 minutes for 868 MB on 2026-12-22 and needs no cache of facts; `monthly-sec-xbrl.yml` reads one of them this way already. Their date has to be checked.

## The readings of annual reports expire
806 of the 1,424 admitted firms rest on two readings of their annual report, and a reading counts only for the newest one. 616 of them are of fiscal 2025. When the new annual reports arrive in the first months of 2027, those firms drop out unless every new report is read again. This needs a standing step with a daily list of lapsed readings. Whether an old reading may carry over for a limited time while the industry code of the SEC is unchanged is a question of method for the second AI.

## Order
Second AI on the loader, then on the switch, then stage 1, then stage 2. The first public upload of a store needs the yes of the person in charge.
