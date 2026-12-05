# SEC-Quartalsergänzung (#85): Vorher/Nachher am Datentag 04.12.2026

> **Auf einen Blick**
>
> Mit #85 zeigen am Datentag 04.12.2026 101 Firmen auf den Vollboards ein neueres, bei der SEC eingereichtes Quartal statt des älteren Anbieterwerts; keine Zeile verliert ihr Wachstum, keine Firma verlässt ein Vollboard.
>
> - Alle anderen Zeilen bewegen sich nur über die Perzentilbasis (Score im Median 0,1, höchstens 0,6 Punkte; Rang im Median 1, höchstens 6 Plätze); alle 69 Zeilen (60 Notierungen), deren Rang sich um mehr als 10 Plätze bewegt, gehören ergänzten Firmen.
> - Neun große Bewegungen sind gegen die eingereichten 10-Q und 10-K nachgerechnet, fünf davon mit einem zweiten, unabhängigen Leser direkt aus companyfacts; alle stimmen auf zwei Nachkommastellen.
> - Die Korrekturen nach der ersten Codex-Prüfung (verschobenes Quartalsende, 53-Wochen-Quartal) ändern an diesem Datentag keine Zahl: alle 196 geänderten Wachstumszeilen sind gleich wie in der Messung vor den Korrekturen.

## Stand

