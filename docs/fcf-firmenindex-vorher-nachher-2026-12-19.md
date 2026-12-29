# Free-Cash-Flow-Marge: Formularindex gegen Firmenindex, Vorher/Nachher am Datentag 19.12.2026

> **Auf einen Blick**
> Solange der SEC-Formularindex antwortet, liefern alter und neuer Abrufweg am 19.12.2026 dieselben Margen für alle 3.162 US-Zeilen (0 Änderungen). Der Firmenindex wirkt erst, wenn das Lesen des Formularindex wieder ausfällt.
> - Mit dem Fehler, den der Tageslauf vom 07.12. bis 12.12.2026 sah (Antwort 403 auf form.*.idx), fehlen dem alten Weg 25 neuere Quartale bei 23 Firmen, 4 davon auf dem Rule-40-Board (MU, SNPS, IOT, NVDA). Der neue Weg liest sie über den Firmenindex.
> - Live zeigt der Stand vom 19.12. die neuen Quartale schon, weil der Formularindex seit dem 15.12. wieder antwortet. Deshalb kann keine Erwartung am Export den PR von der Basis unterscheiden; das leisten Test G12 und dieser Vergleich.

## Was gemessen wurde

Ein Datentag (RUN_DATE_UTC 2026-12-19), alles andere eingefroren:
- Ausgangsspeicher `external-data/fcf-ttm-sec.json` von main 575d0ee (Stand 12.12.2026, lastIndexDate 2026-12-04, Nachholtage 26.11. und 07. bis 11.12.). Er enthält die neuen Quartale noch nicht (IOT bis 2026-08-01, NVDA bis 2026-07-26). Der Speicher der Basis 3ad6340 kommt nicht in Frage, er hält sie schon (Codex P2).
- Anbieterspeicher `external-data/fcf-ttm-vendor.json` von 575d0ee, Ticker-CIK-Liste der Basis.
- Snapshots des Laufs 50462063286 vom 19.12.2026 (16.150 Dateien, darin 3.162 US-Zeilen mit CIK; die Small-Cap-Snapshots lagen nicht vor).
- Abruf mit dem Tageslauf-Aufruf `refreshSec(max 1500)`, Zeitbudget 120 statt 5 Minuten, damit beide Läufe dieselben Firmen schaffen.
- Jede SEC-Antwort einmal abgerufen und für alle Läufe gleich wiedergegeben (1.565 Antworten im Zwischenspeicher: 20 Formularindex-, 20 Firmenindex- und 1.525 Firmendaten-Antworten, 231 MB gepackt).

Drei Läufe:
1. **Alt:** Overlay der Basis 3ad6340 (form.*.idx).
2. **Neu:** Overlay dieses Zweigs (company.*.idx, mit den Korrekturen aus Tag 1640).
3. **Alt mit Ausfall:** wie 1, aber jede form.*.idx-Anfrage antwortet 403, wie im Tageslauf vom 07.12. an beobachtet.

Danach je Snapshot `chooseFcfMargin` mit dem jeweiligen Speicher, Vergleich von Wert, Quelle, Periodenende und Grund.

## Ergebnis

| Vergleich | geänderte Zeilen | Firmen | Wert neu | erstmals gefüllt | geleert | nur Periode | auf dem Rule-40-Board |
|---|---|---|---|---|---|---|---|
| Alt gegen Neu | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Alt mit Ausfall gegen Alt | 25 | 23 | 24 | 0 | 0 | 1 | 4 |
| Speicher 12.12. gegen Neu (Wirkung des Abrufs selbst) | 58 | 56 | 48 | 2 | 0 | 8 | 6 |

Beide Abrufwege fanden 329 meldende Firmen in 14 Indextagen und lasen 1.500 Firmen; 671 blieben für den nächsten Lauf. Die Speicher unterschieden sich beim Vergleich vom 19.12. nur in `retryIndexDays`: der alte Weg behält den 26.11.2026 (Thanksgiving, EDGAR geschlossen) als Nachholtag, der neue nicht, weil er die EDGAR-Feiertage kennt.

