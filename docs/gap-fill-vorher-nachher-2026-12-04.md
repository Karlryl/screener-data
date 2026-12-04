# Peruanische Firmen mit PEN-Kurs: Vorher/Nachher am Datentag 04.12.2026

Auf einen Blick: Mit dem Wechselkurs für den peruanischen Sol (PEN) werden drei an der New Yorker Börse notierte peruanische Firmen wieder gezogen. Cementos Pacasmayo (CPAC) bekommt eine neue Zeile im Materials-Board auf Rang 150 von 982 mit Score 67,9. Credicorp (BAP) und Intercorp Financial Services (IFS) sind Banken und stehen danach in der Ausschlussliste, nicht auf einem Board. Die ersten 100 Plätze des Materials-Boards behalten dieselben Firmen, die ersten 20 auch dieselbe Reihenfolge.

## Ursache
- Alle drei Firmen melden ihre Zahlen in PEN. `scripts/refresh-fx.js` holte für PEN keinen Kurs, weil die Börse in Lima bei Yahoo keine Kurse liefert; dass in New York notierte Firmen trotzdem in PEN melden, war nicht bedacht.
- Ohne Kurs verwirft `pull-yahoo.js` die Firma jeden Tag. Im Tageslauf 47257070233 vom 04.12.2026 steht dreimal „skipped: fx-unknown (currency=PEN)“ (BAP, IFS, CPAC).
- Die Aufräumregel entfernt eine Firma, die 30 Tage lang keine Daten bekommt. So fielen IFS und CPAC am 04.12.2026 aus der Beobachtungsliste („PRUNE … no-snapshot-after-30d“); beide waren am 03.11.2026 aufgenommen worden und hatten seitdem nie Daten. BAP blieb nur stehen, weil der Eintrag älter ist und kein Aufnahmedatum trägt.

## Änderung
PEN steht jetzt in der Währungsliste von `scripts/refresh-fx.js`. Der Kurs kommt aus derselben Quelle wie alle anderen (Yahoo, `PENUSD=X`; am 04.12.2026 um 14:43 UTC 0,2879 USD je PEN). Die Entdeckung nimmt IFS und CPAC beim nächsten Lauf wieder auf (Quelle NASDAQ-Trader-Liste, Aufnahme-Tor fragt Yahoo: beide sind Aktien mit aktuellem Kurs und Börsenwert).

## Messung
- Gleiche Eingaben auf beiden Seiten: die 16.139 Snapshots des Tageslaufs 47257070233 vom 04.12.2026 mit derselben Vorverarbeitung (`opinc-source-migrate`, `fcf-ttm-overlay apply`), `RUN_DATE_UTC=2026-12-04`, derselbe Code.
- Nachher kommen nur dazu: die Snapshots von BAP, IFS und CPAC, am 04.12.2026 um 14:51 UTC mit `pull-yahoo.js` und dem PEN-Kurs gezogen, der PEN-Kurs in `fx-rates.json` und IFS und CPAC wieder in `watchlist.json` (so, wie die Aufnahme sie am nächsten Lauf eintragen wird).
- Die örtliche Vorher-Rechnung weicht vom veröffentlichten Board des 04.12. bei einigen Scores um 0,1 ab (ohne den Small-Cap-Bestand des Tageslaufs). Der Vergleich Vorher gegen Nachher ist davon nicht berührt, weil beide Seiten örtlich gerechnet sind.

| Firma | Board | Vorher | Nachher |
|---|---|---|---|
| Cementos Pacasmayo (CPAC), 0,87 Mrd. USD | Materials, profitabel | fehlt | Rang 150 von 982, Score 67,9, Umsatzwachstum +16,3 % |
| Credicorp (BAP), 27,81 Mrd. USD | keins (Bank) | fehlt ganz | Ausschlussliste, Grund „balance-sheet-bank“ |
| Intercorp Financial Services (IFS), 5,29 Mrd. USD | keins (Bank) | fehlt ganz | Ausschlussliste, Grund „balance-sheet-bank“ |

Wirkung auf die übrigen Zeilen:
- Materials-Board: dieselben 100 Firmen oben, die ersten 20 in derselben Reihenfolge. Unter den ersten 100 ändern sich 19 Zeilen um höchstens 0,1 Punkte oder tauschen mit dem Nachbarn den Platz (zwischen Rang 24 und 97; Beispiel Wheaton Precious Metals (WPM) auf Rang 26, Score vorher 81,9, nachher 81,8). Ab Rang 150 rückt jede Firma einen Platz nach hinten. Insgesamt 168 von 981 Materials-Zeilen ändern den Score, keine um mehr als 0,1.
- Andere Boards: 8 Zeilen weit hinten (Financials ab Rang 404, Industrials ab Rang 789, Real Estate Rang 514) ändern sich um 0,1 oder tauschen mit dem Nachbarn. Kein anderer Unterschied.

## Gleicher Lauf, zweiter Lückenschluss (PR 159)
Phison (8299.TWO) bekommt mit PR 159 eine taiwanische Jahresreihe. Am selben Datentag gemessen ändert das keine Board-Zahl: die Board-Ausgabe ist vorher und nachher byteweise gleich; nur zwei Herkunftsangaben in einem Schattenfeld von Phison nennen jetzt das Geschäftsjahr 2025 und die Taiwan-Datei.

## Grenzen
- Wirkt ab dem ersten Tageslauf nach dem Zusammenführen: Der PEN-Kurs wird in jedem Lauf vor dem Abruf geholt, IFS und CPAC werden im selben Lauf wieder aufgenommen. Rang und Score von CPAC verschieben sich mit Kurs und neuen Zahlen.
- CPAC liegt mit 0,87 Mrd. USD knapp über der Aufnahmegrenze von 0,8 Mrd. USD. Fällt der Börsenwert darunter, nimmt die Entdeckung die Firma nicht auf.
- Gleiche Fehlerklasse, hier nicht behoben: Am 04.12.2026 wurden außerdem acht Linien wegen fehlender Kurse verworfen, darunter Kaspi.kz (KSPI, KZT) und Bank of Georgia (BGEO.L, GEL), dazu vier isländische Linien (ISK), Maroc Telecom (IAM.PA, MAD) und BFL.AX (PGK).
