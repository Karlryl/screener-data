# NSE-Originalausschnitte für B10

Die bereitgestellten Live-Dateien wurden am 12.11.2026 abgerufen. `manifest.json` nennt die Originaladressen, SHA-256 der Originale und SHA-256 der XML-Ausschnitte. Der Generator hat vorhandene Elemente unverändert übernommen, keine Werte nachgebaut.

- Zwei Firmen, jeweils Konzern-, Einzelabschluss- und Governance-Datei für September 2026.
- Die vollständigen Listen behalten sämtliche Einträge; entfernt wurden nur für diese Prüfung nicht benötigte Felder wie PDF-Größe und HTML-Adresse.
- Die XML-Ausschnitte behalten Umsatz, Gesamtincome, Kapital, Währung, Rundungsstufe, Konzernkennzeichen, Symbol und die zugehörigen Perioden und Einheiten. Die große Lupin-Einzelabschlussdatei wurde von 1.712.984 auf 3.863 Byte gekürzt.
- `yahoo-2026-11-11.json` enthält unveränderte Quartalswerte, Perioden und Umrechnungsfaktoren aus den gesicherten Snapshots des Datenstands 11.11.2026 sowie den SHA-256 jedes Originals.
- `cohort-2026-11-11.json` enthält die 84 eindeutigen Ticker aus den Gruppen `IN_jun_snapHasSep` (68) und `IN_jun_mrqSep` (16) des ursprünglichen Befunds. Es ist eine feste Vergleichsauswahl, keine laufende Beobachtungsliste.

`fetch-nse-quarters.js --offline=tests/fixtures/nse-quarters` importiert ausschließlich mitgelieferte Dateien, ohne Netzersatz. Die älteren Quartalsdateien stehen in den Listen, sind aber nicht Bestandteil dieses Pakets. Deshalb bleiben zwölf ältere Konzernquartale offen. Der erste Live-Lauf prüft die aus Ausschnitten gespeicherten Meldungen erneut am vollständigen Original.

Die Dateinamen der Kontexte entscheiden nichts. Beide Septembermeldungen weisen für den Quartalsumsatz ausdrücklich den Zeitraum 01.07.2026 bis 30.09.2026 aus. Der Halbjahreskontext beginnt am 01.04.2026 und wird nicht verwendet. `RevenueFromOperations` ist die Umsatzzeile; `Income` wird nicht als Ersatz gelesen. `LevelOfRounding` ist nur die Darstellungsstufe, der Umrechnungsfaktor der Rohwerte bleibt 1.

## W7-Messung (05.12.2026): vollständige Originaldateien

Für `tests/nse-restatement-shadow.test.js` liegen vier unveränderte Konzern-Dateien aus dem NSE-Archiv (`https://nsearchives.nseindia.in/corporate/xbrl/<Name>`); ihr SHA-256 ist gleich dem `contentSha256` im Speicher `external-data/exchange-quarters/in.json`.

- `BOSCHLTD-consolidated-original-211115-30Sep2026.xml` = `INTEGRATED_FILING_INDAS_1754607_06112026025523_WEB.xml`, SHA-256 `2e97b76e93fa1b77f3d66565abbe4ec2ea8ee06a64a41bde5bd6166e2880a2e8`. Halbjahr April bis September 148.218 Mio. INR minus Quartal 76.551 ergibt 71.667, gespeichert ist der Juni wie damals gemeldet mit 58.419: rückwirkende Anpassung (+22,7 %).
- `ABB-consolidated-original-213645-30Sep2026.xml` = `INTEGRATED_FILING_INDAS_1757594_13112026060337_WEB.xml`, SHA-256 `e1d5bf6539a7841036b07ca10f22e31df4648300c240c3063501bf4dc0941983`, und `ABB-consolidated-original-181263-30Jun2026.xml` = `INTEGRATED_FILING_INDAS_1706219_31072026062228_WEB.xml`, SHA-256 `0353691d4100c00dd5246033dc0f33a88a44def7e2cd10c33260d30bcd1b113a`. Kalenderjahr, neun Monate ohne Abweichung.
- `APTUS-consolidated-original-209706-30Sep2026.xml` = `INTEGRATED_FILING_NBFC_INDAS_1752989_04112026070448_WEB.xml`, SHA-256 `3f45a90c85a158aa59e07a0bb8ba78d18f5a132d4b3c7395fc7d885877a415e3`. NBFC-Vorlage.
