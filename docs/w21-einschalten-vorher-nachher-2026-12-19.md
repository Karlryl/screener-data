> **Auf einen Blick**
>
> **Mit eingeschaltetem Schalter stehen Firmen unter 2 Mrd. US-Dollar Börsenwert in eigenen Listen. Kein Score ändert sich, keine Firma verschwindet, und nach dem Zurückschalten ist jede Datei Byte für Byte wie vorher.**
> - HyperGrowth-Übersicht: vorher 200 Firmen, davon 74 kleine; nachher 200 auf der Hauptliste (74 davon neu nachgerückt) und 200 auf der Small-Cap-Liste.
> - Rule of 40: vorher 467 Firmen, davon 142 kleine; nachher 393 auf der Hauptliste (68 neu) und 241 auf der Small-Cap-Liste (99 neu).
> - Bis zum Zusammenführen von #246 ist der Schalter aus; der erste Datenlauf danach liefert getrennte Listen. Das Ja des Eigentümers liegt vor (22.12.2026).

# W21: Vorher und Nachher am Datentag 19.12.2026

## Wie gemessen wurde

Drei vollständige Läufe auf denselben Eingaben und mit angehaltener Uhr: Schalter aus, Schalter an, wieder aus (ohne die Ausgaben dazwischen zu löschen). Jeder Lauf hatte 16 Schritte (Rechenkern, findash-Export, Rule of 40, Umsatz-Vergleichsliste, Filter, Bewertung, Tagesstand, Neuzugänge, dazu die eingebauten Prüfungen). Alle 48 Schritte endeten ohne Fehler, auch die, deren Fehler der Tageslauf sonst nur als Warnung meldet.

Diese drei Läufe benutzten noch frühere Fassungen von #217, #218 und #221 (Stand d97c20c, ohne #222 und #223). Mit dem Stand der fünf Pull Requests vom 22.12. (59a6ceb) wurde deshalb nachgemessen:

- **Schalter an, laufende Uhr:** Die angehaltene Uhr hatte einen echten Fehler verdeckt. Der Export stempelt die Branchendateien vor dem Verzeichnis `index.json`, die erste Fassung von #221 verlangte das Gegenteil und hätte die Vergleichsliste nie gebaut. In diesem Lauf lagen die Branchendateien 1 bis 72 Sekunden vor dem Verzeichnis, und die Vergleichsliste kam mit allen 13 Branchen und 260 Firmen heraus. Gegen den früheren Lauf mit Schalter weichen die geprüften Dateien (Übersicht, Rule of 40, Vergleichsliste, 13 Branchen kurz und vollständig) nur in Zeitstempeln, Nachweis-Kennungen und einem neu formulierten Hinweissatz ab, in keiner Zahl und keinem Rang.
- **Schalter aus, angehaltene Uhr:** alle 16 Schritte ohne Fehler, 175 Dateien Byte für Byte gleich mit dem ersten Lauf ohne Schalter.
- **Schalter an, angehaltene Uhr** (Stand 3ff40d5, darin nur das Prüfwerkzeug und Tests neuer als 59a6ceb): alle 16 Schritte ohne Fehler. Gegen den früheren Lauf mit Schalter sind 175 von 176 Dateien Byte für Byte gleich. In der Vergleichsliste ist allein ein Hinweissatz neu formuliert, keine Zahl und kein Rang.

Lücke: Der Datenspeicher des alten Small-Cap-Boards (300 bis 800 Mio.) stammt von einem älteren Tag. Dieses Board ändert sich mit dem Schalter nicht und ist hier kein Beleg.

## Was sich ändert

„Klein“ heißt Größenklasse micro oder small, also unter 2 Mrd. US-Dollar. Genau 2,0 Mrd. zählt zur Hauptliste, ebenso jede Firma ohne belegte Größe (an diesem Tag keine).

