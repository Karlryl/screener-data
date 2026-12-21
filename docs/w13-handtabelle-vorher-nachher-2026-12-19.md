# W13 Korrekturtabelle (#216): Vorher/Nachher am Datentag 19.12.2026

> **Auf einen Blick**
>
> Die Korrekturtabelle ändert unmittelbar 25 Zahlenzellen bei 15 Notierungen von sechs Firmen; über die Kalibrierung je Branche und über die Größenklassen-Grenzen verschiebt sie außerdem Zahlen bei anderen Firmen, fast alle um 0,1 bis 0,2 Punkte.
>
> * Gemessen über alle 108 Ausgabedateien des Scoring-Schritts mit den echten Schreibprogrammen des Tageslaufs: 42 Dateien bleiben byte-gleich, 66 ändern sich. Auf den vollständigen Growth-Boards ändern 530 von 8.970 bleibenden Zeilen (Notierungen, nicht Firmen) mindestens eine Zahl, GBM fällt weg (8.971 → 8.970); bei 306 davon ändern sich Score, Rang oder Umsatzwachstum, bei 224 nur Zahlen in den Details.
> * Sichtbar über die Berichtigungen hinaus: Das veröffentlichte Financials-Board (100 Zeilen) verliert GBM und nimmt SBICARD.NS auf (Rang 68); die Übersicht ändert 31 von 200 Zeilen (18 Rangzahlen); das Quality-Board Utilities ändert 2 von 1.100 veröffentlichten Quality-Zeilen; die neue Umsatzvergleichsliste ändert 7 von 260 Zeilen; 688046.SS wechselt die Größenklasse von mid zu small, weil sein Börsenwert nur 9.563 USD unter der neuen Grenze liegt.
> * `data-health/erwartungen/pr216.json` prüft 19 trennbare Folgen am ersten Live-Tag; was sich nicht trennen lässt, steht mit Grund unten.

## Was festgehalten wurde

- Datentag 19.12.2026: dieselben 16.155 Tagespakete (Merge-Artefakt des Tageslaufs 50462063286), vor und nach dem Lauf per SHA-256 geprüft, alle unverändert; Sammel-Hash `529653396b97708351c9488cec8a5c2bb900e490cb84dc6fdaaf4ee4a6b450ab`.
- Dieselben Daten des Tageslaufs auf beiden Seiten: Watchlist, Board-Verlauf bis 18.12., `data-health/`, Kurse, Berichtskalender und Wechselkurse aus dem Lauf-Commit `c9d0d256bf6dd5ee119fa0982a10f59101d16b48`; `external-data/` aus diesem Zweig (derselbe Stand, mit dem die Veröffentlichung nachgerechnet wird); `coverage-status.json` und `macro-regime.json` aus gh-pages `54e626ffa86ae700f306f1a22423a67754a40ab5` (Stand 19.12.).
- Feste Uhr 2026-12-19T09:32:26.499Z und feste Laufkennung auf beiden Seiten, `W21_SMALLCAP_SPLIT` nicht gesetzt.
- Derselbe Code auf beiden Seiten (dieser Zweig). Einziger Unterschied ist `configs/financial-known-cases.json`: vorher die Tabelle von main `be01108`, nachher die Tabelle dieses PR.
- Das ist ein Vergleich mit dem Code dieses Zweigs und festgehaltenen Eingängen, kein vollständiger Nachbau des historischen Tageslaufs. Gerechnet wird mit diesen Schritten des Tageslaufs in seiner Reihenfolge: Betriebsergebnis-Quelle, FCF-Anwendung, HyperGrowth-Engine, offene Bewertungsposten, findash-Export mit Prüfung, Ausschlussliste, Plausibilitätswächter, Rule of 40 mit Prüfung, Umsatzvergleichsliste mit Prüfung, Filter-Universum mit Prüfung, Bewertung mit Prüfung. Danach werden alle Ausgabedateien beider Seiten Feld für Feld verglichen, Zeilen über ihren Ticker zugeordnet.
- Kontrolle des Nachbaus: Die Vorher-Seite trifft die Veröffentlichung vom 19.12.2026 bei Score und Rang aller 8.971 Growth-Zeilen ohne Abweichung. Andere Felder weichen ab: Der damalige frische Karten-Kursbestand (`FINDASH_PRICES_DIR`) war nicht gesetzt, deshalb unterscheiden sich bei 4.084 Growth-Zeilen die Kursfelder `price12m` von der Veröffentlichung, und bei ISAE3.SA fehlt ein damaliger Erläuterungstext. Beides ist auf Vorher- und Nachher-Seite gleich und berührt die Wirkung der Tabelle nicht.
- Werkzeug außerhalb des Repos (öffentliches Repo, deshalb nicht eingecheckt): `C:/Users/Anwender/.codex/t/a-216r2/run-arm.sh` (ein Lauf je Seite), `compare-arms.js` (Vergleich), Ergebnis `cmp-r3.json` mit jeder geänderten Zeile und jedem geänderten Feld.
- Nicht nachgestellt: der Small-Cap-Bestand (`snapshots-smallcap/`) lag nicht vor; die findash-Prüfung meldet deshalb auf beiden Seiten gleich `smallcap/index: boards`, und die Small-Cap-Dateien sind auf beiden Seiten gleich leer. Die W13-Firmen sind keine Small Caps. Nicht gerechnet wurden Schritte ohne Bezug zur Tabelle (Preisschritt, Druckenmiller, Board-Verlauf, Veröffentlichung) und der Karten-Kursbestand (siehe oben).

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

