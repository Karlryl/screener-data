# Brasilien (CVM) füllt fehlende Quartale: Vorher/Nachher am Datentag 04.12.2026

> **Auf einen Blick**
>
> **Die Brasilien-Datei der Börsenaufsicht CVM stimmt in allen geprüften Zahlen mit den Abschlüssen überein (500 von 500 Jahreswerten, 65 von 65 Quartalsumsätzen, 6 von 6 Stichproben gegen die Berichte der Firmen) und füllt jetzt bei 11 brasilianischen Firmen den Umsatz des 3. Quartals 2025, der bei Yahoo fehlte; 8 Brett-Zeilen zeigen dadurch das neueste Quartal (Juli bis September 2026 gegen Vorjahr) statt des zweiten Quartals.**
>
> - Gefüllt wird nur, wenn alle übrigen Quartale von Yahoo auf 0,1 % mit der CVM übereinstimmen und genau der gespeicherte Bericht zum 3. Quartal 2026 das Vorjahresquartal auf den Real gleich abdruckt; sonst bleibt das Feld wie bisher leer, nie 0.
> - Größte Bewegungen (Ränge, wie der Export sie mit dem heutigen main schreiben würde, festes Lineal; siehe unten): WEG im Industrie-Brett von Rang 1.191 auf 520 (Wachstum −0,6 % → +5,7 %), Smart Fit neu in den Top 100 von Konsum zyklisch (Rang 203 → 51), Multiplan bei Immobilien von Rang 35 auf 13, Lojas Renner von 255 auf 459. HyperGrowth-Top-50 und Rule of 40: keine Firma kommt hinzu oder fällt heraus.

## Was die Datei enthält und wer sie liest
`external-data/exchange-quarters/br.json` (seit Tag 1555 im Schatten) hält je Firma die bei der CVM eingereichten Quartalsberichte (ITR) und Jahresabschlüsse (DFP): Umsatz (Konto 3.01), Bruttoergebnis, EBIT, Gewinn (3.11 und 3.11.01 Anteil der Eigentümer) und operativen Cashflow (6.01), in Real, Wert wie eingereicht mal `ESCALA_MOEDA` (meist „MIL“, also mal 1.000). Neu speichert der Abruf je Bericht auch die abgedruckten Vorjahreszahlen (Gruppe `comparatives`).

Gelesen wird die Datei jetzt von `lib/exchange-quarter-check.js`, auf demselben Weg wie die Börsenzahlen aus China und Taiwan: Modus „fill-only“, nur eine leere oder fehlende Umsatzzelle zum 30.09.2025 wird gefüllt. Banken und Versicherer (anderes Kontenschema), Firmen mit Handtabelle und Notierungen ohne Eintrag in der Tickerliste der CVM bleiben ungeprüft.