| Liste | vorher Zeilen | davon klein | Hauptliste | neu darin | Small Caps | neu darin | ganz weg | Score anders | falsch einsortiert |
|---|---|---|---|---|---|---|---|---|---|
| consumer-discretionary mit Gewinn | 100 | 39 | 100 | 39 | 100 | 61 | 0 | 0 | 0 |
| consumer-discretionary ohne Gewinn | 90 | 49 | 41 | 0 | 49 | 0 | 0 | 0 | 0 |
| consumer-staples mit Gewinn | 100 | 52 | 100 | 52 | 100 | 48 | 0 | 0 | 0 |
| energy mit Gewinn | 100 | 21 | 100 | 21 | 90 | 69 | 0 | 0 | 0 |
| energy ohne Gewinn | 28 | 16 | 12 | 0 | 16 | 0 | 0 | 0 | 0 |
| financials mit Gewinn | 100 | 34 | 100 | 34 | 100 | 66 | 0 | 0 | 0 |
| financials ohne Gewinn | 33 | 12 | 21 | 0 | 12 | 0 | 0 | 0 | 0 |
| health-care mit Gewinn | 100 | 32 | 100 | 32 | 100 | 68 | 0 | 0 | 0 |
| health-care ohne Gewinn | 100 | 50 | 100 | 50 | 100 | 50 | 0 | 0 | 0 |
| industrials mit Gewinn | 100 | 38 | 100 | 38 | 100 | 62 | 0 | 0 | 0 |
| industrials ohne Gewinn | 100 | 61 | 50 | 11 | 100 | 39 | 0 | 0 | 0 |
| it-services mit Gewinn | 100 | 39 | 83 | 22 | 66 | 27 | 0 | 0 | 0 |
| materials mit Gewinn | 100 | 26 | 100 | 26 | 100 | 74 | 0 | 0 | 0 |
| real-estate mit Gewinn | 100 | 41 | 100 | 41 | 100 | 59 | 0 | 0 | 0 |
| semiconductors mit Gewinn | 100 | 29 | 100 | 29 | 83 | 54 | 0 | 0 | 0 |
| semiconductors ohne Gewinn | 72 | 28 | 44 | 0 | 28 | 0 | 0 | 0 | 0 |
| software-comm-services mit Gewinn | 100 | 29 | 100 | 29 | 100 | 71 | 0 | 0 | 0 |
| software-comm-services ohne Gewinn | 100 | 54 | 54 | 8 | 62 | 8 | 0 | 0 | 0 |
| tech-hardware mit Gewinn | 100 | 28 | 100 | 28 | 100 | 72 | 0 | 0 | 0 |
| tech-hardware ohne Gewinn | 97 | 56 | 41 | 0 | 56 | 0 | 0 | 0 | 0 |
| utilities mit Gewinn | 100 | 20 | 100 | 20 | 79 | 59 | 0 | 0 | 0 |
| utilities ohne Gewinn | 7 | 3 | 4 | 0 | 3 | 0 | 0 | 0 | 0 |
| HyperGrowth-Übersicht | 200 | 74 | 200 | 74 | 200 | 126 | 0 | 0 | 0 |
| Rule of 40 | 467 | 142 | 393 | 68 | 241 | 99 | 0 | 0 | 0 |

„Neu darin“ sind Firmen, die vorher hinter der Zeilengrenze standen (100 je Branchenliste, 200 in der Übersicht, bei Rule of 40 je Gruppe die besten 300 Firmen ab 1 Mrd. und die besten 100 darunter). Bei den 2.435 geänderten Zeilen, die es vorher und nachher gibt, ändert sich nur der Rang.

### Die ersten zehn

Aus den Ausgaben erzeugt; Börsenwerte in US-Dollar stehen bei den kleinen Firmen.

