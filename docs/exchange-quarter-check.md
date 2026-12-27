# Exchange cross-check: pair guard and fill of 2025-09-30 (Tag 1403, G2b)

`lib/exchange-quarter-check.js` compares the vendor's quarterly revenue with the exchange store
(`docs/exchange-quarters-store.md`, Tag 1399). **Committed mode: `fill-only`** (`configs/exchange-quarter-policy.json`, P71).
Readers see eligible fills of empty 2025-09-30 cells and a withheld cell only where S1 (`withholdThenFill`) pairs it with a fill; the measurement runs in mode `shadow` through `scripts/exchange-check-report.js`.

## Modes and placement

| Mode | Who | Effect |
|---|---|---|
| `off` | nobody since P71 (the committed mode before) | strips the step's own markers (none exist) and returns the identical object |
| `shadow` | `scripts/exchange-check-report.js` only | computes the result, returns the snapshot unchanged |
| `fill-only` | every reader (committed, P71) | applies eligible fills at read time; withholds only together with a fill (S1, `withholdThenFill`) |
| `active` | nobody yet (G2c = the one-line switch in the policy) | applies guard and fill at read time |

- Read time only: `prepareSnapshot` (`lib/yahoo-q4-known-cases.js`) appends the step after the zero guard, so
  scoring, board history, the findash and Rule-of-40 exports and the stale-quarter reload all go through it.
  The pull calls `prepareSnapshot(snap, { atPull: true })` and never runs it: a persisted fill or guard null
  would make `historyIsThinner` reject the next reload (critique 2; reproduced in
  `tests/exchange-quarter-check-wiring.test.js`).
- Every mode first removes the step's own markers (`financialMissing.reasonCode` `exchange-pair-mismatch` /
  `exchange-annual-mismatch` / `exchange-quarter-mismatch`, `exchangeFill`, `meta.exchangeCheck`) and restores the original vendor cells, so
  a mode change leaves no residue.
- Store missing, unreadable or older than 8 days before the snapshot (2 days between 15.10. and 20.11.): every
  row of that market is `unchecked`, one `::warning::` per process (`store-old` included), never a reader failure.
  With a fresh store, a company with neither an own run read nor any observations is `unchecked(no-own-read)`;
  an older own read is `unchecked(store-old)`. The runtime summary counts these separately and emits no
  `::warning::` for `no-own-read`.
- Hand tables keep authority: a ticker with any case in `configs/financial-known-cases.json` or
  `configs/yahoo-q4-known-cases.json`, or any foreign marker on a revenue cell, is `unchecked(hand-table)`.
- No file under `src/scoring/` changes. Feeding Eastmoney values into scoring is the route `scripts/build-cnannual.js`
  lines 8-18 describe as a seal question for `run-screener.js`; this step does not touch the sealed loader, it
  is a data-layer repair in the unsealed overlay like #398-#403, and its withholding (`active`) stays off until a reviewed switch.

## Guard

- Comparison in statement currency (stored value / `meta.fxRateApplied`), tolerance
  max(0.1 % of the exchange value, half the printed unit: 0.005 CNY, 500 TWD), one revenue line per company
  (China general: the line that matches the newest vendor quarter, `TOTAL_OPERATE_INCOME` on a tie).
- Pairs are the ones scoring forms: `jahresVergleichIdx(s, 'revenueQ', i)` with `quelle: 'datum'`. If either
  quarter of a pair misses the exchange figure, the OLDER quarter is withheld. The newest quarter is never
  withheld (j > i >= 0), so `latestReportedQuarter` does not move.
- Securities firms (Eastmoney `SINCOME`, MOPS `收益合計`) are their own stratum: a pair is mixed only when the
  vendor/exchange ratio of its two quarters differs by more than the tolerance. Banks and insurers (Yahoo industry
  `Banks*`, `Insurance*`, `Financial Conglomerates`) stay unchecked.
- When the level pair is withheld, the annual pair the growth figure falls back to (`revGrowthLeg`) is compared
  with the exchange full years (2025-12-31, 2024-12-31; undated vendor years by value). If it does not agree or
  cannot be checked, the growth figure is withheld entirely: every annual revenue cell older than the newest and
  a recorded newer fiscal year (`meta.annualRevNewerYear`, kept in place as null) are withheld. This also
  removes the older years from the margin, SBC and gross-margin readers of `annualRev`, so a row can lose its
  rank (11 securities firms in the active sandbox of 02.10.); **open decision before G2c**: null only the
  growth inputs, or accept the row exit (the same check runs when a withheld fill-period cell takes the
  quarterly leg away).