## Vollständiger Exportvergleich (66 von 108 Dateien geändert)

| Datei oder Gruppe | Zeilen geändert | Was sich ändert |
|---|---:|---|
| `v1/full/<branche>.json` (13 Boards) | 530 von 8.970, dazu GBM weg | Financials 409 Zeilen (Scores 286 anderer Notierungen, 22 Rangzahlen, Score-Details), Utilities 16 (Scores 8 anderer Notierungen, 6 Rangzahlen), übrige Boards nur Begleitwerte (`overview.companion`, `fcfShadow.ruleOfX*`) und eine Größenklasse |
| `v1/<branche>.json` (veröffentlichte Top 100) | Financials 99 und GBM gegen SBICARD.NS getauscht; Health Care 20, Utilities 12, Semiconductors 13, Tech Hardware 11, Industrials 7, Software 6, IT Services 4, Consumer Discretionary und Real Estate je 2, Energy und Materials je 1; Consumer Staples 0 (nur Dateiangaben) | wie oben, nur die ersten 100 |
| `v1/overview.json` | 31 von 200 | 18 Rangzahlen (etwa HER.MI 122 → 119, CEG 137 → 134, PFSI 182 → 175), 4 Scores, 12 Begleitwerte; Mitgliedschaft gleich |
| `v1/quality/utilities.json` | 2 von 100 | HER.MI Score 68,7 → 68,8; ADANIGREEN.NS Score 60,7 → 60,6 und Wachstum 46,00 → 41,56 %. Die anderen 10 Quality-Boards sind byte-gleich (zusammen 2 von 1.100 Zeilen) |
| `v1/rule40/overview.json` | 16 von 467 | Tabelle unten |
| `v1/filter/universum.json` | 313 von 16.155 | Tabelle unten |
| `v1/vergleich/umsatzwachstum.json` | 7 von 260 | ADANIGREEN.NS Platz 12 → 15 und Wachstum 46,00 → 41,56 %; HER.MI 13 → 12; RWE.DE 14 → 13; CEG 15 → 14; verknüpfter Growth-Rang LIFE 73 → 74, UWMC 101 → 99, RWE.DE 80 → 79; eine Zeile nur im Hinweistext; Financials-Kohorte 462 → 461, Ausschluss `vorjahrAbstand` 67 → 66; keine Zeile kommt dazu oder fällt weg |
| `v1/excluded.json` | 1 dazu | GBM/O.MX neu mit Grund `no-axes`; Firmen 4.511 → 4.512, Notierungen 7.003 → 7.004; 4 Zeilen nur im Begründungstext |
| `v1/index.json`, `v1/rule40/index.json` | Zähler | Financials profitabel 429 → 428, `no-axes` 62 → 63, Rule-of-40-Boardzeilen 8.971 → 8.970 |
| `v1/waechter/plausibilitaet.json` | 2 von 239 | Rang AADHARHFC.NS 80 → 79, BAJAJHFL.NS 162 → 163 |
| `v1/provenance/hypergrowth.json` | 3 Belege geändert, 4 weg, 4 dazu | 3 Belege von Adani geändert (neuer Wert); 4 Belege von GBM entfernt und 4 von SBICARD.NS ergänzt (Top-100-Tausch); die Manifest-Kennung ändert sich, Status bleibt `ok` |
| alle Boards: `mcapBounds` | 4 Grenzen | Grenzen der Größenklassen verschieben sich um höchstens 0,02 %, weil GBM aus der Kohorte fällt; dadurch 688046.SS mid → small |
| `outputs/hypergrowth/**` (Engine) | Vollboards 521, davon 520 mit einer Zahl; Übersicht 16 von 200 | dieselbe Mitgliedschaft wie in findash, aber weniger Felder je Zeile, deshalb kleinere Zählungen als in den findash-Dateien (530 und 31) |
| Byte-gleich (42 Dateien) | 0 | `survival.json`, `filter/bewertung.json`, 10 Quality-Boards, Small-Cap-Dateien, Rule-of-40-Belege und andere |