## Qualität der Datei (gemessen 04.12.2026)
| Prüfung | Ergebnis |
|---|---|
| Jahreswerte 2024 und 2025 (Umsatz, Gewinn 3.11 und 3.11.01, operativer Cashflow) gegen eine unabhängige Neulesung der CVM-Jahresabschlussdateien `dfp_cia_aberta_2024/2025.zip` (eigener Parser, eigene Versions- und Basiswahl, eigene Skalierung) | 500 von 500 gleich (64 Firmen mit Kalenderjahr; São Martinho hat ein abweichendes Geschäftsjahr und ist nicht dabei) |
| Umsatz 3. Quartal 2025 (01.07.–30.09.2025) gegen die Dreimonatszeile in `itr_cia_aberta_2025.zip` | 65 von 65 gleich |
| Umsatz 3. Quartal 2025 gegen den Quartalsbericht der Firma (WEG, Lojas Renner, Rede D'Or, Metalúrgica Gerdau, Hypera, Engie Brasil) | 6 von 6 gleich; bei Rede D'Or gilt das für die IFRS-17-Zahl der Gewinn- und Verlustrechnung (14.415,5 Mio. Real), die Schlagzeile des Berichts (14.583,1 Mio. Real, Managementsicht) liegt 1,2 % höher |
| Gegenrichtung: Wie viele brasilianische Brett-Zeilen deckt die Datei ab? | 65 von 74 (87,8 %); ohne Eintrag: MBRF3, BPAC3, MRSA3B, CMIN3, CSNA3, KLBN3, ALUP3, EQMA3B, EQPA3 (nicht in der CVM-Tickerliste FCA) |

Übereinstimmungsquote damit 100 % (Tor 95 %). Zum Vergleich mit Yahoo: Der Jahresumsatz liegt bei 111 von 126 Firmenjahren innerhalb von 1 %; die Abweichungen sind berichtigte Vorjahre (Motiva 2024: Bericht 2025 druckt 18,1 statt 21,8 Mrd. Real, ebenso Hidrovias, Totvs, Equatorial) und Versorger, deren CVM-Umsatz Bauerlöse aus Konzessionen enthält (Equatorial, Celesc, Energisa MT, Coelba, Rede Energia) sowie B3. Bei diesen Firmen füllt der Schritt nichts, weil ihre Quartale nicht auf 0,1 % übereinstimmen.

## Vorher/Nachher (neu gemessen am 05.12.2026 nach dem Merge von main)
Vorher: main `a0a0cb73` (mit K2 China #140, Small-Cap-Nachfüllung #164, K2 Taiwan #142, Aktienzahl-Ausfall #172 und dem Small-Cap-Abgleich vom 05.12.). Nachher: dieser Zweig `0aecdbf0` (main eingemischt, `br.json` mit den Vorjahreszahlen vom CVM-Abruf 04.12.2026). Festgehalten in beiden Armen: die Eingaben des Tageslaufs 47257070233 vom 04.12.2026 (Artefakte `snapshots`, 16.139 Snapshots, und `merge-handoff`), der Small-Cap-Bestand des Laufs 47050936573, `RUN_DATE_UTC=2026-12-04`, Uhr auf 04.12.2026 04:57 UTC, die Kette des Bewertungsjobs (`opinc-source-migrate`, `fcf-ttm-overlay apply`, `run-screener`, `value-open-items`, `write-findash-export`, `write-excluded-list`, `write-rule40-export`, `write-filter-universe`). Die Netz-Schritte der FCF-Auffrischung laufen nicht; beide Arme lesen dieselben eingecheckten Bestände. Gemessen mit zwei Linealen: lernend wie im Tageslauf, und fest (`board-history/2026-12-04/calibration.json` über `SCORING_REF_CALIB` nur für `run-screener`; die Ausschluss- und Filterliste verweigern dieses nicht deklarierte Lineal und fehlen in diesem Arm, für die Bretter spielt das keine Rolle).

Die Ränge unten sind die Rangfelder des Exports, also das, was der Tageslauf mit dem heutigen main an diesem Datentag veröffentlichen würde. Sie weichen von den am 04.12. veröffentlichten Rängen ab, weil main seitdem selbst Zahlen geändert hat (vor allem die 844 China- und 30 Taiwan-Füllungen von #140 und #142; das Nachspiel des heutigen main unterscheidet sich vom 04.12.-Export in 1.155 Wachstumszeilen). Zum Vergleich steht daneben der veröffentlichte Rang vom 04.12. und der Rang, den die Firma mit ihrem neuen Score in der damals veröffentlichten Liste hätte (feste Kalibrierung, übrige Scores wie veröffentlicht; Spanne bei gleichem gerundetem Score). WEG landet dort auf 505 bis 509, wie die Gegenprüfung der anderen KI (505).

Von 99 brasilianischen Snapshots werden 11 gefüllt (10 davon auf einem Brett), 6 weitere wären füllbar, haben aber keine Vergleichszeile im Stand vom 29.07.2026 (Regel wie bei China und Taiwan), 9 haben keinen CVM-Eintrag, 11 sind Banken oder Versicherer. Füllungen und Werte sind dieselben wie in der Messung vom 04.12.

| Firma | Brett | Umsatzwachstum vorher | nachher | Score fest | Rang fest | Score lernend | Rang lernend | veröffentlicht 04.12. → neuer Score in dieser Liste |
|---|---|---|---|---|---|---|---|---|
| WEG (WEGE3) | Industrie | −0,6 % (Q2 2026 gegen Q2 2025) | +5,7 % (Q3 2026 10.860,8 gegen Q3 2025 10.271,5 Mio. Real) | 43,3 → 60,2 | 1.191 → 520 | 43,5 → 60,4 | 1.191 → 512 | 1.194 → 505 bis 509 |
| Smart Fit (SMFT3) | Konsum zyklisch | +21,5 % (Q2) | +28,8 % (2.348,7 gegen 1.824,2 Mio. Real) | 65,7 → 78,8 | 203 → 51 | 65,5 → 78,9 | 205 → 52 | 198 → 49 bis 51 |
| Multiplan (MULT3) | Immobilien | +22,0 % (Q2) | +37,0 % (846,0 gegen 617,5 Mio. Real) | 74,2 → 82,1 | 35 → 13 | 74,3 → 82,1 | 35 → 13 | 35 → 12 bis 13 |
| Lojas Renner (LREN3) | Konsum zyklisch | +0,8 % (Q2) | −1,2 % (3.522,0 gegen 3.563,5 Mio. Real) | 61,8 → 51,8 | 255 → 459 | 61,9 → 51,6 | 256 → 460 | 252 → 467 bis 468 |
| Hypera (HYPE3) | Gesundheit | +8,5 % (Q2) | +9,4 % (2.435,8 gegen 2.227,2 Mio. Real) | 59,3 → 53,7 | 202 → 273 | 59,1 → 53,7 | 202 → 273 | 199 → 272 bis 273 |
| Metalúrgica Gerdau (GOAU3) | Rohstoffe | +2,0 % (Q2) | +3,9 % (18.690,5 gegen 17.983,1 Mio. Real) | 57,3 → 54,9 | 289 → 332 | 57,4 → 55,0 | 288 → 335 | 295 → 348 bis 349 |
| Copasa (CSMG3) | Versorger | +14,7 % (Q2) | +13,4 % (2.397,9 gegen 2.114,6 Mio. Real) | 70,3 → 68,2 | 61 → 73 | 70,5 → 68,4 | 61 → 71 | 62 → 75 |
| Rede D'Or (RDOR3) | Gesundheit, nicht profitabel | +5,0 % (Q2) | +5,7 % (15.242,0 gegen 14.415,5 Mio. Real) | 53,5 → 53,8 | 99 → 98 | 53,1 → 53,4 | 102 → 100 | 98 → 98 |

Das Nachher-Wachstum ist bei allen acht gleich dem Wachstum aus den CVM-Zahlen selbst (größte Abweichung 1e-14 Prozentpunkte). Dass der Score bei Hypera trotz höherem Wachstum sinkt, kommt von der Beschleunigung: das neue Quartal wächst schwächer als das vorige Quartalspaar. Engie Brasil und ISA Energia werden gefüllt, zeigen aber keine andere Zahl, weil Yahoo bei ihnen das 3. Quartal 2026 noch nicht hat; Suzano steht auf keinem Brett.

Top-Listen:
- HyperGrowth-Top-50 (volle Listen je Branche und Spur): 0 hinzu, 0 heraus, mit festem und mit lernendem Lineal.
- Rule of 40: 0 Rangänderungen in beiden Armen (lernend ändern sich 10 Scores um die Kalibrierung, kein Rang).
- Branchen-Bretter (sichtbare Top 100): Konsum zyklisch nimmt Smart Fit auf (Rang 51 fest, 52 lernend), dafür fällt Hesai (HSAI, fest) bzw. Amcor (AMCR, lernend) von Rang 100 auf 101. Lernend rückt Rede D'Or in der vollen Liste Gesundheit nicht profitabel von 102 auf 100 (688289.SS fällt auf 101). Multiplan (Immobilien 35 → 13) und Copasa (Versorger 61 → 73 bzw. 71) stehen schon auf ihren Brettern.
- Übrige Zeilen: fest ändert sich außerhalb der acht Firmen kein Score der Bretter (nur das diagnostische Qualitäts-Brett mit eigener laufender Kalibrierung: Lojas Renner 90 → 97, vier weitere Scores um 0,1); Ränge verschieben sich um höchstens 1 Platz. Lernend ändern sich andere Scores im Median um 0,1 und höchstens um 0,4 Punkte, Ränge um höchstens 3 Plätze.

Schalter aus: Derselbe Zweig mit dem `br.json` von main (ohne Vorjahreszahlen) füllt nichts (alle Brasilien-Fälle `november-not-confirmed`) und schreibt alle 125 Ausgabedateien gleich wie main, wenn man die Sitzungsstempel des Laufs weglässt (Zeitpunkte, Lauf-Kennungen und die daraus gehashten Belegkennungen); alle 7.792 Herkunftseinträge sind gleich.

Erwartungen (`data-health/erwartungen/pr167.json`, 16 Einträge, gültig 08.12. bis 15.12.): mit `--datum 2026-12-08` gegen die Nachspiele 16 von 16 erfüllt nachher, 0 von 16 vorher, in beiden Linealen.

## Grenzen
- Zwei CVM-Berichte müssen dieselbe Zahl drucken (keine Toleranz), und der Vorjahreswert muss aus genau dem gespeicherten Bericht stammen (Dokument, Version, Eingangstag); ein älterer Bericht, den die CVM-Datei wieder ausliefert, speichert weder eigene Zahlen noch Vorjahreswerte (Nachbesserung nach der Prüfung der anderen KI). Die 11 Füllungen und ihre Werte bleiben dabei gleich.
- Wirksam ab dem ersten Tageslauf nach dem Zusammenführen, weil die Vorjahreszahlen mit diesem Zweig in `br.json` stehen. Läuft vorher der wöchentliche CVM-Abruf auf main, muss `node scripts/fetch-exchange-quarters.js --market=br --force-br` auf dem Zweig neu laufen (Konflikt nur in `br.json`).
- Zwischen 15.10. und 20.11. gilt für Brasilien die allgemeine Frist von 8 Tagen statt 2 (die CVM baut ihre Dateien wöchentlich); fällt der Abruf über eine Woche aus, bleiben alle brasilianischen Zeilen ungeprüft und ungefüllt.
- Gefüllt wird nur das 3. Quartal 2025 (Füllzeitraum der gemeinsamen Regel). Das häufigere Problem, dass Yahoo bei 42 der 74 brasilianischen Brett-Zeilen das 3. Quartal 2026 noch nicht hat, löst dieser Schritt nicht.
