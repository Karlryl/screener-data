# Small-Cap-Liste wieder auffüllen: Vorher/Nachher am Datentag 04.12.2026

> **Auf einen Blick**
> Mit der Reparatur stehen auf dem Small-Cap-Board 11 Firmen mehr (193 statt 182 Zeilen), keine fällt weg, und die 182 bisherigen Zeilen behalten ihre Punktzahl und ihre Reihenfolge untereinander.
> - Die Liste wird von 475 auf 500 Namen aufgefüllt; danach entfernt der Samstags-Aufräumer die vier Aufsteiger CBIO, NVCT, MLAB und IBEX, es bleiben 496 Namen.
> - CBIO, NVCT und IBEX gehen in die Hauptliste zurück und werden dort wieder abgerufen; MLAB stand schon in der Hauptliste.
> - 37 bisherige Zeilen rutschen um einen oder zwei Plätze nach unten, weil eine neue Firma vor ihnen einsortiert wird.

## Warum

Der Small-Cap-Abruf ist seit dem 02.12.2026 rot. Die Liste ist über Wochen nur geschrumpft (494 Namen am 17.10., 475 am 28.11.), weil der wöchentliche Aufräumer Firmen entfernt, die über 800 Mio. USD gewachsen sind, und niemand neue nachträgt. Am 04.12. wollte er vier Aufsteiger entfernen; übrig blieben 471 Namen, und die Sperre gegen einen Zusammenbruch der Liste (mindestens 475 Namen) hielt den Lauf an. Dieselbe Meldung entsteht lokal mit dem Stand des Laufs 47354455953.

Der zweite Fehler: Solange ein Aufsteiger auf der Small-Cap-Liste steht, überspringt ihn der Hauptabruf. CBIO, IBEX und NVCT standen seit dem 03.11. in der Hauptliste, bekamen dort deshalb nie eine Kursdatei und wurden am 04.12. nach 30 Tagen ohne Datei aus der Hauptliste gestrichen. Auf dem Small-Cap-Board stehen sie nicht, weil sie über dem Band liegen. Im veröffentlichten Gesamtbestand (filter/universum, 04.12.) fehlen alle vier.

## Was sich ändert

- Neuer Schritt vor dem Aufräumer: Er füllt die Liste täglich auf 500 Namen auf. Die Kandidaten kommen aus derselben Quelle wie beim ersten Bau der Liste (alle US-Notierungen von NASDAQ-Trader, Börsenwert laut Yahoo zwischen 300 und 800 Mio. USD). Weil nur wenige Plätze frei sind, werden sie gleichmäßig über das Band verteilt gewählt. Ausgelassen werden Namen, die schon auf der Liste stehen, eine zweite Aktiengattung einer Firma, die schon auf der Liste steht, und Namen, die der Aufräumer sofort wieder entfernen würde.
- Der Aufräumer gibt einen Aufsteiger, den er entfernt, an die Hauptliste zurück, wenn er dort fehlt.
- Die Sperre gegen einen Zusammenbruch bleibt unverändert bei 475 Namen.

## Wie gemessen wurde

- Kursdateien: der Small-Cap-Bestand des Laufs 47354455953 vom 04.12.2026 (425 Dateien), vorher und nachher derselbe.
- Bewertungsmaßstab: dieselbe feste Referenz 2026-10-31.1 in beiden Rechnungen.
- Vorher: die Liste von main (475 Namen). Nachher: dieselbe Liste nach dem neuen Auffüllschritt (500) und dem Aufräumer (496).
- Die 25 neuen Namen haben im Bestand noch keine Kursdatei. Sie wurden am 04.12.2026 gegen 18:10 UTC einzeln bei Yahoo abgerufen (25 von 25 erfolgreich), also am selben Kalendertag, aber nach dem Lauf. Die bisherigen Zeilen benutzen unverändert die Dateien des Laufs.
- Beide Boards wurden lokal mit dem Board-Code des Repos gerechnet. Der CI-Lauf setzt vorher noch die SEC-Betriebsergebnisse ein; deshalb zeigte das veröffentlichte Board am 04.12. 185 Zeilen in der Übersicht, die lokale Rechnung 182. Verglichen wird nur lokal gegen lokal.

## Ergebnis

| Größe | Vorher | Nachher |
|---|---|---|
| Namen auf der Small-Cap-Liste | 475 | 496 |
| davon mit Kursdatei geladen | 406 | 427 |
| Zeilen auf den Small-Cap-Boards | 182 | 193 |
| Boards | 11 | 12 (neu: IT-Services mit einer Zeile) |
| Zeilen neu | | 11 |
| Zeilen entfernt | | 0 |
| bisherige Zeilen mit anderer Punktzahl | | 0 von 182 |
| Boards mit geänderter Reihenfolge der bisherigen Zeilen | | 0 |
| bisherige Zeilen mit anderem Platz | | 37 (je 1 oder 2 Plätze tiefer) |

