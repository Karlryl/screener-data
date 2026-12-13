# Handtabelle greift nicht mehr: Andersen Group, Vorher/Nachher am Datentag 05.12.2026

> **Auf einen Blick**
>
> **Andersen Group (ANDG) stand im Zyklischen Konsum auf Rang 47 mit einem Börsenwert von 1.058 Mio. USD, gezählt nur mit den Class-A-Aktien; mit beiden Aktienklassen sind es rund 6.118 Mio. USD. Nach der Erneuerung der Zeile ändern sich im Nachrechnen vom 05.12.2026 nur die Zeilen von ANDG und JBS sowie die Größenklasse dreier anderer Firmen; kein Score und kein Rang ändert sich.**
>
> - **Ursache:** Die Aktienzahl-Handtabelle korrigiert nur, solange die Anbieterzahl höchstens 3 % neben der eingetragenen falschen Zahl liegt. Die Class-A-Zahl bei Yahoo stieg durch Umtausch von 18.540.410 auf 19.729.661 Aktien (6,4 %), und die Korrektur fiel ohne sichtbare Meldung weg.
> - **Fehlerklasse:** Der Tageslauf nennt jetzt jede Zeile der Börsenwert-Handtabellen, deren Anbieterwert aus dem Band gelaufen ist, als Warnung mit Firma, Feld, Zeilenwert, Anbieterwert, Abweichung und Board. Am 05.12.2026 sind das 2 von 20 Zeilen (ANDG und Hesai), 6 sind mangels Snapshot nicht messbar.
> - **Nicht umgesetzt (Vorschlag):** Eine nicht mehr greifende Zeile leer statt mit dem Anbieterwert zu zeigen, würde heute auch Hesai (Rang 99) leeren, dessen Anbieterwert inzwischen stimmt.

## Was beobachtet wurde (nachgestellt)

- Veröffentlichter Export vom 05.12.2026 (`generated_at` 2026-12-05T16:56:18Z), Board Zyklischer Konsum, Spur unprofitabel: ANDG Rang 47, `marketCap` 1.058.101.696 USD; im Filter-Feed P/S 1,1 und EV/Umsatz 2,2.
- Snapshot von ANDG aus dem Artefakt `snapshots` des Tageslaufs 47534897135 (05.12.2026): Börsenwert 1.058.101.696 USD bei 53,63 USD, also 19.729.660,6 Aktien; `meta.sharesOutstanding` = `impliedSharesOutstanding` = 19.729.661; `meta._shareCountHandTableStale` = „vendor implies 19729661 shares, neither the issuer count 112887382 nor a known wrong count“.
- Das Pull-Protokoll desselben Laufs enthält die Warnung „ANDG: share-count hand table row STALE, Yahoo market cap kept“ zweimal, aber nur im Protokoll der Abruf-Shards; im Bericht des Tageslaufs stand sie nirgends.
- Quelle der Aktienzahl, 10-Q für das Quartal bis 30.09.2026 (eingereicht am 12.11.2026, Stand der Aktienzahl 05.11.2026), Deckblatt: https://www.sec.gov/Archives/edgar/data/2065708/000206570826000009/andg-20260930.htm, wörtlich „As of November 5, 2026, there were 19,729,661 shares of the registrant’s Class A common stock“; dazu 94.346.043 Class-B-Aktien, zusammen 114.075.704.

## Ursache im Code

`lib/ads-hand-table.js`, `applyShareCountTable`: Die Anbieterzahl (Börsenwert durch Kurs) muss höchstens 3 % (`TOL`) neben `shares`, einem `alsoRightShares` oder einem `wrongShares` liegen. Liegt sie neben allen, ist die Zeile `stale`: Der Anbieterwert bleibt stehen, nur `meta._shareCountHandTableStale` und eine Warnung im Abrufprotokoll entstehen (`pull-yahoo.js`, `_applyAdsHandTable`). ANDG ist keine Zeile mit `withholdUnverified`, also greift auch `lib/market-cap-guard.js` nicht; die Fristenmeldung von Tag 1521 las nur `reviewBy` und das Filter-Universum, nie den Anbieterwert. Bei ADS-Zeilen (`applyAdsHandTable`) gilt dasselbe.

