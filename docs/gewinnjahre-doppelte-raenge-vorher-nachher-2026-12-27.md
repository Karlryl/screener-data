# Gewinnjahre und doppelte Ränge: Vorher und Nachher auf demselben Datentag (27.12.2026)

**Ergebnis:** Bei 139 Firmen ändert sich nur die Angabe zur Gewinnserie, und drei zweite Notierungen (Galaxy Digital, SpaceX, Lygend) verlieren ihren Rang. Kein Score, keine Lampe, keine Kohortengröße und keine Reihenfolge ändert sich.

## Messaufbau

Der Export wurde dreimal aus denselben gespeicherten Eingaben gebaut: Snapshots des Tageslaufs 51922840830 vom 26.12.2026, `RUN_DATE_UTC=2026-12-26`, `W21_SMALLCAP_SPLIT=1`. Stand 1 ist main (`f7a08d9a18`), Stand 2 enthält nur die Gewinnserie, Stand 3 beide Teile. Verglichen sind alle 53 Dateien mit allen Zeilen und allen Feldern, dazu die Zwischenausgabe der Rechenmaschine. Zeitstempel, Laufkennungen und die daraus gebildeten Belegkennungen unterscheiden sich bei jedem Lauf; ohne sie sind alle 13.050 und 2.536 Belegeinträge gleich.

Zwei Einschränkungen: Der eigene Small-Cap-Speicher und der Kursspeicher des Laufs liegen lokal nicht vor. Deshalb meldet die Exportprüfung in allen drei Ständen denselben einen Fehler (`smallcap/index: boards`), und die Zahlen sind nicht mit dem veröffentlichten Export vergleichbar, nur untereinander. Die Small-Cap-Zeilen des veröffentlichten Exports tragen keine Gewinnserie.

## Teil 1: Gewinnserie (Stand 1 gegen Stand 2)

Ursache: Die SEC-Langhistorie enthält je Jahr ein Etikett und ein Einreichungsdatum, aber kein Periodenende. Die Zählung sprang über Jahre, die im Speicher fehlen, und sprach auch bei Firmen in der Gegenwart, deren letzter gespeicherter Abschluss lange zurückliegt.

Die Etiketten taugen nicht zum Erkennen einer Lücke. Gezählt sind hier die Nachbarpaare innerhalb der bisher gezeigten Serien. Bei 74 davon springt das Etikett um zwei Jahre, obwohl die Berichte im üblichen Jahresabstand von 342 bis 455 Tagen liegen (etwa NVIDIA, Walmart, Kroger). Bei Logitech sind es 532 Tage, weil ein Bericht spät kam, und bei Super Micro 216 Tage (siehe unten). Bei 60 Paaren sind die Etiketten lückenlos, die Berichte liegen aber mehr als 550 Tage auseinander. Dort fehlt ein Jahr im Speicher, oder das Geschäftsjahr wurde umgestellt (Übergangsbericht 10-KT, etwa Royal Gold, Centerspace und Forestar), oder ein Bericht kam sehr spät (Super Micro 2017, 994 Tage nach dem Bericht für 2016). Aus dem Speicher allein lässt sich das nicht unterscheiden. Deshalb entscheidet der Abstand der Einreichungen, und die Zählung endet dort mit einer Mindestangabe.

Eine Ausnahme bleibt: Folgen zwei Berichte nach einer Verspätung dicht aufeinander, fällt ein fehlendes Jahr dazwischen nicht auf. Eine Suche nach einem Etikettensprung bei weniger als 330 Tagen Abstand findet im ganzen Speicher (22.003 Nachbarpaare) einen Fall, Super Micro: Das Geschäftsjahr bis 30.06.2018 fehlt, die Berichte davor und danach liegen 216 Tage auseinander. Die SEC nennt für dieses Jahr einen Betriebsgewinn von 94,7 Mio. USD, die gezeigte Angabe „mindestens 9“ ist also wahr.

| Feld | Vollboards | Kurzlisten | Qualität | Rule of 40 |
|---|---:|---:|---:|---:|
| `profitStreak` | 139 | 48 | 20 | 23 |
| jedes andere Feld | 0 | 0 | 0 | 0 |

