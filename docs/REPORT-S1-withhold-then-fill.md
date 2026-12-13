# S1: A-Aktien mit abweichendem Vorjahresquartal zurückhalten und auffüllen

> **Auf einen Blick**
> Am Datentag 04.12.2026 zeigen **12 A-Aktien** ihr Umsatzwachstum jetzt für Q3 2026 statt für das Geschäftsjahr 2025: Der falsche Q2-2025-Wert des Datenanbieters wird mit Hinweis ausgeblendet und das fehlende Q3 2025 aus der Börsenmeldung (Eastmoney) gefüllt, aber nur, wenn der CNINFO-Bericht zum 3. Quartal 2026 den Wert bestätigt. Alle 12 treffen das dort gedruckte Q3-Wachstum auf höchstens 0,015 Prozentpunkte.
>
> - Top-Listen: 000880.SZ (Industrie profitabel) steigt von Rang 77 auf 41 und kommt damit unter die ersten 50 (dafür fällt 603606.SS von 50 auf 51); 600150.SS (Industrie profitabel) fällt von 73 auf 204 und damit aus den ersten 100 (93,4 % → 13,9 %), dafür kommt 1229.TW auf Rang 100; 000564.SZ (Zyklischer Konsum unprofitabel) 74 → 72. In Rule of 40 tauscht 600150.SS (Rang 154) gegen 000880.SZ (Rang 200).
> - Feste Kalibrierung: Keine andere Board-Zeile ändert ihren Score, Ränge anderer Firmen verschieben sich um höchstens 2 Plätze. Mit Schalter aus sind alle Boards bytegleich mit main.

Stand 05.12.2026 (Fassung 3), gemessen auf dem Datentag 04.12.2026, Zählebene Ticker. Gebaut von Claude (Opus), Codex war leer. PR #140 und #142 sind auf main; dieser Zweig hat main per Merge übernommen und ändert gegenüber main nur die Dateien von #147 (Abschnitt 6). Der Schalter `withholdThenFill` steht im Arbeitsstand auf `true`; live geht er erst nach der Prüfung durch die andere KI. Fassung 2 kam nach der blinden Opus-Prüfung vom 23.11. (Abschnitt 5), Fassung 3 ist die Nachmessung gegen main nach dem Merge.

## 1. Was sich ändert

Bei 129 A-Aktien wich bisher ein älteres Quartal des Datenanbieters (meist Q2 2025) von der Börsenmeldung ab, und zugleich fehlte Q3 2025. Die Prüfung `lib/exchange-quarter-check.js` hat solche Firmen als `would-withhold` eingestuft und dann nichts getan: Im Modus `fill-only` wird nicht zurückgehalten, und die Auffüllprüfung lief nicht, weil die Auswertung vorher abbrach. Deshalb blieb Q3 2025 leer und das Board zeigte das Geschäftsjahr 2025 gegen 2024 (Diagnose vom 22.11., Abschnitt 1).

Neu gilt, wenn alle Abweichungen einer Firma nur Beschleunigungs-Glieder sind (kein Wachstums-Paar, keine Auffüllperiode):

- Die abweichende Zelle wird zurückgehalten, mit dem Hinweis „Vorjahresquartal 2. Quartal 2025 ausgeblendet: Der Wert des Datenanbieters weicht von der Börsenmeldung ab (berichtigte Vorjahreszahlen oder ein Fehler des Anbieters). Er zählt nicht zur Beschleunigung des Umsatzwachstums.“ Das Quartal steht im Text, damit der Hinweis nicht für das daneben gefüllte Q3 gelesen wird.
- Auf diesem Stand läuft die Auffüllprüfung für Q3 2025 mit allen bisherigen Sperren (Berichtigungssignal, Juli-Stand, Nachbarquartale, Novemberregel und so weiter).
- Zusätzlich muss der gedruckte Bericht zum 3. Quartal 2026 den gefüllten Wert bestätigen (CNINFO für China, MOPS für Taiwan). Grund: Die ausgeblendete Zelle ist genau die, die sonst über den Juli-Stand belegt, dass die Zahlen für 2025 unverändert sind.
- Nur wenn beides gelingt, wirken Zurückhalten und Füllen zusammen, auch im Modus `fill-only`. Sonst bleibt alles wie bisher, und `withholdThenFillBlocked` hält fest, warum.

