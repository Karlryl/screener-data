# Small-Cap-Liste wieder auffüllen: Vorher/Nachher am Datentag 04.12.2026

> **Auf einen Blick**
> Mit der Reparatur stehen auf dem Small-Cap-Board 11 Firmen mehr (193 statt 182 Zeilen), keine fällt weg, und die 182 bisherigen Zeilen behalten ihre Punktzahl und ihre Reihenfolge untereinander.
> - Die Liste wird von 475 auf 500 Namen aufgefüllt; danach entfernt der Samstags-Aufräumer die vier Aufsteiger CBIO, NVCT, MLAB und IBEX, es bleiben 496 Namen.
> - CBIO, NVCT und IBEX gehen in die Hauptliste zurück und werden dort wieder abgerufen; MLAB stand schon in der Hauptliste.
> - 45 bisherige Zeilen rutschen um einen bis drei Plätze nach unten, weil neue Firmen vor ihnen einsortiert werden.

## Warum

Der Small-Cap-Abruf ist seit dem 02.12.2026 rot. Die Liste ist über Wochen nur geschrumpft (494 Namen am 17.10., 475 am 28.11.), weil der wöchentliche Aufräumer Firmen entfernt, die über 800 Mio. USD gewachsen sind, und niemand neue nachträgt. Am 04.12. wollte er vier Aufsteiger entfernen; übrig blieben 471 Namen, und die Sperre gegen einen Zusammenbruch der Liste (mindestens 475 Namen) hielt den Lauf an. Dieselbe Meldung entsteht lokal mit dem Stand des Laufs 47354455953.

Der zweite Fehler: Solange ein Aufsteiger auf der Small-Cap-Liste steht, überspringt ihn der Hauptabruf. CBIO, IBEX und NVCT standen seit dem 03.11. in der Hauptliste, bekamen dort deshalb nie eine Kursdatei und wurden am 04.12. nach 30 Tagen ohne Datei aus der Hauptliste gestrichen. Auf dem Small-Cap-Board stehen sie nicht, weil sie über dem Band liegen. Im veröffentlichten Gesamtbestand (filter/universum, 04.12.) fehlen alle vier.

## Was sich ändert

- Neuer Schritt vor dem Aufräumer: Er füllt die Liste täglich auf 500 Namen auf. Die Kandidaten kommen aus derselben Quelle wie beim ersten Bau der Liste (alle US-Notierungen von NASDAQ-Trader, Börsenwert laut Yahoo zwischen 300 und 800 Mio. USD). Weil nur wenige Plätze frei sind, werden sie gleichmäßig über das Band verteilt gewählt. Ausgelassen werden Namen, die schon auf der Liste stehen, eine zweite Aktiengattung einer Firma, die schon auf der Liste steht, und Namen, die der Aufräumer sofort wieder entfernen würde.
- Ist eine Quelle unvollständig (eine der beiden NASDAQ-Trader-Dateien fehlt) oder scheitert auch nur ein Yahoo-Abrufpaket, nimmt der Schritt niemanden auf und meldet das als Warnung; der Lauf bleibt grün. Grund: Eine halbe Kandidatenliste würde die gleichmäßige Auswahl auf andere Namen verschieben, während „nichts aufnehmen“ die Liste unverändert lässt und der nächste Tageslauf es erneut versucht. Ein roter Abbruch würde im selben Schritt auch den Aufräumer anhalten. Fehlen dadurch wirklich Namen, schlägt die unveränderte Sperre des Aufräumers an.
- Der Aufräumer gibt einen Aufsteiger, den er entfernt, an die Hauptliste zurück, wenn er dort fehlt.
- Die Sperre gegen einen Zusammenbruch bleibt unverändert bei 475 Namen.

## Wie gemessen wurde