- H-share and other twin listings are not guarded; the shadow report counts board rows that look like twins.

## Fill of 2025-09-30

All must hold: China general or Taiwan general; the vendor cell exists, is empty and is not the newest; no
restatement signal in the store (a key with more than one observation); the vendor's 2025 quarters equal the
newest board-history vintage before 2026-08-01 (statement currency; no row there = no fill; a vendor 2025
quarter that vintage does not carry = `baseline-quarter-missing`, no fill); the store has a
single quarter for every vendor period end and every present vendor quarter agrees; exchange Q3 > 0; once the
store holds the next-year quarter (Q3-2026), the Q3-2025 observation must carry a confirmation whose
`UPDATE_DATE` is a real calendar day on or after the Q3-2026 notice date (Taiwan: Q3-2025 then comes from the
Q3-2026 filing's comparative). China also blocks two risk signals from stored date fields only (sd-quellen
12.11.2026): the first stored confirmation's `UPDATE_DATE` is not before the Q3-2026 notice (`november-read-late`;
the notice is a Beijing day) or differs from the 9M observation's own notice date (`rewritten-before-first-read`).
The fetch time is not checked, and an equal date does not prove that no new version appeared on that day. These
lower the risk of a mixed basis of 9M and H1; they do not prove a common basis (Codex R-pr124 R3 P1: an unchanged 9M only gives
dH1 + dQ3 = 0). A fill without a July row was built and withdrawn for that reason; it needs the comparable Q3-2025
single quarter printed in the Q3-2026 report. Duplicate vendor quarter ends block (`duplicate-quarter-end`).
The cell then carries `exchangeFill` (native value, line, derivation `9M-H1` or `printed-quarter`,
operands with notice dates, source, original vendor row, reason). When the vendor later delivers the quarter, an
agreeing value stays untouched; a disagreeing one is withheld wherever it sits (`exchange-quarter-mismatch`,
general stratum, never the newest cell; in November it is the year-ago partner of the newest quarter and carries
the pair code), and counted (`vendor-delivered-disagrees`, a `::warning::` on the summary line). "Later" is
proven against the baseline vintage: the company has a row there and the quarter is absent or null in it. A
fill-period cell the baseline already carried was delivered on time: outside a pair it stays untouched (G1) and is
only counted; without a baseline row nothing is withheld on this ground. (Review of deddc959d3: on the data of
02.10.2026 the broader rule held 8 on-time cells, at least 4 of them correct; 003816.SZ and 601038.SS with a vendor
value of 0 are real wrong values and go on the false-hold list for G2c and the hand table.)

### Printed check without a July row (K2, switch `printedQ3Check`)

`printedQ3Check: true` in `configs/exchange-quarter-policy.json` opens exactly one block: a China 2025-09-30 fill
that every guard above lets through and that stops only at `no-baseline` (`otherwiseFillable`). It then fills when
the CNINFO Q3-2026 report in the shadow store `external-data/exchange-quarters/cn-printed.json` (written only by
`scripts/fetch-cn-printed.js`, parsed by `scripts/cn-printed-parser.js`) prints a comparable Q3-2025 quarter that
contains the value being filled: the latest observation, still anchored to today's Eastmoney 9M and H1, must be
`agree` with Eastmoney's prior 9M − H1 in `scripts/cn-printed-shadow-report.js` (`printedEvidence`: adjusted column
when restated, otherwise the rounding interval inverted from the printed growth), the filled value itself (the
chosen line, `TOTAL_OPERATE_INCOME` on a tie) must lie in that band, and the notice day must be before the snapshot
day. The filled number is the Eastmoney value, never the printed one; derivation `printed-check`, the cell's
`exchangeFill.printedCheck` names the report (announcement, URL, notice day, band), and the reason adds the CNINFO
report and its notice day. `printed-only`, `mixed-basis`, unparsed, missing or late reports keep `no-baseline` and
record `fill.printedCheck.status`. Only `lib/exchange-quarter-check.js` reads the shadow store
(`tests/cn-printed-shadow-guard.test.js`), and only when the switch is on (`defaultContext().printed`;
`loadStores` still returns cn and tw only). `false` restores the previous result and snapshot exactly. Measurement
and gate: `docs/REPORT-K2-cn-printed-fill.md`.

