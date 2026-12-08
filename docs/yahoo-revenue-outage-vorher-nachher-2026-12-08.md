> **Auf einen Blick: Mit der Änderung behält während des Yahoo-Umsatzausfalls jede gespeicherte Umsatzperiode ihren Wert (0 von 3.165 Perioden in einer Stichprobe von 400 Firmen verändert), und neue Perioden kommen nur dazu, wenn der Ersatzwert an den (bis zu zwei) letzten gespeicherten Perioden derselben Firma auf 0,5 % genau stimmt.**
>
> - Neu gefüllt wurden 5 Perioden (1 Geschäftsjahr, 4 Quartale); alle 5 stimmen mit dem Umsatz aus Yahoos zweitem Endpunkt (quoteSummary) überein (4 exakt, ELD.AX −0,27 %). 4 neue Perioden blieben leer, weil es keine ältere gespeicherte Periode zum Abgleich gab.
> - Die Umsatzwachstumszahl ändert sich bei 386 von 396 Firmen nicht; bei 10 Firmen kommt sie aus einem neueren Zeitraum, nie aus einem veränderten alten Wert.
> - Ohne die Änderung (Stand `main`, dieselbe Aufzeichnung) hätten 98 Firmen gespeicherte Umsätze verändert oder verloren (zum Beispiel ICBC −3 bis −4 % durch den Wechsel auf die quoteSummary-Basis), und 257 Firmen wären am Wächter für Periodenrückschritte hängen geblieben.

# Yahoo revenue outage 08.12.2026: before/after

## Why

Since 08.12.2026 Yahoo's fundamentals-timeseries endpoint (FTS) serves no `totalRevenue` for any ticker (annual, quarterly, trailing); `operatingRevenue` stays. Daily runs 48064968979 and 48067463338 stopped at the schema canary (`NVDA/TSM.FTS.financials.totalRevenue expected finite number, got null`). Without a fix, an FTS income bundle without revenue loses the merge against quoteSummary, whose revenue basis differs for many firms (banks, insurers, conflict years), so boards would switch basis silently. Measurement: `C:\Users\Anwender\.codex\t\yahoo-revenue-1208\ergebnis.md` (operatingRevenue matches the stored revenue within 0.5 % for 93.1 % of firm-periods, not for every firm: CZR −11 %, SUZB3.SA +20 %).

## What the change does

Only when an FTS series carries no `totalRevenue` in any row (the outage); otherwise the mapping is byte-identical to `main`, so a returning `totalRevenue` wins automatically.

1. **Stored period** (same period end, same statement identity duration/currency/unit/basis as the last snapshot): the FTS bundle keeps the stored value in native currency (stored value / applied FX), never `operatingRevenue`. Hand-table cells carry the vendor value the table replaced (the table re-applies on its exact fingerprint); an annual conflict year carries the recorded FTS value from `meta.annualIncomeConflicts`, so merge winner and conflict record stay as on 05.12. Only periods FTS actually answered are carried: the row has `operatingRevenue`, or a conflict record holds its FTS value. A stored value FTS never had came from quoteSummary; carrying it would add a period FTS lacked and flip the merge (found in this replay at NBTX: three stored years moved by 9 to 61 % before the rule; the rule has a break-once in the test).
2. **New period**: `operatingRevenue` only if the up to two newest earlier stored periods of the same firm and series that carry `operatingRevenue` match their stored board value within 0.5 %. No such period: rejected. Earlier fills never anchor.
3. Everything else stays null: never 0 (a literal 0 never fills), never an estimate.

Field names (T4): a filled cell is `{value, source: 'yahoo-fts-operatingRevenue-anchored'}` in `annual.annualRev[i]` / `timeseries.revenueQ[i]` (new value of the existing cell key `source`); a carried period gets `carriedForward: 'snapshot'` and keeps its original `fetchedAt` in `meta.statementPeriods.annualRev[i]` / `revenueQ[i]` (same key as the shares outage). Internal, not persisted: bundle key `_revenueFill`. Outage bundles are not written to the local FTS cache. Run log: one WARN line `Yahoo FTS without totalRevenue: …` with kept / filled / rejected / blocked / uncovered counts. Canary `tests/yahoo-schema-canary.js`: `totalRevenue` missing with `operatingRevenue` present is a dated warning until 2026-12-22 inclusive (owner `screener-master`), afterwards a failure with "ALARM an Karl"; both missing fails at once.