- Kursdateien: der Small-Cap-Bestand des Laufs 47354455953 vom 04.12.2026 (425 Dateien), vorher und nachher derselbe.
- Datentag: RUN_DATE_UTC=2026-12-04 in beiden Rechnungen, also mit Altersregel wie im Tageslauf.
- Bewertungsmaßstab: dieselbe feste Referenz 2026-10-31.1 in beiden Rechnungen.
- Vorher: die Liste von main (475 Namen). Nachher: dieselbe Liste nach dem neuen Auffüllschritt (500) und dem Aufräumer (496). Der Aufräumer läuft wie im Workflow mit dem Bestand dieses Laufs, in dem die 25 neuen Namen noch keine Kursdatei haben.
- Die 25 neuen Namen wurden am 04.12.2026 gegen 20:24 UTC einzeln bei Yahoo abgerufen (25 von 25 erfolgreich), also am selben Kalendertag, aber nach dem Lauf. Die bisherigen Zeilen benutzen unverändert die Dateien des Laufs.
- Beide Boards wurden lokal mit dem Board-Code des Repos gerechnet. Der CI-Lauf setzt vorher noch die SEC-Betriebsergebnisse ein; deshalb zeigte das veröffentlichte Board am 04.12. 185 Zeilen in der Übersicht, die lokale Rechnung 182. Verglichen wird nur lokal gegen lokal.

### Warum 182 und nicht 183

Eine Nachrechnung ohne RUN_DATE_UTC ergibt 183 Zeilen statt 182. Ohne Datentag ist die Altersregel aus: Skripte, die den Board-Code nur einbinden, hält die Pflichtprüfung auf den Datentag nicht an. Die eine zusätzliche Zeile ist FTW auf dem Energie-Board (profitabel, 46,8 Punkte). Der Quartalsumsatz zum 30.09.2026 ist für FTW per Handtabelle zurückgehalten, und die Jahreszahlen der Firma enden am 31.12.2024, am 04.12.2026 also 703 Tage alt und damit über der Grenze von 550 Tagen. Mit Datentag fällt FTW deshalb vom Board, ohne Datentag bleibt die Firma stehen. Gemessen mit demselben Bestand und derselben Liste; der Unterschied betrifft vorher und nachher gleich, weil FTW schon vorher auf der Liste stand. Im Tageslauf tritt der Fall nicht auf: Der Job `scoring` in `daily-pull.yml`, der `node src/scoring/run-screener.js` startet und damit auch die Small-Cap-Boards schreibt, setzt RUN_DATE_UTC für den ganzen Job, und ein gestarteter Board-Schreiber ohne gültiges RUN_DATE_UTC bricht mit einem Fehler ab (`requireDataDay` in `lib/annual-pairs.js`). Nur Messskripte, die den Board-Code einbinden, laufen ohne Datentag weiter; `measure.js` verlangt ihn deshalb in seiner Gebrauchsanweisung.

## Ergebnis

| Größe | Vorher | Nachher |
|---|---|---|
| Namen auf der Small-Cap-Liste | 475 | 496 |
| davon mit Kursdatei geladen | 406 | 427 |
| Zeilen auf den Small-Cap-Boards | 182 | 193 |
| Boards | 11 | 11 |
| Zeilen neu | | 11 |
| Zeilen entfernt | | 0 |
| bisherige Zeilen mit anderer Punktzahl | | 0 von 182 |
| Boards mit geänderter Reihenfolge der bisherigen Zeilen | | 0 |
| bisherige Zeilen mit anderem Platz | | 45 (32 um einen, 6 um zwei, 7 um drei Plätze tiefer) |

Die vier entfernten Aufsteiger standen schon vorher auf keinem Small-Cap-Board, weil ihr Börsenwert über 800 Mio. USD lag (CBIO 972, IBEX 814, NVCT 806, MLAB 803 Mio. USD laut Bestand). Ihr Wegfall ändert deshalb keine Zeile.

### Die 11 neuen Zeilen

