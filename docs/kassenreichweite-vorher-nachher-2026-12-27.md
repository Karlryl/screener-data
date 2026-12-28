> **Auf einen Blick: Kassenreichweite und Warnlampe zählen künftig auch kurzfristige Geldanlagen, und bis dieser Wert gespeichert ist, stehen sie nur noch dort, wo die gespeicherte Bilanz sie beweist. In SURVIVAL werden deshalb zunächst 89 von 108 Reichweiten leer.**
>
> * Mit den kurzfristigen Anlagen reicht Enliven 26,3 statt 5,6 Quartale, Joby 10,0 statt 1,7 und Ionis 32,9 statt 4,6. Diese Zahlen erscheinen erst, wenn die Firma das nächste Mal vollständig abgerufen wurde, das dauert bis zu etwa 30 Tage. Bis dahin ist das Feld leer und als „nicht belegt“ gekennzeichnet.
> * In den vollständigen Branchenlisten geht die Lampe für kurze Reichweite bei 775 von 1.104 Zeilen aus. Jede dieser Zeilen trägt den Vermerk, dass die Lampe nicht beurteilbar ist.
> * In SURVIVAL ändern 134 von 175 Zeilen ihren Platz. Kein Score und kein Rang außerhalb von SURVIVAL ändert sich.
>
> Stand 28.12.2026, Entwurf zur blinden Prüfung, noch keine Freigabe. Die erste Fassung dieses Dokuments vom 27.12. beschrieb noch, dass die alte Zahl stehen bleibt. Das gilt nicht mehr.

## Was falsch war

Yahoo liefert neben der reinen Kasse eine eigene Zeile für Kasse samt kurzfristiger Geldanlagen. Der Screener hat nur die reine Kasse gelesen. Viele Biotechnologiefirmen halten den größten Teil ihres Geldes in kurzfristigen Anleihen und sahen deshalb fast mittellos aus.

| Firma | Kasse | Kasse und kurzfristige Anlagen | Abfluss im Jahr | Reichweite alt | Reichweite mit dem neuen Wert |
|---|---:|---:|---:|---:|---:|
| Enliven (ELVN) | 98,9 Mio. | 462,6 Mio. | 70,5 Mio. | 5,6 Quartale | 26,3 Quartale |
| Joby (JOBY) | 240,8 Mio. | 1.407,9 Mio. | 563,8 Mio. | 1,7 Quartale | 10,0 Quartale |
| Ionis (IONS) | 372,3 Mio. | 2.677,4 Mio. | 325,7 Mio. | 4,6 Quartale | 32,9 Quartale |

Alle Beträge in US-Dollar zum 31.12.2025, am 27.12.2026 bei Yahoo abgerufen.

## Die Regel

* **Neuer Wert:** `liquidFunds` ist die Zeile des Anbieters, nichts wird selbst addiert. Der vollständige Abruf speichert sie so, wie sie kommt. Passt sie zur übrigen Bilanz, rechnen Reichweite und Lampe damit.
* **Reichweite ohne den neuen Wert:** Die reine Kasse ist die Untergrenze, das Umlaufvermögen ohne Forderungen die Obergrenze. Die Zahl steht nur, wenn beide dasselbe gerundete Quartal ergeben. Sonst ist das Feld leer, und `runwayBasis` steht auf `unproven` (nicht belegt). Die Obergrenze wird nie gezeigt oder gespeichert.
* **Lampe ohne den neuen Wert:** Liegt schon die Untergrenze bei 8 Quartalen oder mehr, ist die Lampe aus. Liegt auch die Obergrenze unter 8 Quartalen, ist sie an. Dazwischen gibt es kein Urteil, die Lampe ist aus, und die Zeile nennt sie in `lampsUnjudged`. Eine leere Reichweite kann deshalb neben einer bewiesenen Lampe stehen.
* **Widersprüchliche Bilanz:** Passen die Teile einer Bilanz nicht zusammen, beweist sie nichts. Das gilt für negative Beträge, für eine Zeile des Anbieters unter der Kasse, für Kasse und Forderungen über dem Umlaufvermögen und für eine fehlende Währung. Dasselbe gilt, wenn der Anbieter eine Angabe liefert, die nicht verwendbar ist, etwa einen Betrag, der keine Zahl ist, oder ein unlesbares Datum. Der Abruf merkt sich das, und ein älteres Jahr springt dafür nicht ein. Die Reichweite ist dann leer und die Lampe nicht beurteilbar. Am 26.12.2026 traf das eine von 4.015 gespeicherten Firmendateien mit Geldabfluss und Kasse (SOMA/21.MX), sie steht auf keinem Board.
* **Grenzfälle:** Quartale werden vor jedem Vergleich auf 14 gültige Stellen gerundet, und Beträge dürfen um 1 zu 100 Billionen abweichen. Damit hängt keine Entscheidung vom Umrechnungskurs ab. Genau 8 Quartale gelten nicht als kurz.
* **Verschiedene Stichtage:** Enden Bilanz und Geldfluss mehr als 7 Tage auseinander, müssen die neueste Bilanz und die Bilanz aus dem Jahr des Geldflusses dasselbe Urteil über die Lampe ergeben, sonst gibt es keines, und die Zeile trägt den Vermerk. Beispiel 4023.T mit 8,3 und 6,0 Quartalen.
* **Unverändert:** Ohne Geldabfluss steht 9999 für unbegrenzt. Fehlt eine Angabe wie die Kasse, bleibt das Feld leer ohne den Vermerk „nicht belegt“. SURVIVAL ordnet zuerst 9999, dann die Zahlen absteigend, dann die leeren Zeilen nach Kürzel.

