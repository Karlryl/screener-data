# Klasse R (A): Vorjahresquartal behalten, wenn Yahoos Quartalsfenster weiterrutscht

> **Auf einen Blick**
> Beim Neuabruf veralteter Quartale verwirft der Code jetzt nur noch halb so viele neue Datensätze wie main mit #153: Im echten Neuabruf derselben 521 Firmen am 04.12.2026 sind es 162 statt 329, und 343 statt 176 Firmen bekommen ein neueres Quartal. Kein Neuabruf, den main übernimmt, wird hier verworfen.
>
> - Boards (Datentag 21.11., feste Kalibrierung): Von 245 HyperGrowth-Zeilen dieser Firmen zeigen 78 einen neueren Zeitraum (77 × Q2 → Q3 2026), **keine einen älteren, bei keiner geht das Wachstum verloren**, keine Zeile außerhalb dieser Firmen ändert ihren Score.
> - Der Fehler des ersten Stands (mehr Verwerfungen statt weniger) ist gefunden und behoben: Eine Reingewinn-Reihe ohne eigene Datumsliste wurde durch das angehängte Quartal neu datiert, ihre leere letzte Zelle las sich als verlorener Wert.

Stand 04.12.2026, Zählebene Ticker. Code main `46a3fa7c` (Tag 1600, #153) gegen diesen Zweig. Gebaut von Claude (Opus), ändert sichtbare Zahlen, deshalb Entwurf bis zur blinden Prüfung durch Codex.

## 1. Was der Zweig tut

Rutscht Yahoos Quartalsfenster weiter (Q3 2026 neu, Q1 und Q2 2025 fallen heraus), verwarf `historyIsThinner` den ganzen Neuabruf („mehr Zeiträume verloren als dazugekommen“), auch das neue Quartal. Jetzt bleibt ein gespeichertes Quartal außerhalb des neuen Fensters erhalten, wenn es das Vorjahresquartal eines Quartals im Fenster ist, mit Quelle und Abrufzeit des gespeicherten Stands; Geldwerte werden zum neuen Kurs aus der Originalwährung zurückgerechnet. Im Fenster selbst wird nichts überschrieben.

Ein Quartal bleibt nur ganz oder gar nicht erhalten (jede erkennbare Änderung blockiert, wie in #153):
- Die Reihe muss in allen gemeinsamen Zeiträumen in der Originalwährung bis auf Rechenrauschen (1e-9) übereinstimmen.
- Kann ein gespeicherter Wert nicht zurückgerechnet werden, bleibt das ganze Quartal draußen, nie eine leere Zelle über einem gespeicherten Wert.
- Yahoos Reingewinn-Reihe reicht oft ein oder zwei Quartale weiter als der Umsatz, ohne Datum (57 von 109 Kandidaten einer Stichprobe). Eine leere solche Zeile nimmt den gespeicherten Wert auf; eine gefüllte gilt nur, wenn sie genau dem gespeicherten Wert entspricht, sonst bleibt alles beim alten.
- Keine andere Reihe darf durch das angehängte Quartal neu datiert werden.
- Rückfallsicherung: Würde der Datensatz mit den behaltenen Quartalen dünner gelesen als ohne sie, werden sie wieder entfernt.

Abweichend vom Auftrag wirkt das nur beim Neuabruf veralteter Quartale, nicht bei jedem Vollabruf, damit das Vorher/Nachher die ganze Wirkung misst (bei #153 deckte es nur einen Teil ab).

## 2. Ursache des Rückschritts im ersten Stand (nachgestellt)

Live-Lauf 04.12.: Der erste Stand verwirft 349, main 329 (23.11.: 385 gegen 317). Von den 48 nur dort verworfenen Abrufen scheitern die meisten am Reingewinn, Beispiel ELO.OL: Die Reingewinn-Reihe hat 7 Zellen für 6 Quartale (die letzte ohne Datum). Nach dem Anhängen von Q1 2025 an den Umsatz sind beide Reihen gleich lang, und die Reingewinn-Reihe wird plötzlich nach den Umsatzdaten datiert; ihre leere letzte Zelle steht dann auf dem 31.03.2025, wo der gespeicherte Stand 18,8 Mio. USD hat. Dazu konnte die Reihenprüfung den neuen Reingewinn gar nicht datieren und ließ ihn deshalb nie zurückrechnen. Die im Auftrag vermutete Ursache (gespeicherter Wert nicht auffindbar) traf bei ELO.OL nicht zu.

## 3. Vorher/Nachher

Messweise: Neuabruf der 521 Firmen, die am 21.11. verworfen wurden, am 04.12.2026 bei Yahoo, gespeicherter Stand jeweils der Snapshot vom 21.11. (sha256 je Datei in `input-sha256.json`, zusammen `af7be9d8…`), `STALE_QUARTER_RELOAD=local`. main und erster Stand liefen gleichzeitig (22:42 bis 22:57 MEZ), dieser Zweig von 22:48 bis 23:01 MEZ. Zusätzlich offline: die Kandidaten des main-Arms (dieselben Yahoo-Antworten) durch alle Code-Stände. Boards: die übrigen 15.252 Snapshots vom 21.11. unverändert, `src/scoring/run-screener.js` mit fester Kalibrierung (Lineal des main-Arms vom 23.11., sha256 `dabf0f67…`) und `scripts/write-findash-export.js`, `RUN_DATE_UTC=2026-11-21`, für beide Arme derselbe Bewertungscode.

| Neuabruf der 521 Firmen | main (#153) | erster Stand | dieser Zweig |
|---|---:|---:|---:|
| verworfen (Datensatz dünner) | 305 | 325 | **138** |
| verworfen (gezeigter Zeitraum würde älter) | 24 | 24 | 24 |
| übernommen mit neuerem Quartal | 176 | 158 | **343** |
| nur in diesem Arm verworfen | | 48 | **0** |
| Vorjahresquartal des neuen Fensters verloren | 112 | 16 | 21 |
| behaltene Zellen, die vom gespeicherten Originalwert abweichen | | 0 | 0 (von 1.447) |

Offline auf denselben Yahoo-Antworten: main 326, erster Stand 346, dieser Zweig 158 als „dünner“; dieser Zweig verwirft keinen Abruf, den main übernimmt.

| 245 HyperGrowth-Zeilen dieser Firmen | Anzahl |
|---|---:|
| gezeigter Zeitraum neuer | 78 (77 × Q2 → Q3 2026, 1 Geschäftsjahr → Q3 2026) |
| gezeigter Zeitraum älter | **0** |
| Wachstum verloren | **0** |
| gleicher Zeitraum, andere Wachstumszahl | 0 |
| Zeilen anderer Firmen mit anderem Score | 0 |

Rangbewegungen: 86 Zeilen dieser Firmen stehen in einem Arm auf Rang 1 bis 100, 69 davon bewegen sich. Mit neuem Zeitraum etwa NTPC (Versorger) 144 → 48 (+7,8 % → +21,2 %), BioMar 143 → 32, EagleRock Land 229 → 75 (+74,0 % → +147,3 %), CDSL 183 → 67; abwärts HKEX (0388.HK) 20 → 188 (+28,9 % → +1,7 %; Yahoo: Q3 2026 871,5 gegen Q3 2025 856,7 Mio. USD), Lundin Mining 71 → 301, GPPL 85 → 514. Das Q3-Wachstum stammt in allen nachgesehenen Fällen aus Yahoos eigenem Fenster; die behaltenen Quartale ändern daneben die Achse mit der Zahl der Quartalspunkte, etwa Saudi Aramco 121 → 52 bei gleichem Q2-Wachstum.

## 4. Was weiter verworfen wird (158 offline)

- 106 mit einer Lücke im neuen Fenster, die sich nicht nachfüllen lässt (Yahoo lässt einen Wert leer, und die Reihe passt nicht genau; vor allem Reingewinn 62, Bruttogewinn 30).
- 23 mit gerutschtem Geschäftsjahr (etwa ISA Energia, annualFCF 2021); Jahresreihen behält dieser Zweig nicht.
- 41 mit gerutschtem Quartal, das kein Vorjahrespartner ist oder nicht sicher passt (gefüllte Reingewinn-Zeile mit anderem Wert, geänderte Reihe).
- Dazu 24 Abrufe, bei denen der gezeigte Zeitraum älter würde (Sperre aus #153, unverändert).

## 5. Grenzen

- Gemessen ist ein Lauf; die Zahlen hängen davon ab, welche Firmen Yahoo gerade nachgeführt hat.
- Die gefüllte Reingewinn-Zeile ohne Datum gilt als nächstes älteres Quartal nur, wenn ihr Wert exakt dem gespeicherten entspricht; eine leere Zeile bekommt das Datum des behaltenen Quartals, sie trug vorher keinen Wert.
- Wirkt im Tageslauf erst beim nächsten Neuabruf einer Firma (Wiederholung alle 7 Tage), nicht sofort nach dem Zusammenführen.

Tests: `tests/reload-keep-yago.test.js` (12 grün; neu: echte Kandidaten ELO.OL und COFORGE.NS vom 04.12. in `tests/fixtures/reload-keep-yago-20261204.json`, je eine Absichtlich-rot-Prüfung für fremde gefüllte Zeile, Neudatierung, nicht zurückrechenbaren Wert, Datierung der Reihenprüfung und Rückfallsicherung), `c10-reload-boundaries` 24, `reload-fx-refill` 10, `tageslauf-erwartungen`, `jsdoc-exports`, `gqs00-freeze --verify`, volles Test-Gate grün. Erwartungen: `data-health/erwartungen/pr154.json` (NTPC, BioMar, EagleRock Land; Q3 2026 ab 15.12.), gegen das Board dieses Zweigs erfüllt, gegen main nicht.

Arbeitsdateien: `C:\Users\Anwender\.codex\reports\sd-fix154-2026-12-04\` (Arme `main`, `unfixed`, `final`, Logs, Dumps der Kandidaten, `replay.js`, `snapcheck.js`, `cmpR-fixed.js`, Boards `score-main`, `score-final`).