| Rang | HyperGrowth vorher | Hauptliste nachher | Small Caps nachher |
|---|---|---|---|
| 1 | Sandisk Corporation (SNDK) | Sandisk Corporation (SNDK) | Gens Aurea S.p.A. (OROX.MI, 0,94 Mrd.) |
| 2 | PTC Therapeutics, Inc. (PTCT) | PTC Therapeutics, Inc. (PTCT) | Thangamayil Jewellery Limited (THANGAMAYL.NS, 1,19 Mrd.) |
| 3 | ALTEOGEN Inc. (196170.KQ) | ALTEOGEN Inc. (196170.KQ) | Timex Group India Limited (TIMEX.NS, 0,80 Mrd.) |
| 4 | Cupid Limited (CUPID.NS) | Cupid Limited (CUPID.NS) | EnergyVision NV (ENRGY.BR, 1,56 Mrd.) |
| 5 | APR Co., Ltd. (278470.KS) | APR Co., Ltd. (278470.KS) | YOUNGY Co., Ltd. (002192.SZ, 1,70 Mrd.) |
| 6 | Gens Aurea S.p.A. (OROX.MI, 0,94 Mrd.) | Kaori Heat Treatment Co., Ltd. (8996.TW) | Tasmea Limited (TEA.AX, 1,77 Mrd.) |
| 7 | Kaori Heat Treatment Co., Ltd. (8996.TW) | Aditya Infotech Limited (CPPLUS.NS) | SEDEMAC Mechatronics Limited (SEDEMAC.NS, 1,76 Mrd.) |
| 8 | Aditya Infotech Limited (CPPLUS.NS) | Hunan Yuneng New Energy Battery Material Co.,Ltd. (301358.SZ) | Newag S.A. (NWG.WA, 1,02 Mrd.) |
| 9 | Thangamayil Jewellery Limited (THANGAMAYL.NS, 1,19 Mrd.) | Groupe Dynamite Inc. (GRGD.TO) | Quality Power Electrical Equipments Limited (QPOWER.NS, 1,55 Mrd.) |
| 10 | Hunan Yuneng New Energy Battery Material Co.,Ltd. (301358.SZ) | Titan Company Limited (TITAN.NS) | Mabwell (Shanghai) Bioscience Co., Ltd. (688062.SS, 1,42 Mrd.) |

| Rang | Rule of 40 vorher | Hauptliste nachher | Small Caps nachher |
|---|---|---|---|
| 1 | Sandisk Corporation (SNDK) | Sandisk Corporation (SNDK) | Elite Semiconductor Microelectronics Technology Inc. (3006.TW, 1,57 Mrd.) |
| 2 | Nanya Technology Corporation (2408.TW) | Nanya Technology Corporation (2408.TW) | Bally's Intralot S.A. (BYLOT.AT, 1,81 Mrd.) |
| 3 | Micron Technology, Inc. (MU) | Micron Technology, Inc. (MU) | Gens Aurea S.p.A. (OROX.MI, 0,94 Mrd.) |
| 4 | King Slide Works Co., Ltd. (2059.TW) | King Slide Works Co., Ltd. (2059.TW) | ChronoScale Holdings Corporation (CHRN, 1,33 Mrd.) |
| 5 | SK hynix Inc. (000660.KS) | SK hynix Inc. (000660.KS) | Envision Greenwise Holdings Limited (1783.HK, 1,22 Mrd.) |
| 6 | Kioxia Holdings Corporation (285A.T) | Kioxia Holdings Corporation (285A.T) | Elemental Royalty Corporation (ELE, 1,17 Mrd.) |
| 7 | Elite Semiconductor Microelectronics Technology Inc. (3006.TW, 1,57 Mrd.) | Macronix International Co., Ltd. (2337.TW) | Supreme Electronics Co., Ltd. (8112.TW, 1,32 Mrd.) |
| 8 | Macronix International Co., Ltd. (2337.TW) | Winbond Electronics Corporation (2344.TW) | Central Puerto S.A. (CEPU, 1,75 Mrd.) |
| 9 | Winbond Electronics Corporation (2344.TW) | Pop Mart International Group Limited (POPM.VI) | Shandong Extreme Vision Technology Co., Ltd. (6636.HK, 0,94 Mrd.) |
| 10 | Pop Mart International Group Limited (POPM.VI) | Okeanis Eco Tankers Corp. (ECO) | Tomen Devices Corporation (2737.T, 1,05 Mrd.) |

### Umsatz-Vergleichsliste

