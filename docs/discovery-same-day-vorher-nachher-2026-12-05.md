# Neu entdeckte Firmen am selben Tag bewerten: Vorher/Nachher am Lauf vom 05.12.2026

> **Auf einen Blick**
> - Ergebnis: Mit der Watchlist des merge-Jobs bewertet der Tageslauf die 35 Firmen, die er am selben Tag entdeckt und schon geladen hat, sofort statt einen Lauf später; auf den Vollboards kommen 6 Zeilen dazu, im Survival-Board 1.
> - Die ersten 50 Plätze der HyperGrowth-Boards ändern sich kaum (2 Firmen rein, 2 raus, 22 Rangwechsel um höchstens 2 Plätze); die Small-Cap-Boards bleiben gleich.
> - Andere Scores bleiben nicht ganz gleich: 1.201 von 13.358 verglichenen Zeilen verschieben sich um höchstens 0,3 Punkte, fast alle, weil die neuen Firmen in ihre Vergleichsgruppen eingehen; 14 Firmen wechseln ihr Größenband.

## Was vorher passierte (Mechanismus, belegt)

- Der Scoring-Job checkt `github.sha` aus, also den Commit vom Laufbeginn (Lauf 47534897135: `4769c4a`, im Job-Protokoll „Checking out the ref … 4769c4a“).
- `src/scoring/run-screener.js` (`loadUniverse`) und die Export-Schreiber (`write-excluded-list.js`, `write-filter-universe.js`, `write-bewertung-export.js`) lesen `watchlist.json` aus diesem Checkout.
- Die Entdeckung im prep-Job hatte die Watchlist aber schon erweitert, der Abruf hat die neuen Firmen geladen, und der merge-Job hat die neue Watchlist als `a3e814c` nach main gepusht. Der Scoring-Job sah sie nicht: Protokoll „16095 geladen, … 35 nicht (mehr) in watchlist.json uebersprungen“.
- Watchlist am Laufbeginn 18.848 Zeilen, nach dem merge-Job 18.844: 39 neu (35 davon mit Snapshot, darunter CPAC und IFS), 46 ausgetragen (keine davon mit Snapshot im Artefakt).

## Was die Änderung tut

Der merge-Job legt seine `watchlist.json` (Stand nach Entdeckung, Aufräumen, Rebase auf main und Dublettenbereinigung, also der gepushte Stand) als `outputs/merge-watchlist.json` in das Artefakt `merge-handoff` und löscht die Kopie gleich nach dem Hochladen wieder, damit sie nicht mit `outputs/` auf gh-pages veröffentlicht wird. Der Scoring-Job lädt sie vor seinem ersten Node-Schritt und ersetzt damit die Watchlist des Checkouts (`scripts/adopt-merge-watchlist.js`). Fehlt die Datei, ist sie nicht lesbar oder hat sie weniger als 200 Zeilen, bleibt es beim bisherigen Verhalten, und der Lauf schreibt eine Warnung mit dem Grund. Nach dem letzten Leser (`write-bewertung-export.js`) stellt der Scoring-Job die Watchlist des Checkouts wieder her, damit der spätere Commit der Board-Historie sie nicht mitträgt.

## Wie gemessen wurde

- Eingaben des Laufs 47534897135: Artefakte `snapshots` und `merge-handoff`, Small-Cap-Speicher aus dem Small-Cap-Lauf 47535667064 (15:20 UTC, vor dem Scoring um 16:42 UTC), Kursspeicher aus `a3e814c`, Code aus `4769c4a`.
- Nachgerechnet wurden die Schritte OpInc-Quelle, FCF-TTM-Anwendung, `run-screener.js`, `value-open-items.js`, `write-findash-export.js`, `write-excluded-list.js`, `write-rule40-export.js` und `write-filter-universe.js`. Die beiden FCF-TTM-Auffrischungen (Netzabrufe) liefen nicht, auf beiden Seiten gleich.
- Vorher = Watchlist aus `4769c4a`, Nachher = Watchlist aus `a3e814c`; alles andere ist gleich.
- Kontrolle 1: Vorher zweimal gerechnet ergibt dieselben Scores und Ränge (nur das Feld `provenance` unterscheidet sich).
- Kontrolle 2: Vorher gegen den veröffentlichten Export desselben Laufs (gh-pages `f33e243`): Board Industrie und Übersicht identisch in allen Scores, die Vollboards Materialien und Industrie weichen in je 3 Scores ab, Rule of 40 in 2 (die ausgelassene FCF-TTM-Auffrischung).

## Ergebnis

### Neue Zeilen (Nachher)

