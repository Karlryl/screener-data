# Falsche Umsätze von fünf Firmen: Vorher/Nachher am Datentag 19.12.2026

> **Auf einen Blick**
>
> UWM, Carlyle, TPG und Tenet zeigen das Umsatzwachstum aus ihren eigenen Abschlüssen statt aus falschen Anbieterzahlen, und Vylor verschwindet von den Boards, weil der Anbieter dort die Zahlen der früheren Mutter Corteva liefert.
>
> * UWM fällt im vollständigen Finanz-Board von Rang 102 auf 224, Tenet im Gesundheits-Board von 102 auf 222.
> * Die Free-Cash-Flow-Marge wird nicht mehr auf einem Umsatz gerechnet, den der Abschluss widerlegt: UWM −51,3 statt −122,5 %, sieben weitere Firmen zeigen statt einer Zahl ein leeres Feld mit Hinweis.
> * Bei anderen Firmen verschieben sich Scores um höchstens 0,9 Punkte (378 Zeilen, nur 7 davon um mehr als 0,3), weil jede Firma an den anderen ihrer Branche gemessen wird.

## Die geänderten Zahlen

Quartalsumsatz in Mio. USD, gelesen auf den Seiten der US-Börsenaufsicht SEC (Links und Zitate stehen je Zelle in `configs/financial-known-cases.json`, Kennung `2026-12-22-board`). Das vierte Quartal 2025 ist das Jahr minus neun Monate.

| Firma | Quartal bis | Anbieter | Abschluss |
|---|---|---:|---:|
| UWMC | 30.09.2026 / 30.09.2025 | 554,5 / 338,6 | 811,1 / 843,3 |
| CG | 30.09.2026 / 30.09.2025 | 414,2 / 573,4 | 334,1 / 332,7 |
| TPG | 30.09.2026 / 30.09.2025 | 987,7 / 807,7 | 1.221,1 / 1.223,5 |
| THC | 30.09.2026 / 30.09.2025 | 6.277,0 / 5.289,0 | 5.631,0 / 5.289,0 |

| Notierung | Wachstum | Score | Rang im vollständigen Board | Weiteres |
|---|---|---|---|---|
| UWMC | 63,76 → −3,81 % | 54,7 → 38,3 | 102 → 224 | FCF-Marge −122,5 → −51,3 % (jetzt nach SEC); nicht mehr in der Umsatzvergleichsliste, WULF rückt nach |
| CG | −27,76 → 0,42 % | 42,1 → leer | ohne Rang, jetzt nicht mehr auf dem Board | Mit den gemeldeten Quartalen erkennt das Modell einen einmaligen Umsatzsprung und bewertet die Umsatzachsen nicht; andere Achsen hat Carlyle nicht (`no-axes`) |
| TPG | 22,28 → −0,20 % | 52,4 → 35,7 | ohne Rang (zu wenige belegte Achsen) | FCF-Marge 17,8 % → leer mit Hinweis |
| THC | 18,68 → 6,47 % | 67,8 → 56,9 | 102 → 222 | Rule of 40 33,7 → 21,5; 646 Mio. USD Ertrag aus einer Vertragsauflösung zählten als Umsatz |
| VYLR | −6,11 % → leer | 29,8 → leer | 257 → nicht mehr auf dem Board | Hinweis `data-suspect` mit Begründung |
| 1CG.MI, 1TPG.MI, 1THC.MI | wie die Heimatnotierung | | | |

Das Dreijahreswachstum ändert sich bei CG (−3,94 → 2,5 %) und TPG (19,16 → 32,61 %), weil auch deren Jahresumsätze 2022 bis 2025 berichtigt sind. Tenets Betriebsergebnis der drei Quartale 2026 wird zurückgehalten, weil es den einmaligen Ertrag enthält.

## Die Regel für die Free-Cash-Flow-Marge

Der Anbieter rechnet die Marge auf seinem eigenen Umsatz. Weicht dieser Umsatz um mehr als 10 % von den geprüften vier Quartalen derselben Periode ab, wird seine Zeile nicht verwendet: weder als gezeigte Marge noch als Gegenprobe, die den richtigen SEC-Wert verwirft. Die Grenze von 10 % ist dieselbe wie in der schon vorhandenen Gegenprobe (`TOL_REL` in `lib/fcf-ttm.js`).

Auf den vollständigen Boards ändert das 8 Zeilen: UWMC bekommt den SEC-Wert; TPG, CHENNPETRO.NS (0,9 %), HOMEFIRST.NS (−134,8 %), SHRIRAMFIN.NS (−109,0 %), NMR (−87,9 %), ANGELONE.NS (−43,8 %) und 360ONE.NS (−64,1 %) zeigen ein leeres Feld mit dem Hinweis „unplausibel“. CHENNPETRO.NS verliert damit auch die Rule of 40 im Filter (11,0).

## Was verglichen wurde

- Dieselben 16.155 Tagespakete des Laufs 50462063286, dieselben `external-data/` und `data-health/`, feste Uhr 19.12.2026. Vorher ist main 5da6129, nachher dieser Zweig; verschieden sind nur `configs/financial-known-cases.json`, `lib/fcf-ttm.js` und `scripts/fcf-ttm-overlay.js`.
- Gerechnet mit den Schreibprogrammen des Tageslaufs in seiner Reihenfolge, 108 Ausgabedateien Feld für Feld verglichen: 34 byte-gleich, 74 geändert. Mitgliedschaft der veröffentlichten ersten 100: im Gesundheits-Board tauschen 0867.HK und 688319.SS, sonst keine Änderung. Die Rule-of-40-, Quality- und Gesamtübersicht behalten dieselben Firmen.
- Größte Änderungen bei anderen Firmen: 2059.TW 85,9 → 86,8 (Rang 23 → 22), ANAB 52,3 → 51,8, CYTK 57,0 → 57,5, 000762.SZ 36,8 → 36,3, TARS 62,3 → 61,9.
- Nicht nachgestellt: der Small-Cap-Bestand (die findash-Prüfung meldet deshalb auf beiden Seiten gleich `smallcap/index: boards`) und der Board-Verlauf außer dem Stand vom 18.12. für den Plausibilitätswächter und die Umsatzvergleichsliste. Beides ist auf beiden Seiten gleich.

## Was offen bleibt

- KUV und EV/Umsatz rechnet der Anbieter weiter auf seinem Umsatz (Carlyle 4,77, nach dem Abschluss etwa 3,7). Das betrifft 22 Notierungen mit geprüftem Umsatz und ist als eigener Vorschlag gemeldet.
- Sobald der Anbieter das Quartal bis 31.12.2026 liefert, bleiben Umsatz und Wachstum dieser vier Firmen leer, bis das Quartal am Abschluss gelesen ist.
- Vylor bleibt zurückgehalten, bis jemand die Sperre von Hand prüft und löst.

## Erwartungen für den Tageslauf

Zwölf Einträge ab dem 23.12.2026: Wachstum der sieben Notierungen, Tenets Rule of 40, UWMs FCF-Marge, der FCF-Hinweis bei TPG und Vylors Fehlen samt Grund. Am festgehaltenen Datentag sind vorher alle zwölf nicht erfüllt und nachher alle zwölf erfüllt.
