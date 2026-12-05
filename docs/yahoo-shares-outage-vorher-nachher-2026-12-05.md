> **Auf einen Blick: Mit der Änderung bleibt während des Yahoo-Ausfalls bei den durchschnittlichen Aktienzahlen jeder gespeicherte Jahreswert gleich, und im Hauptbestand ändert sich keine Board-Zahl (0 von 12.617 Firmen mit Durchschnittswerten; 0 geänderte Zeilen bei 16.139 Aktienzahl-Wachstumsraten, 9.128 bewerteten HyperGrowth- und 7.052 bewerteten Quality-Zeilen).**
>
> - Small Caps sind gemessen: Der Hauptbestand enthält keine Firma, die der Small-Cap-Durchgang zulässt (0 von 16.139); der eigene Small-Cap-Bestand (425 Dateien aus dem Artefakt `smallcap-store-merged` vom 04.12.) zeigt ebenfalls 0 Änderungen bei 205 bewerteten Small-Cap-Zeilen, Lampe B 51 vorher und 51 nachher.
> - Ohne die Änderung hätte ein neuer Datenlauf bei allen 12.617 Firmen mit Durchschnittswerten die Aktienzahl still auf Stichtagswerte aus der Bilanz umgestellt.
> - Datenstand: die ausgelieferten Snapshots des letzten grünen Tageslaufs (Lauf 47257070233 vom 04.12.2026, Artefakt `snapshots`, 16.139 Firmendateien; nur die Manifeste sind über `isMetadataSnapshot` ausgenommen, Firmen mit reserviertem Dateinamen wie `_CON.json` zählen mit).
> - Rechenweg: `node --max-old-space-size=8192 scripts/yahoo-shares-outage-before-after.js <Snapshot-Ordner> [Ergebnis.json]`.

## Anlass

Seit dem 05.12.2026 liefert Yahoo im Zeitreihen-Endpunkt (`fundamentals-timeseries`) für keine Firma mehr `dilutedAverageShares`, `basicAverageShares` und das verwässerte Ergebnis je Aktie (gemessen an NVDA, TSM, AAPL, MSFT; Umsatz und Bilanz kommen weiter). Der Tageslauf 47510543020 ist am Kanarienvogel rot geworden (`NVDA.FTS.financials.shares expected finite number, got null`, ebenso TSM). Das war richtig: `_mapFTSAnnualShares` wäre auf die Stichtags-Aktienzahl der Bilanz (`ordinarySharesNumber`) ausgewichen, sodass neu abgerufene Firmen eine andere Aktienzahl-Definition bekommen hätten als Firmen, deren Werte noch aus älteren Abrufen stammen.

## Was die Änderung tut

- `pull-yahoo.js`, neue Funktion `_resolveFTSAnnualShares` (einzige Stelle, an der ein frischer Abruf die Aktienzahl-Reihe bildet): Nur wenn die frische Antwort für kein einziges Jahr einen Durchschnittswert trägt (der Ausfall), wird je Geschäftsjahr der gespeicherte Durchschnittswert desselben Periodenendes übernommen. Trägt die Antwort auch nur einen Durchschnittswert, gilt die bisherige Logik unverändert; normale Tage sind damit bytegleich zu `main` (eine einzelne Yahoo-Lücke an einem normalen Tag bleibt eine Lücke wie bisher).
- Einzige Quelle ist der letzte Snapshot. Der FTS-Cache ist nie eine Quelle (Nachbesserung Runde 2): Nach einem Aktiensplit kann der Cache noch Werte vor dem Split halten, und ein Auffüllen daraus hätte zwei Aktienzahl-Definitionen in einer Reihe gemischt (nachgestellt: 3:2-Split, Reihe 165/150/90 statt 165/150/leer, Aktienzahl-Wachstum 38,33 % statt 10,00 %). In der CI wird der Cache ohnehin nicht wiederhergestellt. Eine Lücke im Snapshot bleibt eine Lücke. Übernommen werden nur einfache Zahlen mit der Basis `diluted-average-shares` oder `basic-average-shares`.
- Übernommen wird nur bei gleichem Periodenende und gleicher Periodenlänge (`duration`, etwa `12M`). Passt das Ende, aber nicht die Länge, oder fehlt die Länge auf einer Seite, bleibt das Jahr eine markierte Lücke (`carryBlocked: "period-duration-mismatch"`), statt einen 12-Monats-Durchschnitt als 6-Monats-Wert auszugeben. Solche Firmen zählt `_silentErrors.sharesCarryBlocked`, mit eigener WARN-Zeile.
- Kein Jahr wird erfunden: Ein Geschäftsjahr ohne gespeicherten Durchschnittswert bleibt leer (`shares-basis-unavailable`).
- Ohne gespeicherte Durchschnittswerte, oder wenn kein Periodenende passt, gilt die bisherige Logik einschließlich des Ausweichens auf die Bilanz. Diese Fälle zählt `_silentErrors.sharesBalanceFallback` (nur Firmen mit gespeicherten Durchschnittswerten oder ganz ohne Snapshot), mit eigener WARN-Zeile.
- Jede übernommene Zelle behält ihre Basis und ihren ursprünglichen Abrufzeitpunkt und trägt `carriedForward: "snapshot"` (Vorhanden-Kennzeichen nach T2, kein Ersatzwert 0).
- Gezählt wird im Manifest unter `_silentErrors.sharesAverageCarried`, `sharesBalanceFallback` und `sharesCarryBlocked` (Firmen je Shard), alle drei auch in der INFO-Zeile "Silent-error tally"; dazu je eine WARN-Sammelzeile mit Beispielen. Die drei Zähler summiert `scripts/merge-shard-manifests.js` über alle Shards in das Gesamtmanifest (`_silentErrors`, Shards ohne die Zähler zählen 0) und gibt sie in der Zeile `Merged manifest:` aus (`shares-outage(carried/balance-fallback/blocked)=a/b/c`). Gezählt wird erst, nachdem der Snapshot der Firma angenommen und geschrieben ist; Firmen, die danach scheitern oder wegen der Marktkapitalisierung aussortiert werden, zählen nicht mit. Der Tag-2-Fall bleibt bewusst so: Eine Firma, die an Tag 1 auf die Bilanz ausgewichen ist, trägt danach schon die Basis `outstanding-shares` im Snapshot und wird an Tag 2 nicht noch einmal als Ausweichen gezählt (im Wächter festgehalten). Eine übernommene Reihe wird außerdem nie in den lokalen FTS-Cache geschrieben, damit ein späterer lokaler Cache-Treffer sie nicht ungezählt wieder einspielt.
- `tests/yahoo-schema-canary.js`: Nur die Prüfung `shares` ist bis einschließlich 19.12.2026 (Berliner Kalendertag) eine Warnung mit dem Namen des Ausfalls und dem Zuständigen `screener-master`; ab dem 20.12. ist sie wieder hart und meldet "ALARM an Karl" mit dem Ausfall. Eine Verlängerung braucht eine neue, datierte Entscheidung. Alle anderen Prüfungen bleiben hart. Das Ergebnis je Aktie prüft der Kanarienvogel nicht, und `pull-yahoo.js` liest es aus dem Zeitreihen-Endpunkt nicht.

