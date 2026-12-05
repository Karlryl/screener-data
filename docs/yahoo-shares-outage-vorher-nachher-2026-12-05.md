> **Auf einen Blick: Mit der Änderung bleibt während des Yahoo-Ausfalls bei den durchschnittlichen Aktienzahlen jeder gespeicherte Jahreswert gleich, und keine Board-Zahl ändert sich (0 von 12.617 Firmen, 0 von 64.556 verglichenen Zeilen).**
>
> Ohne die Änderung hätte ein neuer Datenlauf bei allen 12.617 Firmen mit Durchschnittswerten die Aktienzahl still auf Stichtagswerte aus der Bilanz umgestellt.
> Datenstand: die ausgelieferten Snapshots des letzten grünen Tageslaufs (Lauf 47257070233 vom 04.12.2026, Artefakt `snapshots`, 16.139 Firmendateien; nur die Manifeste sind über `isMetadataSnapshot` ausgenommen, Firmen mit reserviertem Dateinamen wie `_CON.json` zählen mit).
> Rechenweg: `node --max-old-space-size=8192 scripts/yahoo-shares-outage-before-after.js <Snapshot-Ordner> [Ergebnis.json]`.

## Anlass

Seit dem 05.12.2026 liefert Yahoo im Zeitreihen-Endpunkt (`fundamentals-timeseries`) für keine Firma mehr `dilutedAverageShares`, `basicAverageShares` und das verwässerte Ergebnis je Aktie (gemessen an NVDA, TSM, AAPL, MSFT; Umsatz und Bilanz kommen weiter). Der Tageslauf 47510543020 ist am Kanarienvogel rot geworden (`NVDA.FTS.financials.shares expected finite number, got null`, ebenso TSM). Das war richtig: `_mapFTSAnnualShares` wäre auf die Stichtags-Aktienzahl der Bilanz (`ordinarySharesNumber`) ausgewichen, sodass neu abgerufene Firmen eine andere Aktienzahl-Definition bekommen hätten als Firmen, deren Werte noch aus älteren Abrufen stammen.

## Was die Änderung tut

- `pull-yahoo.js`, neue Funktion `_resolveFTSAnnualShares` (einzige Stelle, an der ein frischer Abruf die Aktienzahl-Reihe bildet): Nur wenn die frische Antwort für kein einziges Jahr einen Durchschnittswert trägt (der Ausfall), wird je Geschäftsjahr der gespeicherte Durchschnittswert desselben Periodenendes übernommen. Trägt die Antwort auch nur einen Durchschnittswert, gilt die bisherige Logik unverändert; normale Tage sind damit bytegleich zu `main` (eine einzelne Yahoo-Lücke an einem normalen Tag bleibt eine Lücke wie bisher).
- Quelle ist der letzte Snapshot (in der CI die einzige, denn der FTS-Cache wird dort nicht wiederhergestellt). Der lokale FTS-Cache füllt nur Periodenenden, die der Snapshot gar nicht führt; eine Lücke im Snapshot bleibt eine Lücke. Übernommen werden nur einfache Zahlen mit der Basis `diluted-average-shares` oder `basic-average-shares`.
- Kein Jahr wird erfunden: Ein Geschäftsjahr ohne gespeicherten Durchschnittswert bleibt leer (`shares-basis-unavailable`).
- Ohne gespeicherte Durchschnittswerte, oder wenn kein Periodenende passt, gilt die bisherige Logik einschließlich des Ausweichens auf die Bilanz. Diese Fälle zählt `_silentErrors.sharesBalanceFallback` (nur Firmen mit gespeicherten Durchschnittswerten oder ganz ohne Snapshot), mit eigener WARN-Zeile.
- Jede übernommene Zelle behält ihre Basis und ihren ursprünglichen Abrufzeitpunkt und trägt `carriedForward: "snapshot"` oder `"fts-cache"` (Vorhanden-Kennzeichen nach T2, kein Ersatzwert 0).
- Gezählt wird im Manifest unter `_silentErrors.sharesAverageCarried` und `sharesBalanceFallback` (Firmen je Shard), beide auch in der INFO-Zeile "Silent-error tally"; dazu je eine WARN-Sammelzeile mit Beispielen. Eine Summe über alle Shards bildet `scripts/merge-shard-manifests.js` für `_silentErrors` bisher für keinen Zähler.
- `tests/yahoo-schema-canary.js`: Nur die Prüfung `shares` ist bis einschließlich 19.12.2026 (Berliner Kalendertag) eine Warnung mit dem Namen des Ausfalls und dem Zuständigen `screener-master`; ab dem 20.12. ist sie wieder hart und meldet "ALARM an Karl" mit dem Ausfall. Eine Verlängerung braucht eine neue, datierte Entscheidung. Alle anderen Prüfungen bleiben hart. Das Ergebnis je Aktie prüft der Kanarienvogel nicht, und `pull-yahoo.js` liest es aus dem Zeitreihen-Endpunkt nicht.