Auswahl und Reihenfolge der 260 Firmen bleiben gleich. Der daneben genannte HyperGrowth-Rang gilt jetzt für die Liste, auf der die Firma steht: bei 219 Firmen ist er ein anderer als vorher. Vorher hatten 234 Firmen einen Rang, nachher 183. **51 Firmen verlieren ihn also**, weil sie auf ihrer Liste nicht unter den gezeigten 100 stehen (etwa HNI, vorher Rang 233); bisher kam der Rang aus der ganzen Branche. 168 Firmen bekommen einen besseren Rang, weil auf ihrer Liste weniger Firmen stehen, 15 behalten ihren. Die 26 Firmen, die schon vorher keinen Rang hatten, haben auch nachher keinen.

## Was gleich bleibt

Vollständige Branchenlisten, Verzeichnis, Survival, Qualität, altes Small-Cap-Board, Filter, Bewertung, Neuzugänge und die Datenprüfungen sind Byte für Byte gleich. Der Tagesstand je Branche bekommt nur den Zusatz `listen`, seine Ränge der ganzen Branche bleiben.

Rangpfeile je Liste brauchen zwei Tagesstände mit `listen`. Am ersten Tag nach dem Einschalten gibt es deshalb in beiden Listen keine Pfeile.

Größer werden die Nachweisdatei `provenance/hypergrowth.json` (6,7 auf 11,4 MB) und die ganze Ausgabe (76 auf 92 MB). findash liest Dateien bis 32 MB, das reicht.

## Zurückschalten

Der dritte Lauf (wieder aus) ist mit dem ersten verglichen: 175 Dateien, kein Unterschied, keine zusätzliche Datei.

So wird zurückgeschaltet, alles in einem Commit:

1. `W21_SMALLCAP_SPLIT` in `.github/workflows/daily-pull.yml` auf `'0'`.
2. Dieselbe Zeile in `.github/workflows/exchange-check-shadow.yml` auf `'0'`, sonst vergleicht der Schattenlauf von Hand weiter getrennte Ränge.
3. `data-health/erwartungen/pr246.json` nach `docs/pr246-zurueckgenommen.json` verschieben (`git mv`). Der Datenlauf liest nur den Ordner `erwartungen`, beide Erwartungen enden damit an jedem Tag, auch am ersten. Das Ende auf den Vortag zu setzen geht am ersten Gültigkeitstag nicht: Es läge vor dem Beginn, und die Vorprüfung hielte den nächsten Datenlauf an.

Der nächste Datenlauf liefert wieder ungeteilte Listen, der Prüfschritt folgt dem Schalter von selbst. In findash ist nichts umzustellen: Es richtet sich nach der gelieferten Datei. Die Rangpfeile vergleichen dann wieder die ganze Branche.

## Stärkstes Gegenargument

Die Grenze von 2 Mrd. hat keinen Puffer. Am 19.12. lagen auf beiden Listen zusammen 31 Firmen der Übersicht und 52 der Rule of 40 zwischen 1,8 und 2,2 Mrd.; sie können mit einer Kursbewegung die Liste wechseln. Ein Puffer bräuchte die Liste des Vortags als Eingabe und wäre eine eigene Methodenänderung.

## Was vor dem Einschalten noch fehlt (Stand 23.12.2026, 13:10 MEZ)

Erledigt: #217, #218, #221, #222 und #223 sind geprüft und zusammengeführt, die Dossier-Skripte sind geprüft und eingebaut. Das Ja des Eigentümers liegt vor. Die Erwartungsdatei für das Einschalten liegt in `data-health/erwartungen`.

Feste Ränge in den Erwartungen: `pr240-IOSDE-rang` (27 bis 41, bis 30.12.) liest `full/it-services`. In `full/` bleibt der Rang der ganzen Branche; am 19.12. war er mit und ohne Schalter bei allen 8.972 Zeilen gleich. Die übrigen prüfen nur, ob ein Rang da ist, und bleiben.

Offen und sperrt das Einschalten: findash #259 (beide Listen, Rangpfeile aus `listen`) muss mit der Freigabe der zweiten KI für den eingeschalteten Zustand live sein.

Am Tag des Einschaltens: Die Anleitung `screener-analyst` um die Small-Cap-Listen ergänzen, sonst lässt sie kleine Firmen still aus.
