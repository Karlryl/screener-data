# W13 Korrekturtabelle (#216): Vorher/Nachher am Datentag 19.12.2026

> **Auf einen Blick**
>
> Die Korrekturtabelle ändert unmittelbar 25 Zahlenzellen bei 15 Notierungen von sechs Firmen; über die branchenweise Kalibrierung der Scores verschiebt sie zusätzlich 294 Scores auf dem Financials-Board und 13 auf dem Utilities-Board um je höchstens 0,2 Punkte.
>
> * Sichtbar auf den Growth-Boards: 307 von 8971 Zeilen (Notierungen, nicht Firmen) ändern Score, Rang oder Umsatzwachstum; 8664 bleiben gleich. Einzig GBM fällt vom Board; aus den ersten 100 des Financials-Boards fällt HDBFS.NS (Rang 100 → 101), UWMC rückt auf (101 → 99).
> * Rule of 40: 2 von 467 Zeilen ändern Hauptzahlen (EBITDA-Marge und R40 (EBITDA) von SITM und MFEB.MI werden leer), Rang und Score aller 467 Zeilen bleiben gleich. Filter: 313 von 16155 Zeilen.
> * Die Kalibrier-Verschiebungen stehen nur hier, nicht in `data-health/erwartungen/pr216.json` (Begründung unten).

## Was festgehalten wurde

- Datentag 19.12.2026: dieselben 16155 Tagespakete (Merge-Artefakt des Tageslaufs 50462063286), vor und nach dem Lauf per SHA-256 geprüft, 16155 unverändert; Sammel-Hash `529653396b97708351c9488cec8a5c2bb900e490cb84dc6fdaaf4ee4a6b450ab`.
- Dieselbe Watchlist (Stand `cf01c8ef325008fc788a1f868eb6cfcb2dd1386a`), dieselbe Veröffentlichung als Vergleich (gh-pages `941a458c`, erzeugt 2026-12-19T09:32:26.499Z).
- Derselbe Code auf beiden Seiten (dieser Zweig, mit main zusammengeführt). Einziger Unterschied ist die Tabelle `configs/financial-known-cases.json`: vorher = Tabelle ohne die `-w13`-Einträge (identisch mit der Tabelle auf main, SHA-256 `6e7ddb9cfe3a5ae6073355bd304b427b69b4493c9aa8a7b560a3ce7fd7c8f976`), nachher = Tabelle dieses PR (`9642b85a7c56a5bf8ca0d09b3dc50031d19406daf19434088307388515285de2`).
- Kontrolle des Nachbaus: Die Vorher-Seite trifft die Veröffentlichung vom 19.12.2026 bei Score und Rang aller Growth-Zeilen (0 Abweichungen) und bei Rang, R40, R40 (EBITDA), EBITDA-Marge, Score und Wachstum aller Rule-of-40-Zeilen (0 Abweichungen).
- Gerechnet wie im Tageslauf: Betriebsergebnis-Quelle, FCF-Auswahl, Korrekturtabelle (`prepareSnapshot`), Freigabe nach Watchlist, SEC-Zusammenführung, Growth- und Quality-Scoring mit Top 100, Rule-of-40-Export, Filter-Universum. Werkzeug außerhalb des Repos: `C:/Users/Anwender/.codex/t/a-216r2/vorher-nachher.js`, Ergebnis `vn-216r2.json` daneben.

## Unmittelbar geänderte Zellen (25)

Umsätze in gespeicherten USD (Wechselkurs des Tagespakets), Margen in Prozent.

| Notierung | Feld | Periode | vorher | nachher |
|---|---|---|---:|---:|
| 1HOG.MI | grossMargin | TTM | 19,68 | leer |
| 3HS.DE | ebitdaMargins | TTM | 22,58 | leer |
| 8359.T | annualRev | 2025-03-31 | 1235130502,91 | 1575218515,23 |
| 8359.T | annualRev | 2023-03-31 | 1015876604,15 | 1227049694,45 |
| ADANIGREEN.NS | revenueQ | 2026-09-30 | 444912064,17 | 459479885,82 |
| ADANIGREEN.NS | revenueQ | 2026-06-30 | 466494022,17 | 478148279,49 |
| ADANIGREEN.NS | revenueQ | 2026-03-31 | 359123781,12 | 377900084,58 |
| ADANIGREEN.NS | revenueQ | 2025-12-31 | 262544519,07 | 282507830,22 |
| ADANIGREEN.NS | revenueQ | 2025-09-30 | 304737246,96 | 324592648,32 |
| GBM/O.MX | annualRev | 2025-12-31 | 189772216,04 | leer |
| GBM/O.MX | annualRev | 2024-12-31 | 92019913,98 | leer |
| GBM/O.MX | annualRev | 2023-12-31 | 136814533,09 | leer |
| GBM/O.MX | annualRev | 2022-12-31 | 61497461,64 | leer |
| HACBF | annualRev | 2025-03-31 | 1235130502,91 | 1575218515,23 |
| HACBF | annualRev | 2023-03-31 | 1015876604,15 | 1227049694,45 |
| HACBY | annualRev | 2025-03-31 | 1235130502,91 | 1575218515,23 |
| HACBY | annualRev | 2023-03-31 | 1015876604,15 | 1227049694,45 |
| HOG.VI | grossMargin | TTM | 19,68 | leer |
| HOG | grossMargin | TTM | 19,68 | leer |
| MFE2.VI | ebitdaMargins | TTM | 7,96 | leer |
| MFEA.MC | ebitdaMargins | TTM | 7,96 | leer |
| MFEA.MI | ebitdaMargins | TTM | 7,96 | leer |
| MFEB.MI | ebitdaMargins | TTM | 7,96 | leer |
| SITM | ebitdaMargins | TTM | 22,58 | leer |
| T0J2.DE | ebitdaMargins | TTM | 7,96 | leer |

