# Fehlende Wechselkurse (PEN, KZT, GEL, ISK, MAD, PGK): Vorher/Nachher am Datentag 04.12.2026

Auf einen Blick: Für sechs Währungen holte der Tageslauf keinen Wechselkurs, deshalb fielen elf Linien jeden Tag ganz heraus. Mit den Kursen kommen zwei Firmen neu auf ein Board: Cementos Pacasmayo (CPAC) auf Rang 150 von 982 im Materials-Board mit Score 67,9 und Kaspi.kz (KSPI) auf Rang 120 von 505 im Software-Board mit Score 61,3. Die übrigen Linien sind Banken oder ein Telekom-Konzern oder notieren an einer nicht bewerteten Börse und stehen danach in der Ausschlussliste. Auf beiden Boards bleiben die ersten 100 Plätze bei denselben Firmen und die ersten 20 in derselben Reihenfolge; kein anderer Score ändert sich um mehr als 0,1.

## Ursache
- Diese Firmen melden ihre Zahlen in einer Währung, für die `scripts/refresh-fx.js` keinen Kurs holte. PEN fehlte mit Absicht, weil die Börse in Lima bei Yahoo keine Kurse liefert; dass Firmen an anderen Börsen in diesen Währungen melden, war nicht bedacht.
- Ohne Kurs verwirft `pull-yahoo.js` die Linie jeden Tag. Im Tageslauf 47257070233 vom 04.12.2026 steht „skipped: fx-unknown“ genau elfmal: PEN (BAP, IFS, CPAC), KZT (KSPI), GEL (BGEO.L), ISK (ARION.IC, ARION-SDB.ST, ISB.IC, SOLID.IC), MAD (IAM.PA), PGK (BFL.AX). Andere Währungen kommen in dieser Meldung nicht vor.
- Die Aufräumregel entfernt eine Linie, die 30 Tage lang keine Daten bekommt. So fielen IFS und CPAC am 04.12.2026 aus der Beobachtungsliste („PRUNE … no-snapshot-after-30d“); beide waren am 03.11.2026 aufgenommen worden und hatten seitdem nie Daten. Die anderen acht Linien stehen noch auf der Liste (BGEO.L seit 11.11.2026 ohne Daten, die übrigen seit 03.12.2026), BAP nur, weil der Eintrag kein Aufnahmedatum trägt.

## Änderung
Die sechs Währungen stehen jetzt in der Währungsliste von `scripts/refresh-fx.js`. Die Kurse kommen aus derselben Quelle wie alle anderen (Yahoo, Paar `<Währung>USD=X`). Jedes Paar am 04.12.2026 geprüft:

| Währung | Kurs (USD je Einheit) | Gegenpaar | Prüfung |
|---|---|---|---|
| PEN | 0,2879 | – | Kurs vom 04.12.2026 |
| KZT | 0,002182 | 458,2 KZT je USD | Tageskurse seit 20.11. vorhanden |
| GEL | 0,3876 | 2,5803 GEL je USD | Yahoo führt nur den heutigen Kurs, keine Reihe; die Nationalbank Georgiens nennt für den 04.12.2026 2,5903 GEL je USD (0,4 % Abstand) |
| ISK | 0,007902 | 126,55 ISK je USD | Tageskurse seit 20.11., letzter Kurs 03.12. abends |
| MAD | 0,09830 | 10,1729 MAD je USD | Tageskurse seit 20.11. vorhanden |
| PGK | 0,2220 | 4,5051 PGK je USD | Tageskurse seit 20.11. vorhanden |

Keine dieser Währungen wird in Untereinheiten gemeldet. Die Kurse in Untereinheiten betreffen nur den Börsenkurs (BGEO.L in Pence); den rechnet `pull-yahoo.js` schon heute um (0,012963 USD je Pence).

Die Entdeckung nimmt IFS und CPAC beim nächsten Lauf wieder auf (Quelle NASDAQ-Trader-Liste, Aufnahme-Tor fragt Yahoo: beide sind Aktien mit aktuellem Kurs und Börsenwert). Die anderen Linien stehen noch auf der Liste und werden einfach wieder gezogen.

## Messung
- Gleiche Eingaben auf beiden Seiten: die 16.139 Snapshots des Tageslaufs 47257070233 vom 04.12.2026 mit derselben Vorverarbeitung (`opinc-source-migrate`, `fcf-ttm-overlay apply`), `RUN_DATE_UTC=2026-12-04`, derselbe Code.
- Nachher kommen nur dazu: die Snapshots der elf Linien, am 04.12.2026 zwischen 14:51 und 15:02 UTC mit `pull-yahoo.js` und den neuen Kursen gezogen, die sechs Kurse in `fx-rates.json` und IFS und CPAC wieder in `watchlist.json` (so, wie die Aufnahme sie am nächsten Lauf eintragen wird).
- Die örtliche Vorher-Rechnung weicht vom veröffentlichten Board des 04.12. bei einigen Scores um 0,1 ab (ohne den Small-Cap-Bestand des Tageslaufs). Der Vergleich Vorher gegen Nachher ist davon nicht berührt, weil beide Seiten örtlich gerechnet sind.

