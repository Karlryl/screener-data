# ISA Energia (ISAE3.SA) in der Klassensumme, Vorher/Nachher am Datentag 19.12.2026

## Auf einen Blick
- **Ergebnis:** Gegen main mit PR #213 ändert sich am Datentag 19.12.2026 genau ein Wert: der Börsenwert von ISA Energia steigt von 3.643,9 auf 3.653,1 Mio. USD (plus 0,25 %). Score, Rang, Größenband und Größenklasse bleiben gleich; die übrigen 16.154 Aktien-Snapshots bleiben unverändert, darunter die 24 bisherigen Firmen der Klassensumme.
- Gegen den Stand vor #213 (3.819,2 Mio. USD mit dem Kursverhältnis vom 03.12.2026) sind es minus 4,3 %; der alte Wert lag 4,5 % über der Summe beider Klassen.
- Bisher rechnete eine Zeile der Aktienzahl-Tabelle die Vorzugsaktien mit einem Kursverhältnis in Stammaktien um. Jetzt zählt jede Klasse zu ihrem eigenen Schlusskurs, wie bei den 24 Firmen mit A- und H-Aktien seit dem 07.11.2026. Die Zeile ist entfernt, ISA Energia steht als 25. Firma in `configs/mcap-class-sum.json`.

## Was sich ändert
- `configs/mcap-class-sum.json`, neuer Eintrag `row:ISAE3.SA`: Stammaktien ISAE3.SA 238.170.004, Vorzugsaktien ISAE4.SA 465.157.744, beide BRL, Stand 30.11.2026, `reviewBy` 31.03.2027. Neues optionales Feld `labelDe` je Klasse („Stammaktien“, „Vorzugsaktien“) für den deutschen Hinweis.
- `lib/mcap-class-sum.js`: der Hinweis nennt `labelDe`, wo es gesetzt ist, sonst wie bisher „A-Aktien“, „H-Aktien“; der Lader verlangt für `labelDe` echten Text. Für die 24 bisherigen Firmen ändert sich der Text nicht.
- `configs/share-count-hand-table.json`: Zeile `ISAE3.SA` entfernt (16 Zeilen bleiben). `tests/hand-table-fristen-20261219.test.js` aus #213 entfällt, er bewachte diese Zeile. `data-health/erwartungen/pr213.json` ist beendet.
- `lib/mcap-class-sum.js` holt den Tagesverlauf von ISAE4.SA selbst; dass ISAE4.SA nicht im Universum steht, kostet nur die Nebenzeile, die es ohnehin nicht gibt.

Quellen:
- Aktienzahlen: Investor-Relations-Seite von ISA Energia, https://ri.isaenergiabrasil.com.br/pt/governanca-corporativa/composicao-acionaria-e-estrutura-societaria, am 19.12.2026 gelesen, „Atualizado em 30 de novembro de 2026“: „dividido em 703.327.748 ações, sendo 238.170.004 ações ordinárias e 465.157.744 ações preferenciais“.
- Eigene Aktien: B3-Seite der Firma zeigt „AÇÕES TESOURARIA 0,00 0,00 0,00“, und die Firmenberichte verteilen den ganzen Bestand auf Kontrollaktionär und Streubesitz (Quartalsbericht 3T26, Anhang 15.1). 0,00 % ist keine genaue Stückzahl null; ein Abzug ist aber nicht belegt, deshalb wird keiner gemacht.
- Kurse: Yahoo-Tagesverlauf (nicht bereinigt) von ISAE3.SA, ISAE4.SA und BRLUSD=X, wie es der Schritt im Merge-Job täglich abruft.

Rechnung für den Datentag 19.12.2026 (letzter gemeinsamer abgeschlossener Handelstag 18.12.2026), mit den Kursen in der vollen Genauigkeit, die Yahoo liefert:
238.170.004 × 36,25 BRL × 0,1765599101781845 + 465.157.744 × 25,920000076293945 BRL × 0,1765599101781845 = 3.653.121.897,60 USD.
Gerundet: 8.633,7 + 12.056,9 = 20.690,6 Mio. BRL, also 3.653,1 Mio. USD. Mit den gerundeten Kursen 25,92 und 0,1765599 kämen 3.653.121.680,74 USD heraus; der Centbetrag stimmt nur mit den vollen Werten.