Die vier entfernten Aufsteiger standen schon vorher auf keinem Small-Cap-Board, weil ihr Börsenwert über 800 Mio. USD lag (CBIO 972, IBEX 814, NVCT 806, MLAB 803 Mio. USD laut Bestand). Ihr Wegfall ändert deshalb keine Zeile.

### Die 11 neuen Zeilen

| Board | Firma | Platz | Punkte | Börsenwert (Mio. USD) |
|---|---|---|---|---|
| Konsumgüter zyklisch, profitabel | Petco Health and Wellness (WOOF) | 11 | 34,0 | 702 |
| Basiskonsum, profitabel | Oatly Group (OTLY) | 1 | 65,4 | 455 |
| Industrie, profitabel | Hertz Global Holdings (HTZ) | 12 | 43,3 | 358 |
| Industrie, unprofitabel | PMA Graphene Technology (PMA) | 11 | 31,2 | 333 |
| IT-Services, profitabel | WhiteFiber (WYFI) | 1 | 64,8 | 476 |
| Grundstoffe, profitabel | Mako Mining (MAKO) | 1 | 69,3 | 662 |
| Grundstoffe, profitabel | Lifezone Metals (LZM) | 6 | 54,3 | 328 |
| Halbleiter, unprofitabel | Alpha and Omega Semiconductor (AOSL) | 3 | 33,0 | 787 |
| Software und Kommunikation, profitabel | Alight (ALIT) | 19 | 42,7 | 371 |
| Software und Kommunikation, profitabel | Rackspace Technology (RXT) | 22 | 33,9 | 485 |
| Software und Kommunikation, profitabel | Groupon (GRPN) | 27 | 14,8 | 437 |

### Was aus den 25 aufgefüllten Namen wurde

| Ergebnis | Anzahl | Namen |
|---|---|---|
| auf einem Board | 11 | siehe oben |
| zu wenige Kennzahlen (unter der festen Abdeckungsgrenze) | 3 | BUUU, HQ, NAUT |
| Fonds- oder Mantelgesellschaft (Umsatzreihe nicht operativ) | 7 | EOI, ACP, NPAC, KEYY, EAD, LPAA, JENA |
| Bank (auf den Small-Cap-Boards ausgeschlossen) | 1 | IBCP |
| ohne Umsatz | 1 | DC |
| Branche ohne Small-Cap-Formel (Technik-Hardware) | 2 | ARRY, QMCO |

Ausgelassen hat der Auffüllschritt KELYB (zweite Gattung von Kelly Services, KELYA steht auf der Liste), METC (zweite Gattung von Ramaco, METCB steht auf der Liste), IA (gleiche Firma wie ISSC), PSNY (PSNYW, eine weitere Notierung von Polestar, stand in der Kandidatenliste davor) und GLAD (würde als Fonds sofort wieder entfernt). 463 Kandidaten lagen im Band.

### Warum die bisherigen Zeilen nur verrutschen

Die Punktzahl hängt an der festen Referenz und an den Kennzahlen der Firma selbst; beides ist vorher und nachher gleich. Eine neue Firma mit höherer Punktzahl schiebt die Firmen darunter um einen Platz nach unten, zwei neue um zwei Plätze (Grundstoffe: Mako Mining auf Platz 1 und Lifezone Metals auf Platz 6, deshalb rutschen Valhi, Intrepid Potash, Rayonier Advanced Materials, Galiano Gold und Aspen Aerogels um zwei Plätze).

## Verworfene Variante

Zuerst wurden die freien Plätze in der Reihenfolge des Listenbaus vergeben, also die größten Kandidaten zuerst. Am selben Tag gemessen lagen dann alle 25 Namen zwischen 769 und 800 Mio. USD, direkt unter der Obergrenze; jeder kleine Kursanstieg hätte sie beim nächsten Samstag wieder entfernt. Außerdem kam KELYB als zweite Gattung von Kelly Services auf die Liste und verdrängte KELYA vom Industrie-Board. Deshalb werden die Plätze jetzt gleichmäßig über das Band vergeben und zweite Gattungen ausgelassen.

## Offen

- 7 der 25 aufgefüllten Namen waren Fonds oder Mantelgesellschaften. Der Aufräumer entfernt sie, sobald ihre Branche als Fonds erkennbar ist, und der Auffüllschritt nimmt sie danach nicht wieder auf; bis dahin belegen sie einen Platz ohne Board-Zeile. Die Notierungsliste trennt Fonds nicht von Firmen.
- Die neuen Namen erscheinen erst auf dem Board, wenn der Small-Cap-Abruf sie einmal geladen hat, also einen Lauf nach dem Auffüllen.