Eingefüllt wird die Zahl, die der bisherige Weg ohnehin liefert (Eastmoney 9 Monate minus Halbjahr). Beispiel für den Begründungstext am Wert (000880.SZ):

> Umsatz 3. Quartal 2025 fehlte beim Datenanbieter und stammt aus der Börsenmeldung (Eastmoney, veröffentlicht 29.10.2025). Der Wert passt zu der Veränderung gegenüber dem Vorjahresquartal (+72,76 %), die die Firma im CNINFO-Bericht zum 3. Quartal 2026 (veröffentlicht 30.10.2026) selbst angibt.

**Eigener Schalter:** `withholdThenFill` in `configs/exchange-quarter-policy.json`. `false` stellt das bisherige Ergebnis und den Snapshot exakt her.

## 2. Vorher/Nachher am 04.12. (Fassung 3)

**Vorher = main `d03e8d0273`** (mit #140 und #142), **Nachher = dieser Zweig**, jeder mit seinem eigenen Code und seiner Policy. Gleiche Eingaben in allen Armen: 16.139 Snapshots des grünen Laufs 47257070233 vom 04.12.2026 (der Lauf vom 05.12. ist gescheitert), Uhr 04.12.2026 04:30 UTC (nach dem jüngsten Snapshot, 04:08 UTC), Juli-Stand `board-history/2026-07-29`, Börsenspeicher, CNINFO-/MOPS-Speicher, Tabellen und Watchlist im Stand von main. Alle 16.214 gelesenen JSON-Eingaben haben in allen Armen denselben SHA-256, einzige Ausnahme ist `configs/exchange-quarter-policy.json` (der neue Schalter). Derselbe Produktionsweg `src/scoring/run-screener.js` bis zu den Board-Zeilen von `write-findash-export.js` und `write-rule40-export.js`. Nicht nachgestellt wurde der FCF-Schritt des Tageslaufs; er wirkt in beiden Armen gleich.

Mit Schalter aus ist der Zweig bytegleich mit main: alle Boards (Digest `a5fa2ffe…`), die Kalibrierung (`8bf25014…`) und Wachstum, Füllung und Zurückhaltung aller 2.983 China- und Taiwan-Aktien.

| Gezeigter Wachstumszeitraum der China-Aktien | Vorher (main) | Nachher |
|---|---:|---:|
| Q3 2026 | 2.035 | **2.047** |
| Geschäftsjahr 2025 | 221 | **209** |
| Q2 2026 | 406 | 406 |
| übrige (Q1 2026, neueres Jahr, kein Wachstum) | 13 | 13 |

Taiwan ändert sich nicht (264 Q3 2026, 16 Q2 2026, 19 Geschäftsjahr 2025, 7 Q1 2026, 2 ohne Wachstum, vorher wie nachher). Genau **12 A-Aktien** (5 Shanghai, 7 Shenzhen) ändern sich, dieselben 12 wie am 21.11. Bei allen 12 wird Q2 2025 zurückgehalten und Q3 2025 mit CNINFO-Beleg gefüllt; der gezeigte Zeitraum wechselt von Geschäftsjahr 2025 auf Q3 2026. Die Wachstumszahl ändert sich im Median um 15,9 Punkte, höchstens um 79,5 Punkte.

| Ticker | Board (Spur) | Rang vorher → nachher (feste Kalibrierung) | Wachstum vorher (GJ 2025) | nachher (Q3 2026) | CNINFO gedruckt |
|---|---|---|---:|---:|---:|
| 000880.SZ | Industrie (profitabel), Top-Liste | 77 → 41 | 46,5 % | 72,8 % | 72,76 % |
| 600150.SS | Industrie (profitabel), Top-Liste | 73 → 204 | 93,4 % | 13,9 % | 13,88 % |
| 000564.SZ | Zyklischer Konsum (unprofitabel), Top-Liste | 74 → 72 | 1,5 % | −16,2 % | −16,19 % |
| 000595.SZ | Industrie (profitabel) | 1.618 → 737 | 6,0 % | 31,5 % | 31,47 % |
| 000410.SZ | Industrie (profitabel) | 1.705 → 953 | 1,0 % | 33,8 % | 33,78 % |
| 000425.SZ | Industrie (profitabel) | 790 → 544 | 8,4 % | 9,8 % | 9,81 % |
| 000061.SZ | Basiskonsum (profitabel) | 191 → 494 | 13,4 % | −13,8 % | −13,8 % |
| 600056.SS | Gesundheit (profitabel) | 436 → 471 | 0,3 % | −8,9 % | −8,86 % |
| 600362.SS | Rohstoffe (profitabel) | 459 → 512 | 5,4 % | −2,7 % | −2,75 % |
| 000422.SZ | Rohstoffe (profitabel) | 852 → 859 | 1,0 % | −13,2 % | −13,17 % |
| 600131.SS | Versorger (profitabel) | 229 → 274 | 2,0 % | −5,3 % | −5,32 % |
| 600027.SS | Versorger (profitabel) | 303 → 297 | −11,0 % | −12,5 % | −12,51 % |

Die größte Abweichung zum gedruckten Wert hat 000564.SZ mit 0,014 Prozentpunkten. Sie kommt nicht nur aus der Rundung des gedruckten Prozentsatzes: Das Board rechnet mit dem Gesamtumsatz (Eastmoney `total`), der gedruckte Wert mit dem Umsatz aus dem Kerngeschäft (`operate`), und beide Reihen unterscheiden sich bei 000564.SZ leicht (Q3 2026 bis 30.09. 1.111.621.840,76 gegen 1.111.415.472,82 CNY; Korrektur vom 13.12. nach der Codex-Prüfung).

| Vergleich | HyperGrowth Top-50 rein / raus | HG-Rangänderungen | HG-Scores geändert | Rule of 40 Top-50 rein / raus | R40-Rangänderungen |
|---|---:|---:|---:|---:|---:|
| Füllung allein (Kalibrierung von main festgehalten) | **1 / 1** | 1.781 | 12 (nur die 12) | **0 / 0** | 46 |
| Neukalibrierung allein | 1 / 1 | 1.063 | 1.154 | 0 / 0 | 0 |
| Beides, wie im Tageslauf | 1 / 1 | 2.090 | 1.163 | 0 / 0 | 46 |

- Top-50 mit fester Kalibrierung: Industrie profitabel 000880.SZ rein (77 → 41), 603606.SS raus (50 → 51). Mit Neukalibrierung fällt statt 603606.SS die indische APARINDS.NS (49 → 51) heraus; die Neukalibrierung allein tauscht genau diese beiden.
- Top-100: 600150.SS fällt heraus (73 → 204), 1229.TW rückt nach (101 → 100, mit Neukalibrierung 99). Mit Neukalibrierung zusätzlich Basiskonsum profitabel 3038.T rein (101 → 100), EEE.AT raus (100 → 101), keine der 12 Firmen.
- Rule of 40: Die Liste behält 499 Zeilen; 600150.SS (Rang 154) fällt heraus, 000880.SZ kommt auf Rang 200. Kein Wechsel unter den ersten 50.
- Branchen-Boards, übrige Zeilen: Mit fester Kalibrierung ändert keine andere Zeile ihren Score, Ränge verschieben sich nur durch die 12 Firmen um höchstens 2 Plätze. Mit Neukalibrierung ändern 1.151 andere HyperGrowth-Zeilen und 12 Rule-of-40-Zeilen ihren Score um höchstens 0,3 Punkte, Ränge anderer Firmen um höchstens 6 Plätze.

Weiter auf dem Geschäftsjahr 2025 bleiben die 10 Firmen, die seit Fassung 2 am fehlenden oder nicht bestätigenden CNINFO-Bericht scheitern: 000060.SZ, 002320.SZ, 300498.SZ, 600397.SS, 600761.SS, 601158.SS, 601228.SS, 603268.SS, 603298.SS, 603786.SS. Eine falsche Zahl war bei ihnen nicht belegt.

Die Messung vom 21.11. (Fassung 2, auf dem Zweig von #142) fand dieselben 12 Firmen mit denselben Wachstumswerten; die Ränge haben sich seither mit den neuen Tagesdaten verschoben (etwa 000880.SZ damals 67 → 39). Damals kam 688392.SS in die Top-100, jetzt 1229.TW.

Arbeitsdateien: `C:\Users\Anwender\.codex\t\s1t\vn\` (`reproduce.cjs`, `compare.cjs`, `comparison.json`, je Arm `<arm>.json` und `<arm>-inputs.json`).

## 3. Grenzen

- Die übrigen 117 `would-withhold`-A-Aktien bleiben wie bisher (vor allem Berichtigungssignal bei Eastmoney und Wertpapierhäuser, Diagnose Abschnitt 1). Ihr abweichender Wert wird weiter nicht zurückgehalten; das ginge nur über den Modus `active` und ist eine eigene Entscheidung.
- Fällt das Wachstums-Paar selbst oder eine Auffüllperiode unter die Abweichung, greift der neue Weg nicht (absichtlich). Die Bedingung „keine Auffüllperiode“ hat noch keinen eigenen Test; sie wird erst mit den Zahlen für Q4 2026 erreichbar, wenn Q3 2025 Glied eines älteren Paares wird.
- Wechselwirkung mit PR #143: Dessen Prüfung sieht 600150.SS danach als passend (nachgerechnet von der Opus-Prüfung). Die beiden PRs ändern keine gemeinsame Datei.
- Der Nachstell-Bericht `scripts/exchange-check-report.js` zählt im Modus fill-only die Felder des Zurückhaltungs-Vermerks als „sonstige Änderung“; das betrifft nur den Bericht, nicht die Boards.

## 4. Prüfung

- `tests/exchange-quarter-check.test.js`: 59 grün, davon fünf S1-Tests (Zurückhalten und Füllen mit Druckbeleg, Modus aus stellt jede Zelle wieder her; Wachstums-Paar und gesperrte Füllung bleiben beim alten Ergebnis; ohne Druckbeleg oder mit abweichendem Druck nichts; Schalter aus ist exakt das alte Ergebnis; ungültiger Schalter wirft). Absichtlich rot gemacht, nur an Modulkopien: Füllung ohne Zurückhalten, Zurückhalten ohne Füllung, Wegfall der Eingangsbedingung, Wegfall der Druckbeleg-Pflicht.
- `scripts/exchange-check-report.js`: Eine der Pflicht-Zurückhaltungen gilt auch als bestanden, wenn sie als Füllung mit Zurückhaltung endet; `tests/exchange-check-report.test.js` grün.
- Fassung 1: Alle 693 Testdateien liefen mit `node <Datei>`, rot waren nur zwei schon vorher rote Dateien (`tests/discovery/lse-uk.test.js`, `tests/fixtures/clock-shift/red-at-real-clock.test.js`). Fassung 2: Börsen-, G31-, Herkunfts- und JSDoc-Tests erneut grün.
- GQS-00: Der neue Hash von `lib/exchange-quarter-check.js` steht in `protocol/gqs-00/1.2.0-pending/transition.json` (Eintrag `s1WithholdThenFill20261123`); `tests/scoring/gqs00-freeze.test.js` grün.
- Arbeitsdateien: `C:\Users\Anwender\.codex\reports\diener3-2026-11-23\s1\` (`vn.js`, `vn2-1121.json`, `cmp.js`, `s1b-off`, `s1b-on`).

## 5. Blinde Opus-Prüfung vom 23.11. und was daraus wurde

Urteil APPROVE MIT AUFLAGEN (75 %), Bericht `C:\Users\Anwender\.codex\reports\diener3-2026-11-23\review-147.md`. Umgesetzt: Druckbeleg-Pflicht für S1 (M1, 22 → 12 Firmen), Quartal im Hinweistext (M2), bei gescheitertem Einfügen bleibt der Snapshot unverändert (N1), Berichtszahlen und Kommentare berichtigt (N3, N4). Offen und hier vermerkt: Test für die Auffüllperioden-Bedingung (N2), Zählweise des Nachstell-Berichts (N5).

## 6. Fassung 3 vom 05.12.2026: Merge mit main und Nachmessung

#140 (Tag 1605) und #142 (Tag 1607, `d03e8d0273`) sind auf main. Der PR zielt jetzt auf main; main wurde per Merge übernommen (kein Rebase, kein erzwungenes Überschreiben). Zehn Dateien standen im Konflikt: `configs/exchange-quarter-policy.json`, `data-health/erwartungen.json`, `docs/REPORT-K2-cn-printed-fill.md`, `docs/REPORT-K2-tw-printed-fill.md`, `docs/exchange-quarter-check.md`, `lib/exchange-quarter-check.js`, `protocol/gqs-00/1.2.0-pending/transition.json`, `scripts/cn-printed-parser.js`, `tests/cn-printed-parser.test.js`, `tests/exchange-quarter-check.test.js`. Gelöst wurde jede, indem der Stand von main genommen und nur der eigene Unterschied von #147 (`357b6b6f..fa8aeba5`) wieder aufgespielt wurde. Danach ändert der Zweig gegenüber main nur diese Dateien: Policy, `lib/exchange-quarter-check.js`, `scripts/exchange-check-report.js`, `tests/exchange-quarter-check.test.js`, `docs/exchange-quarter-check.md`, diesen Bericht, den GQS-00-Eintrag und `data-health/erwartungen/pr147.json`.

- GQS-00: Der Eintrag `s1WithholdThenFill20261123` führt den Hash von `lib/exchange-quarter-check.js` von `a3922e31…` (main) auf `5bc73c1e…`; in `dependencyFiles` steht dieser neue Hash, der Parser-Hash bleibt der von main (`cfd6c98c…`). `node scripts/gqs00-freeze.js --verify` läuft durch (8.908 Zeilen, 0 Abweichungen).
- Erwartungen: Die vier `s1ww-*`-Einträge stehen jetzt in `data-health/erwartungen/pr147.json` (`erwartungen.json` ist wieder gleich main), mit den Werten vom 04.12. und gültig vom Datentag 08.12.2026 bis 15.12.2026. Das setzt einen Merge vor dem nächsten Tageslauf am 08.12. voraus (Cron Dienstag bis Samstag); bei einem späteren Merge werden beide Daten beim Merge verschoben. Am Export vom 04.12. sind alle vier erwartungsgemäß noch nicht erfüllt (000880.SZ und 600150.SS zeigen dort 2025, 46,51 % und 93,39 %).
- Tests nach dem Merge: `tests/exchange-quarter-check.test.js` 59 grün, `tests/exchange-check-report.test.js`, `tests/tageslauf-erwartungen.test.js` (20/20), `tests/jsdoc-exports.test.js`, `tests/scoring/gqs00-freeze.test.js` und `tests/gqs00-sourcehash-wachposten.test.js` grün. Das volle Test-Gate läuft im PR-Check.

## 7. Fassung 4 vom 13.12.2026: Nachmessung am Datentag 12.12.2026

main seit dem 05.12. per Merge übernommen (ohne Konflikt; `origin/main` `0bbd3288`). Gleicher Aufbau wie in Abschnitt 2, nur mit den Eingaben des Laufs 49000259897 vom 12.12.2026 (16.101 Rohsnapshots, dazu drei Manifestdateien im selben Ordner, Uhr 12.12.2026 17:45 UTC nach dem jüngsten `meta.fetchedAt` 17:41:49 UTC), Juli-Stand `board-history/2026-07-29`, Speicher und Tabellen im Stand dieses Zweigs. Einziger Unterschied der Eingaben zwischen den Armen: `configs/exchange-quarter-policy.json`.

- Schalter aus: Boards, Kalibrierung und alle China-/Taiwan-Werte bytegleich mit main.
- Wieder genau dieselben **12 A-Aktien** mit denselben Wachstumswerten; alle treffen das CNINFO-Q3-Wachstum auf höchstens 0,015 Prozentpunkte (000564.SZ 0,014). China: Q3 2026 2.021 → 2.033, Geschäftsjahr 2025 218 → 206. Taiwan unverändert.
- Feste Kalibrierung: Industrie profitabel 000880.SZ 77 → 42 (in die Top-50, dafür APARINDS.NS 50 → 51), 600150.SS 72 → 206 (aus den Top-100, 93,39 % → 13,88 %, dafür 5246.KL 101 → 100). Keine andere Zeile ändert ihren Score, Ränge anderer Firmen höchstens 2 Plätze. Rule of 40: 600150.SS (Rang 149) fällt heraus, 000880.SZ kommt auf Rang 197, kein Wechsel unter den ersten 50.
- Neu kalibriert (wie im Tageslauf): dieselben Wechsel; 1.072 andere HyperGrowth-Zeilen ändern ihren Score um höchstens 0,3 Punkte, Ränge anderer Firmen höchstens 6 Plätze.
- Der Export vom 12.12.2026 zeigt 000880.SZ (Rang 82, +46,5 %) und 600150.SS (Rang 72, +93,4 %) weiter mit dem Geschäftsjahr 2025; die Lücke besteht also noch.

Erwartungen in `data-health/erwartungen/pr147.json` auf den ersten Tageslauf nach dem Merge verschoben (gültig 15.12. bis 22.12.2026, Werte unverändert). Arbeitsdateien: `C:\Users\Anwender\.codex\t\pr-rueckstau\vn147\` (`reproduce.cjs`, `compare.cjs`, `compare.out`).

## 8. Codex-Prüfung Runde 1 vom 13.12.2026 und Korrekturen

Die blinde Prüfung durch Codex (gpt-6-astra, xhigh) des Stands `01c3024b` fand drei Befunde der Stufe P2 und drei der Stufe P3. Alle drei P2 sind nachgestellt und behoben:

- S1 hätte eine richtige Anbieterzelle mit ausgeblendet, wenn in einem gemischten Paar nur das neuere Quartal abweicht (nachgestellt mit einer längeren Reihe: Q1 2025 um 5 % daneben, Q1 2024 richtig). S1 greift jetzt nur, wenn jede auszublendende Zelle für sich vom Börsenwert abweicht; sonst bleibt alles wie ohne S1 (`withholdThenFillBlocked: withheld-cell-agrees`). Test mit Bruchprobe.
- Scheitert die innere Füllprüfung, steht ihr Grund jetzt am Ergebnis (`withholdThenFillBlocked: inner-…`), und der Schattenbericht gibt ihn aus und zählt ihn.
- Der Nachstell-Bericht vergleicht Quartalszellen jetzt nach Quartalsende statt nach Position. Am Datentag 12.12.2026 zählt er für jeden der 12 S1-Fälle eine Füllung, eine Ausblendung und keine sonstige Änderung (vorher bei 600150.SS 0 / 3 / 74); vier der zwölf Fälle fügen das Quartal ein.

Keiner der zwölf S1-Fälle ändert sich durch die Korrekturen; die Boardzahlen aus Abschnitt 7 gelten unverändert (Nachmessung siehe Commit). Offen bleiben als P3: Im Modus `active` (nicht eingeschaltet) stellt „Schalter aus" den Snapshot wegen des neuen Hinweistextes nicht bytegleich her, und für den Ausschluss von Füllquartalen aus S1 fehlt noch ein gezielter Gegenfall mit Bruchprobe (der Schutz selbst ist im Code).