Was der Ausfall kostet (Zeilen, die ohne gelesenen Index das ältere Quartal behalten):

| Ticker | mit Index | ohne Index | Rule-40-Board |
|---|---|---|---|
| MU | 49,7 % bis 03.12.2026 | 44,3 % bis 03.09.2026 | Rang 3 |
| SNPS | 31,1 % bis 31.10.2026 | 29,2 % bis 31.07.2026 | Rang 254 |
| IOT | 13,0 % bis 31.10.2026 | 13,8 % bis 01.08.2026 | Rang 440 |
| NVDA | 41,1 % bis 25.10.2026 (SEC) | 41,1 % bis 31.10.2026 (Yahoo) | Rang 49 |
| ABM, AVAV, AVO, BKE, CHWY, COST, FEIM, HEI, HEI-A, IDT, MITK, MTN, OLLI, ORCL, PATH, PLAB, SAIL, TTC, URBN, WLY, WLYB | Quartal bis Okt./Nov. 2026 | Quartal bis Juli/Aug. 2026 | nein |

Ränge vom Export des 19.12.2026; die Ränge selbst wurden nicht neu berechnet.

## Wiederholung am 22.12.2026 mit dem Stand nach Codex-Runde 4 (Tag 1648)

Gleicher Datentag 19.12.2026, gleicher Ausgangsspeicher, gleicher Aufruf, aber mit den Korrekturen aus Tag 1648 (Nachholtage kommen der Reihe nach dran; eine Firma, für die die SEC keine Firmendaten führt, wird erst eine Woche nach dem letzten Versuch wieder gefragt). Der Zeitanteil für Indextage ist hier nicht gemessen: Der Lauf hatte 120 Minuten Zeit, die Grenze griff also nie.

| Vergleich | geänderte Zeilen | Wert neu | geleert |
|---|---|---|---|
| Alt (form.*.idx) gegen Tag 1648 | 0 von 3.162 | 0 | 0 |
| Neu vom 19.12. gegen Tag 1648 | 0 von 3.162 | 0 | 0 |

Der Speicher selbst unterscheidet sich. Von den 1.500 Abfragen gingen vorher 301 an Firmen, für die die SEC keine brauchbaren Firmendaten führt und die deshalb jeden Tag neu gefragt wurden. Tag 1648 fragt an ihrer Stelle 301 andere Firmen. Auch deren Antworten enthalten keine Free-Cash-Flow-Marge (etwa fehlende Investitionsausgaben oder kein US-GAAP), deshalb ändert sich an diesem Tag keine Zeile.

Einschränkung: 276 dieser Antworten waren nicht aufgezeichnet und wurden am 22.12.2026 frisch abgerufen. Sie könnten Meldungen enthalten, die am 19.12. noch nicht da waren.

Nachtrag vom selben Tag (Vorprüfung, Befund B1): Seit Tag 1648 standen bereits gelesene Tage in der Reihe vor dem Verzeichnis vom Vortag. Hätte jede Abfrage etwa 20 Sekunden oder länger gedauert, wäre das neue Verzeichnis nie gelesen worden und alte Margen wären bis zur regelmäßigen Neuabfrage nach 23 bis 36 Tagen stehen geblieben. Beobachtet wurde das nicht, es ist nachgestellt. Jetzt kommen neue Tage zuerst, dann die Nachholtage, dann die Wiederholungen. Ganz am Ende stehen der Lauftag selbst, dessen Verzeichnis meist noch fehlt, und die Feiertage der Liste. Was nicht mehr in den Zeitanteil passt, bleibt als ungelesen im Speicher und kommt bei einem späteren Lauf wieder dran. Am gemessenen Datentag ändert die Reihenfolge nichts, weil dort alle Tage gelesen wurden.