| Linie | Währung | Börsenwert | Vorher | Nachher |
|---|---|---|---|---|
| Cementos Pacasmayo (CPAC) | PEN | 0,87 Mrd. USD | fehlt | Materials, Rang 150 von 982, Score 67,9, Umsatzwachstum +16,3 % |
| Kaspi.kz (KSPI) | KZT | 16,81 Mrd. USD | fehlt | Software und Kommunikation, Rang 120 von 505, Score 61,3, Umsatzwachstum −0,3 % |
| Credicorp (BAP) | PEN | 27,81 Mrd. USD | fehlt ganz | Ausschlussliste, Bank |
| Intercorp Financial Services (IFS) | PEN | 5,29 Mrd. USD | fehlt ganz | Ausschlussliste, Bank |
| Lion Finance / Bank of Georgia (BGEO.L) | GEL | 6,75 Mrd. USD | fehlt ganz | Ausschlussliste, Bank |
| BSP Financial Group (BFL.AX) | PGK | 2,48 Mrd. USD | fehlt ganz | Ausschlussliste, Bank |
| Maroc Telecom (IAM.PA) | MAD | 7,57 Mrd. USD | fehlt ganz | Ausschlussliste, Telekom (Telekom-Konzerne bekommen keine Board-Zeile) |
| Arion banki (ARION-SDB.ST, mit ARION.IC) | ISK | 1,89 Mrd. USD | fehlt ganz | Ausschlussliste, Bank; die isländische Linie ARION.IC steht als zweites Bein darunter |
| Íslandsbanki (ISB.IC) | ISK | 1,81 Mrd. USD | fehlt ganz | Ausschlussliste, Grund „non-us“ (die isländische Börse wird nicht bewertet) |
| Solid Clouds (SOLID.IC) | ISK | unter 0,01 Mrd. USD | fehlt ganz | fehlt weiter, zu klein (unter 0,8 Mrd. USD) |

Wirkung auf die übrigen Zeilen:
- Materials-Board: dieselben 100 Firmen oben, die ersten 20 in derselben Reihenfolge. Unter den ersten 100 ändern 9 Zeilen den Score um 0,1, 10 weitere tauschen mit dem Nachbarn den Platz (zwischen Rang 24 und 97; Beispiel Wheaton Precious Metals (WPM) auf Rang 26, Score vorher 81,9, nachher 81,8). Ab Rang 150 rückt jede Firma einen Platz nach hinten. Insgesamt 168 von 981 Materials-Zeilen ändern den Score, keine um mehr als 0,1.
- Software-Board: dieselben 100 Firmen oben, die ersten 20 in derselben Reihenfolge. 119 von 504 Zeilen verlieren 0,1 Punkte, davon 37 unter den ersten 100 (Beispiel Pexip (PEXIP.OL) auf Rang 5, Score vorher 89,9, nachher 89,8; Meta auf Rang 76, vorher 67,0, nachher 66,9). Ab Rang 120 rückt jede Firma einen Platz nach hinten.
- Halbleiter-Board: eine Zeile, 688313.SS auf Rang 72, Score 62,8 vorher, 62,7 nachher.
- Andere Boards: 11 Zeilen weit hinten (Financials ab Rang 404, Industrials ab Rang 789, Health Care Rang 525, Real Estate Rang 514) ändern sich um 0,1 oder tauschen mit dem Nachbarn. Kein anderer Unterschied.

## Gleicher Lauf, zweiter Lückenschluss (PR 159)
Phison (8299.TWO) bekommt mit PR 159 eine taiwanische Jahresreihe. Am selben Datentag gemessen ändert das keine Board-Zahl: die Board-Ausgabe ist vorher und nachher byteweise gleich; nur zwei Herkunftsangaben in einem Schattenfeld von Phison nennen jetzt das Geschäftsjahr 2025 und die Taiwan-Datei.

## Grenzen
- Wirkt ab dem ersten Tageslauf nach dem Zusammenführen: Die Kurse werden in jedem Lauf vor dem Abruf geholt, IFS und CPAC werden im selben Lauf wieder aufgenommen. Rang und Score von CPAC und KSPI verschieben sich mit Kurs und neuen Zahlen.
- CPAC liegt mit 0,87 Mrd. USD knapp über der Aufnahmegrenze von 0,8 Mrd. USD. Fällt der Börsenwert darunter, nimmt die Entdeckung die Firma nicht auf.
- GEL: Yahoo führt für das Paar keine Kursreihe, nur den aktuellen Kurs. Liefert Yahoo ihn an einem Tag nicht, behält `refresh-fx.js` den letzten Kurs mit seinem Stand; ist er älter als 14 Tage, verwirft `pull-yahoo.js` BGEO.L wieder als fx-unknown, statt mit einem falschen Kurs zu rechnen.
- Bei Arion banki (ARION.IC) ist der neueste Jahresumsatz bei Yahoo 0; die Linie steht ohnehin in der Ausschlussliste und bekommt keinen Score.