Von den 139 Firmen zeigen 39 keine Serie mehr, weil der letzte gespeicherte Abschluss am Datentag vor mehr als 480 Tagen eingereicht wurde. Bei 30 wird aus einer genauen Zahl eine Mindestangabe, bei 67 wird die Mindestangabe kleiner, bei 3 (Shopify, Tenaris, Huntsman) entfällt nur das falsch benannte Verlustjahr.

| Firma | vorher | nachher | Beleg |
|---|---|---|---|
| Colliers (CIGI) | mind. 14 | mind. 4 | SEC-Zahlen mit Periodenende: vier Gewinnjahre 2022 bis 2025, davor Verlust 2021 |
| Gildan (GIL) | mind. 8 | mind. 5 | SEC-Zahlen mit Periodenende: fünf Gewinnjahre bis 28.12.2025, davor Verlust im Jahr bis 03.01.2021 |
| Shopify (SHOP) | 2, Verlustjahr 2022 | 2, Jahr nicht genannt | der Verlust war 2023 |
| Tenaris (TS) | 5, Verlustjahr 2019 | 5, Jahr nicht genannt | der Verlust war 2020 |
| NVIDIA (NVDA) | mind. 16 | mind. 16 | nichts fehlt, bleibt |
| Hecla (HL) | 6, Verlustjahr 2019 | unverändert | nicht Teil dieser Änderung |

Gegenprobe an den amtlichen SEC-Einzelreihen mit echtem Periodenende (`companyconcept`), für 138 der 139 Firmen: Die Abfrage folgt den tatsächlichen, lückenlos aneinander anschließenden Berichtszeiträumen; ein verkürztes Übergangsjahr verbindet, zählt aber nicht als Jahr. Bei 70 war die alte Angabe richtig und die neue ist es auch, bei 20 war sie falsch und ist jetzt richtig, bei 2 (Best Buy, Onto) war das Vorzeichen eines gezählten Jahres strittig und die neue Angabe ist richtig, bei 2 (ASTH, TGLS) hängt das Urteil über die alte Zahl davon ab, welche Vorperiode zählt, und die neue Mindestangabe stimmt, bei Descartes reicht die amtliche Reihe für die alte Zahl nicht zurück und die neue ist richtig. 39 zeigen jetzt keine Serie (für 26 davon gab die Abfrage nichts her), für 3 weitere gab die dort abgefragte Reihe nichts her (Gildan, Tenaris und Brookfield; alle drei danach an der IFRS-Reihe der SEC bestätigt). Eine bleibt strittig: Waste Connections zeigt mindestens 13 Jahre, in den amtlichen Reihen ist das Vorzeichen des Jahres 2015 strittig. Die Prüfung umfasst nur die geänderten Zeilen.

Der Preis: Bei acht Firmen war die alte genaue Zahl richtig und wird jetzt zur Mindestangabe (PDD 5, INVH 7, CSR 7, ACLS 11, DELL 7, LDOS 10, RGLD 7, dort jetzt mindestens 4, und FOR 10, dort jetzt mindestens 8). Bei Firmen wie Costco, Kroger oder S&P Global fehlt nur im eigenen Speicher ein Jahr. Dort steht jetzt eine kleinere, aber wahre Mindestzahl. Die fehlenden Jahre nachzutragen ist eine eigene Aufgabe.

## Teil 2: eine Firma, ein Rang (Stand 2 gegen Stand 3)

Ursache: Die Zusammenführung der Notierungen arbeitet mit dem Firmennamen des Datenlieferanten, und der lautet je Notierung anders. Die Paare fehlten in der Handtabelle. Bei Galaxy kam hinzu, dass die beiden Notierungen in verschiedenen Listen stehen (mit und ohne Gewinn) und die Rangregel nur innerhalb einer Liste verglich.

