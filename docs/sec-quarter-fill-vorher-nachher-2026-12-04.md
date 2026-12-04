# SEC-Quartalsergänzung (#85): Vorher/Nachher am Datentag 04.12.2026

> **Auf einen Blick**
>
> Mit #85 zeigen am Datentag 04.12.2026 101 Firmen auf den Vollboards ein neueres, bei der SEC eingereichtes Quartal statt des älteren Anbieterwerts; keine Zeile verliert ihr Wachstum, keine Firma verlässt ein Vollboard.
>
> - Alle anderen Zeilen bewegen sich nur über die Perzentilbasis (Score im Median 0,1, höchstens 0,9 Punkte; Rang im Median 1, höchstens 7 Plätze); alle 64 Ränge, die sich um mehr als 10 Plätze bewegen, gehören ergänzten Firmen.
> - Neun große Bewegungen sind gegen die eingereichten 10-Q und 10-K nachgerechnet, fünf davon mit einem zweiten, unabhängigen Leser direkt aus companyfacts; alle stimmen auf zwei Nachkommastellen.
> - Amazon bewegt sich nicht: der Anbieter liefert das Quartal bis 30.09.2026 inzwischen selbst (12,09 % auf beiden Seiten).

## Stand

- Vorher: main `8d4ebf67e1` (Tag 1603).
- Nachher: `formula/sec-quarter-fill` nach dem Merge von main (`101dcbdc`), mit dem US-Bestand nach einem Abruf vom 04.12.2026 (eingecheckt in `4ab2866d`). Die Rechenlogik ist dieselbe wie auf dem PR-Kopf vom 12.11. (`e6ed1ab057`); der Merge brachte nur main hinzu (ein Konflikt in `protocol/gqs-00/1.2.0-pending/transition.json`, Hash von `configs/sourced-annual-years.json` von main übernommen, `gqs00-freeze.js --verify` Exit 0).
- #140 (China, gedruckte Berichte) war beim Messen noch nicht auf main und ist in keinem Arm enthalten.

## Messaufbau

- Eingaben des Tageslaufs 47257070233 vom 04.12.2026: Artefakte `snapshots` (16.142 Dateien) und `merge-handoff` (ath-state, macro-regime, coverage-status); der Small-Cap-Bestand ist das Artefakt `smallcap-store-merged` des Laufs 47050936573, also genau der Lauf, dessen Cache der Tageslauf geladen hat (405 Small-Cap-Snapshots im Protokoll beider Seiten).
- `RUN_DATE_UTC=2026-12-04`, Uhr per `tests/helpers/clock-shift-preload.cjs` auf 04.12.2026 04:57 UTC gestellt.
- Kette wie im Bewertungsjob: `opinc-source-migrate`, `fcf-ttm-overlay apply`, `run-screener`, `value-open-items`, `write-findash-export`, `write-excluded-list`, `write-findash-export --check`, `write-rule40-export`, `write-filter-universe`; alle Schritte in allen Armen Exit 0. Die beiden Netz-Schritte `fcf-ttm-overlay refresh-sec` und `refresh-vendor` laufen nicht; beide Arme lesen dieselben eingecheckten FCF-Bestände.
- Gegenprobe des Aufbaus: dieselbe Kette auf dem Commit des Tageslaufs (`3d111f5fa2`) gegen den veröffentlichten Export vom 04.12. (gh-pages `67199b0f`): 0 Abweichungen bei Wachstum, Zeitraum und Basis in allen gemeinsamen Zeilen (18.844); die Restabweichungen (137 Scores, vor allem Software, daraus 667 Ränge, und 5 Zeilen der Übersicht und der Rule-of-40-Liste) passen zur ausgelassenen FCF-Auffrischung, dazu kommen die Herkunfts-Kennungen, die je Lauf neu gezogen werden. Der Aufbau bildet also die Wachstumszahlen des Tageslaufs genau nach.
- US-Bestand: ein Abruf mit `scripts/fetch-exchange-quarters.js --market=us` auf den Snapshots dieses Laufs (Uhr 04.12.2026 22:35 UTC, Kennung aus `SEC_CONTACT`, in keiner Datei): 615 Kandidaten, 381 Abrufe, 381 erfolgreich, 0 Fehler, Obergrenze von 600 nicht erreicht; 234 Kandidaten ohne CIK sind bis auf RLLWF ausländische Notierungen von US-Firmen (`.MI`, `.DE`, `.VI` und andere), die über ihre US-Notierung lesen. Bestand 220 auf 577 Firmen, append-only geprüft. Ein zweiter Abruf am selben Tag fände nichts Neues, weil jeder fällige Kandidat schon gelesen wurde.
- Verglichen werden alle 85 Listen des Exports (18.857 Zeilen, davon 9.118 auf den Vollboards) Zeile für Zeile, dazu die Filterliste (16.139 Zeilen) und die Herkunftseinträge ohne Sitzungsstempel.