| Firma | Board | Spur | Rang | Score |
|---|---|---|---|---|
| KSHINTL.NS | Industrie (Vollboard und Top-Board) | profitabel | 67 | 81,8 |
| 300293.SZ | Industrie (Vollboard) | nicht profitabel | 127 | 32,6 |
| MMF.DE | Industrie (Vollboard) | profitabel | 250 | 68,7 |
| 8057.T | Industrie (Vollboard) | profitabel | 883 | 50,8 |
| CPAC | Materialien (Vollboard) | profitabel | 144 | 68,0 |
| JYOTHYLAB.NS | Basiskonsum (Vollboard 229, Qualität 96) | profitabel | 229 | 52,6 |
| FDR.V | Survival | | 34 | |

Die übrigen 28 der 35 Firmen landen dort, wo ihre Daten sie hinführen: 24 sind Zweitnotierungen bekannter Emittenten (`dup-issuer`, meist .DE), IFS, SUPA.JK und DNBO.ST sind Banken (`balance-sheet-bank`), BMBOY ist eine Nicht-US-Notierung (`non-us`). Im Filter-Universum sinkt die Zahl der Zeilen mit `outside-watchlist` von 35 auf 0.

Im Ausschlussbericht kommen 14 Zeilen dazu und 5 fallen weg. Die 5 sind keine Streichungen: Der Bericht zeigt je Emittent eine Zeile, und das neue Bein wurde zur ersten Zeile der Gruppe (zum Beispiel MKT.DE statt 1MKSI.MI für MKS Inc., BMBOY statt GRBMF für Grupo Bimbo).

### Rangverschiebungen anderer Zeilen

- HyperGrowth, erste 50 Plätze je Board (13 Branchenboards und Übersicht): Industrie 301358.SZ (49) und 300207.SZ (50) rein, APARINDS.NS (50) und BETA (50) raus; insgesamt 22 Rangwechsel unter den ersten 50, davon 11 in Industrie, 5 in Basiskonsum, 4 in Materialien und 2 in der Übersicht.
- Top-Boards (Rang bis 100 je Spur): Industrie KSHINTL.NS rein, PAC (100) raus; Qualität Basiskonsum JYOTHYLAB.NS rein, SFM (100) raus; Qualität Materialien BRG.OL rein, 603979.SS (100) raus.
- Vollboards: Industrie 1.785 von 2.012 Zeilen verschieben sich (höchstens 6 Plätze), Materialien 751 von 981 (höchstens 4), Basiskonsum 313 von 553 (höchstens 5), Gesundheit 11, Software 6, Tech-Hardware 4, zyklischer Konsum 3; die übrigen Vollboards gar nicht.
- Rule of 40: keine Zeile dazu oder weg, 29 Scores ändern sich um 0,1 bis 0,2.
- Small-Cap-Boards: unverändert.

### Scores anderer Firmen

Nicht alle bleiben gleich: In den 52 Export-Dateien mit Scores ändern sich 1.201 von 13.358 verglichenen Zeilen, höchstens um 0,3 Punkte.

- 1.173 dieser Zeilen haben eine andere Kohortengröße (`cohortN`): Die neuen Firmen sind in ihre Vergleichsgruppe eingegangen, und die Achsen werden innerhalb dieser Gruppe als Perzentil gerechnet (vor allem Industrie, Materialien und Basiskonsum). Beispiel TDPOWERSYS.NS 94,2 auf 94,1, nur Kohortengröße und drei Achsen-Perzentile anders.
- 26 Zeilen ändern sich über Werte, die aus dem ganzen Universum gelernt werden: die Schwelle des Faktors `cycle` (Beispiele 3105.TWO 0,856 auf 0,855, IVZ 0,518 auf 0,517) und die Kappungsgrenzen beim Wachstum (9917.HK, CYTK).
- Bei 2 Zeilen ist kein geändertes Eingangsfeld sichtbar.
- Ohne Score-Wirkung wechseln 14 Firmen (17 Zeilen) ihr Größenband, weil die Bandgrenzen aus den Quintilen des Universums gelernt werden, zum Beispiel MUSA large auf mega, 1797.HK mid auf large, BLKB small auf mid; die Bandgrenzen in der Übersicht ändern sich mit.

Das ist dasselbe, was heute einen Lauf später ohnehin geschieht; neu ist nur der Tag.

## Grenzen

- Ausgetragene Firmen fallen jetzt ebenfalls am selben Tag weg. Am 05.12.2026 hatte keine der 46 einen Snapshot, die Wirkung war 0; an Tagen, an denen das Aufräumen Firmen mit Snapshot austrägt, verschwinden sie einen Lauf früher von den Boards.
- Läuft ein Lauf ohne Veröffentlichung (Zweig oder Ventil), bewertet er mit der Watchlist seines merge-Jobs, auch wenn sie nicht gepusht wurde; das passt zu seinen Snapshots.
