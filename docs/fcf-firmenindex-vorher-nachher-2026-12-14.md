# Free-Cash-Flow-Marge liest wieder neue SEC-Quartale: Vorher/Nachher vom 14.12.2026

> **Auf einen Blick**
> Seit dem 07.12.2026 kam kein neues US-Quartal mehr in die Free-Cash-Flow-Marge, weil der Tageslauf den bisherigen SEC-Formularindex (form.*.idx) ab diesem Tag nicht mehr abrufen konnte (Antwort 403). Am 19.12.2026 lieferte dieselbe Datei wieder Daten; belegt ist also ein beobachteter Abruffehler, keine dauerhafte Abschaltung. PR 204 liest stattdessen den Firmenindex. Danach zeigen 28 von 3.148 US-Firmen eine neuere Marge.
> - Auf dem Rule-40-Board ändern sich 2 von 203 US-Zeilen: IOT fällt von 13,8 auf 13,0 % (Quartal bis 31.10.2026), und NVDA behält 41,1 %, jetzt aus dem SEC-Bericht statt von Yahoo.
> - Keine Firma verliert ihre Marge, keine bekommt erstmals eine. 26 bekommen ein neueres Quartal, 2 behalten dasselbe Quartal mit dem genauen Enddatum aus dem Bericht.

## Was gemessen wurde

Gleicher Datentag, nur der Code unterscheidet sich:
- Speicher `external-data/fcf-ttm-sec.json` von main `575d0ee3` (Stand 12.12.2026),
- Snapshots vom 11.12.2026,
- SEC live am 14.12.2026, Läufe fertig um 06:57 (neu) und 07:00 MEZ (alt, Dateizeit),
- alter Code (main) und neuer Code (PR 204), jeweils auf einer eigenen Kopie des Speichers, mit `refresh-sec --budget-min=10`.

| | alter Code | neuer Code |
|---|---|---|
| Indextage nicht gelesen | 7 | 1 (der heutige Tag) |
| Firmen mit neuer Meldung im Index | 92 (in 4 Tagen) | 226 (in 9 Tagen) |
| abgerufene Firmen | 548 | 581 |

Danach wurde für jede US-Firma mit SEC-Nummer und Snapshot (3.148) die Marge gewählt, die das Board zeigen würde (`chooseFcfMargin`, Stichtag 15.12.2026).

## Ergebnis

- Geänderte Firmen: 28 von 3.148; 3.120 unverändert.
- Davon mit anderem Wert: 24; Änderung in Prozentpunkten: Median 1,6, 90 % der Fälle bis 3,9, höchstens 18,4.
- Größte Änderung PL: von 5,3 auf −13,1 %. Quartalsbericht bis 31.10.2026, eingereicht am 10.12.2026: operativer Cashflow 47,8 Mio. USD minus Investitionen 100,8 Mio. USD, geteilt durch 404,1 Mio. USD Umsatz (vier Quartale). Aus dem Bericht nachgerechnet, nicht gegen eine fremde Quelle geprüft.
- AMAT und NVDA: gleiches Quartal, gleicher Wert, die Quelle wechselt von Yahoo (Ende 31.10.) zur SEC (genaues Ende 25.10.).
- Rule-40-Board (Export vom 12.12.2026, 478 Zeilen, 203 US-Zeilen mit SEC-Nummer): IOT und NVDA wie oben, die übrigen 201 unverändert.
- Wie sich die Ränge verschieben, ist nicht nachgerechnet; die Werte selbst kommen aus der unveränderten Berechnung in `lib/fcf-ttm.js`, nur der Auslöser für den Abruf ist neu.

## Lauf mit der Zeitgrenze des Tageslaufs

Mit `--budget-min=5` wie im Tageslauf (ohne die Small-Cap-Snapshots, die lokal fehlen): 225 Sekunden, alle 226 gemeldeten Firmen zuerst gelesen, IOT 13,0 % bis 31.10.2026 und NVDA 41,1 % bis 25.10.2026 im Speicher.

## Erwartungen

`data-health/erwartungen/pr204.json`: IOT Zeitraum 2026-10-31 und Wert 12,6 bis 13,4 %, NVDA Zeitraum 2026-10-25, gültig ab dem ersten Lauf nach dem Zusammenführen.
