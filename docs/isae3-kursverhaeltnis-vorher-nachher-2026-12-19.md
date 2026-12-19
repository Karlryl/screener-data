# ISA Energia (ISAE3.SA): Aktienzahl-Zeile mit dem Kursverhältnis vom 18.12.2026, Vorher/Nachher am Datentag 19.12.2026

## Auf einen Blick
- **Ergebnis:** Am Datentag 19.12.2026 ändert sich genau ein Wert: der Börsenwert von ISA Energia sinkt von 3.819,2 auf 3.643,9 Mio. USD (minus 4,6 %). Score, Rang (Versorger 7), Größenband und Größenklasse bleiben gleich.
- Die Zeile rechnete mit dem Kursverhältnis Vorzugs- zu Stammaktie vom 03.12.2026 (0,774). Am 18.12.2026 lag es bei 0,715, deshalb stand der Börsenwert 4,8 % zu hoch, mehr als die 3 % Toleranz der Tabelle.
- Die Aktienzahlen selbst sind unverändert. Die dauerhafte Lösung ist die Klassensumme (`configs/mcap-class-sum.json`), die ISAE4.SA als Kursbein braucht; das ist ein eigener PR.

## Was sich ändert
`configs/share-count-hand-table.json`, Zeile `ISAE3.SA`:

| Feld | vorher | nachher |
|---|---|---|
| shares | 598.235.567 | 570.773.832 |
| sharesAsOf | 2026-12-03 | 2026-12-18 |
| reviewBy | 2027-01-04 | 2027-01-19 |
| verifiedAt | 2026-12-04 | 2026-12-19 |
| Kursverhältnis PN/ON | 26,69 / 34,48 = 0,774 (03.12.) | 25,92 / 36,25 = 0,715 (18.12.) |

Rechnung: 238.170.004 Stammaktien + 465.157.744 Vorzugsaktien × (25,920000076293945 / 36,25) = 570.773.832 Stammaktien-Gegenwerte. Der PN-Schlusskurs steht dabei in der vollen Genauigkeit, die Yahoo liefert; mit dem gerundeten 25,92 ergäben sich 570.773.831.

Quellen:
- Aktienzahlen: Investor-Relations-Seite von ISA Energia, https://ri.isaenergiabrasil.com.br/pt/governanca-corporativa/composicao-acionaria-e-estrutura-societaria, am 19.12.2026 gelesen, weiterhin „Atualizado em 30 de novembro de 2026“: „dividido em 703.327.748 ações, sendo 238.170.004 ações ordinárias e 465.157.744 ações preferenciais“.
- Schlusskurse 18.12.2026: Yahoo Chart ISAE4.SA 25,92 BRL und ISAE3.SA 36,25 BRL (Anbieterdaten; für das Verhältnis gibt es keine Emittentenangabe).

## Vorher/Nachher
Gleicher Datentag (19.12.2026), gleiche Snapshots (Artefakt `snapshots` des Laufs 50462063286; gelesen 16.150 Dateien, das Skript übersprang die fünf Aktien mit Unterstrich im Dateinamen, im Ordner liegen 16.155 Aktien-Snapshots), gleicher Code (main 99e55da); verändert ist nur die Tabelle. Skript außerhalb des Repos, zwei Wege, je mit alter und neuer Tabelle:

- **A, nächster Abruf:** Jede Zeile, deren gespeicherter Wert aus der Aktienzahl-Tabelle kam, wird auf den Anbieterwert zurückgesetzt (`value = yahooValue`), dann läuft `applyMarketCapGuard(snapshot, usdPrice)` wie in `pull-yahoo.js`.
- **B, Lesezeit:** `prepareMarketCap(gespeicherter Snapshot)` wie in `scripts/write-findash-export.js`.