Zweiter Nachtrag vom selben Tag (Codex Runde 5, zwei Befunde, beide nachgestellt, keiner beobachtet): Ein Feiertag der Liste, für den die Zeit nicht mehr reichte, wurde nicht gemerkt; war er falsch eingetragen, ging seine Meldung verloren. Jetzt bleibt er gemerkt, bis die SEC mit 403 oder 404 geantwortet hat. Und vier hängende neue Tage hielten jeden älteren Nachholtag auf, solange sie hingen. Jetzt kommen neue Tage und Nachholtage abwechselnd dran, beginnend mit einem neuen. Unter den Nachholtagen gilt eine Warteschlange: Zuerst kommt, was am längsten wartet, und auch ein aus Zeitmangel nicht erreichter Tag bekommt ein Wartedatum. Ohne dieses Datum drängten sich in einer Simulation schon gelesene Tage bei jedem Lauf vor (Vorprüfung von Tag 1661). Restlücke: Antwortet die SEC für einen falsch eingetragenen Feiertag nur vorübergehend mit 403, gilt er als erledigt; dann bleibt die regelmäßige Neuabfrage der Firma nach 23 bis 36 Tagen.

## Verlauf im Tageslauf

Speicherstände auf main: vom 08.12. bis 12.12.2026 blieb lastIndexDate auf 2026-12-04, die Tage 07. bis 11.12. standen als Nachholtage im Speicher. Am 15.12. las der alte Code wieder (lastIndexDate 2026-12-14), seit dem 19.12. steht er auf 2026-12-18. Der Formularindex war also vom 07. bis mindestens 12.12. nicht lesbar und antwortet seit dem 15.12. wieder; am 19.12. lieferte er auch beim unabhängigen Abruf der Codex-Prüfung 200. Belegt ist ein beobachteter Abruffehler, keine dauerhafte Abschaltung.

Nebenbefund aus derselben Reihe: Der Nachholtag 11.11.2026 verschwand am 12.12. nach 30 Tagen ungelesen aus dem Speicher (Codex P1-B). Der 11.11. ist Veterans Day, EDGAR war geschlossen; es ging also nichts verloren. Ein Wochenendtag kommt mit diesem PR nie auf die Liste, ein Feiertag nur, solange die SEC für ihn noch nicht geantwortet hat (Feiertage aus `configs/edgar-holidays.json`, derzeit für 2026 und 2027). Ein fehlgeschlagener Werktag wird nie automatisch gestrichen. Er bleibt bis zum erfolgreichen Lesen im Speicher und wird nach 40 Tagen bei jedem Lauf als überfällig gemeldet. Die Meldung nennt den Tag und beispielhaft die CIK einer gewünschten Firma.

## Erwartungen

`data-health/erwartungen/pr208.json` (ersetzt pr204.json, gültig 22. bis 29.12.2026): MU mit Periode 2026-12-03 und Marge 47,2 bis 52,2 %, IOT mit Periode 2026-10-31. Am Export vom 19.12. sind alle drei erfüllt, also auch ohne diesen PR. Sie unterscheiden nicht PR und Basis. Sie sind ein Schutz vor Rückfall: Sie werden rot, wenn diese gespeicherten Werte auf die alten Quartale zurückfallen. Einen erneuten Ausfall des Indexlesens erkennen sie nicht, denn ein Ausfall setzt gespeicherte Werte nicht zurück (Codex Runde 2, P3-A). Eine Erwartung, die die Basis nicht erfüllt, gibt es nicht, solange der Formularindex antwortet.

## Wiederholen

Skripte außerhalb des Repos: `C:/Users/Anwender/.codex/t/d208-vn/run-refresh.js` (ein Lauf, aufgezeichnete Antworten) und `compare.js` (Vergleich je Snapshot); Ergebnisse `cmp-OLD-NEW.json`, `cmp-OLD-FORM403.json`, `cmp-575d0ee-NEW.json` im selben Ordner. Für die Wiederholung vom 22.12.: `C:/Users/Anwender/.codex/t/sd-lauf/run-refresh.js`, `compare.js` und `diff208.js`.