### Taiwan printed check without a July row (K2-TW, switch `printedQ3CheckTw`)

`printedQ3CheckTw: true` opens the same single block for Taiwan: a 2025-09-30 fill that every guard above lets through
and that stops only at `no-baseline`. It fills when the MOPS season of Q3 2026 (`115Q3`, already required to print a
prior-year quarter by the November rule) prints the comparable prior-year quarter (column `114年第3季`), that print
agrees with the filled MOPS single quarter within the fill tolerance (0.1 %, floor 500 TWD), and the season's first
stored confirmation is on or before the snapshot day (`asOf`, else `fetchedAt`). The filled number is the MOPS single
quarter the store derives (`taiwanSingleQuarters`); while the store prefers the newer filing's comparative it is that
print, so the agreement holds by construction and keeps the fill closed if the derivation changes. Derivation stays
`printed-quarter`; `exchangeFill.printedCheck` (source `MOPS`) names season, line, column, the printed figure and the
first read, and the reason adds the season, line, column and printed figure as MOPS shows them. A missing season
(`no-printed-report`), a late read (`read-after-snapshot`) or a disagreeing print (`fill-value-differs-from-print`)
keep `no-baseline`; every other block is unchanged. It is a switch of its own, so Taiwan rolls back without the China
path; `false` restores the previous result and snapshot exactly. Measurement: `docs/REPORT-K2-tw-printed-fill.md`.

### Withhold then fill (S1, switch `withholdThenFill`)

`withholdThenFill: true` covers a company whose only vendor/exchange disagreements are acceleration legs: no level
pair, no fill-period cell (of the 22 A-shares of 21.11.2026 with Yahoo's Q2-2025 off Eastmoney and Q3-2025 empty, so the
board fell back to fiscal 2025, 12 carry the printed proof below and change; the other 10 stay blocked). Those cells are withheld with the usual `exchange-pair-mismatch` marker and the
acceleration reason, and the fill check above runs on that withheld state with every guard unchanged. Only if it
yields a fill does the result become `would-fill` with a non-empty `withhold` (and `fill.afterWithhold` naming the
withheld periods); `applyResult` then withholds first and fills second, also in `fill-only` mode. A blocked fill
leaves the result `would-withhold` and the snapshot untouched, exactly as before. Since the withheld cell is the one the July baseline would otherwise vouch for, the fill also needs the printed proof of the next year's Q3 report (CNINFO `printedCheck`, MOPS `twPrintedCheck`); without it `withholdThenFillBlocked` records why (review 23.11.). S1 also needs the K2 switch of its market (China `printedQ3Check`, Taiwan `printedQ3CheckTw`): with that switch off S1 does nothing for that market (`withholdThenFillBlocked: printed-switch-off`) and the other market is unaffected (review 05.12., N-b). The withheld cell's reason names its quarter ("Vorjahresquartal 2. Quartal 2025 ausgeblendet: …"). `false` restores the previous result
and snapshot exactly. Measurement: `docs/REPORT-S1-withhold-then-fill.md`.

Store age is measured per company: the newest run that read one of the company's own keys again (China: a
listed period the company has and is not absent for; Taiwan: an entry in the run's `read` list) must be within
the limit of the snapshot's fetch time. A newer run that did not read the company (partial Taiwan pass) does not
make an older own read fresh: that row stays `unchecked(store-old)`. A store whose newest run is too old is old
for every row, including companies never read. In a fresh store, no own run read and no non-empty observation
list (Taiwan `seasons`, China `ytd`) means `unchecked(no-own-read)`: the source has never delivered the company.
The 25 Taiwan cases found on 07.10.2026 comprise 23 with `no-line` and two with `bad-id` (`1312A.TW`, `2002A.TW`).
Observations without a matching run read are inconsistent and conservatively remain `unchecked(store-old)`.