## Vorher/Nachher
Gleicher Datentag (19.12.2026), gleiche Snapshots (Artefakt `snapshots` des Laufs 50462063286: 16.158 JSON-Dateien, davon 16.155 Aktien-Snapshots und 3 Verwaltungsdateien, 0 nicht lesbar), gleiche einmal abgerufene Tagesverläufe für beide Läufe (55 Abrufe). Vorher ist main e4fa1bc (mit #213), nachher dieser Zweig. Die Aktien-Snapshots werden nach ihrem Inhalt gewählt, nicht nach dem Dateinamen, so dass auch die fünf mit Unterstrich gespeicherten Ticker (_COM7.BK, _CON.DE, _CON, _PRN.AX, _PRN.L) zählen. Skript außerhalb des Repos (`C:/Users/Anwender/.codex/t/d3b-snap/vorher-nachher-klassensumme.js`), je mit altem und neuem Stand:

1. **Nächster Abruf:** Jede Zeile, deren gespeicherter Wert aus der Aktienzahl-Tabelle kam, geht auf den Anbieterwert zurück, dann läuft `applyMarketCapGuard` wie in `pull-yahoo.js`.
2. **Merge-Job:** `applyClassSums` auf einer Kopie mit allen Klassenzeilen beider Stände (51 Klassen, 50 Snapshots; ISAE4.SA hat keinen).
3. **Lesezeit:** `prepareMarketCap` wie in `scripts/write-findash-export.js`.

| | geänderte Zeilen | Ticker | vorher (main mit #213) | nachher |
|---|---|---|---|---|
| Abruf und Lesezeit, 16.105 Aktien-Snapshots außerhalb der Klassensumme | 0 | | | |
| Klassensumme und Lesezeit, 50 Klassen-Snapshots | 1 | ISAE3.SA | 3.643.857.700,41 USD (`hand-table:shares`) | 3.653.121.897,60 USD (`class-sum`) |

Die 24 bisherigen Firmen der Klassensumme haben vorher und nachher denselben Wert, keine ist leer. Die erste Fassung dieses Berichts verglich gegen main 99e55da ohne #213 (3.819.175.223,63 auf 3.653.121.897,60 USD) und ließ die fünf Unterstrich-Dateien aus; die Codex-Prüfung hat sie nachgeholt, auch dort änderte sich nur ISAE3.SA.

Folgerungen:
- **Score und Rang:** Der Börsenwert geht nicht in den Score ein; er bestimmt Größenband, Größenklasse und die Wahl zwischen Notierungen desselben Emittenten. Größenklasse bleibt „mid“ (Grenzen 2 und 10 Mrd. USD), Größenband bleibt „large“ (Grenze 3.568,8 Mio. USD laut `board-history/2026-12-19/calibration.json`, neuer Wert 2,4 % darüber). ISA Energia hat keine zweite Notierung im Universum, die Notierungswahl ändert sich nicht. Ein voller Lauf aller Boards wurde nicht gemacht; unveränderte Scores und Ränge folgen aus dem Code und der unveränderten Größenklasse.
- **Mitbewegt:** Die vom Anbieter abgeleiteten Verhältniszahlen (Unternehmenswert und seine Quotienten) bleiben leer, wie schon mit der Tabellenzeile. Das KGV (7,94 am 19.12.2026) ändert sich nicht: Filter und Boards nehmen es vom Anbieter (Kurs durch Gewinn je Aktie, `scripts/write-filter-universe.js` Zeile 282), nicht aus dem Börsenwert.
- **Ab wann:** Der Merge-Job rechnet die Summe in jedem Lauf neu, auch aus einem liegen gebliebenen Snapshot. Erster Datentag mit der Wirkung ist der erste Datenlauf nach dem Zusammenführen, geplant Di 22.12.2026.
- **Wenn ein Kurs fehlt:** Ohne gemeinsamen Schlusskurs oder Devisenkurs bleibt der Börsenwert leer, mit Grund; er wird nie aus einer Klasse geschätzt.

## Erwartungen
`data-health/erwartungen/pr214.json`, gültig 22. bis 29.12.2026: Hinweis „Börsenwert als Summe der Aktienklassen“, Börsenwert zwischen 2.922 und 3.800 Mio. USD (der alte Wert 3.819,2 liegt außerhalb), Größenklasse „mid“. Am Export vom 19.12. sind Hinweis und Spanne rot, die Größenklasse erfüllt. Den Unterschied zu #213 allein (3.643,9 Mio. USD) zeigt nur der Hinweis, nicht die Spanne.

## Tests
- `tests/mcap-class-sum-isae3-20261219.test.js` auf dem Snapshot von ISAE3.SA aus dem Lauf 50462063286 und den aufgezeichneten Tagesverläufen vom 19.12.2026: Konfiguration und Quellen, Summe unabhängig nachgerechnet, vorher 3.819 und Anbieter 4.490 gegen 3.653 Mio. USD, Wert und deutscher Hinweis auf der Stammaktien-Zeile, Lesezeit behält beides, ohne Vorzugsaktien-Kurs leer mit Grund, ein leeres `labelDe` wird abgelehnt. Neu: der Merge-Job-Schritt `applyClassSums` mit der Konfiguration aller 25 Firmen am 19.12.: ISA wird berechnet und geschrieben, die 24 anderen (deren Kurse hier nur bis 06.11. aufgezeichnet sind) bleiben leer mit Grund, nichts Veraltetes wird geschrieben. Ihre eigentliche Berechnung prüft `tests/mcap-class-sum.test.js` an ihrem eigenen Tag. Bruchprobe: `--prove-red` bewertet die Vorzugsaktien zum Kurs der Stammaktie und endet mit Exit 1.
- Angepasst: `tests/mcap-class-sum.test.js`, `tests/share-count-hand-table.test.js` (ISAE3.SA bleibt aus der Tabelle, mit Bruchprobe), `tests/hand-table-fristen-20261104.test.js`, `tests/hand-table-fristen-20261204.test.js`, `tests/hand-table-zahlenjagd-20261030.test.js`.
- Alle Testdateien, die die Tabelle, den Wächter, die Klassensumme oder ISAE3.SA lesen, lokal grün; die volle Testspur läuft als PR-Prüfung.
