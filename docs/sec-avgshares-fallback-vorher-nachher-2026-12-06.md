# SEC-Rückfall für die durchschnittliche Aktienzahl, Stufe 1 (US-10-K): Vorher/Nachher 06.12.2026

> **Auf einen Blick: Mit eingeschaltetem Schalter hätte der Rückfall am Datenstand vom 05.12.2026 bei 13 US-Firmen das neue Geschäftsjahr mit der verwässerten Durchschnittszahl aus dem 10-K gefüllt (10 davon Board-Zeilen); ausgeschaltet (Standard) bleibt alles byte-gleich mit `main`.**
>
> - Rückwärtsprobe an den Snapshots vom 04.12.2026 (vor dem Ausfall): Von 429 geprüften US-Jahren füllte der Rückfall 233; davon liegen 230 (98,7 %) höchstens 1 % neben dem gespeicherten Yahoo-Wert, 3 weichen ab (2,0 %, 3,3 % und 16,7 %). Die Schranke hielt 12 falsche SEC-Werte zurück (Einheitenfehler, ADS- und Klassenverhältnisse, nicht splitbereinigte Werte) und kostete 7 richtige.
> - Anker im selben 10-K (nach der Vorprüfung, M1): Das Vorjahr, das dieselbe Meldung angibt, muss höchstens 2 % neben dem gespeicherten Vorjahreswert liegen; sonst bleibt das Jahr eine Lücke. Damit fällt ein Split oder Klassenwechsel während des Ausfalls nicht mehr als falsche Verwässerung durch. An den 19 Rückwärtsfällen mit zwischengespeicherten SEC-Daten kostete der Anker keine Füllung (9 vor und 9 nach dem Anker, alle höchstens 1 % neben Yahoo). Die volle Rückwärtsprobe mit Anker (429 Jahre) und die 13 Live-Füllungen sind noch nicht neu gerechnet, weil dafür SEC-Abrufe nötig sind.
> - Zweite Schranke fail-closed: ein SEC-Wert außerhalb des Bands 0,5 bis 2 gegen die aktuelle Aktienzahl oder gegen den letzten gespeicherten Durchschnitt wird nicht übernommen; das Jahr bleibt eine Lücke mit Grund (`secFallbackRejected`) und wird gezählt.
> - Herkunft über mehrere Läufe (M2): Ein aus der SEC gefülltes Jahr bleibt in jedem Folgelauf als `sec-companyfacts` mit `secSource` gekennzeichnet und wird als `sharesSecFallbackCarried` gezählt, bis Yahoo das Jahr selbst wieder liefert.
> - Der Schalter `SEC_AVG_SHARES_FALLBACK=1` ist in diesem PR nirgends gesetzt; der Tageslauf ändert sich nicht. Einschalten ist eine eigene Entscheidung nach Codex-Prüfung, weil dann sichtbare Zahlen (Lampe B, Feld `shareDilution`) dazukommen.