**Taiwan after the last MOPS read (W17, switch `keepClosedTw`).** The age limit guards against a report that came out after
our last read. The third quarter of 2025 is printed for the last time in the report on the third quarter of 2026. So a
Taiwan row stays checked and filled however old its read is when both hold: the stored `115Q3` report prints the prior-year
quarter, and its revenue from January to September equals the government open data
(`external-data/tw-openapi/income.json`) to the thousand. The open data carry the newest version of that report; a corrected
one ends the rule for the company. On 25.12.2026 both figures are equal for 349 of 349 companies that have them.
Every other guard is unchanged: the vendor's own cell wins, a vendor quarter of a growth pair that misses the stored figure
blocks the fill (one of the acceleration leg does not, as before),
and so does a vendor quarter the store does not hold (`store-period-missing`): **the fills end when the vendor shows the
fourth quarter of 2026.** Growth then compares the fourth quarters; acceleration loses one leg where the vendor still lacks
the third quarter of 2025. No open data figure is shown.
Limits: the rule reads no day of the open data. While their income table is refused, a corrected report would not be seen; the
fetch is red on every such day and names the newest stored table. A correction of the 2025 column alone is seen by neither.
**`false` is no way back** once the last MOPS read is more than 8 days old: it takes all fills away. The way back is to revert
the change with its MOPS call.

Both reasons carry `whyText`; `no-own-read` also carries the sorted unique `noDataCodes` from the entry's
`noData`. German labels: `no-own-read` = "Börsenquelle hat diese Firma noch nie geliefert";
`store-old` = "Der letzte Abruf der Börsenquelle für diese Firma ist älter als die Frist".

## Reason texts (German, `financialDataReasons`)

- level pair: "Quartalsvergleich ausgeblendet: Das Vorjahresquartal des Datenanbieters weicht von der Börsenmeldung ab (vermutlich berichtigte Vorjahreszahlen). Gezeigt wird der Jahreswert."
- level pair, no annual figure: "Quartalsvergleich ausgeblendet: Das Vorjahresquartal des Datenanbieters weicht von der Börsenmeldung ab (vermutlich berichtigte Vorjahreszahlen). Ein Jahreswert liegt nicht vor, deshalb wird kein Umsatzwachstum gezeigt."
- delivered fill-period quarter off the exchange: "Quartalsumsatz ausgeblendet: Der nachgelieferte Wert des Datenanbieters weicht von der Börsenmeldung ab. Das Quartal wird nicht verwendet."
- other pair: "Vorjahresquartal ausgeblendet: Der Wert des Datenanbieters weicht von der Börsenmeldung ab (berichtigte Vorjahreszahlen oder ein Fehler des Anbieters). Er zählt nicht zur Beschleunigung des Umsatzwachstums."
- growth withheld: "Umsatzwachstum ausgeblendet: Vorjahresquartal und Jahreswerte des Datenanbieters weichen von der Börsenmeldung ab oder sind nicht prüfbar (vermutlich berichtigte Vorjahreszahlen)."
- fill: "Umsatz 3. Quartal 2025 fehlte beim Datenanbieter und stammt aus der Börsenmeldung (Eastmoney, veröffentlicht 31.10.2025)."
- printed-check fill (K2), inverted printed growth (842 of 844 fills on 21.11.): the fill text plus "Der Wert passt zu der Veränderung gegenüber dem Vorjahresquartal (-44,44 %), die die Firma im CNINFO-Bericht zum 3. Quartal 2026 (veröffentlicht 31.10.2026) selbst angibt."; printed prior quarter: "… Der Wert entspricht dem im CNINFO-Bericht … gedruckten Vorjahresquartal."
- Taiwan printed-check fill (K2-TW): the fill text plus "Die Firma druckt diesen Wert selbst als Vorjahresquartal im MOPS-Bericht zum 3. Quartal 2026 (Saison 115Q3), Zeile 營業收入合計, Spalte 114年第3季 (gedruckt „6,505,738“ in Tausend TWD, also rund 6,5 Mrd. TWD)." (the season also names the ROC year, "Saison 115Q3, Jahr 115 der taiwanischen Zählung = 2026")

Board history (active mode only): `pit.revenueQExchange: { filled, withheld }` with the original vendor values.

## Shadow report

`node scripts/exchange-check-report.js --out <file> [--snapshots] [--outputs] [--store] [--board-history]
[--active-outputs <sandbox outputs with mode active>] [--must-withhold <tickers>]`, or the manual workflow
`.github/workflows/exchange-check-shadow.yml` (input: the run id of a finished daily run; artifact
`exchange-check-shadow`). It writes only `--out`. Lists are read from the export (`findash-export/v1`):
`boardRows` = every China/Taiwan row on a visible list (branch top lists, overview, quality, survival, Rule of 40),
`census` = every China/Taiwan row whose category is `would-*`, on a list or not, with every list it is on and its
full-list rank. The go criterion of G2c (0 false holds) is checked row by row against `census`.