| Weg | geänderte Zeilen | Ticker | vorher | nachher |
|---|---|---|---|---|
| A | 1 von 16.150 | ISAE3.SA | 3.819.175.223,63 USD (hand-table:shares) | 3.643.857.700,41 USD (hand-table:shares) |
| B | 1 von 16.150 | ISAE3.SA | 3.819.175.223,63 USD | 3.819.175.223,63 USD, nur der Begründungstext ist neu |

Folgerungen:
- **Wirkung kommt mit dem nächsten Abruf.** Yahoo meldete am 19.12.2026 für ISAE3.SA 4.490.090.438,87 USD bei 6,3840658 USD, also 703.327.719 Aktien (alle Klassen zum Kurs der Stammaktie, bekannte falsche Zahl). Der Abruf setzt den Wert jeden Lauf neu; mit der neuen Zeile wird daraus Kurs × 570.773.832. Ein Export allein aus den heutigen Snapshots (Weg B) ändert den Wert nicht, weil ein schon korrigierter Wert nicht ein zweites Mal geteilt wird (`already-corrected`). Erster Datentag mit der Wirkung ist der nächste Datenlauf nach dem Zusammenführen (geplant Di 22.12.2026).
- **Score und Rang:** Der Börsenwert geht nicht in den Score ein; er bestimmt Größenband, Größenklasse und die Wahl zwischen Notierungen desselben Emittenten. Größenklasse bleibt „mid“ (Grenzen 2 und 10 Mrd. USD), Größenband bleibt „large“ (Grenze 3.568,8 Mio. USD laut `board-history/2026-12-19/calibration.json`, neuer Wert 2,1 % darüber). ISA Energia hat keine zweite Notierung mit Börsenwert im Universum, die Notierungswahl ändert sich also nicht.
- **Nicht mitbewegt:** Das KGV (7,94 am 19.12.2026) ändert sich nicht: Filter und Boards nehmen es vom Anbieter (Kurs durch Gewinn je Aktie, `scripts/write-filter-universe.js` Zeile 282), nicht aus dem Börsenwert. Die vom Anbieter abgeleiteten Umsatz- und Unternehmenswert-Quotienten bleiben leer, wie schon mit der alten Zeile.
- **Lücke:** Fällt der Abruf für ISAE3.SA aus und bleibt der alte, korrigierte Snapshot liegen, zeigt der Export bis zum nächsten erfolgreichen Abruf den alten Betrag mit dem neuen Begründungstext (Weg B). Ist der Kurs dieses Snapshots älter als 7 Werktage, hält die Kursalter-Sperre (`lib/market-cap-guard.js`, STALE_PRICE_WEEKDAYS) den Börsenwert zurück und das Feld bleibt leer mit Grund.
- **Überholt durch PR #214:** Die Klassensumme ersetzt diese Zeile (`docs/isae3-klassensumme-vorher-nachher-2026-12-19.md`).

## Tests
- Neu: `tests/hand-table-fristen-20261219.test.js` auf dem Anbieterstand vom 19.12.2026 (`tests/fixtures/hand-table-isae3-20261219.json`): neue Zahl und Belege, 3.643,9 statt 3.819,2 Mio. USD, alte Zahl jetzt außerhalb der Toleranz (wird zurückgehalten, nie bestätigt), gilt bis 19.01.2027 und hält ab 20.01.2027 zurück. Bruchprobe: `--prove-red` setzt die Zahl vom 04.12.2026 zurück und endet mit Exit 1.
- Angepasst auf den neuen Wert: `tests/hand-table-fristen-20261104.test.js`, `tests/hand-table-fristen-20261204.test.js` (ISAE3.SA dort heraus, Bruchprobe jetzt an 7911.T), `tests/hand-table-zahlenjagd-20261030.test.js`, `tests/share-count-hand-table.test.js`.
- Alle 23 Testdateien, die die Tabelle, den Wächter oder ISAE3.SA lesen, lokal grün; die volle Testspur läuft als PR-Prüfung.
