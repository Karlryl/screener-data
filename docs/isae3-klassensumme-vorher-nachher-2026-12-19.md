# ISA Energia (ISAE3.SA) in der Klassensumme, Vorher/Nachher am Datentag 19.12.2026

## Auf einen Blick
- **Ergebnis:** Am Datentag 19.12.2026 ändert sich genau ein Wert: der Börsenwert von ISA Energia sinkt von 3.819,2 auf 3.653,1 Mio. USD (minus 4,3 %). Score, Rang, Größenband und Größenklasse bleiben gleich; alle anderen 16.149 Zeilen bleiben unverändert, darunter die übrigen 24 Firmen der Klassensumme.
- Bisher rechnete eine Zeile der Aktienzahl-Tabelle die Vorzugsaktien (PN) mit einem eingefrorenen Kursverhältnis in Stammaktien (ON) um. Jetzt zählt jede Klasse zu ihrem eigenen Schlusskurs, wie bei den 24 Firmen mit A- und H-Aktien seit dem 07.11.2026.
- Die Zeile in `configs/share-count-hand-table.json` ist entfernt; ISA Energia steht als 25. Firma in `configs/mcap-class-sum.json`.

## Was sich ändert
- `configs/mcap-class-sum.json`, neuer Eintrag `row:ISAE3.SA`: ON ISAE3.SA 238.170.004 Aktien, PN ISAE4.SA 465.157.744 Aktien, beide BRL, Stand 30.11.2026, `reviewBy` 31.03.2027.
- `configs/share-count-hand-table.json`: Zeile `ISAE3.SA` entfernt (16 Zeilen bleiben).
- Kein Code geändert. `lib/mcap-class-sum.js` holt den Tagesverlauf von ISAE4.SA selbst; dass ISAE4.SA nicht im Universum steht, kostet nur die fehlende Nebenzeile, die es ohnehin nicht gibt.

Quellen:
- Aktienzahlen: Investor-Relations-Seite von ISA Energia, https://ri.isaenergiabrasil.com.br/pt/governanca-corporativa/composicao-acionaria-e-estrutura-societaria, am 19.12.2026 gelesen, „Atualizado em 30 de novembro de 2026“: „dividido em 703.327.748 ações, sendo 238.170.004 ações ordinárias e 465.157.744 ações preferenciais“.
- Eigene Aktien: B3-Seite der Firma, „AÇÕES TESOURARIA 0,00 0,00 0,00“, dazu Quartalsbericht 3T26, Anhang 15.1.
- Kurse: Yahoo-Tagesverlauf (nicht bereinigt) von ISAE3.SA, ISAE4.SA und BRLUSD=X, wie es der Schritt im Merge-Job täglich abruft.

Rechnung für den Datentag 19.12.2026 (letzter gemeinsamer abgeschlossener Handelstag 18.12.2026, Devisenkurs 0,1765599 USD je BRL vom selben Tag):
238.170.004 × 36,25 BRL + 465.157.744 × 25,92 BRL = 8.633,7 + 12.056,9 = 20.690,6 Mio. BRL = 3.653,1 Mio. USD.

## Vorher/Nachher
Gleicher Datentag (19.12.2026), gleiche Snapshots (Artefakt `snapshots` des Laufs 50462063286, 16.150 Dateien, 0 nicht lesbar), gleicher Code (main 99e55da), dieselben einmal abgerufenen Tagesverläufe für beide Läufe (55 Abrufe). Verändert sind nur die beiden Konfigurationsdateien. Skript außerhalb des Repos, je mit altem und neuem Stand:

1. **Nächster Abruf:** Jede Zeile, deren gespeicherter Wert aus der Aktienzahl-Tabelle kam, geht auf den Anbieterwert zurück, dann läuft `applyMarketCapGuard` wie in `pull-yahoo.js`.
2. **Merge-Job:** `applyClassSums` auf einer Kopie mit allen 51 Klassenzeilen beider Stände.
3. **Lesezeit:** `prepareMarketCap` wie in `scripts/write-findash-export.js`.

