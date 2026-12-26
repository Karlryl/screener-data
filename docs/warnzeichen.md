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

A title alone confirms nothing: SHAZ (0001493152-26-043802) put the title of item 4.01 above a press release notice. The title may be the firm's own words (JOBY, SYBT), and the text may take in another part of the same report by reference (WOLF); exhibits, other reports, lists of contents and forward-looking boilerplate do not count. The usual denials ("has not filed", "no restatement", "has not concluded that") and standard clauses (events of default, "amends and restates the Original Form 8-K") confirm nothing either; one other sentence that reports the event does. A text that speaks of withdrawing a report on Form 8-K, a notice, a disclosure or a conclusion, or of an item reported in error, is ambiguous and always `unclear`, whatever else it says.

`auditor-change` means that item 4.01 was reported and its text speaks of the auditor. It also covers a first or new appointment without a reported departure (VYLR, OBX, PNFP, SUNC), so the page must not claim that the auditor was replaced. A petition of a subsidiary is a sign of the listing too: ECHO (0001415404-26-000038) reports the bankruptcy of Hughes Satellite Systems, not of EchoStar. The machine does not tell the two apart, the page has to say that a firm of the group may be meant.

An item code whose text does not say so is `unclear` with `code-and-text-differ`; a text not read yet is `unclear` with `text-not-read`. Neither is a sign, and neither allows "nothing found". A correction (8-K/A) of an original inside the window stands in that sign's `amended`; a correction of an older or unconfirmed original is a sign of its own with `amends`. The two are tied by the day of the event: a correction that names another day than its original is an entry of its own with form `8-K/A` and `amends: null` (PHIN: the auditor announced in November left in February). It is a later addition to an earlier filing, not a second event. `nextReport` is the first report for the same period filed on or after a late notice.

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

The step "Update warning signs" names what is missing. If SEC really took a filing back, start the daily run by hand once with the input `warnzeichen_freigabe`: the accession numbers separated by commas, or `schrumpfen` for fewer rows (also when the universe itself lost more than 20 % of its US listings), or `erster-lauf` when the published file itself is broken. A wrong published file is replaced by a corrected one with a newer `asOf`, never deleted: findash keeps its last valid copy when the file is missing.

## When SEC refuses

SEC answers a busy caller with 429, 503 or 403. The job waits 30 seconds and asks once more; after five failed requests for lists and texts in a row it stops, keeps what it read and says so in a warning. The ticker list and the daily indexes come first: when SEC refuses one of them (for an index 429, 503 or another error), the run ends red at once and keeps nothing; the published file stays. Only for a daily index 403 counts as "not there". A refusal never ends the wait for a filing that the index names.

## Known limits

- Real events in other words are `unclear`, not lost: "cannot be relied upon", "no reliance should be placed", a heading "Item No. 4.02", a Canadian CCAA case.
- A real event whose text also speaks of withdrawing a notice, a disclosure, a conclusion or a Form 8-K is `unclear`: an auditor who withdraws a report and asks for disclosure, withdrawn guidance from an earlier Form 8-K, an auditor who "withdrew by written notice". The same holds when a Form 8-K or a current report is called "in error", also when an earlier report with wrong numbers is meant.
- Some rare denials still confirm a sign when they are the only sentence: "will not be restated", "neither the Company nor any subsidiary has filed a petition". That needs a filing under the wrong item number.
- An event and a denial in one sentence ("the subsidiary filed a petition; the Company itself has not filed") count as a denial. When no other sentence reports the event, it is `unclear`, not lost.
- A withdrawal in other words ("the Original Form 8-K is hereby withdrawn") is not recognised as one; when the text repeats the sentence that reported the event, it is confirmed.
- A correction that takes its original back is `unclear`; the sign of the original stays.
- Still confirmed under the right number although nothing happened to the firm: a ratified reappointment, a new audit partner, an officer who once worked for an auditor, the bankruptcy of a customer, "not to rely on non-GAAP measures". SECZ is confirmed although its text only points to the prospectus.
- An 8-K whose item column is empty or written in another way is not seen; the firm then stays `full`.
- The loss guard compares signs. An `unclear` entry or an entry in `amended` can go without a refusal.
- One ticker in an unknown form (such as "3M") makes the whole file invalid, also with `erster-lauf`.
- `schrumpfen` and accession numbers cannot be released in the same run.
- After 14 days of waiting one 404 for a filing ends the wait when another filing of the firm can be fetched.
- A correction of the same day with a smaller accession number than its original becomes a sign of its own with `amends`.
- When SEC does not give the list of a firm for weeks, the firm stays `full` while the index names nothing new. The age of the list is not in the file.
- 55 rows belong to firms whose own SEC list names no ticker. When SEC's ticker list loses one of them, its signs go along.
- The guard for protected terms does not look into the packed seed; it holds SEC facts only.
- A refused run keeps no progress. With the cache lost, a seed that is months old and slow answers (0.8 seconds each) the lists do not fit into 40 minutes; `schrumpfen` helps, better is a new seed.
- `reason` of the status marker is not shown to anybody. A failure is visible on GitHub, in the daily-run expectation and in the age of the file.

## State

One gzip file per run in the actions cache (`sec-warnings-<run id>`), saved only from main. Without a cache the seed `external-data/sec-warnings-state.json.gz` is brought up to date from SEC's daily index. The seed was built on 26.12.2026 from the filing lists of 22.12.2026, the daily indexes up to 23.12.2026 and the texts of all signs, each read by one of three readers who did not know the result. The rule for the texts was made on these same texts, so how it does on new ones is not measured yet. The number of the text reader in the seed was raised from 2 to 3 without a rebuild, after the 207 originals of the 8-K signs had been classed again with the rule of commit `c38f7b13` and every result was the same as with the rule before. `lib/sec-warnings.js` is the same file today (git blob `ec4bac6e`), so this holds for the rule in use. The contact for SEC comes only from the secret `SEC_CONTACT` and only into the update step.