GBM: Mit dem Jahr 2025 werden die älteren Jahre der Reihe mit zurückgehalten (kein Vergleich über die Lücke), deshalb vier leere Zellen. T0J2.DE ist die Xetra-Notierung von MFE (Klasse A) und trägt denselben Anbieterwert; sie steht an diesem Tag auf keinem Board.

## Warum sich andere Firmen bewegen

Der Growth-Score bewertet jede Kennzahl relativ zu den anderen Firmen derselben Branche und Spur (Kalibrierung je Branche). Ändert sich bei einer Firma eine Eingangszahl oder fällt sie weg, verschiebt sich die Verteilung, an der alle anderen gemessen werden. Bei Adani Green (Utilities) sinkt das Umsatzwachstum von 46,0 % auf 41,56 %, GBM (Financials) verliert seine Umsatzreihe und damit den Score. Das ist das bestehende Verfahren, keine neue Formel.

| Board / Spur | Zeilen mit geändertem Score, Rang oder Wachstum |
|---|---:|
| utilities / profitable | 13 |
| financials / profitable | 294 |

Davon: 296 geänderte Scores (294 bei anderen Notierungen als den sechs Firmen, je höchstens 0,2 Punkte), 28 geänderte Rangzahlen, 2 geänderte Umsatzwachstumswerte (Adani, GBM). Weitere 219 Zeilen ändern nur exportierte Score-Details, nicht Score, Rang oder Wachstum.

Quality-Boards: 4 von 6972 Zeilen sichtbar geändert (HER.MI Score 68,7 → 68,8; ADANIGREEN.NS Score 60,7 → 60,6; MINERA.SN Rang 182 → 183; ADANIENSOL.NS Rang 183 → 182); weitere 2 nur in Details (CEG, RWE.DE).

## Warum die Kalibrier-Verschiebungen keine Tageslauf-Erwartung sind

`pr216.json` prüft am ersten Live-Tag (22.12.2026) den veröffentlichten Export. Die 294 + 13 Score-Verschiebungen sind 0,1 bis 0,2 Punkte groß; bis zum 22.12. ändern sich dieselben Scores durch neue Kurse und Berichte typischerweise stärker. Nach der Toleranzregel im Kopf von `scripts/tageslauf-erwartungen.js` (gemessener Wert ± 20 %, enger nur, wo der alte Wert sonst drinläge) läge der alte Wert fast immer in jeder zulässigen Spanne, ein Eintrag würde also nichts belegen, oder er würde bei normaler Tagesbewegung rot. Deshalb stehen in `pr216.json` nur Werte, die sich von ihrem alten Wert sicher trennen lassen: die direkt berichtigten Zahlen und die leer gewordenen Felder (16 Einträge). Die Kalibrierwirkung ist hier am festgehaltenen Datentag vollständig belegt (Anhang). Auch Adanis Growth-Score (82,3 → 81,6) und Quality-Score (60,7 → 60,6) stehen aus diesem Grund nur hier.

## Rule of 40 (16 Zeilen mit irgendeiner Änderung)

| Notierung | Änderung |
|---|---|
| 2408.TW | overviewCompanion 641 → 641,1 |
| 2059.TW | overviewCompanion 632,7 → 632,8 |
| 000660.KS | overviewCompanion 628,7 → 628,8 |
| ECO | overviewCompanion 598,8 → 598,9 |
| SITM | ebitdaMarginPct 22,6 → leer, r40Ebitda 202 → leer |
| 6656.HK | overviewCompanion 583,3 → 583,4 |
| SMCI | overviewCompanion 583,3 → 583,4 |
| 2737.T | overviewCompanion 583,3 → 583,4 |
| LUNR | overviewCompanion 583,3 → 583,4 |
| E2E.NS | overviewCompanion 560,8 → 560,9 |
| ORVR3.SA | overviewCompanion 557,5 → 557,6 |
| ALM | overviewCompanion 583,3 → 583,4 |
| MFEB.MI | ebitdaMarginPct 8 → leer, r40Ebitda 144,2 → leer |
| INSM | overviewCompanion 583,3 → 583,4 |
| FLY | overviewCompanion 583,3 → 583,4 |
| 2258.TW | overviewCompanion 583,3 → 583,4 |

