# W17 s2-fristen: three separate dates per report (shadow)

Data day 2026-12-19. Nothing live reads this. Listing = one ticker on a board; here every linked listing is its own firm.

## What exists

| File | Task |
| --- | --- |
| `lib/report-dates.js` | Per period `earningsReleaseDate`, `regulatoryFilingDate`, `filingDeadline`, each with source and period end; the next report due |
| `lib/filing-deadlines.js` | Statutory deadlines, sources in `fristen-quellen.md` |
| `scripts/report-dates-report.js` | Report over all US board listings, `listings.json`, `sample.json` |

For the lag watcher (PR #205): `listings.json` carries per ticker the filing day, the deadline and the next expected period
end with its last day. The watcher itself was not changed.

The script needs `lib/sec-registrant-history.js` and `configs/sec-registrant-cleared.json` of step s4 (`--registrant-lib`,
`--cleared` until that branch is merged) and submissions files on disk. It stops without the registrant rule.

## Release date rule (empty unless proven)

An 8-K with item 2.02 whose event date lies after the period end and not after the periodic filing day; exactly one such date;
the 8-K filed the same day, or within six days and carrying nothing but items 2.02 and 9.01 (otherwise the event date can be
that of an older event: Deckers filed event 20 October for results of 22 October); not less than half the firm's usual wait
with more than 14 days left to the report. A 6-K never counts.

## Newest period (8,971 board listings: 2,168 with a CIK, 6,800 with a foreign suffix and 3 without CIK left out)

| Date | Present | Empty | Reasons for empty |
| --- | --- | --- | --- |
| earningsReleaseDate | 1,620 | 548 | 6-K filer 296, event date not provably the release day 81, several 8-K 70, changed registrant 41, no 8-K 2.02 39, no periodic report 21 |
| regulatoryFilingDate | 2,106 | 62 | changed registrant 41, no periodic report 21 |
| filingDeadline | 2,034 | 134 | 40-F 64, changed registrant 41, no periodic report 21, first 10-Q 8 |

All periods ending 2025 or later: 12,788, release date on 11,033, empty on 1,755. The filer status is today's, not that of the
past period. 24 reports were filed after even the longest deadline, 78 after that of today's status; neither list was checked,
and extensions by notice are not taken into account there.

## Overdue on the data day

Next report computed for 2,042 listings (not for 126: 40-F 64, changed registrant 41, no periodic report 21): 2,040 not late,
**2 truly overdue**. Both lists of filings were read again on EDGAR on 22.12.; neither firm had filed the 10-Q.

| Firm | Report | Deadline, with extension | What EDGAR shows |
| --- | --- | --- | --- |
| Driven Brands (DRVN) | 10-Q to 2026-09-26 | 05.11., 10.11. | [NT 10-Q](https://www.sec.gov/Archives/edgar/data/1804745/000162828026071315/drvn-12bx2511x5x26.htm), restatement of 2023 to mid-2026, listing notice 8-K item 3.01 |
| Goosehead Insurance (GSHD) | 10-Q to 2026-09-30 | 09.11., 16.11. | [NT 10-Q](https://www.sec.gov/Archives/edgar/data/1726978/000172697826000074/gooseheadnt10-qxgheditsnfa.htm), restatement of 2023 to mid-2026, listing notice 8-K item 3.01 |

A first run listed a third, Ferguson: an artefact of ours (it moved its fiscal year to December and had filed its 10-Q to
30 September). Fixed and tested. Only the report after the newest filed one is checked, not a gap before it.

## Against today's dates

| Compared with | Both | Same | Differ | Only today | Only official | Neither |
| --- | --- | --- | --- | --- | --- | --- |
| Date E2 reads on 19.12. (PIT, else calendar) | 1,612 | 61 | 1,551 | 520 | 8 | 28 |
| Latest past date any board vintage carried | 1,600 | 1,178 | 422 | 513 | 20 | 35 |

In the first row 1,536 of the differences are because today's field holds the next report, not the last one (2,027 of 2,168
listings carry a future date). Second row, official minus carried, in days: 0: 1,178; -1: 89; -2 to -7: 155; -8 to -45: 27;
below -45: 16; +1: 15; +2 to +7: 42; +8 to +45: 8; above +45: 70 (the boards had only an older date). Ten drawn from the
-1 to -7 group (seed 20261222, 244 cases) were opened: in all ten the press release carries the official date.

E2 reader (`lib/e2-earnings-blowout.js`) with official dates for US listings, others unchanged:

| Day | Loses the date | Changes it | Keeps it | Gains one | Alerts today / with official dates |
| --- | --- | --- | --- | --- | --- |
| 19.12. | 520 | 1,551 | 61 | 8 | 0 / 0 |
| 06.11. (in season; same universe and code) | 488 | 754 | 833 | 5 | 13 / 14 (lost ATHM, DECK; gained HLI, VFC, VICR) |

## Sample against originals (seed 20261222, 25 of the matched reports ending July 2025 or later)

Release date against the exhibit 99.1: 25 of 25 agree (Ameren's text prints "Feb. 11, 2025" for February 2026; day and the
8-K's filing day agree). Filing day and period against the EDGAR index page: 25 of 25 agree. Twelve further releases within
12 days of the period end (24 such): eleven show the stored date, Adobe's text gave none in the part read. The sample checks
present dates only; whether an empty field could have been filled was not sampled.

NOVT, PFE, ONC, AEE, MPLX, CRL, FA, AVO, BROS, DUOL, FSLY, REX, BB, ABM, MIRM, VIR, BLLN, MAT, TTAN, EXEL, MSFT, KFY, RDW,
PLAB, CBRL.

## Open

- A release before a report that is not filed yet stays empty (26 listings have such an 8-K 2.02): its period is not filed.
- A pre-announcement filed as the only 2.02, with the real release under another item, would pass if it is not unusually early.
- 40-F: the Canadian deadline was not read. Foreign issuers' interim reports (6-K) have no SEC deadline here.