- Vorher: main `d03e8d0273` (Tag 1607, mit #140 China-Ergänzung aus gedruckten Berichten und #142 Taiwan-Ergänzung aus MOPS).
- Nachher: `formula/sec-quarter-fill` auf `84ec05f` (Merge von main `d03e8d0273` in `20a13ce`, danach die Korrekturen nach der ersten Codex-Prüfung vom 05.12.), mit dem US-Bestand nach einem Abruf vom 04.12.2026 (eingecheckt in `4ab2866d`). Konflikte des Merges: Exportliste von `lib/exchange-quarter-check.js` (Vereinigung mit `twPrintedCheck` von main), `transition.json` (Hash von `lib/exchange-quarter-check.js` neu gerechnet, Taiwan-Eintrag von main erhalten); `gqs00-freeze.js --verify` Exit 0.
- Korrekturen: Ein Nachtrag, der ein Quartalsende um einen Tag verschiebt (30.06. auf 29.06.), gilt als dasselbe Quartal; widerspricht er, bleibt das daraus abgeleitete vierte Quartal offen, und jedes Quartalsende, das früher eine Zahl hatte und jetzt keine mehr, bekommt eine datierte Sperre (`lib/sec-pit.js`). Ein 53-Wochen-Quartalspaar (371 Tage) wird an den echten Enden geprüft; das Geschäftsjahresende des Anbieters entscheidet nur noch, welcher Zeitraum der neuere ist (`lib/g31-recency.js`).
- Frühere Messungen gegen main `8d4ebf67e1` (Tag 1603) und `8db2ffe0` (Tag 1605) ergaben dieselben 101 ergänzten Vollboard-Firmen mit denselben Werten.

## Messaufbau

- Eingaben des Tageslaufs 47257070233 vom 04.12.2026: Artefakte `snapshots` (16.142 Dateien) und `merge-handoff` (ath-state, macro-regime, coverage-status); der Small-Cap-Bestand ist das Artefakt `smallcap-store-merged` des Laufs 47050936573, also genau der Lauf, dessen Cache der Tageslauf geladen hat.
- `RUN_DATE_UTC=2026-12-04`, Uhr per `tests/helpers/clock-shift-preload.cjs` auf 04.12.2026 04:57 UTC gestellt.
- Kette wie im Bewertungsjob: `opinc-source-migrate`, `fcf-ttm-overlay apply`, `run-screener`, `value-open-items`, `write-findash-export`, `write-excluded-list`, `write-findash-export --check`, `write-rule40-export`, `write-filter-universe`; alle Schritte in beiden Armen Exit 0. Die beiden Netz-Schritte `fcf-ttm-overlay refresh-sec` und `refresh-vendor` laufen nicht; beide Arme lesen dieselben eingecheckten FCF-Bestände. Kalibrierung, Firmenliste und Eingaben sind in beiden Armen dieselben; die Kalibrierung lernt im Lauf wie im Tageslauf.
- Gegenprobe des Aufbaus (Messung vom 04.12.): dieselbe Kette auf dem Commit des Tageslaufs (`3d111f5fa2`) gegen den veröffentlichten Export vom 04.12. (gh-pages `67199b0f`): 0 Abweichungen bei Wachstum, Zeitraum und Basis in allen gemeinsamen Zeilen (18.844); die Restabweichungen (137 Scores, daraus 667 Ränge, und 5 Zeilen der Übersicht und der Rule-of-40-Liste) passen zur ausgelassenen FCF-Auffrischung.
- US-Bestand: ein Abruf mit `scripts/fetch-exchange-quarters.js --market=us` auf den Snapshots dieses Laufs (Uhr 04.12.2026 22:35 UTC, Kennung aus `SEC_CONTACT`, in keiner Datei): 615 Kandidaten (Notierungen), 381 Abrufe, 381 erfolgreich, 0 Fehler, Obergrenze von 600 nicht erreicht; 234 Kandidaten ohne CIK sind bis auf RLLWF ausländische Notierungen von US-Firmen (`.MI`, `.DE`, `.VI` und andere), die über ihre US-Notierung lesen. Bestand von 220 Notierungen (220 Firmen) auf 577 Notierungen von 570 Firmen; sieben Firmen stehen mit zwei Aktienklassen darin (BF-A/BF-B, CENT/CENTA, GEF/GEF-B, HEI/HEI-A, LEN/LEN-B, MKC/MKC-V, WLY/WLYB). Append-only geprüft.
- Die neue Herleitung (`lib/sec-pit.js` nach den Korrekturen) liefert auf den SEC-Daten vom 05.12. für alle 105 Notierungen (103 Firmen) mit eigener Ergänzung am 04.12. dieselben Quartale (Enden ab 01.06.2024) wie die alte; der nächste US-Abruf schreibt für sie also keine neue Sperre.
- Verglichen werden alle 85 Listen des Exports (18.858 Zeilen, davon 9.119 auf den Vollboards) Zeile für Zeile, dazu die Filterliste (16.139 Zeilen) und die Herkunftseinträge ohne Sitzungsstempel.

## Ergebnis

| Messung | Wert |
|---|---|
| SEC-Ergänzungen im Bewertungslauf (`sec-fill`, Notierungen) | 193 |
| Zeilen mit anderem Wachstum, Zeitraum oder Basis (ohne Ausschlussliste) | 154 Zeilen, 104 Notierungen von 104 Firmen |
| davon Vollboards | 101 Zeilen, 101 Firmen |
| davon kurze Listen (Haupt-, Qualitäts-, Rule-of-40-, Small-Cap-Boards) | 53 |
| Vollboards: neueres Quartal / Geschäftsjahr wird viertes Quartal derselben Periode / Wachstum neu | 90 / 10 / 1 (FERG) |
| Vollboards: älteres Quartal, Wachstum verloren | 0 / 0 (vier Enden liegen 4 bis 6 Tage vor dem bisherigen Geschäftsjahresende, dieselbe Periode) |
| Filterliste: andere Wachstumszahl | 181 Zeilen (105 US-Notierungen, 76 andere Notierungen derselben Firmen) |
| Scores geändert / Rangfelder geändert (alle Listen) | 2.267 / 3.926 (3.925 von Zahl zu Zahl, dazu FERG neu mit Rang 496) |
| Ränge um mehr als 10 Plätze | 69 Zeilen (60 Notierungen), alle bei ergänzten Firmen |
| Scores um mehr als 1 Punkt | 84 Zeilen (63 Notierungen), alle bei ergänzten Firmen |
| Ergänzte Firmen, Vollboards | Score Median 1,4, größte Bewegung 29,1 Punkte (EROC); Rang Median 12, größte Bewegung 226 Plätze (ROK); 44 steigen, 51 fallen |
| Übrige Firmen, Vollboards: Score Median / 99 % / Maximum | 0,1 / 0,3 / 0,6 Punkte (1.554 Zeilen) |
| Übrige Firmen, Vollboards: Rang Median / 99 % / Maximum | 1 / 4 / 6 Plätze (2.952 Zeilen) |
| Zeilen verloren / dazu auf den Vollboards | 0 / 0 |
| HyperGrowth-Listen (26 Vollboard-Listen), Top 50 neu / raus | 3 / 3 |
| Rule of 40, Top 50 neu / raus | 0 / 0 |
| Herkunftseinträge (Hauptboards) | 7.792 auf beiden Seiten, 121 anders: 23 ergänzte Firmen und die zwei Firmen, die eine Hauptliste verlassen oder neu betreten (301306.SZ, NAZARA.NS) |

Die zehn Zeilen, in denen das Geschäftsjahr dem vierten Quartal derselben Periode weicht, enden innerhalb der Toleranz von 15 Tagen am selben Tag: vorher stand das Geschäftsjahr (`yearNewerRecord` oder `year`), jetzt das vierte Quartal aus dem 10-K, wie im Entwurf vorgesehen (HRL, CENT, JJSF, SPH 4 bis 6 Tage früher; SNEX, FLNC, CMP, ADI am selben Tag; AMTM, VSTS 2 Tage später). Ferguson (FERG) hatte vorher kein Wachstum und keinen Rang (3 von 7 Achsen) und steht jetzt mit 9,47 % für das Quartal bis 30.09.2026 auf Rang 496 der Industrie (5 von 7 Achsen; 9.026 gegen 8.245 Mio. USD, 10-Q `0002011641-26-000044`, nach dem Wechsel auf das Kalenderjahr).

### Top 100 und Top 50

- Vollboards, Top 100 nach Rangfeld: 2 neu, 2 raus. Industrie nicht profitabel: ERock (EROC) 133 auf 46 neu, NSP 100 auf 101 raus; Software profitabel: NAZARA.NS 101 auf 98 neu, MongoDB (MDB) 89 auf 105 raus.
- HyperGrowth-Listen, Top 50: Industrie nicht profitabel EROC 133 auf 46 neu, LUNR 50 auf 51 raus; IT-Dienstleister profitabel SES.MI 51 auf 50 neu, 300925.SZ 50 auf 51 raus; Halbleiter profitabel 319660.KQ 52 auf 50 neu, 300666.SZ 50 auf 52 raus. Nur EROC ist selbst ergänzt; die anderen vier rücken über die Basis um einen oder zwei Plätze.
- Rule of 40, Top 50: keine Änderung.
- Kurze Listen (begrenzte Länge): Industrie nicht profitabel 301306.SZ raus, EROC neu; Software MDB raus, NAZARA.NS neu; Qualität Zyklischer Konsum Ulta (ULTA) raus, MSUMI.NS neu; Qualitätsübersicht 688200.SS raus, SGHC neu; Rule of 40 (487 auf 486 Zeilen) SOLARINDS.NS, GMEXICO/B.MX, 5344.T und Smith & Wesson (SWBI, Wachstum 32,34 auf 21,80 %) raus, MACOM (MTSI), Semtech (SMTC) und Marvell (MRVL) neu; nach Rangfeld dort KANOHAR.NS 101 auf 100 neu und Teradyne (TER) 89 auf 174 raus; Small Caps: Village Super Market (VLGEA) verlässt die Liste mit zu wenig belegten Kennzahlen und steht auf Rang 1 des Small-Cap-Boards Basiskonsum (8 auf 9 Zeilen, Score 61,8) und in der Small-Cap-Übersicht (185 auf 186 Zeilen, Rang 30), dort fällt ELA von 100 auf 101.
- In der Ausschlussliste wechselt bei Skyworks nur die Notierung, unter der die Gruppe steht (1SWKS.MI statt SWKS.VI); dieselben drei Notierungen mit denselben Gründen.
- NAZARA.NS bekommt keine Ergänzung (Wachstum und Score gleich); sie steigt, weil drei ergänzte Firmen hinter sie fallen.

### Amazon

AMZN zeigt auf beiden Seiten 12,09 % für das Quartal bis 30.09.2026 (Score 49,4, Rang 515 auf 514 nur über die Basis). Der Anbieter liefert das Quartal inzwischen selbst, also greift keine Ergänzung.

### Größte Bewegungen, nachgerechnet

Werte aus dem SEC-Bestand (Mio. USD), Wachstum gegen das Vorjahresquartal. Mit * ist der Wert zusätzlich von einem zweiten Leser direkt aus companyfacts nachgerechnet (letzte Meldung je Zeitraum, Jahr minus neun Monate, wo kein Dreimonatswert gemeldet ist).

| Firma | vorher | nachher | Score | Rang (Vollboard) | SEC-Werte |
|---|---|---|---|---|---|
| ERock (EROC)* | −41,75 % (bis 30.06.) | +311,19 % (bis 30.09.) | 31,5 auf 60,6 | 133 auf 46 | 152,767 gegen 37,152; 10-Q `0001193125-26-458698`, eingereicht 12.11.2026 |
| J.M. Smucker (SJM) | +5,02 % (bis 31.07.) | −2,01 % (bis 31.10.) | 45,6 auf 33,1 | 307 auf 445 | 2.283,2 gegen 2.330,1; 10-Q `0000091419-26-000111`, 24.11.2026 |
| Suburban Propane (SPH)* | −2,07 % (Geschäftsjahr) | +4,02 % (bis 26.09.) | 45,3 auf 57,0 | 195 auf 130 | 219,864 gegen 211,376; Jahr 1.402,835 minus neun Monate 1.182,971 (10-K `0001193125-26-477609`, 25.11.2026) |
| MACOM (MTSI)* | +35,77 % (bis 30.06.) | +62,66 % (bis 02.10.) | 59,2 auf 66,5 | 18 auf 11 | 424,819 gegen 261,170; Jahr 1.327,623 minus neun Monate 902,804 (10-K `0001493594-26-000044`, 12.11.2026) |
| Teradyne (TER) | +103,90 % (bis 30.06.) | +69,78 % (bis 27.09.) | 71,3 auf 68,6 | 27 auf 39 | 1.305,950 gegen 769,210; 10-Q `0001193125-26-441091`, 30.10.2026 |
| Fluence (FLNC)* | +3,15 % (Geschäftsjahr) | −28,58 % (bis 30.09.) | 21,3 auf 17,2 | 150 auf 154 | 744,091 gegen 1.041,891; Jahr 2.334,064 minus neun Monate 1.589,973 (10-K `0001868941-26-000057`, 23.11.2026) |
| Village Super Market (VLGEA)* | nicht auf dem Board | +1,25 % (bis 24.10.) | 61,8 | Small Caps Basiskonsum 1 | 589,871 gegen 582,593; 10-Q `0000103595-26-000022`, 02.12.2026 |
| Smith & Wesson (SWBI) | +32,34 % (bis 31.07.) | +21,80 % (bis 31.10.) | 51,5 auf 49,0 | 854 auf 954 | 151,844 gegen 124,670; 10-Q `0001193125-26-486946`, 03.12.2026 |
| MongoDB (MDB) | +30,50 % (bis 31.07.) | +24,41 % (bis 31.10.) | 63,5 auf 62,0 | 89 auf 105 | 781,702 gegen 628,309; 10-Q `0001628280-26-076464`, 01.12.2026 |

Smith & Wesson (eingereicht 03.12.) und Village Super Market (02.12.) zählen am Datentag 04.12., weil ein Bericht ab dem ersten US-Handelstag nach dem Einreichungstag gilt.

### Haben sich richtige Zeilen aus anderen Gründen geändert?

Nein. Bei nicht ergänzten Firmen ändern sich nur Score, Rang, die Achsenaufteilung, die Faktoren, der Rule-of-X-Begleitwert der Übersicht und der FCF-Schatten (`ruleOfXHeute`, `r40Shadow`). Ursache ist die Kalibrierung desselben Laufs: `growthBounds` (untere Grenze −0,45787 auf −0,45878, obere 2,62444 auf 2,62437) und die Kohortenbasen in `outputs/calibration.json` werden aus den Wachstumszahlen aller Firmen gelernt; alle anderen Teile der Kalibrierung sind gleich. In der Ausschlussliste ändert sich bei Air Products und Rockwell nur das Wachstum der Mailänder und Wiener Notierungen, weil sie die Ergänzung ihrer US-Notierung lesen. Die Herkunftskennungen jeder Zeile sind je Lauf neu gezogen; ohne Sitzungsstempel verglichen unterscheiden sich nur die Einträge der ergänzten Firmen und der zwei Firmen, die eine Hauptliste wechseln.

## Mit dem alten Bestand vom 31.10.

Zum Vergleich mit dem bisher eingecheckten Bestand (220 Notierungen von 220 Firmen, Stand 30.10.; gemessen gegen main `8d4ebf67e1`): nur 3 Ergänzungen, eine sichtbare auf einem Vollboard (Thor Industries, −3,91 % bis 30.04. auf −8,41 % bis 31.07.), 13 Scores und 65 Ränge geändert, nichts verloren. Deshalb ist der Bestand vom 04.12. jetzt eingecheckt: sonst zeigte der erste Datentag nach dem Merge fast nichts, und erst der erste US-Abruf um 13:47 UTC brächte die Quartale.

## Grenzen

- Ein Datentag. Bis zum ersten Tageslauf nach dem Merge holt der Anbieter einen Teil der Quartale selbst nach; dann entfällt die Ergänzung für diese Firmen von selbst und die Zahl bleibt gleich.
- Die Zahl der US-Zeilen, die noch ein älteres Quartal als bei der SEC eingereicht zeigen, ist diesmal nicht gemessen (dafür fehlte der Abgleich mit den SEC-Submissions).
- Die FCF-Auffrischung aus dem Netz lief in keinem Arm; beide Arme lesen dieselben eingecheckten FCF-Bestände.
- Benannte Grenzen des Entwurfs gelten weiter: Firmen mit Sitz im Ausland werden nicht abgefragt; eine einmal gesperrte Periode wird nicht automatisch wieder frei; eine abgeleitete Quartalszahl nennt nur den Bericht des größeren Zeitraums.
