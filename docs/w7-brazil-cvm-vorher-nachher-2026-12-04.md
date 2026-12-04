# Brasilien (CVM) füllt fehlende Quartale: Vorher/Nachher am Datentag 04.12.2026

> **Auf einen Blick**
>
> **Die Brasilien-Datei der Börsenaufsicht CVM stimmt in allen geprüften Zahlen mit den Abschlüssen überein (500 von 500 Jahreswerten, 65 von 65 Quartalsumsätzen, 6 von 6 Stichproben gegen die Berichte der Firmen) und füllt jetzt bei 11 brasilianischen Firmen den Umsatz des 3. Quartals 2025, der bei Yahoo fehlte; 8 Brett-Zeilen zeigen dadurch das neueste Quartal (Juli bis September 2026 gegen Vorjahr) statt des zweiten Quartals.**
>
> - Gefüllt wird nur, wenn alle übrigen Quartale von Yahoo auf 0,1 % mit der CVM übereinstimmen und genau der gespeicherte Bericht zum 3. Quartal 2026 das Vorjahresquartal auf den Real gleich abdruckt; sonst bleibt das Feld wie bisher leer, nie 0.
> - Größte Bewegungen (Ränge aus dem lokalen Nachspiel, siehe unten): WEG im Industrie-Brett von Rang 1.194 auf etwa 505 bis 508 (Wachstum −0,6 % → +5,7 %), Smart Fit neu in den Top 100 von Konsum zyklisch (Rang 198 → 50), Multiplan bei Immobilien von Rang 35 auf 13, Lojas Renner von 252 auf 465.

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

## Vorher/Nachher
Festgehalten: dieselben 16.139 Snapshots des Tageslaufs 47257070233 (Datentag 04.12.2026), dieselbe Kalibrierung (`board-history/2026-12-04/calibration.json` als festes Lineal für beide Läufe), dieselben Vorschritte (`opinc-source-migrate`, `fcf-ttm-overlay apply`), Code von main 5ce1e552. Vorher: Börsenspeicher wie auf main. Nachher: dieser Zweig mit dem neu abgerufenen `br.json` (CVM-Abruf vom 04.12.2026, nur die Vorjahreszahlen kommen hinzu, keine bestehende Zahl ändert sich). Das Nachspiel „vorher“ trifft den veröffentlichten Stand bei 8.980 von 9.111 Scores der vollen Listen genau; die Abweichungen gehören zu Schritten, die lokal fehlen (Mechanismus ungeklärt, Kandidaten: Kursspeicher des Kursfrische-Tors, Small-Cap-Teil) und sind in vorher und nachher gleich. Wachstum und Score der acht Firmen sind davon nicht berührt, ihre Ränge schon: Die Rangspalten unten sind **lokale Ränge**. Veröffentlicht standen am 04.12. vorher Hypera auf 199 (lokal 198) und Metalúrgica Gerdau auf 295 (lokal 296), die übrigen sechs gleich. Die Gegenprüfung der anderen KI mit der veröffentlichten Vergleichsmenge ergab für WEG nachher Rang 505 statt lokal 508; auch Lojas Renner, Metalúrgica Gerdau und Hypera können einige Plätze anders landen. Smart Fit 198 → 50 ist dort bestätigt.

Von 99 brasilianischen Snapshots werden 11 gefüllt (10 davon auf einem Brett), 6 weitere wären füllbar, haben aber keine Vergleichszeile im Stand vom 29.07.2026 (Regel wie bei China und Taiwan), 9 haben keinen CVM-Eintrag, 11 sind Banken oder Versicherer.