## Methode

Für jede Firma, deren gespeicherte Reihe `annual.annualShares` mindestens eine Durchschnittsbasis trägt, wird die Yahoo-Antwort aus dem Snapshot selbst nachgebaut: eine Zeile je gespeichertem Periodenende, mit dem Durchschnittswert im Feld der gespeicherten Basis, dazu Bilanzzeilen mit einer Stichtags-Aktienzahl. Diese Antwort läuft zweimal durch die echte Funktion aus `pull-yahoo.js`:

1. ohne Ausfall (Durchschnittswerte vorhanden): muss die gespeicherte Reihe genau wiederherstellen,
2. mit Ausfall (alle Durchschnittswerte entfernt), gespeicherte Quelle ist der Snapshot.

Die Ausfall-Reihe ersetzt `annual.annualShares`, `annual.annualSharesEnds` und `meta.statementPeriods.annualShares`. Danach werden auf beiden Beständen am selben Datentag, mit derselben Firmenliste und im selben Lauf gerechnet: die Reihe selbst über `shareGrowthRate` (daraus lesen die Small-Cap-Lampe B und das findash-Feld `shareDilution`), HyperGrowth, Quality und der Small-Cap-Durchgang samt Lampe B. Verglichen wird jede Ergebniszeile vollständig (alle Felder) und die gerankten Boards (Top 100).

## Ergebnis

| Messgröße | Wert |
|---|---:|
| Snapshot-Dateien | 16.134 |
| davon mit Durchschnittsbasis in `annualShares` | 12.617 |
| Nachbau ohne Ausfall stellt die gespeicherte Reihe genau wieder her | 12.617 von 12.617 |
| Neue Logik bei Ausfall: geänderte `annualShares`-Werte | **0** |
| Neue Logik bei Ausfall: geänderte Periodenenden | **0** |
| Übernommene Firmenjahre | 49.937 |
| Alte Logik bei Ausfall: Firmen mit umgestellter Definition | 12.617 |
| Verglichene Zeilen (Reihe, HyperGrowth, Quality, Small Cap je 16.139) | 64.556 |
| davon geändert mit der neuen Logik | **0** |
| gerankte Boards identisch | ja |

Gegenprobe, ob der Vergleich überhaupt anschlägt (kein Ausblick auf echte Werte): Die alte Logik mit der heutigen Aktienzahl (`meta.sharesOutstanding`) als Stichtagswert für jedes Jahr ändert die Aktienzahl-Wachstumsrate bei 10.914 Firmen. Die Board-Zeilen von HyperGrowth, Quality und Small Cap ändern sich dabei nicht, weil kein Score die Aktienzahl liest und Lampe B auf diesem Bestand weder vorher noch nachher anschlägt (0 Zeilen). Die Aktienzahl wirkt also nur über die Lampe B und `shareDilution` im Small-Cap-Durchgang; dessen eigener Bestand (`snapshots-smallcap`) lag nicht im Artefakt, läuft aber durch denselben Code.

Was sich in einem Snapshot während des Ausfalls trotzdem ändert, ist nur Herkunftsangabe: Die übernommenen Zellen in `meta.statementPeriods.annualShares` tragen den alten Abrufzeitpunkt und `carriedForward`. Kein Score und kein Board liest diese beiden Felder.

## Grenzen

- Normale Tage: Die Übernahme greift nur bei einer Antwort ganz ohne Durchschnittswert. Jede Antwort mit mindestens einem Durchschnittswert läuft durch die unveränderte alte Abbildung (im Wächter bytegleich gegen eine Kopie der alten Logik geprüft), auch eine mit einem abweichenden Jahr nach einem Aktiensplit.

- Nachgebaut ist die Yahoo-Antwort, nicht abgerufen: Die echte Achse eines frischen Abrufs kann ein neueres Geschäftsjahr enthalten als der Snapshot. Für dieses Jahr bleibt die Aktienzahl während des Ausfalls leer, bis Yahoo wieder liefert. Bei Firmen, die genau in diesen Tagen einen Jahresabschluss melden, kann deshalb die jüngste Aktienzahl fehlen.
- Ein Aktiensplit während des Ausfalls: Die übernommenen Werte bleiben in sich gleich (alle vor dem Split), die Reihe mischt also keine Definitionen; neben der Reihe steht dann aber die neue Aktienzahl aus `meta.sharesOutstanding`.
- Die SEC-Aktienzahlen (`secAnnual.annualShares`), die bei US-Firmen Vorrang haben, sind in diesem Vergleich nicht angehängt. Damit ist der Vergleich eher strenger, weil mehr Firmen die Yahoo-Reihe lesen als im Tageslauf.