| Board | Firma | Platz | Punkte | Börsenwert (Mio. USD) |
|---|---|---|---|---|
| Konsumgüter zyklisch, profitabel | Camping World Holdings (CWH) | 7 | 45,9 | 497 |
| Konsumgüter zyklisch, unprofitabel | Fossil Group (FOSL) | 4 | 53,6 | 557 |
| Energie, profitabel | CrossAmerica Partners (CAPL) | 5 | 57,8 | 762 |
| Gesundheit, profitabel | InfuSystem Holdings (INFU) | 10 | 44,1 | 305 |
| Industrie, profitabel | Hertz Global Holdings (HTZ) | 12 | 43,3 | 365 |
| Industrie, profitabel | Ardmore Shipping (ASC) | 20 | 25,1 | 735 |
| Industrie, unprofitabel | Hyliion Holdings (HYLN) | 1 | 74,0 | 416 |
| Industrie, unprofitabel | York Space Systems (YSS) | 5 | 61,5 | 584 |
| Industrie, unprofitabel | Heartland Express (HTLD) | 9 | 41,0 | 790 |
| Grundstoffe, profitabel | LSB Industries (LXU) | 10 | 24,9 | 714 |
| Versorger, profitabel | Edenor (EDN) | 2 | 66,5 | 608 |

### Was aus den 25 aufgefüllten Namen wurde

| Ergebnis | Anzahl | Namen |
|---|---|---|
| auf einem Board | 11 | siehe oben |
| Fonds oder Mantelgesellschaft (Umsatzreihe nicht operativ) | 10 | Fonds WIW, CHW, FRA; Mantelgesellschaften DMII, IEAG, TACO, CGCF, RTAC, AEAQ, ITHA |
| Bank (auf den Small-Cap-Boards ausgeschlossen) | 1 | HTB |
| Datenprüfung nicht bestanden | 1 | TRXB |
| ohne Umsatz | 1 | MPLT |
| Branche ohne Small-Cap-Formel (Technik-Hardware) | 1 | ARRY |

Ausgelassen hat der Auffüllschritt KELYB (zweite Gattung von Kelly Services, KELYA steht auf der Liste), METC (zweite Gattung von Ramaco, METCB steht auf der Liste), IA (gleiche Firma wie ISSC), PSNY (PSNYW, eine weitere Notierung von Polestar, stand in der Kandidatenliste davor) und GLAD (würde als Fonds sofort wieder entfernt). 569 Kandidaten lagen im Band.

### Die 10 Fonds und Mantelgesellschaften

Der erste Aufräumer nach dem Auffüllen entfernt sie nicht: Er läuft im selben Schritt, und die neuen Namen haben dann noch keine Kursdatei, also auch keine Branche. Auf ein Board kommen sie trotzdem nicht, denn die Zuordnung schließt sie über ihre Umsatzreihe als nicht operativ aus (non-operating-rev, in der Nachher-Rechnung genau diese 10). Mit den abgerufenen Dateien entfernt der nächste Samstags-Aufräumer alle 10 als nicht operativ (nachgerechnet: 500 Namen mit den neuen Dateien ergeben 14 Entfernungen, die vier Aufsteiger und diese 10). Danach nimmt der Auffüllschritt sie nicht wieder auf, solange ihre Datei im Bestand liegt, so wie GLAD diesmal, und zwar auch dann, wenn die Datei älter als 60 Tage ist. Die 60-Tage-Grenze des Aufräumers schützt nur bestehende Mitglieder davor, wegen einer alten Datei entfernt zu werden; für eine Neuaufnahme zählt die bekannte Branche als Fonds oder Mantelgesellschaft in jedem Alter (zweite Prüfrunde, 04.12.: ohne diese Regel wäre TACO nach 60 Tagen wieder aufgenommen worden). Die Notierungsliste von NASDAQ-Trader trennt Fonds und Mantelgesellschaften nicht von Firmen.

### Warum die bisherigen Zeilen nur verrutschen

Die Punktzahl hängt an der festen Referenz und an den Kennzahlen der Firma selbst; beides ist vorher und nachher gleich. Eine neue Firma mit höherer Punktzahl schiebt die Firmen darunter um einen Platz nach unten. Auf dem Industrie-Board (unprofitabel) stehen drei neue Firmen weit oben (Hyliion auf 1, York Space auf 5, Heartland Express auf 9), deshalb rutschen dort sieben Firmen um drei Plätze.

## Gegenüber der ersten Fassung dieses Vergleichs