## Vorher und nachher am selben Datentag

Grundlage sind die gespeicherten Firmendateien und die veröffentlichten Listen vom 26.12.2026. Der alte Stand trifft alle 175 veröffentlichten Zeilen von SURVIVAL und jede veröffentlichte Lampe genau. Der neue Stand wurde mit denselben Eingaben nachgerechnet.

| SURVIVAL, 175 Zeilen | Vorher | Nachher |
|---|---:|---:|
| ohne Geldabfluss (9999) | 40 | 40 |
| Reichweite als Zahl | 108 | 19 |
| leer, nicht belegt (`unproven`) | 0 | 89 |
| leer, weil eine Angabe fehlt | 27 | 27 |
| Lampe an | 66 | 25 |

* Von den 89 geleerten Zahlen waren 63 nach der Stichprobe beim Anbieter im gerundeten Quartal falsch, 26 waren richtig, aber aus den gespeicherten Angaben nicht zu beweisen.
* 134 Zeilen haben einen anderen Platz, 9 Firmen verlassen die ersten 50. Die Mitglieder der Liste sind dieselben.

| Liste | Lampe vorher an | geht aus, mit Vermerk |
|---|---:|---:|
| vollständige Branchenlisten | 1.104 | 775 |
| Branchenlisten mit ihren Listen kleiner Firmen | 600 | 407 |
| Übersicht | 80 | 53 |
| Quality | 114 | 69 |
| Rule of 40 | 66 | 47 |
| kleine Firmen | 90 | 44 |
| SURVIVAL | 66 | 41 |

Das sind Listenzeilen, dieselbe Firma kann mehrfach vorkommen. Keine Lampe geht ohne Vermerk aus, und keine wurde neu eingeschaltet. Score, Zuordnung und jede andere Lampe sind bei allen 16.095 nachgerechneten Firmen gleich, und außerhalb von SURVIVAL bewegt sich kein Rang.

Ein vollständiger Neubau aller Listen vom selben Datentag, zusammen mit den übrigen Korrekturen vom 28.12., führt 177 statt der veröffentlichten 175 Zeilen in SURVIVAL. Dort werden 91 Reichweiten leer und 135 Zeilen wechseln den Platz. Dieser Vergleich lief getrennt von den Tabellen oben und mit einem Zwischenstand der Korrekturen.

## Wenn der neue Wert gespeichert ist

Für diese Rechnung wurde der Wert aus der Stichprobe vom 27.12.2026 in die gespeicherten Firmendateien eingesetzt. Sie ist nicht veröffentlicht.

* Alle 108 Reichweiten in SURVIVAL stehen wieder als Zahl da, keine ist mehr „nicht belegt“. Gegenüber heute haben 105 Zeilen einen anderen Platz.
* Von 66 Lampen in SURVIVAL bleiben 36 an. 30 gehen ohne Vermerk aus, weil das Geld nachweislich mindestens 8 Quartale reicht.
* Bei 15 von 292 geprüften Firmen liefert Yahoo die Zeile nicht, meist Banken und Beteiligungsgesellschaften. Von den 89 Firmen ist keine darunter.

## Grenzen

* Bis zu etwa 30 Tage lang stehen in SURVIVAL gefüllte und leere Zeilen nebeneinander, denn der neue Wert kommt erst mit dem normalen vollständigen Abruf jeder Firma. Zusätzliche Abrufe für die 89 Firmen gehören nicht zu dieser Änderung.
* `runwayQuartersCashOnly` führt die alte Rechnung aus der reinen Kasse bis zum Datentag 24.01.2027 als Vergleich im Export mit. Sie ist nicht die gezeigte Reichweite und bestimmt keinen Platz.
* Der neue Wert bringt nicht jeder Firma ein Urteil. Bei 4023.T widersprechen sich nach der Stichprobe die Bilanzen zweier Jahre, dort bleibt die Lampe offen und trägt den Vermerk.
* `board-history` schreibt Reichweite und Lampen ohne Kennzeichen weiter, dort gibt es ab dem Tag der Umstellung einen Sprung in der Reihe.