## Was geändert ist

1. **Drei Zeilen der Aktienzahl-Handtabelle** (`configs/share-count-hand-table.json`), Quellen am 05.12.2026 abgerufen, je mit `renewal`-Vermerk:

| Firma | alte Zahl | neue Zahl | Quelle (Deckblatt 10-Q, Quartal bis 30.09.2026) | neue Frist |
|---|---:|---:|---|---|
| Andersen Group (ANDG) | 112.887.382 | 114.075.704 (Stand 05.11.2026); dazu bekannte falsche Anbieterzahl 19.729.661 | [andg-20260930.htm](https://www.sec.gov/Archives/edgar/data/2065708/000206570826000009/andg-20260930.htm): „19,729,661 shares of the registrant’s Class A common stock“ | 31.03.2027 (10-K, kein beschleunigter Melder: 90 Tage) |
| American Bitcoin (ABTC) | 72.819.713 | 72.822.306 (Stand 02.11.2026) | [abtc-20260930.htm](https://www.sec.gov/Archives/edgar/data/1755953/000119312526447413/abtc-20260930.htm): „26,810,553 shares of Class A common stock, 46,011,753 shares of Class B“ | 31.03.2027 (10-K, kein beschleunigter Melder: 90 Tage) |
| JBS (JBS) | 1.070.929.187 | 1.071.859.412 (Stand 30.09.2026) | [jbsay-20260930.htm](https://www.sec.gov/Archives/edgar/data/1791942/000179194226000011/jbsay-20260930.htm): „777,017,145 Class A common shares“ | 01.03.2027 (10-K, großer beschleunigter Melder: 60 Tage) |

Die Melderklasse steht jeweils auf dem Deckblatt. Die Frist von ABTC und JBS war seit 16.11.2026 überschritten; beide Zeilen wirkten trotzdem weiter (Zeilen ohne `withholdUnverified` gelten nach der Frist weiter, der Abruf warnt nur).

2. **Drift-Meldung im Tageslauf** (`lib/handtabellen-fristen.js`, neue Funktion `drift`, aufgerufen von `scripts/handtabellen-fristen-melden.js` im Schritt „Report hand-table deadlines and drift“ des Scoring-Jobs): Für jede Zeile der Aktienzahl- und der ADS-Handtabelle wird der heutige Snapshot gelesen, ein gespeicherter Korrektur- oder Haltewert auf den Anbieterwert zurückgesetzt und die echte Funktion (`applyShareCountTable` bzw. `applyAdsHandTable`) erneut angewendet. Jede Zeile, die dabei `stale` wird, steht als GitHub-Warnung im Lauf und in der Zusammenfassung, mit Firma, Feld, nächster Zeilenzahl, Anbieterzahl, Abweichung in Prozent, gezeigtem Wert und betroffenem Board mit Rang. Zeilen ohne Snapshot oder ohne Kurs werden als „nicht messbar“ genannt, ein fehlender Snapshot-Ordner als „nicht prüfbar; das ist keine Entwarnung“. Die Meldung schreibt nichts und hält den Lauf nicht an.

## Drift heute (Snapshots vom 05.12.2026)

20 Zeilen der Börsenwert-Handtabellen (18 Aktienzahl, 2 ADS); die 122 Haltezeilen (`_holds`) sind ohnehin leer und haben keine Bedingung, die wegdriften kann.

| Zeile | Tabelle | Zeilenzahl | Anbieter heute | Abweichung | gezeigt | Board |
|---|---|---:|---:|---:|---|---|
| ANDG | Aktienzahl | 18.540.410 (falsche Zahl) | 19.729.661 | 6,4 % | 1.058 Mio. USD, falsch | Zyklischer Konsum Rang 47 |
| HSAI | ADS | 1.257.137.688 Stammaktien | 157.206.846 | −87,5 % | 2.041 Mio. USD, richtig (Yahoo rechnet inzwischen mit der ADS-Zahl) | Zyklischer Konsum Rang 99 |

- Nicht messbar (kein Snapshot): ABTC (Börsenwert 0,34 Mrd. USD unter der Grenze von 0,8 Mrd.), QH, 3018.TW, FAST.AS, JOJO.BO, SOFF.OL.
- Die übrigen 12 Zeilen passen (bestätigt oder korrigiert).
- Nach dieser Änderung bleibt am 05.12.2026 nur HSAI übrig. Die Zeile ist überholt, ihr Wert stimmt; sie bleibt in diesem PR unangetastet und steht ab jetzt täglich als Warnung im Lauf (Vorschlag: Zeile nach Prüfung entfernen).

Andere Handtabellen, gezählt im Protokoll desselben Laufs: Die Finanz-Handtabelle meldet 124 nicht mehr passende Zellen, die alle schon leer mit Grund gezeigt werden; die Währungs-Handtabelle der Abschlüsse hält ihre nicht mehr passenden Zeilen ebenfalls zurück (bei EMBJ meldet Yahoo inzwischen USD, dort wird nichts zurückgehalten). Offen bleibt ein Fall der Q4-Handtabelle (ChipMOS, IMOS, Halbleiter Rang 151, Bruttogewinn Q4 2025: „vendor fingerprint changed“, der Anbieterwert wird gezeigt). Ob dieser Wert falsch ist, ist nicht an der Quelle geprüft; er ist deshalb hier nur als Kandidat genannt und nicht geändert.

## Fail-closed: als Vorschlag, nicht umgesetzt

Gewünscht war, dass eine nicht mehr greifende Zeile den bekannten falschen Anbieterwert nicht mehr zeigt, sondern leer mit Grund. Am 05.12.2026 hätte das zwei Zeilen geleert: ANDG (richtig, aber durch die erneuerte Zeile ohnehin behoben) und Hesai, dessen Anbieterwert inzwischen stimmt und das damit von Rang 99 verschwände. Eine Drift heißt also nicht immer „falsch“; oft hat der Anbieter seinen Fehler behoben. Weil die Regel eine weitere, richtige Zeile verändert hätte, ist sie nicht eingebaut. Vorschlag: leer zeigen nur, wenn die Anbieterzahl näher an einer bekannten falschen Zahl liegt als an der Zahl des Emittenten (bei ANDG 19,7 gegen 114 Mio., bei Hesai 157 Mio. gegen 1.257 Mio.: nur ANDG würde geleert); das braucht eine eigene Prüfung durch die andere KI.

## Vorher/Nachher

**Rechenweg:** `node --max-old-space-size=8192 scripts/handtabelle-drift-replay.js arm before|after <Snapshots> <alte Tabelle> <neue Tabelle> <Ausgabe>` und danach `… compare <Ausgabe>`. Beide Arme laufen auf denselben 16.130 Snapshots (Artefakt `snapshots` des Laufs 47534897135), mit derselben Uhr (2026-12-05T16:56:18Z, Erzeugung des veröffentlichten Exports) und derselben Firmenliste. Für jede Firma, deren Zeile sich zwischen alter und neuer Tabelle unterscheidet (ABTC, ANDG, JBS), wird der gespeicherte Anbieterwert wiederhergestellt und die echte Korrektur mit der Tabelle des jeweiligen Arms angewendet, so wie es der nächste Abruf tut; alle anderen Snapshot-Dateien sind in beiden Armen byte-gleich (geprüft über eine Prüfsumme). Gerechnet werden HyperGrowth und Quality mit den produktiven Funktionen bis zur Board-Zeile (alle Ränge der vollen Boards) und der Filter-Feed. Der Vorher-Arm gibt die gespeicherten Werte genau wieder (ANDG 1.058.101.696, JBS 14.114.846.684,66 USD).

| Messgröße | Wert |
|---|---:|
| Board-Zeilen (HyperGrowth und Quality, alle Ränge) | 16.128 vorher, 16.128 nachher |
| davon geändert | 6 |
| geänderte Scores | 0 |
| geänderte Ränge | 0 |
| Filter-Zeilen | 16.130 vorher, 16.130 nachher, 2 geändert |

Geänderte Zeilen im Einzelnen:

| Zeile | Feld | vorher | nachher |
|---|---|---:|---:|
| ANDG, Zyklischer Konsum, unprofitabel, Rang 47 | Börsenwert | 1.058.101.696 USD | 6.117.880.006 USD |
| | Größenklasse (`mcapBand`) | micro | large |
| | feste Größenklasse (`mcapKlasse`) | small | mid |
| ANDG, Filter-Feed | Börsenwert, P/S, EV/Umsatz | 1.058.101.696 USD; 1,1; 2,2 | 6.117.880.006 USD; leer; leer |
| JBS, Basiskonsum (HyperGrowth und Quality) und Filter-Feed | Börsenwert | 14.114.846.685 USD | 14.127.107.050 USD (+0,09 %) |
| 1797.HK, Zyklischer Konsum, Rang 325 | Größenklasse | large | mid |
| YATHARTH.NS, Gesundheit, Rang 43 | Größenklasse | small | micro |
| BLKB, Software und Kommunikation, Rang 408 | Größenklasse | mid | small |

ABTC hat am 05.12.2026 keinen Snapshot (unter der Größengrenze), also keine Board-Zeile; die erneuerte Zahl wirkt erst, wenn die Firma zurückkommt.

Warum sich die Größenklasse dreier anderer Firmen ändert: `mcapBand` wird aus den Fünfteln (Quintilen) aller Börsenwerte des Tages gelernt (`src/scoring/score.js`, `mcapBandOf`). ANDG wandert vom untersten ins vierte Fünftel, dadurch verschieben sich die drei Grenzen darunter um eine Firma, und drei Firmen direkt an einer Grenze rutschen eine Klasse weiter. Score und Rang ändern sich dadurch nicht. Von der ganzen Kalibrierung beider Familien unterscheidet sich nur dieser eine Wert (`hg.mcapBounds`): Die unteren drei Grenzen steigen um 0,04 bis 0,09 % (1.187,7 auf 1.188,7 Mio., 1.894,4 auf 1.895,9 Mio., 3.581,4 auf 3.582,6 Mio. USD), die oberste bleibt bei 9.159,3 Mio. USD; die Quality-Grenzen sind gleich. Der zweite, unabhängige Durchlauf beider Arme ergab dieselben 6 und 2 geänderten Zeilen.

Warum P/S und EV/Umsatz bei ANDG leer werden: Eine Korrektur über die Handtabelle leert die von Yahoo aus dem falschen Börsenwert gerechneten Kennzahlen (`DERIVED_FIELDS`), statt sie falsch stehen zu lassen. Richtig wäre ein P/S von etwa dem 5,8-fachen des alten Werts; ihn aus dem korrigierten Börsenwert neu zu rechnen, ist nicht Teil dieser Änderung.

Abweichung zum veröffentlichten Export: Im Nachrechnen steht JBS im HyperGrowth-Basiskonsum auf Rang 338, veröffentlicht auf 337, weil der Scoring-Job vor dem Export noch eigene Überlagerungen anwendet (OpInc-Quelle, FCF-TTM), die im Artefakt `snapshots` fehlen. Beide Arme sind davon gleich betroffen; ANDG steht in beiden Armen und im Export auf Rang 47.

## Wirkdatum

Die Zeilen wirken mit dem ersten Tageslauf nach dem Zusammenführen, und zwar erst, wenn der Abruf ANDG und JBS neu lädt (Vollabruf oder Kursabruf); die Drift-Meldung wirkt im selben Lauf. Erwartungen für den Datentag ab 08.12.2026 stehen in `data-health/erwartungen/`.

## Grenzen

- Übersicht, Rule-of-40-Brett, Druckenmiller- und Small-Cap-Export sind nicht nachgerechnet; sie lesen denselben Börsenwert aus demselben Snapshot (Sicherheit etwa 85 %, dass sich dort nur ANDG und JBS ändern).
- Die Drift-Meldung sieht nur Firmen, die heute einen Snapshot haben. Eine Zeile, deren Firma unter die Größengrenze fällt, ist „nicht messbar“ und bleibt es, bis sie zurückkommt.
- Die Class-A-Zahl von ANDG wächst mit jedem Umtausch weiter. Die neue Zeile erkennt 19.729.661 ± 3 %; wandert Yahoo weiter, meldet der Tageslauf die Zeile jetzt am ersten Tag.
