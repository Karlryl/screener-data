# Yahoo-Ausfall bei Aktienzahl und Gesamtumsatz: Verlängerung der Warnung bis 05.01.2027

> **Auf einen Blick**
>
> Yahoo liefert seit dem 05.12.2026 keine durchschnittliche Aktienzahl und seit dem 08.12.2026 keinen Gesamtumsatz im Zeitreihen-Abruf. Der Datenlauf vom 22.12.2026 ist deshalb rot geworden: Die Frist, bis zu der das nur eine Warnung war, lief für die Aktienzahl am 19.12. ab und wäre für den Umsatz am 22.12. abgelaufen. Beide Warnungen gelten jetzt bis einschließlich 05.01.2027.
>
> * Der Ersatzweg erzeugt keine falschen Zahlen. Er behält den gespeicherten Wert derselben Periode und lässt Neues leer, wenn es sich nicht abgleichen lässt.
> * Der Preis sind Lücken, und sie wachsen mit jedem neuen Bericht.
> * Board-Zahlen ändert diese Verlängerung nicht. Ohne sie bleiben aber alle Kurse auf dem Stand vom 19.12.2026.

## Entscheidung vom 22.12.2026

Zuständig: `screener-master`. Geändert sind nur die beiden Fristen in `tests/yahoo-schema-canary.js`, jeweils auf 14 Tage ab heute. Fehlt neben dem Gesamtumsatz auch der operative Umsatz (`operatingRevenue`), stoppt der Lauf weiter sofort; alle anderen Prüfungen bleiben hart. Liefert Yahoo die Felder wieder, nimmt der Abruf sie im selben Lauf, und die Frist spielt keine Rolle mehr.

## Belege

- **Der Ausfall dauert an.** Stichprobe vom 22.12.2026, 10:26 Uhr MEZ, Jahres- und Quartalszeilen ab 2024: NVDA, TSM, AAPL, MSFT, SAP.DE, 7203.T, JNJ und XOM tragen in keiner Zeile eine durchschnittliche Aktienzahl und in der neuesten Zeile keinen Gesamtumsatz, alle acht aber den operativen Umsatz. Der Lauf 51015166072 fand dasselbe bei NVDA und TSM.
- **Der letzte gute Lauf** (50462063286, 19.12.2026) lief mit dem Ersatzweg durch. Bei der Aktienzahl behielten in diesem Lauf 295 Firmen den gespeicherten Durchschnitt, 31 wichen auf die Bilanz aus, 0 waren blockiert. Beim Umsatz waren 799 Firmen betroffen: 5.859 gespeicherte Perioden blieben, 8 neue wurden nach Abgleich gefüllt, 713 blieben leer, 36 Firmen hielt die Schlussprüfung beim alten Stand.
- **Lücken auf den Boards** (8.972 Notierungen, Datentag 19.12.2026): Bei 85 hat das neueste Quartal ein Ergebnis, aber noch keinen Umsatz; bei 207 fehlt der Umsatz des neuesten Jahres, bei 193 die Aktienzahl des neuesten Jahres. Wie viele dieser Lücken schon vor dem Ausfall bestanden, ist nicht gemessen.
- **Wirkung der Aktienzahl:** Kein Score liest sie, nur die Verwässerung (Lampe B und `shareDilution`) bei den Small Caps; siehe `docs/yahoo-shares-outage-vorher-nachher-2026-12-05.md`.

## Was diese Verlängerung nicht löst

Die Lücken schließt nur eine andere Quelle, bei US-Firmen die SEC-Abschlüsse. Dauert der Ausfall am 05.01.2027 noch an, ist eine weitere Verlängerung kein Ersatz dafür: Dann ist zu entscheiden, ob die amtliche Quelle einspringt.