Stand: 06.12.2026, Uhr des Rechners (MEZ). Ersteller: Claude Opus 5.5; blinde Vorprüfung (Claude Opus 5.5, `C:\Users\Anwender\.codex\t\rv187\urteil.md`) mit zwei mittleren Befunden, beide in dieser Fassung behoben (Abschnitt 6); die Prüfung durch Codex steht aus. Messdaten und Skripte: `C:\Users\Anwender\.codex\t\secfb2\work\` (`vn.js`, `live.json`, `backtest.json`, `ratio.js`, `yoy.js`).

## 1. Was gebaut ist

- `lib/sec-avg-shares-fallback.js`, aufgerufen in `pull-yahoo.js` direkt nach `_resolveFTSAnnualShares`, nur wenn `SEC_AVG_SHARES_FALLBACK` genau `1` ist.
- Gefüllt wird nur ein Jahr, das der Übertrag aus dem Snapshot leer gelassen hat: die Yahoo-Antwort hat für kein Jahr einen Durchschnitt (Ausfall), mindestens ein Jahr wurde aus dem Snapshot übernommen, und das Periodenende ist neuer als jeder gespeicherte Durchschnitt. Ältere Löcher, Jahre mit `carryBlocked` und Reihen, die auf Bilanzzahlen zurückgefallen sind, bleiben in Stufe 1 unberührt.
- Quelle: SEC `companyfacts`, us-gaap `WeightedAverageNumberOfDilutedSharesOutstanding`, bei einer Reihe mit Basis `basic-average-shares` stattdessen `WeightedAverageNumberOfSharesOutstandingBasic`. Regeln: gleiches Periodenende (Tag genau), Dauer 350 bis 380 Tage, Formular 10-K oder 10-K/A, Einheit `shares`, Wert größer 0; bei mehreren Meldungen die zuletzt eingereichte, zwei verschiedene Werte am selben Einreichungstag gelten als mehrdeutig (keine Füllung).
- Nur US-Notierungen ohne Börsenkürzel mit Eintrag in `external-data/sec-ticker-cik-map.json` (Regel `cikFor` aus `scripts/fcf-ttm-overlay.js`). 20-F- und 40-F-Firmen scheitern an der Formularregel, Heimatbörsen an der CIK-Regel.
- Anker (M1): Dieselbe Meldung (gleiche Meldungsnummer) muss das Vorjahr mit Ende gleich dem neuesten gespeicherten Periodenende, gleichem Konzept und 350 bis 380 Tagen Dauer angeben, und dieser Wert muss höchstens 2 % neben dem gespeicherten Vorjahreswert liegen. Sonst keine Füllung, Grund `comparative-mismatch`, `no-comparative` oder `ambiguous-comparative`. Das Band 0,5 bis 2 bleibt als zweite Schranke dahinter.
- Die Zelle trägt `basis`, `carriedForward: "sec-companyfacts"`, Abrufzeit und `secSource` (Konzept, Meldungsnummer, Einreichungsdatum, Formular, Beginn, Ende).
- Folgeläufe (M2): Der bestehende Übertrag aus dem Snapshot behält bei einem Jahr mit `carriedForward: "sec-companyfacts"` und `secSource` beides bei, statt es als `snapshot` neu aufzubauen. Liefert Yahoo das Jahr wieder mit Durchschnitt, gilt der Yahoo-Wert, und die SEC-Kennzeichnung entfällt.
- Zähler: `_silentErrors.sharesSecFallback` (Ticker mit mindestens einem in diesem Lauf gefüllten Jahr), `_silentErrors.sharesSecFallbackRejected` (Ticker mit einem Kandidatenjahr, das leer blieb) und `_silentErrors.sharesSecFallbackCarried` (Ticker, die ein in einem früheren Lauf aus der SEC gefülltes Jahr weitertragen); `scripts/merge-shard-manifests.js` summiert alle drei wie die drei Ausfallzähler. Das Lauf-Log nennt die Gründe mit Anzahl.
- Abruf über den vorhandenen SEC-Client (`pull-sec-xbrl.js` `_get`, User-Agent aus `SEC_CONTACT`), ein Abruf je CIK und Lauf, nacheinander mit Pause `RATE_DELAY_MS` mal `SHARD_COUNT` (alle Shards zusammen bleiben bei 8 Abrufen je Sekunde, SEC erlaubt 10). Behalten werden nur die zwei Konzepte, nicht die ganze Datei.

## 2. Warum zusätzlich das Band 0,5 bis 2

Gemessen an den Snapshots vom 04.12.2026 (Lauf 47257070233, vor dem Ausfall), US-Ticker mit SEC-CIK:

| Vergleich | Firmen | im Band 0,5 bis 2 | Hinweis |
|---|---:|---:|---|
| neuester Yahoo-Durchschnitt / aktuelle Aktienzahl (`meta.sharesOutstanding`) | 2.959 | 94,9 % | bei Jahresende innerhalb von 200 Tagen 223 von 230 (97 %) |
| neuester / vorheriger Yahoo-Durchschnitt (gleiche Basis) | 2.941 | 98,2 % | |

Außerhalb liegen vor allem Mehrklassen-Firmen (die aktuelle Aktienzahl zählt nur eine Klasse: NWS, FOX, DLB, TEAM, GEF, MOG-B, WMG, MANU), echte große Kapitalmaßnahmen und Fehlerklassen. Genau aus den Fehlerklassen der Messung vom 06.12. (`C:\Users\Anwender\.codex\t\secfb\ergebnis.md`) käme eine falsche Füllung: Einheitenfehler in der SEC-Meldung (MCD um den Faktor 10⁶, CAMT 10³), ADS-Verhältnisse ab 3 und Up-C-Strukturen (CVNA, Faktor 0,2 gegen die gespeicherte Yahoo-Reihe). Die zweite Schranke gegen den Vorjahresdurchschnitt fängt den Fall, den die erste nicht sieht: Bei CVNA zählt die aktuelle Aktienzahl dieselbe Klasse wie die SEC, die gespeicherte Yahoo-Reihe aber Klasse A plus LLC-Anteile; die Füllung würde die Reihe um den Faktor 5 springen lassen. Preis der Schranke: rund 2 bis 5 % echter Werte bleiben leer statt gefüllt. Das Band macht aus keiner Lücke einen Wert, fängt aber nur grobe Fehler: Ein Split 3:2 (Verhältnis 1,5) oder ein Basisversatz wie bei ATRO (Verhältnis 0,86) liegt im Band. Diese Fälle fängt erst der Anker im selben 10-K (Abschnitt 6).

## 3. Vorher/Nachher am Datenstand 05.12.2026 (Lauf 47534897135)

Vorgehen: Für jeden US-Ticker mit SEC-CIK in den Snapshots vom 05.12. gilt ein Jahr als Kandidat, wenn das neueste Umsatz-Geschäftsjahr neuer ist als der neueste gespeicherte Durchschnitt; Basis und Vorjahreswert kommen aus dem gespeicherten Durchschnitt, die Schranke aus `meta.sharesOutstanding`. Dann dieselben Funktionen wie im Puller (`pickAnnualAverage`, `implausible`), mit Live-Abruf der `companyfacts` am 06.12. (74 Abrufe, nur lesend).

- Kandidaten: 74 US-Ticker. Gefüllt: 13. Leer geblieben: 61, Gründe: keine `companyfacts` 23 (meist ADR-Hüllen und OTC-Fremdnotierungen), Konzept fehlt 30 (Fonds, Banken mit 40-F wie RY und TD, Mehrklassen-Berichte), Formular kein 10-K 4, Fakt für das Periodenende fehlt 3, Schranke 1 (RTEZ: SEC 60.000.000 gegen gespeicherten Vorjahreswert 27.537, also eine kaputte gespeicherte Reihe; nicht gefüllt).
- Board-Zeilen unter den 13: 10 (Feld `b` in `filter/universum.json` des Exports vom 05.12.).

| Ticker | Geschäftsjahr bis | SEC verwässert (10-K) | gespeicherter Vorjahreswert | aktuelle Aktienzahl | Meldung, eingereicht | Board |
|---|---|---:|---:|---:|---|---|
| ARWR | 30.09.2026 | 141.631.000 | 133.758.000 | 141.368.004 | 0000879407-26-000078, 12.11.2026 | ja |
| AYI | 31.08.2026 | 31.151.000 | 31.641.000 | 29.695.521 | 0001144215-26-000052, 23.10.2026 | ja |
| BRBR | 30.09.2026 | 117.600.000 | 128.500.000 | 116.387.850 | 0001772016-26-000027, 18.11.2026 | ja |
| CMC | 31.08.2026 | 111.864.867 | 114.086.750 | 109.977.893 | 0000022444-26-000065, 16.10.2026 | ja |
| EPAC | 31.08.2026 | 52.200.000 | 54.485.000 | 51.305.685 | 0000006955-26-000109, 29.10.2026 | ja |
| FOR | 30.09.2026 | 51.236.388 | 51.059.852 | 51.017.627 | 0001628280-26-074699, 18.11.2026 | ja |
| GBDC | 30.09.2026 | 261.611.819 | 265.999.341 | 259.651.589 | 0001476765-26-000085, 17.11.2026 | ja |
| IDT | 31.07.2026 | 25.023.000 | 25.295.000 | 23.279.052 | 0001437749-26-031469, 29.09.2026 | nein |
| OCSL | 30.09.2026 | 88.086.000 | 86.079.000 | 88.085.523 | 0001414932-26-000023, 17.11.2026 | nein |
| PSMT | 31.08.2026 | 30.244.000 | 30.063.000 | 30.928.227 | 0001041803-26-000039, 26.10.2026 | ja |
| TFSL | 30.09.2026 | 280.119.148 | 279.758.525 | 280.383.445 | 0001381668-26-000050, 24.11.2026 | nein |
| THO | 31.07.2026 | 52.562.672 | 53.400.306 | 51.778.200 | 0000730263-26-000027, 22.09.2026 | ja |
| VVV | 30.09.2026 | 128.300.000 | 128.600.000 | 127.590.073 | 0001674910-26-000083, 19.11.2026 | ja |

Vergleich mit einem Yahoo-Wert vor dem Ausfall: Für keines der 13 neuen Jahre gibt es einen. In den Snapshots vom 04.12. stand das neue Jahr bei 10 Firmen schon mit leerem Wert (`shares-basis-unavailable`), bei GBDC, OCSL und TFSL noch gar nicht. Yahoo hatte die Durchschnitte dieser neuen Jahre also schon vor dem 05.12. nicht geliefert. Die Richtigkeit der Regeln prüft deshalb Abschnitt 4 an Jahren, für die Yahoo einen Wert hatte.

Mit ausgeschaltetem Schalter: kein SEC-Abruf, Snapshot byte-gleich mit `origin/main` (Prüfung im Test `tests/sec-avgshares-fallback.test.js` am Puller-Lauf mit Ausfall-Antwort und neuem Jahr; ausgenommen ist nur der Zeitstempel `_quality.computedAt`, der die Wanduhr liest). Das Manifest bekommt drei neue Zähler mit Wert 0, sonst gleich. Fehlt `origin/main` (flacher Checkout) oder ist der Zweig schon zusammengeführt, meldet der Test diesen Vergleich sichtbar als SKIP und nicht als bestanden.

Die Zahlen dieses Abschnitts sind ohne den Anker gerechnet. Neu gerechnet mit Anker ist nur 1 der 74 Kandidaten (zwischengespeicherte SEC-Daten; er war schon vorher nicht gefüllt). Ob der Anker eine der 13 Füllungen zurückhält, ist offen (Abschnitt 5).

## 4. Rückwärtsprobe an Jahren mit Yahoo-Wert (Snapshots 04.12.2026)

Vorgehen: Snapshots vom 04.12.2026 (Lauf 47257070233), US-Ticker mit SEC-CIK, deren zwei neueste Yahoo-Durchschnitte dieselbe Basis tragen (3.025 Firmen). Das neueste Jahr wird als fehlend behandelt und mit denselben Funktionen wie im Puller gefüllt (Vorjahreswert = zweitneuester gespeicherter Durchschnitt, Schranke gegen `meta.sharesOutstanding`), dann mit dem gespeicherten Yahoo-Wert verglichen. Geprüft: alle 229 Firmen, deren Jahr höchstens 200 Tage vor dem 04.12. endete (die Lage der echten Fälle), dazu 200 weitere per Zufall mit festem Startwert 20261206; 429 Live-Abrufe am 06.12., nur lesend.

| Gruppe | geprüft | gefüllt | höchstens 1 % neben Yahoo | mehr als 1 % daneben |
|---|---:|---:|---:|---:|
| Jahr endete in den letzten 200 Tagen | 229 | 126 | 124 | 2 (AX −2,0 %, CFFN −3,3 %) |
| Zufallsstichprobe der übrigen | 200 | 107 | 106 | 1 (ATRO −16,7 %) |
| zusammen | 429 | 233 | 230 (98,7 %) | 3 |

- Nicht gefüllt: 196. Gründe: kein Fakt für das Periodenende 71, Konzept fehlt 51, keine `companyfacts` 42, Formular kein 10-K 12, Dauer außerhalb 350 bis 380 Tage 1, Schranke 19.
- Die 19 Schranken-Fälle: 12 hätten einen falschen Wert geschrieben (SEC geteilt durch Yahoo): Einheitenfehler MCD, NTNX, DDS, HUBG (um 0,001 oder kleiner), TBNRL 0,005; Aktien- oder Klassenverhältnisse RSMDF 0,1, CVNA 0,2, WLFC 0,333, GPCR 3,0, TOP 5,0; nicht splitbereinigt FE 0,25, MNST 0,5. 7 waren richtig (Verhältnis 1,000) und gehen verloren: APLD, BMNR (Vorjahresband, starke Ausgabe neuer Aktien), NWS, LILAB, TKO, DFH, SM (Aktienzahl nur einer Klasse oder starke Veränderung).
- Ohne Schranke wären es 15 Abweichungen auf 252 Füllungen gewesen (6,0 %), mit Schranke 3 auf 233 (1,3 %).
- ATRO (Astronics, Geschäftsjahr 2025): SEC 36.464.000 aus dem 10-K vom 26.02.2026, Yahoo 43.756.800, genau Faktor 1,2; die aktuelle Aktienzahl 37.622.640 passt zum SEC-Wert. Mechanismus ungeklärt, Kandidaten: Yahoo rechnet Wandelanleihen nach der if-converted-Methode ein, die das 10-K als verwässerungsmindernd ausließ, oder ein Yahoo-Fehler. AX und CFFN: 2 bis 3 % Abstand, Kandidat: unterschiedliche Behandlung verwässernder Papiere (nicht geprüft).
- Mit Anker neu gerechnet (`C:\Users\Anwender\.codex\t\secfb3\work\anchor-bt.js`, nur zwischengespeicherte `companyfacts`, kein Abruf): 19 der 429 Jahre haben zwischengespeicherte Daten. Gefüllt vor dem Anker 9, nach dem Anker 9, alle 9 höchstens 1 % neben Yahoo, keine falsche Füllung. Der Anker lehnte 2 Jahre ab, die schon das Band zurückhielt (CVNA, MCD). Das Vorjahr der Meldung lag bei allen 9 Füllungen innerhalb von 2 % (die Vorprüfung maß an denselben Firmen jeweils Verhältnis 1,000, auch bei AMCR mit Umgekehrt-Split 1:5). Für die übrigen 410 Jahre, darunter ATRO, AX und CFFN, liegen keine zwischengespeicherten Daten vor; die Tabelle oben ist deshalb noch der Stand ohne Anker. Erwartung: Der Anker hält ATRO zurück (Sicherheit 70 %, weil der Faktor 1,2 die ganze gespeicherte Reihe betrifft und das 10-K-Vorjahr dann ebenfalls um diesen Faktor abweicht), bei AX und CFFN ist es offen.
- Sicherheit: 85 %, dass die Trefferquote für neue US-10-K-Jahre im Februar ähnlich liegt (Stichprobe auf Firmen mit zwei gespeicherten Durchschnitten verschoben; junge Börsengänge können schlechter abschneiden).

## 5. Offene Punkte

- Rückwärtsprobe und Live-Probe mit Anker vollständig neu rechnen (429 plus 74 lesende SEC-Abrufe). Ausgesetzt, weil `SEC_CONTACT` derzeit einen Personennamen enthält und deshalb kein Abruf gemacht wurde; mit einer neutralen Kontaktangabe dauert das unter zwei Minuten.
- Ein 10-K/A, das nur das neue Jahr ohne Vorjahr meldet, gewinnt als neueste Meldung, hat aber keinen Anker; das Jahr bleibt dann eine Lücke (`no-comparative`). Gewollt fail-closed, kostet aber vereinzelt Füllungen.
- Laufzeit: Jahre, die leer blieben, werden in jedem Lauf neu abgefragt. Im Februar und März können es je Shard bis etwa 100 Kandidaten sein, bei mindestens 2,1 s Pause einige Minuten je Shard; im Zeitbudget des Pull-Jobs mitzudenken.

- Stufe 2, 20-F- und 40-F-Firmen: in der Messung vom 06.12. passten nur 15 von 36 20-F-Firmen innerhalb 1 % (ADS-Verhältnis, fehlendes neuestes Jahr in `companyfacts` bei 10 von 36). Braucht Eichung am Überlappungsjahr und für die Lücken das direkte Lesen der Meldung.
- Reihen, die schon auf Bilanzzahlen zurückgefallen sind (`sharesBalanceFallback`, etwa Tickers ohne Snapshot), und Jahre mit `carryBlocked` füllt Stufe 1 nicht.
- Der Rückfall läuft nur im Ausfallfall (Antwort ohne jeden Durchschnitt). Fehlt bei Yahoo nur das neueste Jahr, während ältere Jahre Durchschnitte tragen (so bei den 13 Firmen schon vor dem 05.12.), greift er nicht.
- Nicht-SEC-Notierungen (rund drei Viertel der Board-Zeilen mit Durchschnittsbasis) bleiben ohne Quelle.
- Split während des Ausfalls: Das neue 10-K gibt das Vorjahr splitbereinigt an, der gespeicherte Wert ist es nicht, also lehnt der Anker ab und das Jahr bleibt eine Lücke. Das ist bewusst so (fail-closed): Die gespeicherten Vorjahre bleiben bis zum Ende des Ausfalls unbereinigt, und ein bereinigtes neues Jahr daneben würde eine falsche Verwässerung zeigen. Ein Split vor den gespeicherten Werten (AMCR) stört nicht, weil dann beide Seiten bereinigt sind.
- Einschalten erst nach blinder Codex-Prüfung; danach ändern sich sichtbare Zahlen (Lampe B, `shareDilution`) für die gefüllten Firmen. Eine Erwartung für `data-health/erwartungen.json` kommt mit dem PR, der den Schalter setzt.

## 6. Umgang mit der blinden Vorprüfung (06.12.2026)

- **M1 (Split- oder Basisversatz im Band):** behoben durch den Anker im selben 10-K (Abschnitt 1). Tests mit Splitfaktor 1,5 und 2 (10-K bereinigt, gespeicherte Reihe nicht), mit einem ATRO-ähnlichen Versatz von Faktor 1,2 und mit einem AMCR-ähnlichen Umgekehrt-Split vor den gespeicherten Werten (füllt), dazu eine Meldung ohne Vorjahr; der Test ohne Anker wird einmal absichtlich rot.
- **M2 (Herkunft nur am ersten Tag):** behoben im Übertrag aus dem Snapshot (Abschnitt 1). Test über drei Läufe: Am zweiten und dritten Tag bleiben `carriedForward: "sec-companyfacts"` und `secSource` erhalten und der Zähler `sharesSecFallbackCarried` steht auf 1; liefert Yahoo das Jahr wieder, gilt der Yahoo-Wert. Ein Übertrag, der die Zelle wieder als `snapshot` aufbaut, und eine Zusammenführung ohne den neuen Zähler machen den Test jeweils einmal rot.
- **N1 (Vergleich mit main still übersprungen):** Der Test meldet den Vergleich jetzt sichtbar als SKIP, wenn `origin/main` fehlt oder schon dem Zweig entspricht.
- **N2 (zwei ungetestete Regeln):** Tests für „neueste Meldung gewinnt“ (10-K/A mit anderem Wert) und „zwei Werte am selben Einreichungstag“, beide einmal rot.
- **N3 (Laufzeit):** unverändert, unter Offene Punkte.
