> **Auf einen Blick: Mit der Änderung behält während des Yahoo-Umsatzausfalls jede gespeicherte Umsatzperiode ihren Wert auf dem Board (0 von 3.165 Perioden in einer Stichprobe von 400 Firmen verändert), und neue Perioden kommen nur dazu, wenn der Ersatzwert an den (bis zu zwei) letzten gespeicherten Perioden derselben Firma auf 0,5 % genau stimmt und Yahoos zweiter Endpunkt (quoteSummary) für dieselbe Periode nicht mehr als 0,5 % abweicht.**
>
> - Neu gefüllt wurden 5 Perioden (1 Geschäftsjahr, 4 Quartale); alle 5 stimmen mit quoteSummary überein (4 exakt, ELD.AX −0,27 %). 4 neue Perioden blieben leer, weil es keine ältere gespeicherte Periode zum Abgleich gab.
> - Eine Schlussprüfung vergleicht vor dem Schreiben jede gespeicherte Umsatzperiode mit dem neuen Stand; würde sich eine ändern, bleibt die Firma beim alten Stand und bekommt nur Kurs und Börsenwert neu. In der Stichprobe traf das 1 Firma (BRVE, gespeicherter Umsatz 0, der sonst leer geworden wäre).
> - Ob ein Lauf im Ausfall ist, entscheidet der Lauf einmal für alle Firmen (an NVDA und TSM, den Firmen des Kanarienvogels). Liefert Yahoo `totalRevenue` wieder, rechnet derselbe Lauf jede Firma wie `main`, auch zuvor zurückgehaltene; in einer nachgestellten Rückkehr-Aufzeichnung waren alle 400 Firmen gleich wie auf `main`.
> - Ohne die Änderung (Stand `main`, dieselbe Aufzeichnung) hätten 98 Firmen gespeicherte Umsätze verändert oder verloren (zum Beispiel ICBC −3 bis −4 % durch den Wechsel auf die quoteSummary-Basis), und 257 Firmen wären am Wächter für Periodenrückschritte hängen geblieben.

# Yahoo revenue outage 08.12.2026: before/after

## Why

Since 08.12.2026 Yahoo's fundamentals-timeseries endpoint (FTS) serves no `totalRevenue` for any ticker (annual, quarterly, trailing); `operatingRevenue` stays. Daily runs 48064968979 and 48067463338 stopped at the schema canary (`NVDA/TSM.FTS.financials.totalRevenue expected finite number, got null`). Without a fix, an FTS income bundle without revenue loses the merge against quoteSummary, whose revenue basis differs for many firms (banks, insurers, conflict years), so boards would switch basis silently. Measurement: `C:\Users\Anwender\.codex\t\yahoo-revenue-1208\ergebnis.md` (operatingRevenue matches the stored revenue within 0.5 % for 93.1 % of firm-periods, not for every firm: CZR −11 %, SUZB3.SA +20 %).

## What the change does

