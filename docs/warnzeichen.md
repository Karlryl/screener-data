# Official warning signs (`v1/warnzeichen/meldungen.json`)

What a US listing itself filed with SEC in the last 24 months. Codes, days and SEC addresses only; findash writes the German text. Rules: `lib/sec-warnings.js`. Daily run: `scripts/sec-warnings.js`, job `sec-warnings` in `daily-pull.yml`. Listings are the rows of `filter/universum.json` without a dot in the ticker, on a board or not.

## Kinds

| `kind` | Filing | What makes it a sign |
| --- | --- | --- |
| `auditor-change` | 8-K item 4.01 | the item code, and a sentence under the item in the main document that speaks of the matter |
| `non-reliance` | 8-K item 4.02 | the same |
| `bankruptcy` | 8-K item 1.03 | the same |
| `late-annual` | NT 10-K, NT 20-F | the form itself |
| `late-quarterly` | NT 10-Q | the form itself |

A title alone confirms nothing: SHAZ (0001493152-26-043802) put the title of item 4.01 above a press release notice. The title may be the firm's own words (JOBY, SYBT), and the text may take in another part of the same report by reference (WOLF); exhibits, other reports, lists of contents and forward-looking boilerplate do not count. A petition of a subsidiary is a sign of the listing too: ECHO (0001415404-26-000038) reports the bankruptcy of Hughes Satellite Systems, not of EchoStar. The machine does not tell the two apart, the page has to say that a firm of the group may be meant.

An item code whose text does not say so is `unclear` with `code-and-text-differ`; a text not read yet is `unclear` with `text-not-read`. Neither is a sign, and neither allows "nothing found". A correction (8-K/A) of an original inside the window stands in that sign's `amended`; a correction of an older or unconfirmed original is a sign of its own with `amends`. `nextReport` is the first report for the same period filed on or after a late notice.

## What was checked

| `check` | Meaning |
| --- | --- |
| `full` | all kinds can be seen, and every filing SEC's index names is in the list that was read |
| `late-reports-only` | a foreign filer (20-F, 40-F, 6-K): it has no 8-K items |
| `none` | nothing can be said; `reason` is `list-not-read`, `filing-not-seen-yet`, `no-regular-reports` (last report more than 200 days old, for foreign annual reports 500, or a foreign firm ended its duty to report with a 15F) or `new-registrant` (see below) |

A domestic Form 15 (15-12G, 15-15D) ends nothing here: it can concern one class of paper or a plan while the shares go on trading (WFRD, NG, INR, DD). A firm that really left (OGN) stays `full` until its last report is 200 days old; what is said about it is true up to `indexedThrough`.

`new-registrant`: SEC's own list shows a notice that this number took over from another registrant (8-K12B, 8-K12G3, 8-K15D5) and no regular report yet. The earlier filings stand under another number and are not read (SYY on 26.12.2026). After the first own report the firm is `full` with a later `from`. On 26.12.2026 SYY was the only such listing. Nine more board firms whose filing list starts within six weeks of such a notice inside the look-back were already past it: `full` or `late-reports-only` with a later `from` (BIP, BN, CDLR, NVGS, PBT, UROY, VNOM, XOM, XPRO).

Confirmed signs stay whatever `check` says. "Checked, nothing found" is allowed only with `full`, no sign, nothing unclear and a fresh file. It never means "safe".

## `without`: `not-in-sec-ticker-list`

SEC's list of tickers does not name the listing, so no firm can be looked up. On 26.12.2026 that were 1,060 of 4,330 listings, 2 of them among the 2,175 on a board (MCEM, RLLWF). Nearly all have five letters ending in F or Y, the form of foreign shares and receipts traded over the counter; 45 have the country United States in our data, most of them firms that are no longer quoted. These listings are named, never shown as clear. SEC's list loses a ticker now and then while the firm goes on (WTM): the number known before stays as long as the firm's own filing list names the ticker. A ticker SEC gives to another firm takes that firm's number at once.

## Days

`asOf` is the UTC day of the run. `indexedThrough` is the last day whose filings are known and always earlier. A weekday without an index is waited for. Once a later day has one, the run goes on with the later day, asks for the missing one again on every run and reads every firm's own list again from the third day after it; until one of the two has happened, the file names the day before the gap. Up to 2 % of the firms whose list SEC does not give then count as `list-not-read` instead of holding the whole file back. Example: SEC gave no index for 24.12.2026.

## When a new file is refused

The published file is replaced only by a file that is valid, has at most 3 % fewer rows and `full` rows and still holds every confirmed sign of the window. (Signs go along when a listing leaves the export or SEC ties its ticker to no firm or to another one.) Otherwise the job is red, a warning stands in `laufstatus`, `reason` of the status marker names `sec-warnings=failure` and the published file stays. The state of a refused run is not kept. The daily run itself stays as green as it is, and the boards are never held back.

The step "Update warning signs" names what is missing. If SEC really took a filing back, start the daily run by hand once with the input `warnzeichen_freigabe`: the accession numbers separated by commas, or `schrumpfen` for fewer rows, or `erster-lauf` when the published file itself is broken. A wrong published file is replaced by a corrected one with a newer `asOf`, never deleted: findash keeps its last valid copy when the file is missing.

## State

One gzip file per run in the actions cache (`sec-warnings-<run id>`), saved only from main. Without a cache the seed `external-data/sec-warnings-state.json.gz` is brought up to date from SEC's daily index. The seed was built on 26.12.2026 from the filing lists of 22.12.2026, the daily indexes up to 23.12.2026 and the texts of all signs, each read by one of three readers who did not know the result. The rule for the texts was made on these same texts, so how it does on new ones is not measured yet. The contact for SEC comes only from the secret `SEC_CONTACT` and only into the update step.