## Methode

Für jede Firma, deren gespeicherte Reihe `annual.annualShares` mindestens eine Durchschnittsbasis trägt, wird die Yahoo-Antwort aus dem Snapshot selbst nachgebaut: eine Zeile je gespeichertem Periodenende, mit dem Durchschnittswert im Feld der gespeicherten Basis, dazu Bilanzzeilen mit einer Stichtags-Aktienzahl. Diese Antwort läuft zweimal durch die echte Funktion aus `pull-yahoo.js`:

1. ohne Ausfall (Durchschnittswerte vorhanden): muss die gespeicherte Reihe genau wiederherstellen,
2. mit Ausfall (alle Durchschnittswerte entfernt), gespeicherte Quelle ist der Snapshot.

Die nachgebaute Antwort beschriftet die Erfolgsrechnung mit `12M`, wie `pull-yahoo.js` es bei Jahreszeilen tut. Ein gespeicherter Durchschnitt mit anderer oder fehlender Periodenlänge wird deshalb blockiert und als blockiertes Firmenjahr gezählt.

Die Ausfall-Reihe ersetzt `annual.annualShares`, `annual.annualSharesEnds` und `meta.statementPeriods.annualShares`. Danach werden auf beiden Beständen am selben Datentag, mit derselben Firmenliste und im selben Lauf gerechnet: die Reihe selbst über `shareGrowthRate` (daraus lesen die Small-Cap-Lampe B und das findash-Feld `shareDilution`), HyperGrowth, Quality und der Small-Cap-Durchgang samt Lampe B. Verglichen wird jede Ergebniszeile vollständig (alle Felder) und die gerankten Boards (Top 100).

## Ergebnis

| Messgröße | Wert |
|---|---:|
| Snapshot-Dateien | 16.139 |
| davon mit Durchschnittsbasis in `annualShares` | 12.617 |
| Nachbau ohne Ausfall stellt die gespeicherte Reihe genau wieder her | 12.617 von 12.617 |
| Neue Logik bei Ausfall: geänderte `annualShares`-Werte | **0** |
| Neue Logik bei Ausfall: geänderte Periodenenden | **0** |
| Übernommene Firmenjahre | 49.937 |
| Blockierte Firmenjahre (gleiches Ende, andere oder fehlende Periodenlänge) | 0 (alle 49.937 gespeicherten Durchschnittsjahre tragen `12M`) |
| Alte Logik bei Ausfall: Firmen mit umgestellter Definition | 12.617 |
| Aktienzahl-Wachstumsraten (`shareGrowthRate`, eine je Firma), geändert | **0** von 16.139 |
| HyperGrowth: bewertete Zeilen, geändert | **0** von 9.128 (dazu 7.011 nicht bewertete Ergebniszeilen, ebenfalls unverändert) |
| Quality: bewertete Zeilen, geändert | **0** von 7.052 (dazu 9.087 nicht bewertete Ergebniszeilen, ebenfalls unverändert) |
| Small Cap im Hauptbestand: zugelassene Zeilen | 0 von 16.139 (alle ausgeschlossen) |
| Lampe B (Verwässerung) an, Hauptbestand | 0 vorher, 0 nachher |
| Small-Cap-Bestand (`smallcap-store-merged`, 425 Dateien): mit Durchschnittsbasis | 250, alle 250 genau nachgebaut, 971 übernommene Jahre |
| Small-Cap-Bestand: geänderte Werte / Zeilen | **0** / **0** (425 Wachstumsraten, 286 bewertete HyperGrowth-, 110 Quality-, 205 bewertete Small-Cap-Zeilen) |
| Small-Cap-Bestand: Lampe B an | 51 vorher, 51 nachher |
| gerankte Boards (Top 100) identisch | ja |

