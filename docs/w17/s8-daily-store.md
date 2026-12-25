# W17 step s8: building the official figures every data day

PROPOSAL of 2026-12-25, nothing of it runs yet. It answers open point 1 of `s7-schalter.md`: the switch reads a finished store, and that store exists on one computer only.

## What the run needs
One release `official-store` with `store.tar.gz` (about 22 MB) and its sha256. `store.json` names the day all parts were built for.

| Part | Built by | Reads |
|---|---|---|
| `statements/` | `sec-official-report.js` | company facts, filing lists, printed statements |
| `dates/` | `report-dates-report.js` | filing lists, results reports (8-K) |
| `size/` | `sec-official-shares-report.js`, `official-size-report.js` | covers, share events, one price per listing |
| `rounding/` | `filed-precision-report.js` | statements, data sets of the SEC, single filings |
| `admission/` | `official-admission-report.js` | the four above, industry code, readings |
| `eps.json` | `official-eps-report.js` | company facts |
| `cash.json` | builder of official-cash-balance.json | statements, printed lines, dividends |

All of it is public material of the SEC. No figure of the vendor is in the store; only prices enter the size.

## Proposal: two stages
**Stage 1, bridge.** The store is built on the computer that has the caches and uploaded as the release, at least twice a week. The run accepts a store of at most 5 days and takes prices of its own day (`--max-age`, step "Official figures only"). With an older store the job stops before the deploy: yesterday's boards stay and the run is red. Cost: none. Weakness: a computer that stays off for a week stops the boards; a firm that reports appears up to 5 days later.

**Stage 2, own job `official-store` on GitHub**, before the scoring of every data day:
1. Restore the caches of the day before (company facts about 560 MB, printed statements, covers, events; actions cache, plus a monthly release as a copy, because GitHub removes caches that are not used).
2. Read the SEC daily index since the last built day, one file per day. It names every new filing; a day without an index stops the job, it is not skipped.
3. Fetch again only the firms with a new filing: company facts, filing list, printed statements, cover, share events. Same identity as today (`SEC_CONTACT`), one queue, well below 10 requests per second.
4. Build all parts without network and with the same `--as-of`.
5. Compare with the store of the day before: number of admitted firms (more than 3 % fewer stops the job), firms whose newest period went back (none allowed), firms with a new filing whose figures did not change (listed).
6. Upload the new release files last; `store.json` is written at the end, so a job that broke off leaves the old store.

A failure of the job does not stop the daily run by itself: the store of the day before is used until it is 5 days old, with a warning that names its day.

## What has to be decided or proven first
- The release is public like the rest of the repository. First upload only with the yes of the person in charge.
- Hand-read inputs (readings of annual reports, registrant changes) have to lie in the repository, with their source.
- Stage 2 needs the builders of the printed statements and covers to work from a list of firms; today they were run over all firms at once.
- Order: second AI on the loader, then on the switch, then stage 1, then stage 2.