`overviewCompanion` ist der Growth-Score, der auf dem Rule-of-40-Brett als Begleitwert mitläuft; er folgt der Kalibrierung oben.

## Filter-Universum: Notierungen der sechs Firmen

| Notierung | Änderung |
|---|---|
| 1HOG.MI | gm 19,68 → leer |
| 8359.T | g3 23,05 → 15,54 |
| ADANIGREEN.NS | g 46 → 41,56, r40 -67,88 → -72,32, sc 82,3 → 81,6 |
| GBM/O.MX | g 106,23 → leer, g3 45,59 → leer, sc 76,1 → leer |
| HACBF | g3 23,05 → 15,54 |
| HACBY | g3 23,05 → 15,54 |
| HOG | gm 19,68 → leer |
| HOG.VI | gm 19,68 → leer |

Die übrigen 305 Filterzeilen ändern nur `sc` (Score) oder `rk` (Rang) und sind genau die Zeilen des Anhangs.

## Anhang: alle 307 Growth-Zeilen mit geändertem Score, Rang oder Wachstum

| Notierung | Board / Spur | Score | Rang | Umsatzwachstum % |
|---|---|---|---|---|
| 000166.SZ | financials / profitable | 71,6 → 71,8 | gleich | gleich |
| 000686.SZ | financials / profitable | 65 → 65,1 | gleich | gleich |
| 000712.SZ | financials / profitable | 44,4 → 44,5 | gleich | gleich |
| 000728.SZ | financials / profitable | 29,1 → 29,2 | gleich | gleich |
| 000750.SZ | financials / profitable | 61,6 → 61,7 | gleich | gleich |
| 000776.SZ | financials / profitable | 65 → 65,1 | gleich | gleich |
| 000783.SZ | financials / profitable | 74,3 → 74,4 | gleich | gleich |
| 000987.SZ | financials / profitable | 55 → 55,1 | 99 → 98 | gleich |
| 002500.SZ | financials / profitable | 58,7 → 58,8 | gleich | gleich |
| 002647.SZ | financials / profitable | 43,6 → 43,7 | gleich | gleich |
| 002670.SZ | financials / profitable | 46,1 → 46,2 | gleich | gleich |
| 002673.SZ | financials / profitable | 51,6 → 51,7 | gleich | gleich |
| 002736.SZ | financials / profitable | 57,1 → 57,2 | gleich | gleich |
| 002797.SZ | financials / profitable | 33,3 → 33,4 | gleich | gleich |
| 002926.SZ | financials / profitable | 51,8 → 51,9 | gleich | gleich |
| 002939.SZ | financials / profitable | 40,9 → 41 | gleich | gleich |
| 003535.KS | financials / profitable | 77,1 → 77,3 | gleich | gleich |
| 003540.KS | financials / profitable | 74,9 → 75,1 | gleich | gleich |
| 005940.KS | financials / profitable | 56 → 56,1 | gleich | gleich |
| 006800.KS | financials / profitable | 68,9 → 69 | gleich | gleich |
| 0086.HK | financials / profitable | 72,4 → 72,6 | gleich | gleich |
| 016360.KS | financials / profitable | 47,2 → 47,3 | gleich | gleich |
| 023590.KS | financials / profitable | 79 → 79,2 | gleich | gleich |
| 0388.HK | financials / profitable | 72,6 → 72,7 | gleich | gleich |
| 039490.KS | financials / profitable | 48,6 → 48,7 | gleich | gleich |
| 0622.HK | financials / profitable | 75,5 → 75,6 | gleich | gleich |
| 071050.KS | financials / profitable | 75,5 → 75,6 | gleich | gleich |
| 0P0.DE | financials / profitable | 62,7 → 62,8 | gleich | gleich |
| 1111.SR | financials / profitable | 40,7 → 40,8 | gleich | gleich |
| 1788.HK | financials / profitable | 71,6 → 71,7 | gleich | gleich |
| 2127.T | financials / profitable | 60,8 → 60,9 | 70 → 71 | gleich |
| 2666.HK | financials / profitable | 52,3 → 52,4 | gleich | gleich |
| 2799.HK | financials / profitable | 31,1 → 31,2 | gleich | gleich |
| 300059.SZ | financials / profitable | 45,2 → 45,3 | gleich | gleich |
| 319400.KQ | financials / profitable | 36,6 → 36,7 | gleich | gleich |
| 600030.SS | financials / profitable | 75,2 → 75,3 | gleich | gleich |
| 600109.SS | financials / profitable | 69,4 → 69,6 | gleich | gleich |
| 600155.SS | financials / profitable | 33,1 → 33,2 | gleich | gleich |
| 600369.SS | financials / profitable | 63,9 → 64,1 | gleich | gleich |
| 600390.SS | financials / profitable | 38,2 → 38,3 | gleich | gleich |
| 600621.SS | financials / profitable | 64,7 → 64,8 | gleich | gleich |
| 600901.SS | financials / profitable | 56,2 → 56,3 | gleich | gleich |
| 600906.SS | financials / profitable | 54,5 → 54,6 | gleich | gleich |
| 600909.SS | financials / profitable | 43,1 → 43,2 | gleich | gleich |
| 600918.SS | financials / profitable | 64,5 → 64,6 | gleich | gleich |
| 600958.SS | financials / profitable | 67 → 67,1 | gleich | gleich |
| 600999.SS | financials / profitable | 69,6 → 69,8 | gleich | gleich |
| 601099.SS | financials / profitable | 48,9 → 49 | gleich | gleich |
| 601108.SS | financials / profitable | 56,3 → 56,4 | gleich | gleich |
| 601162.SS | financials / profitable | 56,4 → 56,5 | gleich | gleich |
| 601375.SS | financials / profitable | 62,2 → 62,3 | gleich | gleich |
| 601377.SS | financials / profitable | 38,3 → 38,4 | gleich | gleich |
| 601688.SS | financials / profitable | 50,3 → 50,4 | gleich | gleich |
| 601696.SS | financials / profitable | 69,6 → 69,8 | gleich | gleich |
| 601788.SS | financials / profitable | 58,9 → 59 | gleich | gleich |
| 601881.SS | financials / profitable | 47 → 47,1 | gleich | gleich |
| 601901.SS | financials / profitable | 70,9 → 71 | gleich | gleich |
| 601995.SS | financials / profitable | 74,8 → 75 | gleich | gleich |
| 603093.SS | financials / profitable | 27,8 → 27,9 | gleich | gleich |
| 6066.HK | financials / profitable | 80,4 → 80,5 | gleich | gleich |
| 6069.HK | financials / profitable | 50,7 → 50,8 | gleich | gleich |
| 6080.T | financials / profitable | 77,4 → 77,5 | gleich | gleich |
| 7164.T | financials / profitable | 41,1 → 41,2 | gleich | gleich |
| 8253.T | financials / profitable | 39,7 → 39,8 | gleich | gleich |
| 8425.T | financials / profitable | 58,6 → 58,7 | gleich | gleich |
| 8473.T | financials / profitable | 60,3 → 60,4 | 74 → 73 | gleich |
| 8511.T | financials / profitable | 71,1 → 71,2 | gleich | gleich |
| 8566.T | financials / profitable | 41 → 41,1 | gleich | gleich |
| 8570.T | financials / profitable | 45,9 → 46 | gleich | gleich |
| 8572.T | financials / profitable | 41,3 → 41,4 | gleich | gleich |
| 8601.T | financials / profitable | 38,3 → 38,4 | gleich | gleich |
| 8609.T | financials / profitable | 55 → 55,1 | gleich | gleich |
| 8616.T | financials / profitable | 44,4 → 44,5 | gleich | gleich |
| 8628.T | financials / profitable | 68,4 → 68,5 | gleich | gleich |
| 8697.T | financials / profitable | 47,1 → 47,2 | gleich | gleich |
| 8698.T | financials / profitable | 59,9 → 60 | gleich | gleich |
| 8YZ.SI | financials / profitable | 68,5 → 68,6 | gleich | gleich |
| AADHARHFC.NS | financials / profitable | 59,6 → 59,7 | 80 → 79 | gleich |
| AAVAS.NS | financials / profitable | 46,1 → 46,2 | gleich | gleich |
| AB | financials / profitable | 46,4 → 46,5 | gleich | gleich |
| AFI.AX | financials / profitable | 50,3 → 50,4 | gleich | gleich |
| AFRM | financials / profitable | 62,8 → 62,9 | gleich | gleich |
| AGM | financials / profitable | 61,8 → 61,9 | gleich | gleich |
| AIIL.NS | financials / profitable | 15,1 → 15,2 | gleich | gleich |
| AJB.L | financials / profitable | 58,1 → 58,2 | gleich | gleich |
| AJG | financials / profitable | 66,3 → 66,4 | gleich | gleich |
| ALLY | financials / profitable | 46,7 → 46,8 | gleich | gleich |
| AMG | financials / profitable | 44 → 44,1 | gleich | gleich |
| AMP | financials / profitable | 48,2 → 48,3 | 163 → 162 | gleich |
| AMUN.PA | financials / profitable | 35,5 → 35,6 | gleich | gleich |
| ANGELONE.NS | financials / profitable | 30,6 → 30,7 | gleich | gleich |
| ANIM.MI | financials / profitable | 26,4 → 26,5 | gleich | gleich |
| APAM | financials / profitable | gleich | 170 → 171 | gleich |
| APO | financials / profitable | 54,5 → 54,6 | gleich | gleich |
| ARES | financials / profitable | 54 → 54,1 | gleich | gleich |
| ARG.AX | financials / profitable | 44,1 → 44,2 | gleich | gleich |
| ARX | financials / profitable | 31,2 → 31,3 | gleich | gleich |
| ASHM.L | financials / profitable | 35,6 → 35,7 | gleich | gleich |
| ATLC | financials / profitable | 76,2 → 76,3 | gleich | gleich |
| AUB.AX | financials / profitable | 38,2 → 38,3 | gleich | gleich |
| AUI.AX | financials / profitable | 66,3 → 66,4 | gleich | gleich |
| AXP | financials / profitable | 51,8 → 51,9 | gleich | gleich |
| B2I.OL | financials / profitable | 60,7 → 60,8 | gleich | gleich |
| B3SA3.SA | financials / profitable | 51,6 → 51,7 | 131 → 130 | gleich |
| BAJAJHFL.NS | financials / profitable | 48,2 → 48,3 | 162 → 163 | gleich |
| BAJAJHLDNG.NS | financials / profitable | 56,5 → 56,6 | gleich | gleich |
| BAJFINANCE.NS | financials / profitable | 60,2 → 60,3 | gleich | gleich |
| BAM | financials / profitable | 62 → 62,1 | gleich | gleich |
| BBDC | financials / profitable | 43,4 → 43,5 | gleich | gleich |
| BEN | financials / profitable | 43 → 43,1 | gleich | gleich |
| BFH | financials / profitable | 56 → 56,1 | gleich | gleich |
| BGC | financials / profitable | 54,6 → 54,7 | gleich | gleich |
| BHMG.L | financials / profitable | 75,8 → 75,9 | gleich | gleich |
| BICE.SN | financials / profitable | 68 → 68,1 | gleich | gleich |
| BKI.AX | financials / profitable | 51,9 → 52 | gleich | gleich |
| BN | financials / profitable | 36,6 → 36,7 | gleich | gleich |
| BOLSA/A.MX | financials / profitable | 51,6 → 51,7 | gleich | gleich |
| BPAC3.SA | financials / profitable | 58,4 → 58,5 | gleich | gleich |
| BRO | financials / profitable | 52,9 → 53 | gleich | gleich |
| BX | financials / profitable | 44,3 → 44,4 | gleich | gleich |
| BXSL | financials / profitable | 40,9 → 41 | gleich | gleich |
| CANFINHOME.NS | financials / profitable | 60,6 → 60,7 | gleich | gleich |
| CBOE | financials / profitable | 69,6 → 69,7 | gleich | gleich |
| CDSL.NS | financials / profitable | 42 → 42,1 | gleich | gleich |
| CF.TO | financials / profitable | 67,2 → 67,3 | gleich | gleich |
| CFT.SW | financials / profitable | 56,9 → 57 | gleich | gleich |
| CG | financials / profitable | 42,3 → 42,4 | gleich | gleich |
| CGCL.NS | financials / profitable | 71,2 → 71,3 | gleich | gleich |
| CHOICEIN.NS | financials / profitable | 68,4 → 68,5 | gleich | gleich |
| CHOLAFIN.NS | financials / profitable | gleich | 171 → 170 | gleich |
| CLSK | financials / profitable | 44,7 → 44,8 | gleich | gleich |
| CMCX.L | financials / profitable | 58,2 → 58,3 | gleich | gleich |
| CME | financials / profitable | 41,1 → 41,2 | gleich | gleich |
| COF | financials / profitable | 60,8 → 60,9 | 71 → 70 | gleich |
| CORD.L | financials / profitable | 69,3 → 69,4 | gleich | gleich |
| CRBG | financials / profitable | 61,2 → 61,3 | gleich | gleich |
| CUPRUM.SN | financials / profitable | 64,9 → 65 | gleich | gleich |
| CVCCF | financials / profitable | gleich | 130 → 131 | gleich |
| DB1.DE | financials / profitable | 30,4 → 30,5 | gleich | gleich |
| ECPG | financials / profitable | 76,1 → 76,2 | gleich | gleich |
| EDELALTS.NS | financials / profitable | 45,6 → 45,7 | gleich | gleich |
| EDELWEISS.NS | financials / profitable | 60,1 → 60,2 | gleich | gleich |
| ENVA | financials / profitable | 52 → 52,1 | gleich | gleich |
| ENX.PA | financials / profitable | 63,6 → 63,7 | gleich | gleich |
| ERIE | financials / profitable | 38,4 → 38,5 | gleich | gleich |
| EVR | financials / profitable | 54,1 → 54,2 | gleich | gleich |
| EZPW | financials / profitable | 76 → 76,1 | gleich | gleich |
| FCFS | financials / profitable | 53,5 → 53,6 | gleich | gleich |
| FDS | financials / profitable | 45,6 → 45,7 | gleich | gleich |
| FIGR | financials / profitable | 60,4 → 60,5 | gleich | gleich |
| FLOW.AS | financials / profitable | 32,3 → 32,4 | gleich | gleich |
| FMCC | financials / profitable | 53,9 → 54 | gleich | gleich |
| FNMA | financials / profitable | 54,1 → 54,2 | gleich | gleich |
| FRHC | financials / profitable | 35,5 → 35,6 | gleich | gleich |
| FTK.DE | financials / profitable | 47,4 → 47,5 | gleich | gleich |
| FUTU | financials / profitable | 76,1 → 76,2 | gleich | gleich |
| GBLB.BR | financials / profitable | 52,4 → 52,5 | gleich | gleich |
| GBM/O.MX | financials / profitable | 76,1 → leer | gleich | 106,23 → leer |
| GCI.AX | financials / profitable | 49,2 → 49,3 | gleich | gleich |
| GENTERA.MX | financials / profitable | 57,1 → 57,2 | gleich | gleich |
| GOLD | financials / profitable | 75,9 → 76 | gleich | gleich |
| GPROFUT.MX | financials / profitable | 70 → 70,1 | gleich | gleich |
| GPW.WA | financials / profitable | 70,3 → 70,4 | gleich | gleich |
| GQG.AX | financials / profitable | 33,9 → 34 | gleich | gleich |
| GROWW.NS | financials / profitable | gleich | 49 → 50 | gleich |
| GS | financials / profitable | 41,8 → 41,9 | gleich | gleich |
| GSHD | financials / profitable | 49,2 → 49,3 | gleich | gleich |
| HABITAT.SN | financials / profitable | 67,1 → 67,2 | gleich | gleich |
| HAL.AS | financials / profitable | 52 → 52,1 | gleich | gleich |
| HDBFS.NS | financials / profitable | 54,9 → 55 | 100 → 101 | gleich |
| HDFCAMC.NS | financials / profitable | 54,2 → 54,3 | gleich | gleich |
| HLNE | financials / profitable | 22,5 → 22,6 | gleich | gleich |
| HOMEFIRST.NS | financials / profitable | gleich | 128 → 129 | gleich |
| HOOD | financials / profitable | 67,6 → 67,7 | gleich | gleich |
| HTGC | financials / profitable | 49,3 → 49,4 | gleich | gleich |
| HTH | financials / profitable | 47,4 → 47,5 | gleich | gleich |
| HUB.AX | financials / profitable | 61,7 → 61,8 | gleich | gleich |
| HUDCO.NS | financials / profitable | 50,1 → 50,2 | gleich | gleich |
| ICG.L | financials / profitable | 53,6 → 53,7 | gleich | gleich |
| IFCI.NS | financials / profitable | 43,2 → 43,3 | gleich | gleich |
| IGM.TO | financials / profitable | gleich | 113 → 114 | gleich |
| IIFL.NS | financials / profitable | 71,4 → 71,5 | gleich | gleich |
| INP.JO | financials / profitable | 43,2 → 43,3 | gleich | gleich |
| INVEX/A.MX | financials / profitable | 41,3 → 41,4 | gleich | gleich |
| IREDA.NS | financials / profitable | 50,5 → 50,6 | gleich | gleich |
| IRFC.NS | financials / profitable | 43,4 → 43,5 | gleich | gleich |
| IX | financials / profitable | 28,6 → 28,7 | gleich | gleich |
| JCAP | financials / profitable | 72 → 72,1 | gleich | gleich |
| JIOFIN.NS | financials / profitable | 71,8 → 71,9 | gleich | gleich |
| JUP.L | financials / profitable | 57,1 → 57,2 | gleich | gleich |
| KBCA.BR | financials / profitable | 69,7 → 69,8 | gleich | gleich |
| KRU.WA | financials / profitable | 52,8 → 52,9 | gleich | gleich |
| KTC.BK | financials / profitable | 42,6 → 42,7 | gleich | gleich |
| LAZ | financials / profitable | 11,5 → 11,6 | gleich | gleich |
| LCLN | financials / profitable | 62,4 → 62,5 | gleich | gleich |
| LICHSGFIN.NS | financials / profitable | 52,3 → 52,4 | gleich | gleich |
| LIFE | financials / profitable | 60,3 → 60,4 | 73 → 74 | gleich |
| LPLA | financials / profitable | 71,2 → 71,3 | gleich | gleich |
| LSEG.L | financials / profitable | 41,8 → 41,9 | gleich | gleich |
| M&MFIN.NS | financials / profitable | 39 → 39,1 | gleich | gleich |
| MA | financials / profitable | 67 → 67,1 | gleich | gleich |
| MAIN | financials / profitable | 44,4 → 44,5 | gleich | gleich |
| MANAPPURAM.NS | financials / profitable | 63,6 → 63,7 | gleich | gleich |
| MC | financials / profitable | 47,3 → 47,4 | gleich | gleich |
| MCO | financials / profitable | 42,4 → 42,5 | gleich | gleich |
| MCX.BO | financials / profitable | 91,5 → 91,6 | gleich | gleich |
| MF.PA | financials / profitable | 48,8 → 48,9 | gleich | gleich |
| MFIC | financials / profitable | 45,7 → 45,8 | gleich | gleich |
| MIAX | financials / profitable | 58,6 → 58,7 | gleich | gleich |
| MOL.MI | financials / profitable | 83,2 → 83,3 | gleich | gleich |
| MOTILALOFS.NS | financials / profitable | 57,9 → 58 | gleich | gleich |
| MRSH | financials / profitable | 53,5 → 53,6 | gleich | gleich |
| MRX | financials / profitable | 75,2 → 75,3 | gleich | gleich |
| MS | financials / profitable | 48,7 → 48,8 | gleich | gleich |
| MSDL | financials / profitable | 33,3 → 33,4 | gleich | gleich |
| MTC.BK | financials / profitable | 59,8 → 59,9 | gleich | gleich |
| MUTHOOTFIN.NS | financials / profitable | 41,9 → 42 | gleich | gleich |
| N91.JO | financials / profitable | 57 → 57,1 | gleich | gleich |
| NAM-INDIA.NS | financials / profitable | 59,3 → 59,4 | gleich | gleich |
| NAVIGO-PREF.ST | financials / profitable | 20,5 → 20,6 | gleich | gleich |
| NDAQ | financials / profitable | 51,5 → 51,6 | gleich | gleich |
| NMR | financials / profitable | 48,3 → 48,4 | gleich | gleich |
| NNI | financials / profitable | 49,4 → 49,5 | gleich | gleich |
| NP | financials / profitable | 57,3 → 57,4 | gleich | gleich |
| NTRS | financials / profitable | 38,1 → 38,2 | gleich | gleich |
| OBDC | financials / profitable | 59,7 → 59,8 | gleich | gleich |
| OMF | financials / profitable | 56,7 → 56,8 | gleich | gleich |
| ONEX.TO | financials / profitable | 78,6 → 78,7 | gleich | gleich |
| OPA.JO | financials / profitable | 68,9 → 69,1 | gleich | gleich |
| OPFI | financials / profitable | 54,6 → 54,7 | gleich | gleich |
| OPY | financials / profitable | 48,7 → 48,8 | gleich | gleich |
| OWL | financials / profitable | 49,6 → 49,7 | gleich | gleich |
| PAG.L | financials / profitable | 43,4 → 43,5 | gleich | gleich |
| PAX | financials / profitable | 29,9 → 30 | gleich | gleich |
| PDI | financials / profitable | 27,9 → 28 | gleich | gleich |
| PEUG.PA | financials / profitable | 72,2 → 72,3 | gleich | gleich |
| PFC.NS | financials / profitable | 35,3 → 35,4 | gleich | gleich |
| PFG | financials / profitable | 55 → 55,1 | gleich | gleich |
| PFSI | financials / profitable | 84,1 → 84,3 | gleich | gleich |
| PGF.AX | financials / profitable | 64,9 → 65 | gleich | gleich |
| PGHN.SW | financials / profitable | 76,6 → 76,7 | gleich | gleich |
| PLUS.L | financials / profitable | 43,8 → 43,9 | gleich | gleich |
| PNI.AX | financials / profitable | 65,5 → 65,7 | gleich | gleich |
| POLICYBZR.NS | financials / profitable | 59,6 → 59,7 | 79 → 80 | gleich |
| POLR.L | financials / profitable | 66,1 → 66,2 | gleich | gleich |
| POONAWALLA.NS | financials / profitable | 79,6 → 79,8 | gleich | gleich |
| PRUDENT.NS | financials / profitable | gleich | 98 → 100 | gleich |
| PURR | financials / profitable | 49 → 49,1 | gleich | gleich |
| QFIN | financials / profitable | 52,7 → 52,8 | gleich | gleich |
| R4.MC | financials / profitable | 58,7 → 58,8 | gleich | gleich |
| RECLTD.BO | financials / profitable | 37,2 → 37,3 | gleich | gleich |
| RJF | financials / profitable | 53,8 → 53,9 | gleich | gleich |
| RKT | financials / profitable | 65,2 → 65,3 | gleich | gleich |
| RYAN | financials / profitable | 51,7 → 51,8 | 129 → 128 | gleich |
| S68.SI | financials / profitable | 64,6 → 64,7 | gleich | gleich |
| SAVE.ST | financials / profitable | 45,7 → 45,8 | gleich | gleich |
| SBICARD.NS | financials / profitable | 61,2 → 61,3 | gleich | gleich |
| SBIFUNDS.NS | financials / profitable | 59,1 → 59,2 | gleich | gleich |
| SCHW | financials / profitable | 64,7 → 64,9 | gleich | gleich |
| SDF.AX | financials / profitable | 61,2 → 61,3 | gleich | gleich |
| SEIC | financials / profitable | 48,8 → 48,9 | gleich | gleich |
| SEZL | financials / profitable | 80,3 → 80,4 | gleich | gleich |
| SF | financials / profitable | 41,6 → 41,7 | gleich | gleich |
| SHRIRAMFIN.NS | financials / profitable | 51,8 → 51,9 | gleich | gleich |
| SII | financials / profitable | 76,2 → 76,4 | gleich | gleich |
| SNEX | financials / profitable | 50,8 → 50,9 | gleich | gleich |
| SOFI | financials / profitable | 71,4 → 71,5 | gleich | gleich |
| SPGI | financials / profitable | 50,5 → 50,6 | gleich | gleich |
| SQN.SW | financials / profitable | 43,5 → 43,6 | gleich | gleich |
| STB.OL | financials / profitable | 40,8 → 40,9 | gleich | gleich |
| STT | financials / profitable | 49,3 → 49,4 | gleich | gleich |
| SYF | financials / profitable | 36,3 → 36,4 | gleich | gleich |
| TATAINVEST.NS | financials / profitable | 69,4 → 69,6 | gleich | gleich |
| TCAP.BK | financials / profitable | 45,8 → 45,9 | gleich | gleich |
| TCAP.L | financials / profitable | 35,7 → 35,8 | gleich | gleich |
| TFCILTD.NS | financials / profitable | 52,2 → 52,3 | gleich | gleich |
| TPG | financials / profitable | 52,6 → 52,7 | gleich | gleich |
| TRIN | financials / profitable | 50,1 → 50,2 | gleich | gleich |
| TRU | financials / profitable | 44,3 → 44,4 | gleich | gleich |
| TW | financials / profitable | 50,4 → 50,5 | gleich | gleich |
| U10.SI | financials / profitable | 42,9 → 43 | gleich | gleich |
| UPST | financials / profitable | 66,1 → 66,2 | gleich | gleich |
| UWMC | financials / profitable | 54,9 → 55 | 101 → 99 | gleich |
| V | financials / profitable | 65,2 → 65,3 | 50 → 49 | gleich |
| VCTR | financials / profitable | 53,3 → 53,5 | 114 → 113 | gleich |
| VIL.PA | financials / profitable | 52,7 → 52,8 | gleich | gleich |
| VIRT | financials / profitable | 65,3 → 65,4 | gleich | gleich |
| VONN.SW | financials / profitable | 42,9 → 43 | gleich | gleich |
| VYLR | financials / profitable | 30 → 30,1 | gleich | gleich |
| VZN.SW | financials / profitable | 40,8 → 40,9 | gleich | gleich |
| WD | financials / profitable | 21,6 → 21,7 | gleich | gleich |
| WLE.AX | financials / profitable | 57,4 → 57,5 | gleich | gleich |
| WT | financials / profitable | 50 → 50,1 | gleich | gleich |
| X.TO | financials / profitable | 49,3 → 49,4 | gleich | gleich |
| ADANIENSOL.NS | utilities / profitable | 73,9 → 74,1 | 44 → 41 | gleich |
| ADANIGREEN.NS | utilities / profitable | 82,3 → 81,6 | gleich | 46 → 41,56 |
| CEG | utilities / profitable | 85,8 → 85,9 | gleich | gleich |
| COLBUN.SN | utilities / profitable | gleich | 79 → 80 | gleich |
| CTRI | utilities / profitable | 82,9 → 83 | gleich | gleich |
| CWEN | utilities / profitable | 72,7 → 72,8 | gleich | gleich |
| ENG.MC | utilities / profitable | 35,5 → 35,4 | gleich | gleich |
| EOAN.DE | utilities / profitable | 59,5 → 59,4 | gleich | gleich |
| HER.MI | utilities / profitable | 86,5 → 86,6 | gleich | gleich |
| RENE.LS | utilities / profitable | gleich | 42 → 43 | gleich |
| RWE.DE | utilities / profitable | 66,3 → 66,5 | 80 → 79 | gleich |
| SVT.L | utilities / profitable | gleich | 43 → 44 | gleich |
| VST | utilities / profitable | gleich | 41 → 42 | gleich |