Die früher genannten „64.556 verglichenen Zeilen“ waren die Summe dieser vier Arten (je 16.139); darin stecken 16.139 einzelne Wachstumsraten und 16.139 Small-Cap-Zeilen, die alle ausgeschlossen sind. Echte Board-Zeilen sind nur die 9.128 HyperGrowth- und 7.052 Quality-Zeilen.

Gegenprobe, ob der Vergleich überhaupt anschlägt (kein Ausblick auf echte Werte): Die alte Logik mit der heutigen Aktienzahl (`meta.sharesOutstanding`) als Stichtagswert für jedes Jahr ändert die Aktienzahl-Wachstumsrate bei 10.914 Firmen. Die Board-Zeilen von HyperGrowth, Quality und Small Cap ändern sich dabei nicht, weil kein Score die Aktienzahl liest und Lampe B auf diesem Bestand weder vorher noch nachher anschlägt (0 Zeilen). Die Aktienzahl wirkt also nur über die Lampe B und `shareDilution` im Small-Cap-Durchgang.

**Small Caps (Messung vom 05.12.2026, Opus-Prüfung):** Der Small-Cap-Durchgang lässt auf dem Hauptbestand keine Firma zu. Der eigene Bestand lag im Artefakt `smallcap-store-merged` des Laufs 47354455953 von `smallcap-pull.yml` (04.12.; das Artefakt entsteht auch an Läufen, die erst im späteren Reconcile-Schritt rot werden, Aufbewahrung 3 Tage). Mit demselben Vorher/Nachher: 425 Dateien, 250 mit Durchschnittsbasis, 250 genau nachgebaut, 971 übernommene Jahre, 0 geänderte Werte, 0 geänderte Zeilen (425 Wachstumsraten, 286 bewertete HyperGrowth-, 110 Quality-, 205 bewertete Small-Cap-Zeilen), Ranglisten gleich, Lampe B 51 vorher und 51 nachher. Gegenprobe: Die alte Logik ändert 54 Small-Cap-Zeilen und schiebt Lampe B von 51 auf 30; die Übernahme verhindert also eine echte Verschiebung der Small-Cap-Lampe.

Was sich in einem Snapshot während des Ausfalls trotzdem ändert, ist nur Herkunftsangabe: Die übernommenen Zellen in `meta.statementPeriods.annualShares` tragen den alten Abrufzeitpunkt und `carriedForward`. Kein Score und kein Board liest diese beiden Felder.

## Grenzen

- Normale Tage: Die Übernahme greift nur bei einer Antwort ganz ohne Durchschnittswert. Jede Antwort mit mindestens einem Durchschnittswert läuft durch die unveränderte alte Abbildung (im Wächter bytegleich gegen eine Kopie der alten Logik geprüft), auch eine mit einem abweichenden Jahr nach einem Aktiensplit.

- Nachgebaut ist die Yahoo-Antwort, nicht abgerufen: Die echte Achse eines frischen Abrufs kann ein neueres Geschäftsjahr enthalten als der Snapshot. Für dieses Jahr bleibt die Aktienzahl während des Ausfalls leer, bis Yahoo wieder liefert. Bei Firmen, die genau in diesen Tagen einen Jahresabschluss melden, kann deshalb die jüngste Aktienzahl fehlen.
- Ein Aktiensplit während des Ausfalls: Die übernommenen Werte bleiben in sich gleich (alle aus einem Snapshot), die Reihe mischt also keine Definitionen; neben der Reihe steht dann aber die neue Aktienzahl aus `meta.sharesOutstanding`.
- Ein Split kurz vor dem Ausfall (nachgestellt im Wächter mit drei Abrufen: Reihe vor dem Split 110/100/90, dann ein dünnerer Abruf nach dem Split 165/150, dann der Ausfall): Die Reihe bleibt 165/150/leer mit 10,00 % Aktienzahl-Wachstum, Lampe B aus. Mit dem früheren Auffüllen aus dem FTS-Cache wäre es 165/150/90 mit 38,33 % gewesen.
- Die SEC-Aktienzahlen (`secAnnual.annualShares`), die bei US-Firmen Vorrang haben, sind in diesem Vergleich nicht angehängt. Damit ist der Vergleich eher strenger, weil mehr Firmen die Yahoo-Reihe lesen als im Tageslauf.
