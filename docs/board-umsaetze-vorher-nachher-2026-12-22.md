# Falsche Umsätze von sechs Firmen: Vorher/Nachher am Datentag 19.12.2026

> **Auf einen Blick**
>
> UWM, Carlyle, TPG und Tenet zeigen das Umsatzwachstum aus ihren eigenen Abschlüssen statt aus falschen Anbieterzahlen, und Vylor und Corteva verschwinden von den Boards, weil der Anbieter unter beiden noch die Zahlen des alten Konzerns von vor der Trennung am 01.10.2026 liefert.
>
> * UWM fällt im vollständigen Finanz-Board von Rang 102 auf 224, Tenet im Gesundheits-Board von 102 auf 222.
> * Die Free-Cash-Flow-Marge wird nicht mehr auf einem Umsatz gerechnet, den der Abschluss widerlegt: UWM −51,3 statt −122,5 %, 20 weitere Zeilen der vollständigen Boards zeigen statt einer Zahl ein leeres Feld.
> * Bei anderen Firmen verschieben sich Scores um höchstens 2,1 Punkte (525 Zeilen, nur 8 davon um mehr als 0,3), weil eine Marge wegfällt oder weil jede Firma an den anderen ihrer Branche gemessen wird.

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
| CTVA (CTVA.VI, 1CTVA.MI, 2X0.DE) | −6,11 % → leer | 45,3 → leer | 526 → nicht mehr auf dem Board | Hinweis `data-suspect` mit Begründung |
| 1CG.MI, 1TPG.MI, 1THC.MI | wie die Heimatnotierung | | | |

Das Dreijahreswachstum ändert sich bei CG (−3,94 → 2,5 %) und TPG (19,16 → 32,61 %), weil auch deren Jahresumsätze 2022 bis 2025 berichtigt sind. Bei Vylor und Corteva bleiben im Filter nur Kurs und Börsenwert. KUV, EV/Umsatz, KGV, Dividendenrendite, Margen und der Abstand zum 52-Wochen-Hoch werden leer, mit einem Satz als Begründung: Corteva zeigte ein KGV von 6,43 und Vylor eines von 336,65, beide mit dem Gewinn des alten Konzerns und dem Börsenwert nur einer Hälfte.

Tenets Umsatz im dritten Quartal 2026 enthält nach Angabe der Firma noch 97 Mio. USD Nachholung aus demselben Vertrag; ohne sie wäre das Wachstum 4,6 statt 6,5 %. Gezeigt wird die gemeldete Zeile. Tenets Betriebsergebnis der drei Quartale 2026 wird zurückgehalten, weil es den einmaligen Ertrag enthält.

## Die Regel für die Free-Cash-Flow-Marge

Der Anbieter rechnet die Marge auf seinem eigenen Umsatz. Hat die Handtabelle mindestens ein Quartal der Notierung nach dem Abschluss berichtigt, wird dieser Umsatz mit den vier Quartalen derselben Periode verglichen. Weicht er um mehr als 10 % ab, wird die Zeile des Anbieters nicht verwendet: weder als gezeigte Marge noch als Gegenprobe, die den richtigen SEC-Wert verwirft. Fehlt eines der vier Quartale oder wird es zurückgehalten, reicht ein Quartal der Reihe, das nachweislich um mehr als 10 % falsch war. Sonst käme die widerlegte Zahl mit jedem neuen Quartal zurück. Die Grenze von 10 % ist dieselbe wie in der schon vorhandenen Gegenprobe (`TOL_REL` in `lib/fcf-ttm.js`).

Auf den vollständigen Boards ändert das 21 Zeilen. UWMC bekommt den SEC-Wert, 20 Zeilen werden leer:

- Umsatz der vier Quartale widerlegt: TPG (17,8 %), CHENNPETRO.NS (0,9), HOMEFIRST.NS (−134,8), SHRIRAMFIN.NS (−109,0), NMR (−87,9), ANGELONE.NS (−43,8), 360ONE.NS (−64,1).
- Ein Quartal fehlt noch und mindestens ein anderes war nachweislich falsch: BAM (41,0), TSLX (18,3), HTGC (−33,6), MAIN (−30,6), PFSI (−7,0), 6023.TWO (92,4), TSFINV.NS (19,0), SUNDARMFIN.NS (−163,2), NUVAMA.NS (−153,1), SAMMAANCAP.NS (−189,3), KRU.WA (14,0), SDE.TO (−26,5), CDR.WA (−13,5). Hier ist die Marge nicht widerlegt, sondern unbelegt. Sie kommt zurück, sobald das fehlende Quartal am Abschluss gelesen ist und der Umsatz passt.

Im Filter verlieren damit CHENNPETRO.NS (11,0), SDE.TO (82,7), CDR.WA und OTGLF (26,2) auch die Rule of 40.

## Was verglichen wurde

- Dieselben 16.155 Tagespakete des Laufs 50462063286, dieselben `external-data/` und `data-health/`, feste Uhr 19.12.2026. Vorher ist main 5da6129, nachher dieser Zweig; verschieden sind nur `configs/financial-known-cases.json`, `lib/fcf-ttm.js`, `scripts/fcf-ttm-overlay.js` und `scripts/write-filter-universe.js`.
- Gerechnet mit den Schreibprogrammen des Tageslaufs in seiner Reihenfolge, 108 Ausgabedateien Feld für Feld verglichen: 20 byte-gleich, 88 geändert. In den veröffentlichten Listen tauschen je eine Firma: Finanzen BAM gegen SDF.AX, Gesundheit 0867.HK gegen 688319.SS, Rohstoffe ARIS gegen GMEXICO/B.MX, Rule of 40 SDE.TO gegen LASITE.MX, Quality BTG gegen 688428.SS. Die Gesamtübersicht behält dieselben Firmen.
- Größte Änderungen bei anderen Firmen: BAM 61,9 → 59,8 (Rang 65 → 76) und 6023.TWO 44,1 → 42,2 (13 → 14), beide durch die leere Marge; 2059.TW 85,9 → 86,8 (23 → 22), TSLX 33,7 → 33,0, ANAB 52,3 → 51,8.
- Nicht nachgestellt: der Small-Cap-Bestand (die findash-Prüfung meldet deshalb auf beiden Seiten gleich `smallcap/index: boards`) und der Board-Verlauf außer dem Stand vom 18.12. für den Plausibilitätswächter und die Umsatzvergleichsliste. Beides ist auf beiden Seiten gleich.

## Was offen bleibt

- KUV und EV/Umsatz rechnet der Anbieter weiter auf seinem Umsatz (Carlyle 4,77, nach dem Abschluss etwa 3,7). Das betrifft 22 Notierungen mit geprüftem Umsatz und ist als eigener Vorschlag gemeldet.
- Sobald der Anbieter das Quartal bis 31.12.2026 liefert, bleiben Umsatz und Wachstum dieser vier Firmen leer, bis das Quartal am Abschluss gelesen ist.
- Vylor und Corteva bleiben zurückgehalten, bis jemand die Sperre von Hand prüft und löst. Ändert der Anbieter das Paket, meldet der Lauf das.

## Erwartungen für den Tageslauf

Sechzehn Einträge ab dem 23.12.2026: Wachstum der sieben Notierungen, Tenets Rule of 40, UWMs FCF-Marge, der FCF-Hinweis bei TPG, das Fehlen von Vylor und Corteva samt Grund, Vylors KUV und Cortevas KGV. Am festgehaltenen Datentag sind vorher alle sechzehn nicht erfüllt und nachher alle sechzehn erfüllt.