Die Liste der Dateien stammt aus dem Lauf selbst; die Gegenprobe gegen die am 19.12. veröffentlichten gh-pages-Dateien findet 16 veröffentlichte findash-Dateien, die hier fehlen: 11 Small-Cap-Boards (Bestand lag nicht vor, siehe oben), 4 Druckenmiller-Dateien und `filter/preisschritt.json` (Schritte ohne Bezug zur Tabelle, nicht gerechnet). `vergleich/umsatzwachstum.json` war am 19.12. noch nicht veröffentlicht; sie kam mit #209 auf main und ist hier mitgerechnet.

## Warum sich andere Firmen bewegen

Der Growth-Score bewertet jede Kennzahl relativ zu den anderen Firmen derselben Branche und Spur (Kalibrierung je Branche). Ändert sich bei einer Firma eine Eingangszahl oder fällt sie weg, verschiebt sich die Verteilung, an der alle anderen gemessen werden. Bei Adani Green (Utilities) sinkt das Umsatzwachstum von 46,0 % auf 41,56 %, GBM (Financials) verliert seine Umsatzreihe und damit den Score. Dazu kommen die Grenzen der Größenklassen, die über alle Firmen gelernt werden; fällt GBM aus der Menge, rücken sie leicht.

| Board / Spur | Zeilen mit geändertem Score, Rang oder Wachstum | davon Scores anderer Notierungen |
|---|---:|---:|
| financials / profitable | 294 | 286 |
| utilities / profitable | 13 | 8 |

Insgesamt 307 Zeilen einschließlich GBM: 296 geänderte Scores (davon 294 bei anderen Notierungen als den sechs Firmen, je höchstens 0,2 Punkte), 28 geänderte Rangzahlen, 2 geänderte Umsatzwachstumswerte (Adani, GBM). Weitere 224 Zeilen ändern nur Zahlen in den Details (Begleitwerte auf anderen Brettern, Schattenwerte `fcfShadow.ruleOfXHeute`/`ruleOfXShadow`, Achsenanteile), nicht Score, Rang oder Wachstum. Zählt man auch reine Text- und Statusänderungen, sind es 533 bleibende Zeilen, dazu GBM entfernt (534 einschließlich GBM).

Die Rangzahl ist nicht die Position im veröffentlichten Board: HDBFS.NS (Rang 100 → 101) und UWMC (101 → 99) tauschen nur ihre Rangzahlen im vollständigen Board; keine der beiden steht in den veröffentlichten ersten 100 von Financials. Dort fällt GBM (bisher Position 18, ohne Rangzahl) weg, und SBICARD.NS (Rang 68, Score 61,2 → 61,3) rückt als hundertste Zeile nach.

