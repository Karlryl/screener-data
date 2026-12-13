# Board-Aktualität: Vorher/Nachher am Datentag 11.12.2026

**Auf einen Blick:** Mit den SEC-Quartalsberichten (10-Q) bekommen 137 US-Firmen am selben Datentag ein neueres Umsatzquartal und 140 einen neueren Wachstumszeitraum; von den 54 veralteten Feldern der Stichprobe sind danach 13 aktuell, die übrigen 41 kann die SEC nicht liefern (nur Pressemitteilung, ausländische Emittenten, Nicht-US-Börsen).

- Gleicher Code, gleiche eingefrorene Snapshots vom 11.12.2026, gleiche Kalibrierung (`board-history/2026-12-11/calibration.json`); geändert wird nur, ob der SEC-Quartalsspeicher leer (vorher) oder gefüllt ist (nachher, Stand der SEC-Daten vom 12.12., nur Berichte mit `filed` bis 11.12.).
- Der Endstand mit dem kompakten Speicher (`external-data/sec-quarters`, 2.224 Firmen, 114 MiB) liefert für alle 16.100 Firmen dieselben Werte, Scores und Ränge wie der Lauf mit den vollen companyfacts (0 Abweichungen).
- Werkzeuge: `replay2.js` und `analyse2.py` im Arbeitsordner `C:\Users\Anwender\.codex\t\board-aktualitaet\` (außerhalb des Repos).

## Wirkung im ganzen Universum (16.100 Firmen)

| Messgröße | Zahl |
|---|---|
| Firmen mit mindestens einem SEC-Quartal | 188 |
| neueres Umsatzquartal | 137 |
| neuerer Wachstumszeitraum | 140 |
| SEC und Yahoo uneins (Konflikt vermerkt, nichts gefüllt) | 210 |
| Score geändert | 163 |
| Top-50-Wechsel (rein/raus, über 12 Board-Spuren) | 15 |
| Margenverlauf entfällt (neues Quartal ohne passendes SEC-Betriebsergebnis, Regel BH-080) | 19 |
| Margenverlauf neu vorhanden / geändert | 2 / 113 |

Top-50-Wechsel: Konsum zyklisch profitabel SCHAEFFLER.NS rein, FIVE raus; unprofitabel CBRL rein, ANDG raus; Energie BPCL.NS rein, INVX raus; Gesundheit unprofitabel CRSP rein, TNGX raus; Industrie unprofitabel EROC und HAWK rein, HAS.L und PL raus; IT-Dienste IBEX rein, TATATECH.NS raus; Rohstoffe 2099.HK rein, SCCO raus; Immobilien MOBN.SW rein, MRP raus; Halbleiter 300373.SZ und MCHP rein, ADI und TER raus; Software profitabel NTAP und SNOW rein, ADSK und RBRK raus; unprofitabel QNT rein, LLYVA raus; Versorger EDPR.LS rein, ETR raus.

Margenverlauf entfällt bei ADNT, BURL, CASY, DDS, DY, ESE, FLNC, GIII, ITG, REX, ROK, TJX, WLTH, WWD: Sie melden das neue Quartal ohne den XBRL-Posten `OperatingIncomeLoss`. Bei CRWD, ENHA, MTN und PD meldet die SEC ein Betriebsergebnis, das in einem gemeinsamen Quartal mehr als 2 % von Yahoos Zeile abweicht; es wird deshalb nicht neben die Yahoo-Werte gestellt. Die Achse fällt in beiden Fällen wie bisher weg (Gewichte werden neu verteilt), statt eine ältere Marge als aktuell auszugeben oder zwei verschiedene Ergebniszeilen zu mischen.

**Dritte Runde (13.12., nach der Blindprüfung):** Betriebs- und Nettoergebnis aus der SEC durchlaufen jetzt dieselbe Übereinstimmungsprüfung wie der Umsatz. Gegenüber dem Stand vor der Prüfung ändert das am selben Datentag den Margenverlauf von 8 Firmen (AVAV, CRWD, ENHA, MTN, PD, PLUS entfallen oder wechseln; HIW −0,41 → 0,003 und REG −0,33 → 0,005, beide vorher aus gemischten Zeilen) und den Score dieser 8 Firmen; in keiner Top 50 ändert sich ein Platz. Die übrigen Zahlen dieser Tabelle bleiben gleich. Nicht im Vorher/Nachher messbar ist die zweite Änderung dieser Runde in `pull-yahoo.js` (Bruttogewinn, Betriebs- und Nettoergebnis der zweiten Yahoo-Quelle nur noch bei eigener Übereinstimmung, ein Platzhalter 0 nie): Sie wirkt erst, wenn eine Firma neu geladen wird, und kann dann nur Felder leer lassen, keine neuen Werte setzen.

**Vierte und fünfte Runde (13.12., Codex-Gegenprüfung, PR-Prüfung, Opus-Prüfung):** Ein viertes Quartal wird nicht mehr abgeleitet, wenn der Jahreswert oder der Neunmonatswert in verschiedenen Fassungen mit verschiedenen Zahlen eingereicht wurde (nachträgliche Korrektur); sonst könnten je nach Reihenfolge der Korrekturen zwei Rechnungsstände gemischt werden. Die Prüfung des Nettoergebnisses lässt eine erlaubte zusätzliche ältere Zelle aus dem Vergleich, und diese Zelle entfällt, wenn am älteren Ende ein Quartal eingefügt wird. Am selben Datentag ändert das nur AVAV: Der Margentrend ist wieder da (Score 26,8 → 28,0), weil der Konflikt aus einem abgeleiteten vierten Quartal mit korrigiertem Jahreswert stammte. Kein Rang in einer Top 50 ändert sich; vermerkt sind jetzt 212 Abweichungen. Wird ein viertes Quartal wegen einer Korrektur nicht abgeleitet, springt auch kein anderes Umsatz-Konzept der Firma mit der alten Fassung ein (sechste Runde, Codex); am Datentag ändert das nichts.

**Siebte Runde (13.12., Codex-Prüfung des ganzen PR):** Eine Korrektur gilt jetzt auch dann als Korrektur, wenn die neue Fassung erst im Bericht des Folgejahres steht. Für ein so korrigiertes Jahr wird Yahoos Quartal am Jahresende mit dem korrigierten vierten Quartal der SEC verglichen; fehlt diese Gegenprobe, wird für die Zeile nichts gefüllt. So bleibt BDX ohne neues Quartal, denn Yahoo zeigt für das Quartal bis 30.09.2025 5,89 Mrd. USD, die SEC nach der Abspaltung 5,01 Mrd. USD; ein neues SEC-Quartal neben dem alten Vorjahresquartal hätte zwei Rechnungsstände verglichen. Bruttogewinn und Ergebnis eröffnen außerdem kein Quartal mehr, das die Umsatzachse nicht hat. Am selben Datentag ändert das gegenüber der sechsten Runde nur AVAV: Der Margentrend entfällt wieder (Score 28,0 → 26,8, Industrie unprofitabel Rang 134 → 139), weil das Betriebsergebnis des Geschäftsjahres bis 30.04.2026 korrigiert eingereicht wurde und keine Gegenprobe vorliegt. Kein Top-50-Platz ändert sich; vermerkt sind jetzt 210 Abweichungen. Erst beim Neuladen einer Firma wirkt die Änderung in `pull-yahoo.js`: Dasselbe Quartal mit um einen Tag verschobenem Enddatum aus der zweiten Yahoo-Quelle wird nicht mehr doppelt eingefügt. Die SEC-Auffrischung hält ihr Zeitbudget jetzt auch beim Lesen der Tagesindizes ein und lässt eine Firma vorgemerkt, bis ihr neuer Bericht wirklich im Speicher steht.

**Achte Runde (13.12., Codex-Prüfung von 86271d17c8):** Ein Board-Tagesstand für einen früheren Tag (Nachtrag) nimmt aus der SEC nur Berichte bis zu diesem Tag, nie spätere. Ein Quartal, das die zweite Yahoo-Quelle ergänzt, behält die Angabe seiner Dauer, sodass ein Halbjahreswert nie als Quartal verglichen wird. Teilen sich mehrere Board-Ticker einen SEC-Emittenten (etwa Z und ZG), bekommen alle die SEC-Quartale und die Aktualitätsprüfung, nicht nur einer. Am Datentag 11.12. ändert das nichts: Der SEC-Speicher dieses Vorher/Nachher kennt je Emittent noch einen Ticker, die weiteren Ticker kommen mit der ersten Auffrischung nach dem Zusammenführen dazu, und die Dauerangabe wirkt erst, wenn eine Firma neu geladen wird.

## ULTA (Rang 70 → 237) und TER (Rang 25 → 111)

Beide zeigen jetzt das neue Quartal, und dieses Quartal wächst langsamer. Die Wachstumswerte stimmen mit der Originalquelle der Stichprobe überein (ULTA 7,834 %, TER 69,778 %).

| Achse | ULTA vorher → nachher (Perzentil) | TER vorher → nachher (Perzentil) |
|---|---|---|
| Umsatzwachstum | 8,87 % → 7,83 % (56,7 → 53,9) | 103,9 % → 69,8 % (85,7 → 79,6) |
| Beschleunigung | +0,089 → −0,010 (84,7 → 44,3) | +0,078 → −0,341 (64,1 → 6,4) |
| Rule of X | 26,9 → 24,6 (57,3 → 54,0) | 323,7 → 221,4 (86,3 → 79,6) |
| Margenverlauf | +0,0014 → −0,0115 (55,0 → 37,7) | 0,190 → 0,169 (89,7 → 88,1) |
| Score | 75,6 → 62,6 | 72,0 → 53,0 |

Die übrigen Achsen (Bruttogewinnwachstum, Kapitaleffizienz, Verwässerung) bleiben gleich. Der Rangverlust ist also die neue, schwächere Zahl selbst und kein Rechenfehler.

## Stichprobe: 54 veraltete Felder (100 Firmen, Stand 11.12.2026)

Danach aktuell: 13 von 54 (ULTA 3, TER 3, NTAP 3, BJ 2, DLTR 2). Wachstum gleich der Originalquelle bei ULTA, TER, NTAP (34,897 %) und BJ (17,489 %); DLTR 6,79 % statt 6,89 % (Vorjahresquartal aus Yahoo, 0,1 Prozentpunkte).

Nicht über die SEC lösbar (41 Felder):
- COST und AVGO: bis 11.12. nur Pressemitteilung, 10-Q bzw. 10-K noch nicht eingereicht.
- DOO, FORTY, AUGO, AAUC: ausländische Emittenten ohne 10-Q.
- BSP: keine XBRL-Umsatzzahl in companyfacts.
- BJ und DLTR Bruttogewinn: kein `GrossProfit`-Posten; er wird nicht hergeleitet.
- TIGR: Ursache war das Zusammenführen der Yahoo-Blöcke beim Abruf; behoben in `pull-yahoo.js`, sichtbar nach dem nächsten vollen Abruf.
- GEMS.JK: fehlender Eintrag im Berichtskalender.
- Übrige Nicht-US-Zeilen (Indien, China, Hongkong, Indonesien, Brasilien, Europa): Verzögerung der Börse bzw. von Yahoo.

Zeilen einzeln: `docs/board-aktualitaet-stichprobe-2026-12-12.csv`.

## FCF-Marge (Rule-of-40-Board)

Die FCF-Auffrischung las ebenfalls den SEC-Formularindex und fand seit 07.12.2026 keine neuen Berichte mehr (Speicher: letzter Indextag 04.12., die Tage 07. bis 11.12. in der Wiederholungsliste). Mit dem Firmenindex findet sie am 13.12. 226 berichtende Firmen in 9 Indextagen. Nachgerechnet mit dem Speicherstand von main, den Snapshots vom 11.12.2026 und dem Stichtag 15.12.: Auf dem Rule-of-40-Board ändern sich zwei Zeilen. IOT geht von 13,8 % (bis 2026-08-01) auf 13,0 % (bis 2026-10-31), und NVDA bleibt bei 41,1 %, der Wert kommt aber jetzt aus der SEC-TTM bis 2026-10-25 statt aus der Yahoo-TTM bis 2026-10-31. Feiertage ohne Index (11.11., 26.11.) werden nicht mehr 30 Tage lang erneut abgefragt.

## Wirkdatum

Gilt ab dem ersten Tageslauf nach dem Zusammenführen, in dem der Schritt „Refresh reported US board quarters from SEC“ den Speicher füllt. Der erste Lauf startet mit leerem Speicher und holt in 7,5 Minuten bei 5 Abrufen je Sekunde höchstens rund 2.200 der 2.225 US-Firmen (geschätzt, nicht gemessen), den Rest im Folgelauf; bis dahin fehlen einzelnen Firmen die neuen Quartale noch.
