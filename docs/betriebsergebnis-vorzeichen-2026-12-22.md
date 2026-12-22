# Betriebsergebnis mit vertauschtem Vorzeichen: Vorher/Nachher am Datentag 19.12.2026

> **Auf einen Blick**
>
> Bei 25 Firmen auf den vollständigen Boards nannte der Anbieter ein Betriebsergebnis mit dem falschen Vorzeichen oder einem falschen Betrag. Bei 21 Firmen steht jetzt der Wert aus dem Abschluss oder ein leeres Feld mit Grund, bei vier Firmen leert der nächste Abruf das Feld.
>
> * SOLV Energy (MWH) steigt im Versorger-Board von Rang 112 auf 2 (Score 59,8 auf 90,5), LandBridge (LB) im Energie-Board von 11 auf 9.
> * Capital Maritime (CMFC.AT) macht Gewinn und wechselt vom Board der unprofitablen Industriefirmen (Rang 35) auf das der profitablen (Rang 132).
> * 399 andere Zeilen ändern ihren Score um höchstens 0,5 Punkte, acht davon um mehr als 0,3. Keine andere Firma kommt hinzu oder fällt weg.

## Ursache

Yahoo liefert das Betriebsergebnis zweimal: wie gemeldet (`totalOperatingIncomeAsReported`) und selbst berechnet (`operatingIncome`). `pull-yahoo.js` nimmt zuerst den gemeldeten Wert, das bleibt richtig. In einzelnen Zeiträumen trägt er aber das falsche Vorzeichen. Beispiel SOLV Energy, drittes Quartal 2026: Der Anbieter nennt −142,2 Mio. USD, im Quartalsbericht an die SEC stehen 142,2 Mio. USD Gewinn.

Verglichen wurden beide Werte bei 8.945 Notierungen (22.12.2026, 27 Abrufe schlugen fehl). Wo sie sich deutlich widersprachen und eine US-Firma auf einem Board steht, wurde der Abschluss gelesen.

## Zwei Schritte

1. **Handtabelle, 30 Zeiträume bei 21 Firmen** (`configs/financial-known-cases.json`, Kennung `2026-12-22-betriebsergebnis`), jede Zelle mit Fundstelle und Zitat. Achtundzwanzig tragen den gemeldeten Betrag, zwei bleiben leer. Bei Ivanhoe Electric (IE) stammt der Gewinn des ersten Quartals 2026 (96,8 Mio. USD) aus dem einmaligen Verkauf eines Projekts, eine Marge daraus wäre irreführend. Bei Nxera (4565.T) liefert der Anbieter für das erste Quartal 2026 das Vorjahresquartal. Neu ist die Kennzeichnung `cellOnly`: Sie berichtigt genau einen Zeitraum, die übrigen Werte der Reihe bleiben beim Anbieter, weil sie stimmen.
2. **Regel beim Abruf:** Nennt der Anbieter denselben Betrag einmal mit Plus und einmal mit Minus, und widerspricht Bruttogewinn minus Betriebskosten (ersatzweise das EBIT) dem gemeldeten Vorzeichen, bleibt das Feld leer, bis der Abschluss gelesen ist. Stützt das EBIT den Verlust, bleibt er stehen (Arkema, viertes Quartal 2025: −25 Mio. EUR). Die Regel trifft heute vier Firmen ohne gelesenen Abschluss: 002131.SZ (Jahr 2022), 5102.KL (Jahr 2024), 688090.SS (drittes Quartal 2026) und TKCC.DE (Jahr bis 30.09.2023).

Nicht erkannt werden falsche Beträge ohne Spiegelbild. Zwei davon stehen in der Tabelle (LandBridge, viertes Quartal 2025: 34,1 statt 202,9 Mio. USD; AeroVironment, Quartal bis 30.04.2026: 56,9 statt −32,5 Mio. USD).

## Ränge und Scores

Datentag 19.12.2026, gleiche Rechnung mit und ohne Berichtigung, jeweils auf dem Stand von PR #228. Bei den vier Firmen der Regel ist der nächste Abruf nachgestellt.

| Firma | Board | Rang | Score |
|---|---|---|---|
| MWH SOLV Energy | Versorger | 112 → 2 | 59,8 → 90,5 |
| LB LandBridge | Energie | 11 → 9 | 81,3 → 83,4 |
| CMFC.AT Capital Maritime | Industrie | unprofitabel 35 → profitabel 132 | 62,8 → 75,7 |
| AIA.AT Flughafen Athen | Industrie | 155 → 285 | 73,7 → 67,4 |
| SUNB Sunbelt Rentals | Industrie | 1015 → 933 | 47,2 → 49,1 |
| SCSC ScanSource | Technik-Hardware | 337 → 362 | 43,0 → 41,5 |
| 5102.KL Guan Chong | Basiskonsum | 421 → 441 | 34,8 → 33,3 |
| 688090.SS Risong | Industrie | 825 → 910 | 51,7 → 49,7 |
| TKCC.DE tk accelis | Industrie | 1695 → 1503 | 23,1 → 32,5 |

Ohne Änderung im Score: ALH, ATVK, AVAV, GDYN (Rang 24), IE, INVA, MAZE, NATL, PD, PPLI, REF, SARO, SN, WS, 4565.T und 002131.SZ. Bei ihnen ändert sich nur das gezeigte Betriebsergebnis.

**Warum SOLV Energy so weit springt:** Der falsche Verlust sah wie ein Einbruch nach einem Margen-Hoch aus, und dafür kürzt die Bewertung den Score um ein Drittel. Mit den gemeldeten Zahlen (Betriebsergebnis 142,2 nach 82,8 Mio. USD im Vorjahresquartal, in neun Monaten 204,7 nach 150,2) entfällt diese Kürzung. Der Score vor der Kürzung ändert sich kaum (85,9 auf 86,7).

## Erwartungen für den Tageslauf

Fünf Einträge ab dem 24.12.2026 (`data-health/erwartungen/pr233.json`): die Scores von MWH, CMFC.AT, AIA.AT und TKCC.DE und der Rang von LB. TKCC.DE belegt die Regel beim Abruf und ist erst nach einem vollen Abruf der Firma erfüllt.

## Was offen bleibt

- 4565.T: Der Anbieter liefert für das erste Quartal 2026 auch den Umsatz des Vorjahresquartals (6.644 statt 11.256 Mio. JPY). Das ist hier nicht berichtigt.
- Kommt ein neuer falscher Betrag ohne Spiegelbild, fällt er nicht auf.
- Außerhalb der USA wurden nur die Notierungen mit Spiegelbild geprüft, nicht jede Abweichung.
