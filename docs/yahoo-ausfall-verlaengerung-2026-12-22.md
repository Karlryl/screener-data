# Yahoo-Ausfall bei Aktienzahl und Gesamtumsatz: Verlängerung der Warnung bis 05.01.2027

> **Auf einen Blick**
>
> Yahoo liefert seit dem 05.12.2026 keine durchschnittliche Aktienzahl und seit dem 08.12.2026 keinen Gesamtumsatz im Zeitreihen-Abruf. Der Datenlauf vom 22.12.2026 ist deshalb rot geworden: Die Frist, bis zu der das nur eine Warnung war, lief für die Aktienzahl am 19.12. ab und wäre für den Umsatz am 22.12. abgelaufen. Beide Warnungen gelten jetzt bis einschließlich 05.01.2027.
>
> * Der Ersatzweg behält den gespeicherten Wert derselben Periode und lässt Neues leer, wenn es sich nicht abgleichen lässt. Eine Lücke hatte er: Für Firmen ohne gespeicherten Stand übernahm er aus Yahoos zweiter Quelle auch einen Umsatz von genau 0. Das hat mindestens eine falsche Zahl gezeigt (6672.TW, Wachstum −100 % statt +141,4 %) und ist mit dieser Änderung behoben.
> * Der Preis sind Lücken, und sie wachsen mit jedem neuen Bericht.
> * Die Verlängerung selbst ändert keine Board-Zahl; ohne sie bleiben alle Kurse auf dem Stand vom 19.12.2026. Die Korrektur der Nullen ändert Zahlen nur bei Firmen, die unten stehen, und bei neuen Fällen derselben Art.

## Entscheidung vom 22.12.2026

Zuständig: `screener-master`. Die beiden Fristen in `tests/yahoo-schema-canary.js` gelten jeweils 14 Tage ab heute. Fehlt neben dem Gesamtumsatz auch der operative Umsatz (`operatingRevenue`), stoppt der Lauf weiter sofort; alle anderen Prüfungen bleiben hart. Liefert Yahoo die Felder wieder, nimmt der Abruf sie im selben Lauf, und die Frist spielt keine Rolle mehr.

## Belege

- **Der Ausfall dauert an.** Stichprobe vom 22.12.2026, 10:26 Uhr MEZ, Jahres- und Quartalszeilen ab 2024: NVDA, TSM, AAPL, MSFT, SAP.DE, 7203.T, JNJ und XOM tragen in keiner Zeile eine durchschnittliche Aktienzahl und in der neuesten Zeile keinen Gesamtumsatz, alle acht aber den operativen Umsatz. Der Lauf 51015166072 fand dasselbe bei NVDA und TSM.
- **Der letzte gute Lauf** (50462063286, 19.12.2026) lief mit dem Ersatzweg durch. Bei der Aktienzahl behielten in diesem Lauf 295 Firmen den gespeicherten Durchschnitt, 31 wichen auf die Bilanz aus, 0 waren blockiert. Beim Umsatz waren 799 Firmen betroffen: 5.859 gespeicherte Perioden blieben, 8 neue wurden nach Abgleich gefüllt, 713 blieben leer, 36 Firmen hielt die Schlussprüfung beim alten Stand.
- **Lücken auf den Boards** (8.972 Notierungen, Datentag 19.12.2026): Bei 85 hat das neueste Quartal ein Ergebnis, aber noch keinen Umsatz; bei 207 fehlt der Umsatz des neuesten Jahres, bei 193 die Aktienzahl des neuesten Jahres. Wie viele dieser Lücken schon vor dem Ausfall bestanden, ist nicht gemessen.
- **Wirkung der Aktienzahl:** Kein Score liest sie, nur die Verwässerung (Lampe B und `shareDilution`) bei den Small Caps; siehe `docs/yahoo-shares-outage-vorher-nachher-2026-12-05.md`.

## Korrektur: Umsatz 0 aus der zweiten Quelle

Yahoos zweite Quelle (`quoteSummary`) meldet für einzelne Zeiträume einen Umsatz von genau 0, obwohl `operatingRevenue` für denselben Zeitraum einen Betrag nennt. Vor dem Ausfall gewann dort die Zeitreihe. Seit dem 08.12. fällt ein Firmenstand ohne Vorgänger auf die zweite Quelle zurück, ohne Abgleich und ohne Schlussprüfung. Ohne Vorgänger ist eine Firma, wenn sie neu ist oder kurz unter der Größengrenze lag.

Gemessen an den 16.155 Ständen vom 19.12. gegen den 11.12. und gegen Yahoos Antwort vom 22.12.: 71 Nullen bei 56 Notierungen, die am 11.12. nicht dort standen. Bei 17 davon (14 Notierungen) nennt Yahoo daneben einen Betrag, sie sind also falsch; bei den übrigen 54 gibt Yahoo für den Zeitraum keinen zweiten Wert, sie bleiben unverändert. Auf den Boards stehen sieben der 14:

| Firma | Zeitraum | stand auf 0, `operatingRevenue` | nach dem neuen Abruf |
|---|---|---|---|
| 6672.TW | Quartal 30.06.2026 | 1.613,9 Mio. TWD | gefüllt, dazu 31.12.2025, 31.03.2026 und 30.09.2026; Wachstum −100 % wird +141,4 % (Quartal 30.09.2026), derselbe Wert wie im Stand vom 11.12. |
| 6166.TW | Quartal 30.06.2026 | 4.459,4 Mio. TWD | gefüllt |
| AMG.AS | Quartal 31.03.2026 | 446,1 Mio. USD | gefüllt |
| RAYMOND.NS | Quartale 30.06.2026 und 30.06.2025 | 6.056,1 und 5.242,9 Mio. INR | leer, kein Abgleich möglich; Wachstum 24,2 % unverändert |
| SECZ | Quartal 31.03.2026 | 19,5 Mio. USD | leer |
| 420770.KQ | Quartal 30.09.2025 | 7.225,9 Mio. KRW | leer, dafür 30.06.2026 gefüllt |
| SSWL.NS | Quartal 30.09.2025 | 12.005,7 Mio. INR | beim Probeabruf unter der Größengrenze, verlässt das Board |

Die Liste nennt nur Nullen, die nach dem 11.12. dazukamen. Weitere zwölf auf den Boards sind älter als der Vergleichsstand, aber nach Ausfallbeginn abgerufen, und Yahoo widerspricht ihnen heute ebenfalls (zehn Firmen; bei den Jahreswerten ist nicht belegt, dass der Ausfall sie verursacht hat). Keine davon trägt ein gezeigtes Wachstum. Betroffen sind CBIO, KODK, MERS.QA, ORKLAINDIA.NS, EDELWEISS.NS, HUDCO.NS, 600155.SS, 601375.SS, 601696.SS und OMU.JO. Im Probeabruf mit dem endgültigen Code (22.12.2026, 11:26 Uhr MEZ, und gleich danach ein zweites Mal) sind die widersprochenen Nullen bei allen zehn leer, und ihr Wachstum bleibt gleich. Bei 600155.SS, 601375.SS, 601696.SS und OMU.JO hält die Schlussprüfung die übrigen Umsätze auf dem alten Stand, weil sich dort auch andere gespeicherte Jahre geändert hätten; nur die widersprochene 0 verschwindet. Einzelne ältere Nullen ohne Widerspruch stehen weiter da (CBIO, EDELWEISS.NS, OMU.JO, 0373.HK).

Ab jetzt gilt: Eine 0, der `operatingRevenue` widerspricht, wird geleert, solange der Firma der Gesamtumsatz fehlt, auch noch an dem Tag, an dem Yahoo ihn bei anderen Firmen schon wieder liefert. Sie wird auch aus dem gespeicherten Vergleichsstand entfernt, bevor irgendeine Prüfung ihn liest. Deshalb setzt keine Stelle sie wieder ein, auch nicht, wenn eine Prüfung den alten Stand behält, und alle anderen gespeicherten Umsätze bleiben geschützt wie bisher. Der geleerte Zeitraum bleibt im Firmenstand vermerkt (`meta.revenueZeroDisproved`), bis dort ein Umsatz steht oder die Reihe erst später beginnt, damit dieser Schutz auch in den folgenden Läufen gilt und die 0 nicht zurückkommt, wenn Yahoo für den Zeitraum einmal nichts mehr liefert. Bricht der Abruf einer Firma ab oder fehlt ihr Börsenwert, bleibt ihr alter Stand unverändert bis zum nächsten Abruf. Eine 0, die die Handtabelle als falschen Anbieterwert kennt, bleibt der Handtabelle überlassen. Das Quartal wird gefüllt, wenn der Abgleich mit einem früheren Quartal gelingt, sonst bleibt es leer. Der Zähler `revenueOutageDisprovedZero` steht im Laufprotokoll; er zählt auch Firmen, die danach an der Größengrenze scheitern. Eine 0 ohne Widerspruch bleibt.

Die Tabelle stammt aus einem echten Abruf der 14 Notierungen am 22.12.2026 (10:42 Uhr MEZ, um 11:26 Uhr mit dem endgültigen Code wiederholt) mit den Ständen vom 19.12. als Ausgangspunkt. Damit die Korrektur sofort ankommt, zieht der nächste Lauf diese 24 Notierungen über die Eingabe `voll_pull_ticker` neu; sonst käme sie erst mit dem nächsten vollen Abruf der Firma.

Nicht geprüft: der getrennte Bestand der Small Caps. Er nutzt denselben Code und bekommt den Schutz mit seinem nächsten Lauf.

## Was diese Verlängerung nicht löst

Die Lücken schließt nur eine andere Quelle, bei US-Firmen die SEC-Abschlüsse. Dauert der Ausfall am 05.01.2027 noch an, ist eine weitere Verlängerung kein Ersatz dafür: Dann ist zu entscheiden, ob die amtliche Quelle einspringt.