| | geänderte Zeilen | Ticker | vorher | nachher |
|---|---|---|---|---|
| Abruf und Lesezeit, 16.099 Zeilen außerhalb der Klassensumme | 0 | | | |
| Klassensumme und Lesezeit, 51 Klassenzeilen | 1 | ISAE3.SA | 3.819.175.223,63 USD (`hand-table:shares`) | 3.653.121.897,60 USD (`class-sum`) |

Die 24 bisherigen Firmen der Klassensumme haben vorher und nachher denselben Wert, keine ist leer.

Folgerungen:
- **Score und Rang:** Der Börsenwert geht nicht in den Score ein; er bestimmt Größenband, Größenklasse und die Wahl zwischen Notierungen desselben Emittenten. Größenklasse bleibt „mid“ (Grenzen 2 und 10 Mrd. USD), Größenband bleibt „large“ (Grenze 3.568,8 Mio. USD laut `board-history/2026-12-19/calibration.json`, neuer Wert 2,4 % darüber). ISA Energia hat keine zweite Notierung im Universum, die Notierungswahl ändert sich nicht.
- **Mitbewegt:** Die vom Anbieter abgeleiteten Verhältniszahlen (Unternehmenswert und seine Quotienten) bleiben leer, wie schon mit der Tabellenzeile. Das KGV (7,94 am 19.12.2026) ändert sich nicht: Filter und Boards nehmen es vom Anbieter (Kurs durch Gewinn je Aktie, `scripts/write-filter-universe.js` Zeile 282), nicht aus dem Börsenwert.
- **Ab wann:** Der Merge-Job rechnet die Summe in jedem Lauf neu, auch aus einem liegen gebliebenen Snapshot. Erster Datentag mit der Wirkung ist der erste Datenlauf nach dem Zusammenführen.
- **Wenn ein Kurs fehlt:** Ohne gemeinsamen Schlusskurs oder Devisenkurs bleibt der Börsenwert leer, mit Grund; er wird nie aus einer Klasse geschätzt.

## Verhältnis zu PR #213
PR #213 erneuert die Tabellenzeile mit dem Kursverhältnis vom 18.12.2026 (3.643,9 Mio. USD am 19.12.) und ist die schnelle Lösung bis zu diesem PR. Wird #213 zuerst zusammengeführt, übernimmt dieser Zweig main per normalem Merge, entfernt die erneuerte Zeile und ersetzt `tests/hand-table-fristen-20261219.test.js`; das Vorher/Nachher wird dann gegen main mit #213 wiederholt.

## Tests
- Neu: `tests/mcap-class-sum-isae3-20261219.test.js` auf dem Snapshot von ISAE3.SA aus dem Lauf 50462063286 und den aufgezeichneten Tagesverläufen vom 19.12.2026 (`tests/fixtures/mcap-class-sum-isae3-20261219.json`, `tests/fixtures/mcap-class-sum-isae3-charts-20261219.json`): Konfiguration und Quellen, Summe unabhängig nachgerechnet, vorher 3.819 und Anbieter 4.490 gegen 3.653 Mio. USD, Wert und Begründung auf der ON-Zeile, Lesezeit behält beides, ohne PN-Kurs leer mit Grund. Bruchprobe: `--prove-red` bewertet die PN-Aktien zum ON-Kurs und endet mit Exit 1.
- Angepasst: `tests/mcap-class-sum.test.js` (prüft die 24 Firmen vom 07.11.2026 auf ihren Fixtures weiter, jede später aufgenommene Firma braucht einen eigenen Wächter), `tests/share-count-hand-table.test.js` (ISAE3.SA bleibt aus der Tabelle, mit Bruchprobe), `tests/hand-table-fristen-20261104.test.js`, `tests/hand-table-fristen-20261204.test.js`, `tests/hand-table-zahlenjagd-20261030.test.js`.
- Alle 35 Testdateien, die die Tabelle, den Wächter, die Klassensumme oder ISAE3.SA lesen, lokal grün; die volle Testspur läuft als PR-Prüfung.