## Ergebnis

| Messung | Wert |
|---|---|
| SEC-Ergänzungen im Bewertungslauf (`sec-fill`) | 193 |
| Zeilen mit anderem Wachstum, Zeitraum oder Basis (ohne Ausschlussliste) | 154 Zeilen, 104 Firmen |
| davon Vollboards | 101 Zeilen, 101 Firmen |
| davon kurze Listen (Haupt-, Qualitäts-, Rule-of-40-, Small-Cap-Boards) | 53 |
| Vollboards: neuerer Zeitraum / gleiches Ende / Wachstum neu | 92 / 8 / 1 (FERG) |
| Vollboards: älteres Quartal, Wachstum verloren | 0 / 0 (vier Enden liegen 4 bis 6 Tage vor dem bisherigen Geschäftsjahresende, dieselbe Periode) |
| Filterliste: andere Wachstumszahl | 181 Zeilen (105 US-Notierungen, 76 andere Notierungen derselben Firmen) |
| Scores geändert / Ränge geändert (alle Listen) | 2.282 / 3.949 |
| Ränge um mehr als 10 Plätze | 64, alle bei ergänzten Firmen |
| Scores um mehr als 1 Punkt | 84 |
| Ergänzte Firmen, Vollboards: Score im Median / größte Bewegung | 1,4 / 28,5 Punkte; Rang 13 / 206 Plätze; 44 steigen, 54 fallen |
| Übrige Firmen, Vollboards: Score Median / 99 % / Maximum | 0,1 / 0,5 / 0,9 Punkte (1.574 Zeilen) |
| Übrige Firmen, Vollboards: Rang Median / 99 % / Maximum | 1 / 4 / 7 Plätze (2.982 Zeilen) |
| Zeilen verloren / dazu auf den Vollboards | 0 / 0 |
| Herkunftseinträge (Hauptboards) | 7.794 vorher, 7.792 nachher, 127 anders: 23 ergänzte Firmen und die vier Firmen, die eine Hauptliste verlassen oder neu betreten (003009.SZ, 301306.SZ, BUUU, 301269.SZ) |

Die acht Zeilen mit gleichem oder knapp früherem Ende sind Geschäftsjahre, deren viertes Quartal am selben Tag endet (innerhalb der Toleranz von 15 Tagen): vorher stand das Geschäftsjahr (`yearNewerRecord` oder `year`), jetzt das vierte Quartal aus dem 10-K, wie im Entwurf vorgesehen (HRL, CENT, JJSF, SNEX, FLNC, CMP, ADI, SPH). Ferguson (FERG) hatte vorher kein Wachstum und keinen Rang (3 von 7 Achsen) und steht jetzt mit 9,47 % für das Quartal bis 30.09.2026 auf Rang 489 der Industrie (5 von 7 Achsen).

### Top 100

