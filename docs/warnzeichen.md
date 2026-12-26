# Official warning signs (`v1/warnzeichen/meldungen.json`)

What a US listing itself filed with SEC in the last 24 months. Codes, days and SEC addresses only; findash writes the German text. Rules: `lib/sec-warnings.js`. Daily run: `scripts/sec-warnings.js`, job `sec-warnings` in `daily-pull.yml`. Listings are the rows of `filter/universum.json` without a dot in the ticker, on a board or not.

## Kinds

| `kind` | Filing | What makes it a sign |
| --- | --- | --- |
| `auditor-change` | 8-K item 4.01 | the item code and the heading of the item in the main document |
| `non-reliance` | 8-K item 4.02 | the same |
| `bankruptcy` | 8-K item 1.03 | the same |
| `late-annual` | NT 10-K, NT 20-F | the form itself |
| `late-quarterly` | NT 10-Q | the form itself |

An item code without the heading in the text is `unclear` with `code-and-text-differ`; a text not read yet is `unclear` with `text-not-read`. Neither is a sign, and neither allows "nothing found". A correction (8-K/A) of an original inside the window stands in that sign's `amended`; a correction of an older or unconfirmed original is a sign of its own with `amends`. `nextReport` is the first report for the same period filed on or after a late notice.

## What was checked

| `check` | Meaning |
| --- | --- |
| `full` | all kinds can be seen, and every filing SEC's index names is in the list that was read |
| `late-reports-only` | a foreign filer (20-F, 40-F, 6-K): it has no 8-K items |
| `none` | nothing can be said; `reason` is `list-not-read`, `filing-not-seen-yet` or `no-regular-reports` (last report more than 200 days old, for foreign annual reports 500, or the duty to report ended) |

Confirmed signs stay whatever `check` says. "Checked, nothing found" is allowed only with `full`, no sign, nothing unclear and a fresh file. It never means "safe".

## `without`: `not-in-sec-ticker-list`

SEC's list of tickers does not name the listing, so no firm can be looked up. On 26.12.2026 that were 1,062 of 4,330 listings, 2 of them among the 2,175 on a board (MCEM, RLLWF). 1,014 have five letters ending in F or Y, the form of foreign shares and receipts traded over the counter. 45 of the 1,062 have the country United States in our data; 75 stood in our own older copy of SEC's list (16.05.2026) and have left it since. These listings are named, never shown as clear. A ticker that leaves the list after the first run keeps its firm.

## Days

`asOf` is the UTC day of the run. `indexedThrough` is the last day whose filings are known and always earlier. A weekday without an index is waited for. Once a later day has one, the run goes on with the later day, asks for the missing one again on every run and reads every firm's own list again from the third day after it; until one of the two has happened, the file names the day before the gap. Example: SEC gave no index for 24.12.2026.

## When a new file is refused

The published file is replaced only by a file that is valid, has at most 3 % fewer rows and `full` rows and still holds every confirmed sign of the window. Otherwise the job is red, a warning stands in `laufstatus`, `reason` of the status marker names `sec-warnings=failure` and the published file stays. The state of a refused run is not kept. The daily run itself stays as green as it is, and the boards are never held back.

The step "Update warning signs" names what is missing. If SEC really took a filing back, start the daily run by hand once with the input `warnzeichen_freigabe`: the accession numbers separated by commas, or `schrumpfen` for fewer rows, or `erster-lauf` when the published file itself is broken. A wrong published file is replaced by a corrected one with a newer `asOf`, never deleted: findash keeps its last valid copy when the file is missing.

## State

One gzip file per run in the actions cache (`sec-warnings-<run id>`), saved only from main. Without a cache the seed `external-data/sec-warnings-state.json.gz` is brought up to date from SEC's daily index. The contact for SEC comes only from the secret `SEC_CONTACT` and only into the update step.
