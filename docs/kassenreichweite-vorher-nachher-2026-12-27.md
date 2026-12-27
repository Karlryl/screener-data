> **Auf einen Blick: Die Kassenreichweite und die Warnlampe zählen künftig auch kurzfristige Geldanlagen. Kein Score und kein Rang außerhalb der Liste SURVIVAL ändert sich.**
>
> Enliven reicht mit den kurzfristigen Anlagen 26,3 statt 5,6 Quartale, Joby 10,0 statt 1,7 und Ionis 32,9 statt 4,6.
> Bis eine Firma beim nächsten vollständigen Abruf den neuen Wert bekommt, bleibt ihre gezeigte Reichweite die alte Zahl aus der reinen Kasse, und die Zeile ist so gekennzeichnet.
> Die Lampe leuchtet bis dahin nur noch, wo die gespeicherten Zahlen eine kurze Reichweite beweisen. Entwurf zur blinden Prüfung, noch keine Freigabe.

## Was falsch war

Yahoo liefert neben der reinen Kasse eine eigene Zeile für Kasse samt kurzfristiger Geldanlagen. Der Screener hat nur die reine Kasse gelesen. Viele Biotechnologiefirmen halten den größten Teil ihres Geldes in kurzfristigen Anleihen und sahen deshalb fast mittellos aus.

| Firma | Kasse | Kasse und kurzfristige Anlagen | Abfluss im Jahr | Reichweite alt | Reichweite neu |
|---|---:|---:|---:|---:|---:|
| Enliven (ELVN) | 98,9 Mio. | 462,6 Mio. | 70,5 Mio. | 5,6 Quartale | 26,3 Quartale |
| Joby (JOBY) | 240,8 Mio. | 1.407,9 Mio. | 563,8 Mio. | 1,7 Quartale | 10,0 Quartale |
| Ionis (IONS) | 372,3 Mio. | 2.677,4 Mio. | 325,7 Mio. | 4,6 Quartale | 32,9 Quartale |

Alle Beträge in US-Dollar zum 31.12.2025, am 27.12.2026 bei Yahoo abgerufen.

## Die Regel

* Die neue Zahl `liquidFunds` ist die Zeile des Anbieters, nichts wird selbst addiert. Sie gilt nur, wenn sie mindestens so groß ist wie die reine Kasse derselben Zeile.
* Fehlt sie, ist die reine Kasse die Untergrenze. Die Obergrenze ist das Umlaufvermögen ohne Forderungen. Liegt schon die Untergrenze bei 8 Quartalen oder mehr, ist die Lampe aus. Liegt auch die Obergrenze unter 8 Quartalen, ist sie an. Dazwischen gibt es kein Urteil. Die Obergrenze wird nie gezeigt oder gespeichert.
* Enden Bilanz und Geldfluss an verschiedenen Tagen (mehr als 7 Tage Abstand), müssen die neueste Bilanz und die Bilanz aus dem Jahr des Geldflusses dasselbe Urteil ergeben, sonst gibt es keines. Beispiel 4023.T mit 8,3 und 6,0 Quartalen.

## Vorher und nachher am selben Datentag

Grundlage sind die 16.101 gespeicherten Firmendateien des Datenlaufs vom 26.12.2026. Beide Stände liefen mit derselben Uhr über dieselben Eingaben, einmal `origin/main` f7a08d9a18 und einmal dieser Zweig. Verglichen wurden alle Zeilen und alle Felder von 128 Ausgabedateien. Der alte Stand trifft alle 175 veröffentlichten Zeilen der Liste SURVIVAL vom 26.12. bei Reichweite und Lampen genau.

| Feld | Geänderte Zeilen | Gewollt |
|---|---:|---|
| `lamps`, nur `shortRunway`, in den vollständigen Branchenlisten | 774 von 1.102 Zeilen mit Lampe | ja, kein Urteil bis zum nächsten vollständigen Abruf |
| `lamps`, nur `shortRunway`, in SURVIVAL | 42 von 68 Zeilen mit Lampe | ja |
| `lamps`, nur `shortRunway`, bei den kleinen Firmen | 22 Zeilen | ja |
| `runwayBasis` in SURVIVAL (neu) | 177 | ja |
| `runwayQuartersCashOnly` in SURVIVAL (neu, bis 24.01.2027) | 177, jeweils gleich der alten Zahl | ja |
| `runwayQuarters`, `rank`, `score` und jedes andere Feld auf allen Listen | 0 | ja |

Keine Zeile ist dazugekommen oder verschwunden, und keine Lampe wurde neu eingeschaltet. Die gekürzten Listen und die Übersichten zeigen dieselben Zeilen noch einmal und sind hier nicht doppelt gezählt.

Die Dateien der kleinen Firmen stammen vom 19.12.2026. Ihre Kursdaten wurden für den Vergleich in beiden Ständen gleich auf den 26.12. gesetzt, sonst hätte die Kursprüfung ihre Listen geleert.

## Simulation mit dem neuen Wert, nicht veröffentlicht

Die gespeicherten Firmendateien tragen den neuen Wert noch nicht. Für 251 Firmen wurde er deshalb zum Test aus dem Abruf vom 27.12.2026 ergänzt, darunter die Firmen in SURVIVAL mit Geldabfluss.

* In SURVIVAL steigt die Reichweite bei 70 Zeilen und sinkt bei keiner. 107 Zeilen haben einen anderen Rang, Enliven steht auf 59 statt 96.
* Von 68 Lampen in SURVIVAL bleiben 37 an, 31 gehen aus.
* Außerhalb von SURVIVAL ändert sich weiterhin nur die Lampe. Zwei Einträge der Plausibilitätsliste nennen einen neuen Rang, das sind Kopien der Ränge aus SURVIVAL.
* Bei 16 von 265 geprüften Firmen liefert Yahoo die Zeile nicht, meist Banken und Beteiligungsgesellschaften. Dort bleibt es bei der reinen Kasse und meist bei keinem Urteil.

## Grenzen

* Bis zu etwa 30 Tage lang stehen in SURVIVAL Zeilen mit und ohne kurzfristige Anlagen nebeneinander. `runwayBasis` sagt je Zeile, welche Rechnung gilt.
* Eine Lampe ohne Urteil sieht auf der Karte aus wie eine ausgeschaltete Lampe.
* `board-history` schreibt die Reichweite ohne Kennzeichen weiter, dort gibt es ab dem Tag der Umstellung einen Sprung in der Reihe.