| Notierung ohne Rang | behält den Rang | Rang Kurzliste vorher | Rang Vollboard vorher | amtliche Quelle |
|---|---|---:|---:|---|
| 0P0.DE | GLXY | 38 | 62 | [Instrumentenliste der Deutschen Börse](https://www.cashmarket.deutsche-boerse.com/resource/blob/1528/latest/data/t7-xetr-allTradableInstruments.csv), ISIN US36317J2096 wie in Mailand |
| SPCX.WA | SPCX | 7 | 15 | [Börse Warschau, GlobalConnect](https://gpwglobalconnect.pl/spolka?isin=US84615Q1031), „SPACE EXPLORATION TECHNOLOGIES CORP. (SPCX)“ |
| 001246.SZ | 2245.HK | 64 | 82 | [Rundschreiben an der Börse Hongkong vom 11.12.2026](https://www1.hkexnews.hk/listedco/listconews/sehk/2026/1211/2026121101673.pdf), PDF-Seite 3 |

| Feld | Vollboards | Kurzlisten | Filter |
|---|---:|---:|---:|
| Rang (drei entfallen, alle übrigen rücken genau einen Platz auf) | 1.153 | 102 | 1.153 |
| Grund `rankGrund` | 3 | 3 | |
| Hinweis `dupIssuer` | 3 | 3 | |
| Ausschlussgründe `aus` | | | 3 |
| jedes andere Feld | 0 | 0 | 0 |

Die Zwischenausgabe der Rechenmaschine ist in beiden Ständen gleich.

Nachtrag nach der blinden Prüfung: Wird die Heimatnotierung wegen ihres Börsenwerts verworfen, steht sie nicht in der ausgelieferten Datei. Die zweite Notierung behält dann den Rang, sonst hätte die Firma gar keinen. Vorher zählte der Bau die verworfene Zeile noch mit. Fehlt die Heimatnotierung und stehen mehrere andere Notierungen derselben Firma im Board, trägt nur eine den Rang, und zwar die erste in der Reihenfolge der Handtabelle, die genug belegte Achsen für einen Rang hat. Ebenso nimmt eine Heimatnotierung, die selbst zu wenig belegte Achsen hat, einer anderen Notierung den Rang nicht mehr weg. Für zwei Notierungen in verschiedenen Listen (mit und ohne Gewinn) war das auf main schon so, innerhalb einer Liste verlor die Firma dort ihren einzigen Rang. An den Daten dieses Tages ändert das alles nichts: Keine Zeile wird verworfen, in keinem Board fehlt die festgelegte Heimatnotierung einer dort gezeigten Firma der Handtabelle, und jede dieser Heimatnotierungen hat selbst genug belegte Achsen.

Vergleichsliste nach Umsatzwachstum: Sie erkannte eine weitere Notierung bisher nur am Rang-Grund des Boards. Trägt eine zweite Notierung den Rang, weil die Heimatnotierung zu wenig belegte Achsen hat, fehlt dieser Grund bei beiden, und die Firma hätte zweimal in der Liste gestanden. Die Liste behält jetzt je Firma der Handtabelle eine Notierung: die mit dem Board-Rang, sonst die Heimatnotierung, sonst die erste in der Reihenfolge der Tabelle. Zeilen ohne Board-Rang bleiben wie bisher zulässig. Gerechnet auf den Daten vom 26.12.2026: Auf main stehen drei Firmen doppelt im Vergleichsbestand (SpaceX, Galaxy und Aeromexico), keine davon unter den gezeigten 20. Mit diesem Stand sinkt der Bestand bei Industrie von 1.379 auf 1.378 und bei Finanzen von 217 auf 216, eine Zeile bei den Rohstoffen zählt als Zweitnotierung statt als „kein Quartal“, vier mitgeführte Ränge rücken um eins auf, und die gezeigten Firmen samt Reihenfolge und Wachstum bleiben gleich. Aeromexico (AERO und AERO.MX) zählt weiter mit zwei Zeilen, weil die Handtabelle dort die Heimatnotierung offen lässt und beide auch im Board einen Rang haben.

## Offen

- **Anzeige in findash:** Seit dieser Änderung gibt es Firmen mit belegtem Verlustjahr ohne genanntes Jahr (Shopify, Tenaris). Der Erklärsatz in findash war dafür nicht gebaut und muss vorher oder gleichzeitig angepasst werden.
- **Später berichtigte Jahre:** Bei DAN, BGC, VSEC, CODI, PENG, FWONK und WCN liegt in der gezeigten Mindestangabe ein Jahr, das zuerst als Gewinn und in einem späteren Bericht als Verlust gemeldet wurde. Das war vorher schon so und ist eine eigene Aufgabe.
- **Galaxy:** Die beiden Notierungen zeigen verschiedene Börsenwerte (GLXY 4,13 Mrd. USD, 0P0.DE 5,60 Mrd. USD). Welcher stimmt, ist hier nicht entschieden. Die belegten Korrekturen der Betriebszahlen in `configs/financial-known-cases.json` gelten für GLXY und 1GLXY.MI, nicht für 0P0.DE; das ist der wahrscheinliche Grund, warum 0P0.DE in der Liste mit Gewinn steht.
- **Lygend:** Beide Notierungen rechnen mit 2.734.058.409 Aktien des Datenlieferanten. Die [Monatsmeldung an die Börse Hongkong](https://www1.hkexnews.hk/listedco/listconews/sehk/2026/1204/2026120400191.pdf) nennt zum 30.11.2026 zusammen 1.728.821.350 Aktien (550.694.291 H und 1.178.127.059 A). Die gezeigten Börsenwerte (6,10 und 10,17 Mrd. USD) sind damit zu hoch; die Summe der beiden Aktiengattungen ergibt 5,61 Mrd. USD.
- **Hecla und Waste Connections:** Die strittigen Vorzeichen einzelner Jahre bleiben unberührt.
- **Fehlende Jahre:** Der SEC-Speicher ist bei einzelnen Firmen veraltet (etwa Amdocs und Willis Lease), obwohl neuere Abschlüsse eingereicht sind.

## Alle 139 geänderten Gewinnserien

| Aktie | vorher | nachher |
|---|---|---|
| AAPG | 0 (Verlust 2024) | leer |
| ABG | mind. 14 | mind. 4 |
| ACI | 7 (Verlust 2017) | mind. 4 |
| ACLS | 11 (Verlust 2013) | mind. 11 |
| AEIS | mind. 14 | mind. 8 |
| AEP | mind. 16 | mind. 14 |
| AGM | mind. 12 | mind. 7 |
| AGRO | mind. 8 | leer |
| AMRC | mind. 14 | leer |
| AMT | mind. 15 | mind. 7 |
| AOS | mind. 13 | mind. 1 |
| APOG | mind. 14 | mind. 11 |
| ASTH | 9 (Verlust 2016) | mind. 9 |
| ATEN | 5 (Verlust 2019) | mind. 3 |
| BBUC | mind. 8 | leer |
| BBWI | mind. 16 | mind. 6 |
| BBY | mind. 15 | mind. 6 |
| BHP | mind. 8 | leer |
| BJRI | 1 (Verlust 2022) | mind. 1 |
| BN | mind. 7 | mind. 6 |
| BTDR | 0 (Verlust 2024) | leer |
| BVN | 2 (Verlust 2022) | leer |
| CAKE | 4 (Verlust 2020) | mind. 2 |
| CF | mind. 14 | mind. 7 |
| CGAU | 1 (Verlust 2022) | leer |
| CHH | mind. 16 | mind. 13 |
| CIGI | mind. 14 | mind. 4 |
| CLBT | mind. 4 | mind. 3 |
| CLX | mind. 16 | leer |
| CMBT | 3 (Verlust 2021) | leer |
| CMPR | mind. 13 | mind. 8 |
| CNM | mind. 3 | mind. 1 |
| CNP | mind. 16 | mind. 15 |
| COF | mind. 15 | mind. 9 |
| COST | mind. 16 | mind. 7 |
| CRM | 10 (Verlust 2015) | mind. 1 |
| CSR | 7 (Verlust 2018) | mind. 7 |
| CX | 4 (Verlust 2020) | leer |
| DELL | 7 (Verlust 2018) | mind. 7 |
| DEO | mind. 2 | leer |
| DLR | mind. 15 | mind. 11 |
| DOX | mind. 15 | leer |
| DPZ | mind. 14 | mind. 3 |
| DSGX | mind. 12 | mind. 1 |
| ELV | mind. 15 | mind. 12 |
| ENS | mind. 15 | mind. 11 |
| EPC | mind. 5 | mind. 1 |
| FCX | 8 (Verlust 2016) | mind. 2 |
| FICO | mind. 16 | mind. 7 |
| FIVE | mind. 13 | mind. 9 |
| FLS | mind. 16 | mind. 4 |
| FMS | mind. 4 | leer |
| FMX | mind. 8 | leer |
| FOR | 10 (Verlust 2015) | mind. 8 |
| FORTY | mind. 8 | leer |
| FRT | mind. 15 | mind. 1 |
| GATX | mind. 15 | mind. 4 |
| GEF | mind. 16 | mind. 1 |
| GFI | 6 (Verlust 2018) | leer |
| GIL | mind. 8 | mind. 5 |
| GPI | mind. 14 | mind. 12 |
| GPN | mind. 15 | mind. 9 |
| HAFN | mind. 1 | leer |
| HCSG | mind. 15 | mind. 7 |
| HPQ | 12 (Verlust 2012) | mind. 8 |
| HUN | 0 (Verlust 2024) | 0 |
| IDCC | mind. 15 | mind. 12 |
| IESC | 13 (Verlust 2012) | mind. 2 |
| IMOS | mind. 8 | leer |
| INVH | 7 (Verlust 2017) | mind. 7 |
| IX | mind. 3 | leer |
| JLL | mind. 12 | mind. 7 |
| JOE | 9 (Verlust 2015) | mind. 4 |
| KDP | mind. 15 | mind. 7 |
| KNX | mind. 14 | mind. 8 |
| KR | mind. 16 | mind. 1 |
| LDOS | 10 (Verlust 2015) | mind. 10 |
| LH | mind. 15 | mind. 4 |
| LNN | mind. 14 | mind. 2 |
| LPL | mind. 1 | leer |
| LSPD | 0 (Verlust 2025) | leer |
| MA | mind. 14 | mind. 7 |
| MESO | 0 (Verlust 2025) | leer |
| MMYT | 3 (Verlust 2022) | leer |
| MTD | mind. 11 | mind. 7 |
| MWA | mind. 15 | mind. 4 |
| NHI | mind. 15 | mind. 13 |
| NNI | mind. 12 | mind. 8 |
| OGS | mind. 11 | mind. 2 |
| OLLI | mind. 10 | mind. 1 |
| OMAB | mind. 8 | leer |
| OMC | mind. 16 | mind. 15 |
| ONTO | 4 (Verlust 2019) | mind. 1 |
| PAM | mind. 6 | leer |
| PAX | mind. 3 | leer |
| PBR-A | mind. 8 | leer |
| PDD | 5 (Verlust 2019) | mind. 5 |
| POST | 11 (Verlust 2014) | mind. 2 |
| PPL | mind. 13 | mind. 2 |
| QNST | 1 (Verlust 2024) | mind. 1 |
| RDY | mind. 8 | leer |
| RGLD | 7 (Verlust 2018) | mind. 4 |
| RH | 12 (Verlust 2012) | mind. 2 |
| RNW | 2 (Verlust 2022) | leer |
| RSG | mind. 16 | mind. 10 |
| RYAAY | mind. 2 | leer |
| SCI | mind. 14 | mind. 6 |
| SENEB | 6 (Verlust 2018) | leer |
| SFD | mind. 7 | mind. 2 |
| SHOP | 2 (Verlust 2022) | 2 |
| SMCI | mind. 14 | mind. 9 |
| SPGI | mind. 16 | mind. 1 |
| SQM | mind. 8 | leer |
| STX | 2 (Verlust 2023) | mind. 1 |
| STZ | mind. 15 | mind. 8 |
| SVM | mind. 8 | leer |
| TGLS | 13 (Verlust 2012) | mind. 13 |
| TRGP | 4 (Verlust 2020) | mind. 4 |
| TRU | mind. 12 | mind. 11 |
| TS | 5 (Verlust 2019) | 5 |
| TTMI | 12 (Verlust 2012) | mind. 2 |
| UHAL | mind. 12 | mind. 7 |
| ULTA | mind. 14 | mind. 11 |
| VEEV | mind. 12 | mind. 5 |
| VFS | 0 (Verlust 2024) | leer |
| VIST | 4 (Verlust 2020) | leer |
| VLRS | 4 (Verlust 2020) | leer |
| VMI | mind. 14 | mind. 5 |
| VVV | mind. 9 | mind. 4 |
| WCN | 13 (Verlust 2011) | mind. 13 |
| WIX | 1 (Verlust 2023) | mind. 1 |
| WLFC | mind. 14 | leer |
| WSM | mind. 14 | mind. 7 |
| WST | mind. 15 | mind. 14 |
| WTW | 11 (Verlust 2012) | mind. 3 |
| WWW | 1 (Verlust 2023) | mind. 1 |
| XPEV | 0 (Verlust 2020) | leer |
| ZTS | mind. 12 | mind. 11 |
| ZWS | mind. 14 | mind. 5 |