## Method

- **Sample:** the 400 firms of the measurement (`sample.json`, mulberry32 seed 20261208, stratified by region × sector, 201 strata, √-proportional, ≥ 1 per stratum).
- **Stored history ("before"):** snapshots of the last good daily run 47534897135 (05.12.2026, artifact `snapshots`), local copy `snap0512\`.
- **One fresh fetch, reused for both sides:** a real `pullAll` against live Yahoo on 08.12.2026 15:21–15:29 MEZ recorded every Yahoo answer (2,402 calls: 400 × FTS financials annual/quarterly, cash-flow, balance-sheet, quoteSummary, quote; 56 quoteSummary validator rejects with their coerced payload so the pipeline's salvage path replays exactly). 3,504 FTS income rows, 0 with `totalRevenue`. A first recording was discarded unused because it had not kept the validator payloads.
- **Pipeline replay ("after"):** the real `pullAll` of this branch and of `origin/main` (no fix), each fed only from the recording, clock frozen at the recording start, forced full pull (`FUNDAMENTALS_MAX_AGE_DAYS=0`), virtual files, the 05.12. snapshots as previous state. Revenue is compared per period end in native currency (`_storedRevenue`: value / applied FX); the growth figure with `lib/rev-growth-basis.js revGrowthLeg` (the export's labelling path; the 05.12. values reproduce the live export exactly for the five fill firms). Harness: `C:\Users\Anwender\.codex\t\yahoo-revenue-1208\replay\pipeline-replay.js`, comparison `diff.js`.
- **Mapper level:** `node scripts/yahoo-revenue-outage-before-after.js <recording.json> <snapshot dir> <sample.json> [out.json]` runs the production `mapFTSToAnnual` / `mapFTSToQuarterly` with the stored context on the same recording (exit 1 if a stored value changes).

## Results

### Pipeline replay, branch (396 firms written; 4 skipped as small caps on both sides: SXE.AX, AUTN.SW, ECOR3.SA, 1333.HK)

| Stored periods (05.12.) | Annual | Quarterly | Total |
|---|---|---|---|
| compared | 1,558 | 1,607 | 3,165 |
| same value | 1,551 | 1,605 | 3,156 |
| held hand-table cell, still held (null) | 5 | 2 | 7 |
| **value changed** | **0** | **0** | **0** |
| no longer on the series | 2 | 0 | 2 |

The two periods no longer on the series: ELD.AX FY 2022-09-30 drops out of the four-year window because FY 2026-09-30 arrives (fill below); BRVE FY 2025-12-31 stored 0 (pre-revenue firm, no `operatingRevenue` in any row) is empty now, exactly as on `main`.

Run log line of the replay: `Yahoo FTS without totalRevenue: 396 tickers; 3017 stored periods kept, 5 new periods filled from anchored operatingRevenue, 4 new periods left empty by the anchor, 0 stored periods with another statement identity left empty, 13 stored periods without an FTS answer left to quoteSummary`.

New periods on the boards' series: 5 filled (below), 4 new quarters from quoteSummary as on any day, 4 rejected by the anchor (RY FY 2022-10-31, AJB.L FY 2022-09-30, ALA.TO Q 2025-09-30, TGN.RO Q 2025-03-31: periods older than every stored one, so no earlier anchor; they stay empty).

Growth figure (`revGrowthLeg`): 386 firms unchanged, **0 moved on the same period**, 10 moved to a newer period: the 5 fills, 4 with other new data (a quoteSummary period or a recorded newer fiscal year: 002647.SZ, 2638.HK, ITB.DE, DPLM.L), and 139130.KS, whose newest quarter row 2026-09-30 has no `operatingRevenue` (stays empty), so its figure falls back to FY 2025 (−0.16 %, labelled with its period) instead of Q2 2026 (+7.45 %).

### All filled periods (fewer than 20 exist; anchor delta = operatingRevenue / stored board value − 1)

| Firm | Series | Period end | Filled value | quoteSummary same period | Anchors | Growth 05.12. → after |
|---|---|---|---|---|---|---|
| MBRF3.SA | quarter | 2026-09-30 | 41,424,167,000 BRL | 41,424,167,000 (0.000 %) | 2026-06-30 0.000 %, 2026-03-31 0.000 % | +4.94 % (Q2) → −0.82 % (Q3) |
| ELD.AX | year | 2026-09-30 | 3,989,972,000 AUD | 4,000,644,000 (−0.267 %) | 2025-09-30 0.000 %, 2024-09-30 0.000 % | +25.58 % (recorded newer year) → +25.24 % |
| 6645.T | quarter | 2026-09-30 | 215,400,000,000 JPY | 215,400,000,000 (0.000 %) | 2026-06-30 0.000 %, 2026-03-31 0.000 % | +26.06 % (Q2) → +5.60 % (Q3) |
| AFG.OL | quarter | 2026-09-30 | 8,881,000,000 NOK | 8,881,000,000 (0.000 %) | 2026-06-30 0.000 %, 2026-03-31 0.000 % | +15.93 % (Q2) → +13.82 % (Q3) |
| MTG-B.ST | quarter | 2026-09-30 | 2,988,000,000 SEK | 2,988,000,000 (0.000 %) | 2026-06-30 0.000 %, 2026-03-31 0.000 % | +1.86 % (Q2) → +0.03 % (Q3) |

### Mapper level (same recording, 399 firms answered; VITL.TO resolves only through the pipeline's TSX class probe)

Stored periods in the answer: annual 1,565, quarterly 1,476; carried with the stored value 1,561 + 1,468 (of them 113 + 5 with a hand-table or conflict vendor value that differs from the board value and is re-applied downstream), **changed 0**, not answered by FTS 5 + 8. New periods: 33 annual, 73 quarterly; filled 1 + 4, rejected without anchor 2 + 2, no `operatingRevenue` 30 + 67 (mostly rows older than the stored window). The 12 more carried periods than in the pipeline line belong to the 4 small caps the pipeline skips after mapping.

### Without the fix (`origin/main`, same recording)

257 of 396 firms hit the full-pull period-regression guard (the FTS bundle without revenue loses its periods), only 139 were written. Across all firms, 133 stored periods changed value and 149 disappeared (98 firms), for example 601398.SS (ICBC) quarters −3.4 % and −4.3 %, WCP.TO −3.0 %: the silent switch to the quoteSummary basis. The real daily run does not even get there: the canary stops it.

## Limits and open points

- **Trailing (TTM) revenue:** `lib/fcf-ttm.js` reads FTS `trailingTotalRevenue`, which Yahoo also dropped. The `yahoo-fts-ttm` FCF margin therefore keeps its last stored entry and ages out after 100 days (`vendor-no-ttm`). Follow-up: read `trailingOperatingRevenue` behind the same anchor. Not changed here.
- **Second tier quoteSummary:** quoteSummary still serves `totalRevenue` (375 of 396 firms in the measurement) and sometimes a newer quarter than FTS (NVDA 2026-10-31). Using it as an anchored source for new periods is a follow-up, out of scope.
- **Manifest counters:** the counts are in the run log only (WARN line), not in `_silentErrors` and not merged by `scripts/merge-shard-manifests.js`. Follow-up if the outage lasts.
- **Anchor blind spots** (from the measurement): a single-quarter definitional jump the anchor cannot see (PAGS, SMR, CLF) and borderline 0.5–1 % cases. In this replay no fill was off against quoteSummary by more than 0.27 %.
- A stored period FTS did not answer (13 in the replay) is left to quoteSummary, as on a normal day without that row; the value can then come from quoteSummary.
- The replay uses the clone's `fx-rates.json` (05.12.) and a frozen clock; price-driven fields are not compared, revenue is compared in native currency.