| Firma | Brett | Umsatzwachstum vorher | nachher | Score | Rang volle Liste, veröffentlicht 04.12. | Rang lokal vorher → nachher |
|---|---|---|---|---|---|---|
| WEG (WEGE3) | Industrie | −0,6 % (Q2 2026 gegen Q2 2025) | +5,7 % (Q3 2026 10.860,8 gegen Q3 2025 10.271,5 Mio. Real) | 43,3 → 60,2 | 1.194 | 1.194 → 508 (Gegenprüfung 505) |
| Smart Fit (SMFT3) | Konsum zyklisch | +21,5 % (Q2) | +28,8 % (2.348,7 gegen 1.824,2 Mio. Real) | 65,7 → 78,8 | 198 | 198 → 50, neu in den Top 100 |
| Multiplan (MULT3) | Immobilien | +22,0 % (Q2) | +37,0 % (846,0 gegen 617,5 Mio. Real) | 74,2 → 82,1 | 35 | 35 → 13 |
| Lojas Renner (LREN3) | Konsum zyklisch | +0,8 % (Q2) | −1,2 % (3.522,0 gegen 3.563,5 Mio. Real) | 61,8 → 51,8 | 252 | 252 → 465 |
| Hypera (HYPE3) | Gesundheit | +8,5 % (Q2) | +9,4 % (2.435,8 gegen 2.227,2 Mio. Real) | 59,3 → 53,7 | 199 | 198 → 265 |
| Metalúrgica Gerdau (GOAU3) | Rohstoffe | +2,0 % (Q2) | +3,9 % (18.690,5 gegen 17.983,1 Mio. Real) | 57,3 → 54,9 | 295 | 296 → 342 |
| Copasa (CSMG3) | Versorger | +14,7 % (Q2) | +13,4 % (2.397,9 gegen 2.114,6 Mio. Real) | 70,3 → 68,2 | 62 | 62 → 74 |
| Rede D'Or (RDOR3) | Gesundheit, nicht profitabel | +5,0 % (Q2) | +5,7 % (15.242,0 gegen 14.415,5 Mio. Real) | 53,5 → 53,8 | 98 | 98 → 97 |

Das Nachher-Wachstum entspricht bei allen acht auf drei Nachkommastellen dem Wachstum aus den CVM-Zahlen selbst. Dass der Score bei Hypera trotz höherem Wachstum sinkt, kommt von der Beschleunigung: das neue Quartal wächst schwächer als das vorige Quartalspaar. Engie Brasil und ISA Energia werden gefüllt, zeigen aber keine andere Zahl, weil Yahoo bei ihnen das 3. Quartal 2026 noch nicht hat; Suzano steht auf keinem Brett.

Folgen für andere Zeilen (lokal gemessen), nur Ränge, Scores unverändert: in den sichtbaren Top-Listen verschieben sich 50 Zeilen bei Konsum zyklisch, 22 bei Immobilien, 12 bei Versorgern und 1 bei Gesundheit um genau einen Platz; Next (NXT.L) fällt bei Konsum zyklisch von Rang 100 auf 101 aus der Top-Liste. In den vollen Listen sind es 1.195 Zeilen (Industrie 686, Konsum zyklisch 361, Gesundheit 68, Rohstoffe 46, Immobilien 22, Versorger 12). Das Qualitäts-Brett (diagnostisch, eigene laufende Kalibrierung) zeigt Lojas Renner auf Rang 96 statt 90; drei weitere Scores dort ändern sich um 0,1 Punkte.

## Grenzen
- Zwei CVM-Berichte müssen dieselbe Zahl drucken (keine Toleranz), und der Vorjahreswert muss aus genau dem gespeicherten Bericht stammen (Dokument, Version, Eingangstag); ein älterer Bericht, den die CVM-Datei wieder ausliefert, speichert weder eigene Zahlen noch Vorjahreswerte (Nachbesserung nach der Prüfung der anderen KI). Die 11 Füllungen und ihre Werte bleiben dabei gleich.
- Wirksam ab dem ersten Tageslauf nach dem Zusammenführen, weil die Vorjahreszahlen mit diesem Zweig in `br.json` stehen. Läuft vorher der wöchentliche CVM-Abruf auf main, muss `node scripts/fetch-exchange-quarters.js --market=br --force-br` auf dem Zweig neu laufen (Konflikt nur in `br.json`).
- Zwischen 15.10. und 20.11. gilt für Brasilien die allgemeine Frist von 8 Tagen statt 2 (die CVM baut ihre Dateien wöchentlich); fällt der Abruf über eine Woche aus, bleiben alle brasilianischen Zeilen ungeprüft und ungefüllt.
- Gefüllt wird nur das 3. Quartal 2025 (Füllzeitraum der gemeinsamen Regel). Das häufigere Problem, dass Yahoo bei 42 der 74 brasilianischen Brett-Zeilen das 3. Quartal 2026 noch nicht hat, löst dieser Schritt nicht.