- Vollboards nach Rangfeld: 3 neu, 3 raus. Industrie nicht profitabel: ERock (EROC) 128 auf 47 neu, 278A.T 98 auf 102 raus; Basiskonsum: 605016.SS 101 auf 100 neu, Darling (DAR) 100 auf 101 raus; Software: HACK.ST 101 auf 100 neu, MongoDB (MDB) 91 auf 105 raus.
- Kurze Listen (begrenzte Länge): Industrie nicht profitabel 003009.SZ und 301306.SZ raus, EROC und BUUU neu; Software MDB raus, 301269.SZ neu; Qualität Zyklischer Konsum Ulta (ULTA) raus, MSUMI.NS neu; Qualitätsübersicht 688200.SS raus, HBR.L neu; Rule of 40 (486 auf 485 Zeilen) 5344.T, CNQ, BAJAJ-AUTO.NS und Smith & Wesson (SWBI, Wachstum 32,34 auf 21,80 %, damit unter 40) raus, MACOM (MTSI), Semtech (SMTC) und Marvell (MRVL) neu; Small Caps: Village Super Market (VLGEA) verlässt die Liste mit zu wenig belegten Kennzahlen (Abdeckung vorher 0,4) und steht auf Rang 1 des Small-Cap-Boards Basiskonsum (8 auf 9 Zeilen) und in der Small-Cap-Übersicht (185 auf 186).
- In der Ausschlussliste wechselt bei Skyworks nur die Notierung, unter der die Gruppe steht (1SWKS.MI statt SWKS.VI); dieselben drei Notierungen mit denselben Gründen.

### Amazon

AMZN zeigt auf beiden Seiten 12,09 % für das Quartal bis 30.09.2026 (Score 49,5, Rang 521 auf 520 nur über die Basis). Der Anbieter liefert das Quartal inzwischen selbst, also greift keine Ergänzung.

### Größte Bewegungen, nachgerechnet

Werte aus dem SEC-Bestand (Mio. USD), Wachstum gegen das Vorjahresquartal. Mit * ist der Wert zusätzlich von einem zweiten Leser direkt aus companyfacts nachgerechnet (letzte Meldung je Zeitraum, Jahr minus neun Monate, wo kein Dreimonatswert gemeldet ist).

| Firma | vorher | nachher | Score | Rang (Vollboard) | SEC-Werte |
|---|---|---|---|---|---|
| ERock (EROC)* | −41,75 % (bis 30.06.) | +311,19 % (bis 30.09.) | 31,9 auf 60,4 | 128 auf 47 | 152,767 gegen 37,152; 10-Q `0001193125-26-458698`, eingereicht 12.11.2026 |
| J.M. Smucker (SJM) | +5,02 % (bis 31.07.) | −2,01 % (bis 31.10.) | 45,4 auf 32,9 | 304 auf 446 | 2.283,2 gegen 2.330,1; 10-Q `0000091419-26-000111`, 24.11.2026 |
| Suburban Propane (SPH)* | −2,07 % (Geschäftsjahr) | +4,02 % (bis 26.09.) | 45,6 auf 57,1 | 193 auf 129 | 219,864 gegen 211,376; Jahr 1.402,835 minus neun Monate 1.182,971 (10-K `0001193125-26-477609`, 25.11.2026) |
| MACOM (MTSI)* | +35,77 % (bis 30.06.) | +62,66 % (bis 02.10.) | 59,7 auf 67,3 | 17 auf 11 | 424,819 gegen 261,170; Jahr 1.327,623 minus neun Monate 902,804 (10-K `0001493594-26-000044`, 12.11.2026) |
| Teradyne (TER) | +103,90 % (bis 30.06.) | +69,78 % (bis 27.09.) | 71,7 auf 68,8 | 27 auf 37 | 1.305,950 gegen 769,210; 10-Q `0001193125-26-441091`, 30.10.2026 |
| Fluence (FLNC)* | +3,15 % (Geschäftsjahr) | −28,58 % (bis 30.09.) | 21,5 auf 17,7 | 149 auf 153 | 744,091 gegen 1.041,891; Jahr 2.334,064 minus neun Monate 1.589,973 (10-K `0001868941-26-000057`, 23.11.2026) |
| Village Super Market (VLGEA)* | nicht auf dem Board | +1,25 % (bis 24.10.) | 61,8 | Small Caps Basiskonsum 1 | 589,871 gegen 582,593; 10-Q `0000103595-26-000022`, 02.12.2026 |
| Smith & Wesson (SWBI) | +32,34 % (bis 31.07.) | +21,80 % (bis 31.10.) | 51,4 auf 49,0 | 850 auf 955 | 151,844 gegen 124,670; 10-Q `0001193125-26-486946`, 03.12.2026 |
| MongoDB (MDB) | +30,50 % (bis 31.07.) | +24,41 % (bis 31.10.) | 63,6 auf 62,0 | 91 auf 105 | 781,702 gegen 628,309; 10-Q `0001628280-26-076464`, 01.12.2026 |

