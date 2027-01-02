# Fehlender Börsenwert am Anfang eines Abrufteils (22.12.2026)

## Befund

Fehlt einer Firma der Börsenwert, verliert sie für diesen Lauf ihren Rang. In den drei Läufen des 22.12.2026 blieb er bei 58, 34 und 51 Notierungen in beiden Abrufen leer, also erst im kurzen Kursabruf und direkt danach im vollen Abruf.

Fast alle Fälle (57, 31 und 50) liegen in rund 30 Sekunden nahe dem Beginn der Abrufteile. In den betroffenen Teilen kamen die ersten 1 bis 12 Antworten ohne Unterbrechung ohne Börsenwert, danach lief es normal. 30 der 34 Fälle des zweiten Laufs hatten im dritten Lauf wieder einen Wert, 33 der 58 Fälle des ersten Laufs im zweiten.

Mechanismus ungeklärt. Kandidaten: Yahoo antwortet einer frischen Verbindung kurz unvollständig, oder unser Programm verliert das Feld. Die Rohantwort steht deshalb ab jetzt im Protokoll des Abrufteils (`quote without marketCap, answer:` und `quoteSummary without marketCap, answer:`).

Vier Notierungen waren in allen drei Läufen leer: 015760.KS, PUM.DE, RECLTD.NS, TIMEX.NS.

## Änderung

Der kurze Abruf wird schon heute zuerst gefragt, ein weiterer Aufruf direkt vor dem Leeren fiele in dieselben Sekunden. Deshalb fragt `askMissingCapsAgain` in `pull-yahoo.js` erst dann noch einmal, wenn alle anderen Firmen des Teils an der Reihe waren.

- Gleiche Firma, gleiche Notierung, gleiche Prüfungen wie beim gewöhnlichen kurzen Abruf (Währung, Untergrenze, Aktienzahltabellen). Die Quelle heißt weiter `yahoo_quote`, die Kurszeit steht daneben.
- Kommt wieder nichts, bleibt das Feld leer wie bisher.
- Gefragt wird nur für Zeilen, bei denen in diesem Lauf der kurze Abruf an der Reihe war und nichts brachte. Eine Zeile, die einen vollen Abruf brauchte (alte Geschäftszahlen, neues Quartal, veraltete Währungsangabe, von Hand angefordert), käme sonst mit alten Zahlen als gewöhnlicher Erfolg zurück.
- Die zweite Frage löscht nie eine Zeile. Liegt der Wert unter der Untergrenze, ist er 0 oder fehlt Kurs oder Währung, bleibt das Feld leer, denn hier bestätigt kein voller Abruf den Wert.
- Nach fünf Minuten beginnt keine weitere Frage. Vorher wird das Manifest des Teils geschrieben.
- Nicht erfasst: Firmen ohne gespeicherte Zeile, die alten Dauerlücken, Notierungen mit ganz leerer großer Antwort (in den drei Läufen kein Fall) und der Small-Cap-Abruf. Dieser läuft mit `FUNDAMENTALS_MAX_AGE_DAYS: '0'` und holt jede Zeile voll.

## Vorher und nachher auf gespeicherten Daten

Grundlage sind die gespeicherten Zeilen des dritten Laufs. Für 47 der 51 Lücken wurde der Börsenwert derselben Notierung aus dem zweiten oder ersten Lauf desselben Tages eingesetzt. Das zeigt den besten Fall, in dem die zweite Frage immer eine Antwort bekommt. Ob Yahoo Minuten später wirklich antwortet, zeigt erst ein echter Lauf.

| Wirkung | Zahl |
|---|---|
| Notierungen mit neuem Rang | 36 |
| davon ersetzen sie eine andere Notierung derselben Firma (Sprung entfällt) | 12 |
| davon standen sie sonst ohne Rang da | 24 |
| gefüllt, aber aus anderem Grund ohne Rang (Versicherer, Banken, Fonds, Telekom, doppelte Notierung) | 11 |
| übrige Firmen mit Rang | 8 985 |
| davon Punktzahl um mehr als 0,5 verändert | 11, höchstens 0,78 (CBDG.PA) |
| davon Punktzahl um mehr als 0,05 verändert | 1 949 |
| größte Rangbewegung einer übrigen Firma | 15 Plätze (SXT 650 auf 665), in den ersten 50 höchstens 2 |

Wieder da sind in der Nachrechnung (Näherungen, siehe unten) zum Beispiel Macquarie (MQG.AX, 15), Kenon (KEN, 19), NGL (70), UAN (133) und Woolworths (WOW.AX, 385). Shandong Gold springt von 1787.HK (743) zurück auf 600547.SS (97).

Die Punktzahlen der übrigen Firmen bewegen sich, weil jede Punktzahl ein Vergleich mit der Gruppe ist und die zurückgekehrten Firmen wieder zur Gruppe gehören.

Grenze der Rechnung: Sie lädt die Zeilen wie der echte Lauf, aber ohne die SEC-Quartale, die der Lauf erst beim Rechnen holt. Sie vergibt deshalb 8 997 statt 8 468 Ränge, und nur 2 856 Punktzahlen gleichen den veröffentlichten auf 0,1. Der Unterschied zwischen vorher und nachher ist belastbar, die einzelnen Ränge oben sind Näherungen.