Die erste Fassung (gleicher Tag) wählte andere 25 Namen, weil 4 von rund 30 Yahoo-Abrufpaketen still scheiterten: Eine einzige ungewöhnliche Zeile ließ das ganze Paket fallen, und es lagen nur 463 statt 569 Kandidaten im Band. Jetzt liest der Schritt die Antworten ohne diese Formprüfung (wie die Aufnahmeprüfung in discovery/aufnahme-tor.js; geprüft werden nur Börsenwert, Währung und Wertpapierart), und ein gescheitertes Paket hält das Auffüllen an. Die Kennzahlen des Ergebnisses blieben gleich (11 neue Zeilen, 0 entfernt, 0 geänderte Punktzahlen).

## Verworfene Variante

Zuerst wurden die freien Plätze in der Reihenfolge des Listenbaus vergeben, also die größten Kandidaten zuerst. Am selben Tag gemessen lagen dann alle 25 Namen zwischen 769 und 800 Mio. USD, direkt unter der Obergrenze; jeder kleine Kursanstieg hätte sie beim nächsten Samstag wieder entfernt. Außerdem kam KELYB als zweite Gattung von Kelly Services auf die Liste und verdrängte KELYA vom Industrie-Board. Deshalb werden die Plätze jetzt gleichmäßig über das Band vergeben und zweite Gattungen ausgelassen.

## Nachrechnen

Alle Belege liegen in `docs/evidence/smallcap-refill-2026-12-04/`:

- `refill-input.json`: die beiden Netzquellen des Auffüllschritts vom 04.12.2026 20:23 UTC (Notierungszeilen und Yahoo-Börsenwerte aller Kandidaten zwischen 250 Mio. und 1 Mrd. USD; kleinere und größere können das Band nicht erreichen).
- `store-kandidaten/`: die 14 Kandidaten, die im Bestand schon eine Datei hatten (nur diese liest der Schritt).
- `snapshots-new/`: die 25 Dateien der neu abgerufenen Namen.
- `store-vorher.sha256`: Prüfsummen der 425 Bestandsdateien (Artefakt `smallcap-store-merged` des Laufs 47354455953; GitHub hält es nur drei Tage).
- `refill-report.json`, `reconcile-report.json`, `vorher-nachher.json`, `boards-vorher.tsv`, `boards-nachher.tsv` (je Zeile Board, Platz, Ticker, Punkte), `listen.sha256` (Prüfsummen der Listen).

Auswahl ohne Netz nachrechnen (ergibt Bericht und Liste bytegleich zum Live-Lauf):

```
git show 94e73ab4:watchlist-smallcap.json > wl-vorher.json
cp wl-vorher.json wl.json
RUN_DATE_UTC=2026-12-04 node docs/evidence/smallcap-refill-2026-12-04/replay-refill.js --replay --watchlist wl.json --snapshots docs/evidence/smallcap-refill-2026-12-04/store-kandidaten --report refill.json
```

Abruf der neuen Namen, Aufräumer und Boards (braucht den Bestand des Laufs):

```
PULL_CONCURRENCY=4 MIN_MCAP_USD=300000000 FUNDAMENTALS_MAX_AGE_DAYS=7 STALE_QUARTER_RELOAD=0 MISSING_CAP_CARRIER=1 RUN_DATE_UTC=2026-12-04 node pull-yahoo.js --watchlist wl-new.json --output pull-new --rate-limit 2000
git show 94e73ab4:watchlist.json > wl-main.json
RUN_DATE_UTC=2026-12-04 node scripts/reconcile-smallcap.js --watchlist wl.json --snapshots store --main-watchlist wl-main.json --max-remove-pct 40 --report reconcile.json
# store-after = store + snapshots-new
RUN_DATE_UTC=2026-12-04 node docs/evidence/smallcap-refill-2026-12-04/measure.js . store wl-vorher.json store-after wl.json ba.json
```

## Offen

- Die neuen Namen erscheinen erst auf dem Board, wenn der Small-Cap-Abruf sie einmal geladen hat, also einen Lauf nach dem Auffüllen.
- Fonds und Mantelgesellschaften belegen bis zum nächsten Samstag einen Platz ohne Board-Zeile (diesmal 10 von 25).