**Outage is a run-level state** (review round 2, M2). Some firms' FTS series never carry `totalRevenue` (BRVE, SMMT, PDIDB.AX in the recording), so a series alone is no evidence. Once a ticker's FTS answer has the outage shape (no row with `totalRevenue`, or a row with `operatingRevenue` without it), the run asks once (`_revenueOutageRunState`): it fetches the annual and quarterly FTS financials of the canary anchors NVDA and TSM and is in outage when any of their rows answers `operatingRevenue` without `totalRevenue` (any row, so a partial return still counts). No anchor answers: the outage handling stays on, because it only retains or leaves empty, never writes a wrong number. A normal day with `totalRevenue` everywhere never asks; a run that is not in outage maps every firm exactly as `main`, held firms included, so the run in which `totalRevenue` returns frees every firm at once. Live check 08.12. 17:29 MEZ: all 20 rows of the four anchor series answer `operatingRevenue` without `totalRevenue`, so the run is in outage. **Follow-up review r3 L1:** a series with a row that answers `operatingRevenue` without `totalRevenue` takes the outage path on its own, also when the probe says off, so a staggered return (anchors first) keeps the protection; only series without any revenue field (BRVE-like) depend on the run decision. Such a row counts only at a period the last snapshot holds (review #190 M1): Yahoo then dropped a `totalRevenue` it had delivered. A sparse `operatingRevenue`-only row of a never-stored period is part of some firms' normal answer (ALA.TO quarter 2025-09-30, already empty in the 05.12. snapshot) and alone would freeze the firm on a normal day.

In an outage run, a series with the outage shape is resolved row by row (review round 1, M1): a row with `totalRevenue` takes it (a returning `totalRevenue` wins, also when it comes back for some rows only); a row without it follows the rules below. A series with `totalRevenue` in every row that answers revenue maps exactly as on `main`.

1. **Stored period** (same period end, same statement identity duration/currency/unit/basis as the last snapshot): the FTS bundle keeps the stored value in native currency (stored value / applied FX), never `operatingRevenue`. Hand-table cells carry the vendor value the table replaced (the table re-applies on its exact fingerprint); an annual conflict year carries the recorded FTS value from `meta.annualIncomeConflicts`. Only periods FTS actually answered are carried: the row has `operatingRevenue`, or a conflict record holds its FTS value. A stored value FTS never had came from quoteSummary; carrying it would add a period FTS lacked and flip the merge (found in the replay at NBTX).
2. **New period**: `operatingRevenue` only if the up to two newest earlier stored periods of the same firm and series that carry `operatingRevenue` match their stored board value within 0.5 %, and quoteSummary does not report the same period end more than 0.5 % apart (review round 1, M2). Otherwise rejected, with the reason `no-anchor`, `anchor-mismatch` or `quotesummary-mismatch`. Earlier fills never anchor.
3. Everything else stays null: never 0 (a literal 0 never fills), never an estimate.
4. **Board check** (review round 1, S1): the merge against quoteSummary picks its winner by the number of revenue periods, and the outage can move that number either way (a stored FTS year without an answer; a filled new year). Before the snapshot is written, `_revenueBoardCheck` compares every stored revenue period of the last snapshot with the candidate (native, after merge, hand tables and FX). A stored period may only leave at the old end of a series that gained a newer period end (window shift); a newer period end counts even when its cell is empty, for example a rejected fill (review round 2, M3). Any other change or loss keeps the stored fundamentals and updates price and market cap only, like the full-pull period guard (`fundamentalsRetainedReason` in German; on a stale-quarter reload: `reload-failed`). Exceptions: a held reporting-currency packet (own retention) and a forced currency repair (the stored envelope is the error being repaired; a warning line names the periods). A forced schema repair is retained, because 18 snapshots without any balance row stay schema-stale for good (T182). A snapshot that does not parse counts as no snapshot and self-heals with a full pull, outage or not (review round 2, M1).

Field names (T4): a filled cell is `{value, source: 'yahoo-fts-operatingRevenue-anchored'}` in `annual.annualRev[i]` / `timeseries.revenueQ[i]` (new value of the existing cell key `source`); a carried period gets `carriedForward: 'snapshot'` and keeps its original `fetchedAt` in `meta.statementPeriods.annualRev[i]` / `revenueQ[i]` (same key as the shares outage). Internal, not persisted: bundle key `_revenueFill`. Outage bundles are not written to the local FTS cache. New manifest fields in `_silentErrors` (per shard, summed by `scripts/merge-shard-manifests.js`): `revenueOutageTickers`, `revenueOutageKept`, `revenueOutageFilled`, `revenueOutageGuardRetained`, `revenueOutageGuardPeriods`, `revenueOutageNoAnchor`, `revenueOutageAnchorMismatch`, `revenueOutageQuoteSummaryMismatch`, `revenueOutageBlocked`, `revenueOutageUncovered`, `revenueOutageCarryNull`. Kept and filled are board outcomes (after the board check), the rejection counts are decisions of the FTS bundle. Run log: one WARN line `Yahoo FTS without totalRevenue: …`; the merged manifest line adds `revenue-outage(tickers/kept/filled/guard-retained/rejected)`. Canary `tests/yahoo-schema-canary.js`: `totalRevenue` missing with `operatingRevenue` present (in the latest annual row; once that row is back, in any older annual or quarterly row, review r3 L2) is a dated warning until 2026-12-22 inclusive (owner `screener-master`), afterwards a failure with "ALARM an Karl"; both missing fails at once.

## Method

- **Sample:** the 400 firms of the measurement (`sample.json`, mulberry32 seed 20261208, stratified by region × sector, 201 strata, √-proportional, ≥ 1 per stratum).
- **Stored history ("before"):** snapshots of the last good daily run 47534897135 (05.12.2026, artifact `snapshots`), local copy `snap0512\`.
- **One fresh fetch, reused for every side:** a real `pullAll` against live Yahoo on 08.12.2026 15:21–15:29 MEZ recorded every Yahoo answer (2,402 calls: 400 × FTS financials annual/quarterly, cash-flow, balance-sheet, quoteSummary, quote; 56 quoteSummary validator rejects with their coerced payload so the pipeline's salvage path replays exactly). 3,504 FTS income rows, 0 with `totalRevenue`. A first recording was discarded unused because it had not kept the validator payloads.
- **Pipeline replay ("after"):** the real `pullAll` of this branch and of `origin/main` (no fix), each fed only from the recording, clock frozen at the recording start, forced full pull (`FUNDAMENTALS_MAX_AGE_DAYS=0`), virtual files, the 05.12. snapshots as previous state. Revenue is compared per period end in native currency (`_storedRevenue`: value / applied FX); the growth figure with `lib/rev-growth-basis.js revGrowthLeg` (the export's labelling path). Harness: `C:\Users\Anwender\.codex\t\yahoo-revenue-1208\replay\pipeline-replay.js`, comparison `diff.js`. This replay is the evidence for the board.
- **Mapper level:** `node scripts/yahoo-revenue-outage-before-after.js <recording.json> <snapshot dir> <sample.json> [out.json]` runs the production `mapFTSToAnnual` / `mapFTSToQuarterly` with the stored and quoteSummary context on the same recording. Its "0 changed" is near-certain by construction (the bundle carries the stored value) and cannot see a merge winner flip; it is a consistency check of the resolver only.

## Results (code after review round 2; identical to round 1 on the recording)

### Pipeline replay, branch (396 firms reached the write; 4 skipped as small caps on both sides: SXE.AX, AUTN.SW, ECOR3.SA, 1333.HK)

| Stored periods (05.12.) | Annual | Quarterly | Total |
|---|---|---|---|
| compared | 1,558 | 1,607 | 3,165 |
| same value | 1,552 | 1,605 | 3,157 |
| held hand-table cell, still held (null) | 5 | 2 | 7 |
| **value changed** | **0** | **0** | **0** |
| left at the old end (window shift) | 1 | 0 | 1 |

The one period no longer on the series: ELD.AX FY 2022-09-30 drops out of the four-year window because FY 2026-09-30 arrives (fill below). BRVE (pre-revenue firm, stored annual revenue 0, no `operatingRevenue` in any row) would have lost its stored 0; the board check retained the firm instead (price-only update). Against the replay before review round 1, 399 of 400 snapshots are identical apart from the quality timestamp; only BRVE differs. After review round 2 all 400 snapshots are identical to round 1 (apart from the quality timestamp): the recording has no probe answer, so the outage handling stays on; with stand-in probe rows that answer `operatingRevenue` only (outage on by the probe) all 400 are identical too.

Run log line of the replay: `Yahoo FTS without totalRevenue: 396 tickers; on the board 3163 stored periods unchanged, 5 new periods filled from anchored operatingRevenue; 1 tickers retained by the revenue guard (1 stored periods would have moved, e.g. BRVE 2025-12-31); new periods left empty: 4 without an earlier anchor, 0 anchor off by more than 0.5 %, 0 off quoteSummary by more than 0.5 % (…); 0 stored periods with another statement identity, 12 stored periods without an FTS answer left to quoteSummary, 0 hand-table cells without a vendor value left empty`.

New periods on the boards' series: 5 filled (below), 4 new quarters from quoteSummary where quoteSummary wins the merge, 4 rejected without an earlier anchor (RY FY 2022-10-31, AJB.L FY 2022-09-30, ALA.TO Q 2025-09-30, TGN.RO Q 2025-03-31: periods older than every stored one; they stay empty).

Growth figure (`revGrowthLeg`): 386 firms unchanged, **0 moved on the same period with the same source**, 10 show another figure:
- 4 newer quarter from a fill (MBRF3.SA, 6645.T, AFG.OL, MTG-B.ST) and 1 newer quarter from quoteSummary (002647.SZ, FY 2025 → Q2 2026);
- ELD.AX: same fiscal year 2026-09-30, now from the filled value instead of the recorded newer-year record (+25.58 % → +25.24 %);
- 3 firms without a growth figure on 05.12. get one (2638.HK, ITB.DE, DPLM.L);
- 139130.KS falls back to an **older** period: its newest quarter row 2026-09-30 has no `operatingRevenue` and stays empty, so the figure moves from Q2 2026 (+7.45 %) to FY 2025 (−0.16 %, labelled with its period). `main` does the same.

### All filled periods (fewer than 20 exist; anchor delta = operatingRevenue / stored board value − 1)

| Firm | Series | Period end | Filled value | quoteSummary same period | Anchors | Growth 05.12. → after |
|---|---|---|---|---|---|---|
| MBRF3.SA | quarter | 2026-09-30 | 41,424,167,000 BRL | 41,424,167,000 (0.000 %) | 2026-06-30 0.000 %, 2026-03-31 0.000 % | +4.94 % (Q2) → −0.82 % (Q3) |
| ELD.AX | year | 2026-09-30 | 3,989,972,000 AUD | 4,000,644,000 (−0.267 %) | 2025-09-30 0.000 %, 2024-09-30 0.000 % | +25.58 % (recorded newer year) → +25.24 % |
| 6645.T | quarter | 2026-09-30 | 215,400,000,000 JPY | 215,400,000,000 (0.000 %) | 2026-06-30 0.000 %, 2026-03-31 0.000 % | +26.06 % (Q2) → +5.60 % (Q3) |
| AFG.OL | quarter | 2026-09-30 | 8,881,000,000 NOK | 8,881,000,000 (0.000 %) | 2026-06-30 0.000 %, 2026-03-31 0.000 % | +15.93 % (Q2) → +13.82 % (Q3) |
| MTG-B.ST | quarter | 2026-09-30 | 2,988,000,000 SEK | 2,988,000,000 (0.000 %) | 2026-06-30 0.000 %, 2026-03-31 0.000 % | +1.86 % (Q2) → +0.03 % (Q3) |

All five pass the quoteSummary check (ELD.AX −0.267 % is inside 0.5 %).

### Mapper level (same recording, 399 firms answered; VITL.TO resolves only through the pipeline's TSX class probe)

Stored periods in the answer: annual 1,565, quarterly 1,476; carried with the stored value 1,561 + 1,468 (of them 113 + 5 with a hand-table or conflict vendor value that differs from the board value and is re-applied downstream), changed 0 (by construction, see Method), not answered by FTS 5 + 8. New periods: 33 annual, 73 quarterly; filled 1 + 4, rejected without anchor 2 + 2, anchor mismatch 0, quoteSummary mismatch 0, no `operatingRevenue` 30 + 67 (mostly rows older than the stored window).

### Return of `totalRevenue` (review round 2, M2; synthetic recording)

The same recording with `totalRevenue = operatingRevenue` set on every FTS row that answers `operatingRevenue` (3,047 rows) and probe rows with `totalRevenue`: the branch decides "off for this run", and all 400 snapshots are identical to `origin/main` on the same recording (apart from the quality timestamp), BRVE included. Rows without `operatingRevenue` keep no `totalRevenue`, as for BRVE, SMMT and PDIDB.AX.

### Staggered return, anchors first (follow-up review r3 L1; synthetic recording of the reviewer)

The 08.12. recording plus NVDA/TSM rows with `totalRevenue`, every other firm as on 08.12.: the probe says off.

| | Tag 1623 (`main` after #189) | Follow-up |
|---|---|---|
| stored periods changed | 133 (annual 17, quarterly 116) | **0** |
| stored periods lost | 149 (annual 33, quarterly 116) | 2 (ELD.AX FY2022 window shift; BRVE stored 0 becomes empty as on `main`, no revenue field so no evidence) |
| firms at the period-regression guard | 257 | 0 |
| new periods filled | 0 | 5 (as on the outage day) |

Against the outage-day replay of the follow-up, 399 of 400 snapshots are identical (only BRVE). On the 08.12. recording itself the follow-up is identical to `main` after #189 (400 of 400; the probe has no answer there and stays on), and on the synthetic return day identical to `main` before #189 (400 of 400).

### Without the fix (`origin/main`, same recording)

257 of 396 firms hit the full-pull period-regression guard (the FTS bundle without revenue loses its periods), only 139 were written. Across all firms, 133 stored periods changed value and 149 disappeared (98 firms), for example 601398.SS (ICBC) quarters −3.4 % and −4.3 %, WCP.TO −3.0 %: the silent switch to the quoteSummary basis. The real daily run does not even get there: the canary stops it.

### Synthetic cases of review round 1 (test data, real `pullAll`, `tests/fts-revenue-outage-fill.test.js`)

| Case | Without the round-1 fixes | Now |
|---|---|---|
| S1 (a): oldest stored FTS year comes back without any field, FTS 4 against quoteSummary 4 at a 10 % lower basis | stored 1200/1100/1000/900/800 → 1080/990/900/810, log said "kept" | retained, stored values unchanged, counted as guard-retained |
| S1 (b): quoteSummary had won with one conflict year; a filled new year makes FTS win 5:4 | conflict year 990 → 900 (−9.1 %) | retained, stored values unchanged |
| M1: `totalRevenue` returns for the newest year only | stored years → quoteSummary basis (−10 %), no warning line | stored years kept, the returned year taken, warning line present |
| M2: quoteSummary reports the new year 10 % apart | filled | rejected (`quotesummary-mismatch`), stored years unchanged |
| r2 M1: truncated snapshot on an outage day | ticker failed every day, snapshot not healed | written, snapshot healed |
| r2 M2: normal day, quarterly rows without any revenue field, FY2025 restated 1200 → 1230, new FY2026 1300 | retained (price only) on every run | 1300/1230/1100/1000 as on `main` |
| r2 M2: a firm retained on the outage day, next run with `totalRevenue` | (new case) | written with 1300/1200/1100/1000/900 |
| r2 M3: new FY2026 rejected by quoteSummary, FY2021 leaves the window, FY2022-2025 unchanged | retained ("2021 800 -> null") | written, FY2026 empty |
| r2 L1: new quarter 10 % off quoteSummary; forced currency repair | untested | rejected; repair written with a warning line |

Each case has a break-once in the test that removes the fix on an in-memory source copy and shows the old behaviour.

## Limits and open points

- **Retained firms stay on their old figures** during the outage for as long as the board check finds a moving stored period (BRVE in the sample: 1 of 396). They are counted (`revenueOutageGuardRetained`, run log, merged manifest line) and carry the German reason in `fundamentalsRetainedReason`, which no export reads yet. A manual full pull does not override the check (follow-up).
- **Run-level decision:** it rests on the two canary anchors. Assumption (80 %): on a normal day no NVDA or TSM financials row answers `operatingRevenue` without `totalRevenue`; if one did, the outage handling would stay on and could hold a firm whose stored revenue moves. Each run logs its decision with the evidence row (`Yahoo revenue outage: on|off for this run`). The probe costs four FTS requests per shard and runs only when some ticker's answer has the outage shape.
- **quoteSummary check and conflict-basis firms:** a firm whose FTS and quoteSummary bases differ systematically (banks, insurers) gets no fill when quoteSummary reports the new period, even if the anchors match; the period stays empty until `totalRevenue` returns. A ratio-consistent check (quoteSummary/stored at the anchors against quoteSummary/operatingRevenue at the new period) would keep those fills; follow-up.
- **Trailing (TTM) revenue:** `lib/fcf-ttm.js` reads FTS `trailingTotalRevenue`, which Yahoo also dropped. The `yahoo-fts-ttm` FCF margin therefore keeps its last stored entry and ages out after 100 days (`vendor-no-ttm`). Follow-up: read `trailingOperatingRevenue` behind the same anchor.
- **Second tier quoteSummary:** quoteSummary still serves `totalRevenue` (375 of 396 firms in the measurement) and sometimes a newer quarter than FTS (NVDA 2026-10-31). When a new FTS row has no `operatingRevenue` and the FTS bundle keeps winning the merge on its carried periods, the quoteSummary value of that period is dropped and the period stays empty (139130.KS; on `main` too). Using quoteSummary as an anchored source for new periods is a follow-up (review round 2, L2).
- **Provenance in the export:** `source` sits in the snapshot cell only; the export and findash do not mark a filled value yet (G2 "Quelle und Stand vermerkt"). Follow-up.
- **Duplicate stored period ends** (review L5): an end stored twice is dropped from the stored context and then counts as a new period, so it could be filled. Rare; follow-up.
- **Anchor blind spots** (from the measurement): a single-quarter definitional jump the anchor cannot see (PAGS, SMR, CLF) is now caught when quoteSummary reports that quarter; without a quoteSummary value it is not.
- A stored period FTS did not answer (12 in the replay) is left to quoteSummary, as on a normal day without that row; the board check then confirms the board value did not move.
- Side finding, not from this change: GFI gets quarters 2015 to 2021 from quoteSummary in ZAR magnitude under USD on `main` and on the branch alike (review L7); separate check.
- The replay uses the clone's `fx-rates.json` (05.12.) and a frozen clock; price-driven fields are not compared, revenue is compared in native currency.