Smith & Wesson (eingereicht 03.12.) und Village Super Market (02.12.) zählen am Datentag 04.12., weil ein Bericht ab dem ersten US-Handelstag nach dem Einreichungstag gilt.

### Haben sich richtige Zeilen aus anderen Gründen geändert?

Nein. Bei nicht ergänzten Firmen ändern sich nur Score, Rang, die Achsenaufteilung, die Faktoren, der Rule-of-X-Begleitwert der Übersicht und der FCF-Schatten (`ruleOfXHeute`, `r40Shadow`). Ursache ist die Kalibrierung desselben Laufs: `growthBounds` (untere Grenze −0,4582 auf −0,4612, obere 2,62465 auf 2,62458) und die Kohortenbasen in `outputs/calibration.json` werden aus den Wachstumszahlen aller Firmen gelernt; alle anderen Teile der Kalibrierung sind gleich. Bei zwei Ausschlusszeilen (AP3.DE, RWL.DE) ändert sich nur das Wachstum der Mailänder und Wiener Notierungen von Air Products und Rockwell in der Liste der Notierungen, weil sie die Ergänzung ihrer US-Notierung lesen. Die Herkunftskennungen jeder Zeile sind je Lauf neu gezogen; ohne Sitzungsstempel verglichen unterscheiden sich nur die Einträge der ergänzten Firmen und der vier Firmen, die eine Hauptliste wechseln.

## Mit dem alten Bestand vom 31.10.

Zum Vergleich mit dem bisher eingecheckten Bestand (220 Firmen, Stand 30.10.): nur 3 Ergänzungen, eine sichtbare auf einem Vollboard (Thor Industries, −3,91 % bis 30.04. auf −8,41 % bis 31.07., Rang 541 auf 572), 13 Scores und 65 Ränge geändert, nichts verloren. Deshalb ist der Bestand vom 04.12. jetzt eingecheckt: sonst zeigte der erste Datentag nach dem Merge fast nichts, und erst der erste US-Abruf um 13:47 UTC brächte die Quartale.

## Grenzen

- Ein Datentag. Bis zum ersten Tageslauf nach dem Merge holt der Anbieter einen Teil der Quartale selbst nach; dann entfällt die Ergänzung für diese Firmen von selbst und die Zahl bleibt gleich.
- Die Zahl der US-Zeilen, die noch ein älteres Quartal als bei der SEC eingereicht zeigen, ist diesmal nicht gemessen (dafür fehlte der Abgleich mit den SEC-Submissions).
- Die FCF-Auffrischung aus dem Netz lief in keinem Arm; beide Arme lesen dieselben eingecheckten FCF-Bestände.
- Benannte Grenzen des Entwurfs gelten weiter: Firmen mit Sitz im Ausland werden nicht abgefragt; eine einmal gesperrte Periode wird nicht automatisch wieder frei; eine abgeleitete Quartalszahl nennt nur den Bericht des größeren Zeitraums.