## Was die Tageslauf-Erwartungen prüfen und was nicht

`pr216.json` prüft am ersten Live-Tag (22.12.2026) den veröffentlichten Export, mit Spannen nach der Toleranzregel im Kopf von `scripts/tageslauf-erwartungen.js` (gemessener Wert plus/minus 20 %, auf einer Seite enger nur dort, wo der alte Wert sonst in der Spanne läge). 19 Einträge:

- die berichtigten Werte: Adanis Wachstum und R40 im Filter, Adanis Wachstum auf dem Quality-Board, Hachijunis Dreijahreswachstum auf drei Notierungen (12,43 bis 18,65; der alte Wert 23,05 liegt schon außerhalb der normalen Spanne);
- die leer gewordenen Felder: GBM Wachstum, Dreijahreswachstum und Score, SITM und MFEB.MI EBITDA-Marge und R40 (EBITDA), HOG-Bruttomarge auf drei Notierungen;
- die Folgen mit eigenem Zustand: GBM auf keinem Growth-Board, GBM in der Ausschlussliste;
- Adanis Growth-Score (82,3 → 81,6): Spanne 65,3 bis 82,2. Der Abstand zum alten Wert ist klein; steigt der Score am 22.12. durch normale Tagesbewegung über 82,2, ist das ein Fehlalarm, den dieses Dokument einordnet.

Nicht als Erwartung geprüft, mit Grund:

- Adanis Quality-Score (60,7 → 60,6) und die 294 Scores anderer Notierungen (je 0,1 bis 0,2 Punkte): Der alte Wert liegt nur 0,1 bis 0,2 neben dem neuen; eine Spanne, die ihn ausschließt, kann schon bei normaler Tagesbewegung einen Fehlalarm geben. Belegt sind sie hier, am festgehaltenen Datentag.
- Rangzahlen und Plätze (Übersicht, Umsatzvergleichsliste, Plausibilitätswächter): Sie verschieben sich bis zum 22.12. durch neue Kurse ohnehin; ein Wert um eine Stelle lässt sich davon nicht trennen.
- Die Umsatzvergleichsliste selbst: `scripts/tageslauf-erwartungen.js` liest Zeilen nur aus `profitable`, `unprofitable` oder `rows`; diese Datei hat ihre Zeilen unter `boards[].rows` und ist deshalb nicht adressierbar. Adanis Wachstum dort ist dieselbe Zahl wie im Filter und auf dem Quality-Board und wird dort geprüft.
- Die Größenklasse von 688046.SS: Sie hängt an 9.563 USD Abstand zur neuen Grenze und kann mit dem nächsten Kurs wieder wechseln; sie ist eine Randwirkung, keine Berichtigung.
- Der Tausch GBM gegen SBICARD.NS in den ersten 100 von Financials: Die hundertste Zeile kann mit jedem Tageslauf wechseln; GBMs Fehlen prüft der Eintrag „auf keinem Growth-Board“.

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

`overviewCompanion` ist der Rule-of-X-Begleitwert (`src/scoring/overview.js`, übernommen in `scripts/write-rule40-export.js`), nicht der Growth-Score; er hängt an den Growth-Grenzen und folgt deshalb der Kalibrierung oben. Beispiel 2408.TW: Begleitwert 641 → 641,1, Growth-Score 45,5 und Rang 151 unverändert.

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

Bei GBM/O.MX entfallen außerdem die Branche `b` (keine Boardzeile mehr), und der Börsenwert `mc` wird über einen anderen Rundungsweg geschrieben: 1378944178.0797195 → 1378944178.08 (kein anderer Wert). Die übrigen 305 Filterzeilen ändern nur `sc` (Score) oder `rk` (Rang) und sind genau die Zeilen des Anhangs.

## Anhang: alle 307 Growth-Zeilen mit geändertem Score, Rang oder Wachstum

Die Menge der 307 Zeilen ist im vollständigen Exportvergleich dieselbe (306 bleibende Zeilen mit geändertem Score, Rang oder Wachstum und GBM).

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
