# Betriebsergebnis mit vertauschtem Vorzeichen: Vorher/Nachher am Datentag 19.12.2026

> **Auf einen Blick**
>
> Bei 21 Firmen auf den vollständigen Boards nannte der Anbieter ein Betriebsergebnis mit dem falschen Vorzeichen oder einem falschen Betrag. Jetzt steht dort der Wert aus dem Abschluss oder ein leeres Feld mit Grund.
>
> * SOLV Energy (MWH) steigt im Versorger-Board von Rang 112 auf 2 (Score 59,8 auf 90,5), LandBridge (LB) im Energie-Board von 11 auf 9.
> * Capital Maritime (CMFC.AT) macht Gewinn und wechselt vom Board der unprofitablen Industriefirmen (Rang 35) auf das der profitablen (Rang 132).
> * 390 andere Zeilen ändern ihren Score um höchstens 0,5 Punkte, acht davon um mehr als 0,3. Keine andere Firma kommt hinzu oder fällt weg.

## Ursache

Yahoo liefert das Betriebsergebnis zweimal: wie gemeldet (`totalOperatingIncomeAsReported`) und selbst berechnet (`operatingIncome`). `pull-yahoo.js` nimmt zuerst den gemeldeten Wert, das bleibt richtig. In einzelnen Zeiträumen trägt er aber das falsche Vorzeichen. Beispiel SOLV Energy, drittes Quartal 2026: Der Anbieter nennt −142,2 Mio. USD, im Quartalsbericht an die SEC stehen 142,2 Mio. USD Gewinn.

Verglichen wurden beide Werte bei 8.945 Notierungen (22.12.2026, 27 Abrufe schlugen fehl). Wo sie sich deutlich widersprachen und eine US-Firma auf einem Board steht, wurde der Abschluss gelesen.

## Zwei Schritte

1. **Handtabelle, 36 Zellen bei 21 Firmen** (`configs/financial-known-cases.json`, Kennung `2026-12-22-betriebsergebnis`), jede mit Fundstelle und Zitat. Dreiunddreißig tragen den Betrag aus dem Abschluss, drei bleiben leer. Die Zweitnotierungen von Sunbelt (SUNB.L), Ivanhoe Electric (IE.TO) und AeroVironment (AVAV.SW, 1AVAV.MI) bekommen dieselben Zellen. Bei Ivanhoe Electric (IE) stammt der Gewinn des ersten Quartals 2026 (96,8 Mio. USD) aus dem einmaligen Verkauf eines Projekts, eine Marge daraus wäre irreführend. Bei Nxera (4565.T) liefert der Anbieter für das erste Quartal 2026 das Vorjahresquartal und rechnet damit auch das zweite Quartal falsch, beide bleiben leer. Bei Sunbelt ist im Quartal bis 31.10.2025 zusätzlich der Bruttogewinn berichtigt (1.205 statt 2.494 Mio. USD), ebenso im Geschäftsjahr bis 30.04.2023 (4.128 statt 8.115,9 Mio. USD, dazu das Betriebsergebnis 2.446 statt 2.522 Mio. USD). Das falsche Jahr ließ die Bruttomarge von 84 auf 38 % einbrechen und drückte den Score. Neu ist die Kennzeichnung `cellOnly`: Sie berichtigt genau einen Zeitraum, die übrigen Werte der Reihe bleiben beim Anbieter.
2. **Regel beim Abruf:** Nennt der Anbieter praktisch denselben Betrag einmal mit Plus und einmal mit Minus, und trägt weder das EBIT noch das Nettoergebnis das gemeldete Vorzeichen, bleibt das Feld leer, bis der Abschluss gelesen ist. Der Hinweis nennt den Zeitraum. Stützt einer der beiden Werte die Meldung, bleibt sie stehen. Heute trifft die Regel nur Zeiträume, die schon in der Handtabelle stehen; sie schützt vor neuen Fällen.

Die erste Fassung der Regel nahm Bruttogewinn minus Betriebskosten als Beleg. Daraus rechnet der Anbieter aber gerade seinen eigenen Wert, der Beleg lief im Kreis. Sie hätte vier richtige Werte geleert. Alle vier sind jetzt an den Abschlüssen geprüft und bleiben stehen: 002131.SZ (2022: −608,6 Mio. CNY), 688090.SS (drittes Quartal 2026: 4,4 Mio. CNY, neun Monate minus Halbjahr), TKCC.DE (Geschäftsjahr bis 30.09.2023: 31 Mio. EUR) und 5102.KL (2024: 796,0 Mio. MYR, aus Gewinn vor Steuern, Finanzkosten und Beteiligungsergebnis gerechnet, eine eigene Zeile druckt die Firma nicht).

Nicht erkannt werden falsche Beträge ohne Spiegelbild. Sechs Betriebsergebnisse dieser Art stehen in der Tabelle: LandBridge (viertes Quartal 2025: 34,1 statt 202,9 Mio. USD), Worthington Steel (Quartal bis 31.05.2026: −74,5 statt 71,7 Mio. USD), AeroVironment (Quartal bis 30.04.2026: 56,9 statt −32,5 Mio. USD), Sunbelt (Quartal bis 31.10.2025: 683 statt 704,4 Mio. USD; Geschäftsjahr bis 30.04.2023: 2.446 statt 2.522 Mio. USD) und Nxera (zweites Quartal 2026, leer).

## Ränge und Scores

Datentag 19.12.2026, gleiche Rechnung mit und ohne Berichtigung, jeweils auf dem Stand von PR #228. Die Regel beim Abruf ist auf die gespeicherten Datenpakete angewandt.

| Firma | Board | Rang | Score |
|---|---|---|---|
| MWH SOLV Energy | Versorger | 112 → 2 | 59,8 → 90,5 |
| LB LandBridge | Energie | 11 → 9 | 81,3 → 83,4 |
| CMFC.AT Capital Maritime | Industrie | unprofitabel 35 → profitabel 132 | 62,8 → 75,7 |
| AIA.AT Flughafen Athen | Industrie | 155 → 285 | 73,7 → 67,4 |
| SUNB Sunbelt Rentals | Industrie | 1015 → 811 | 47,2 → 52,0 |
| SCSC ScanSource | Technik-Hardware | 337 → 362 | 43,0 → 41,5 |

Ohne Änderung im Score: ALH, ATVK, AVAV, GDYN (Rang 24), IE, INVA, MAZE, NATL, PD, PPLI, REF, SARO, SN, WS und 4565.T. Bei ihnen ändert sich nur das gezeigte Betriebsergebnis.

**Warum SOLV Energy so weit springt:** Der Anbieter nannte für 2022 einen Betriebsgewinn von 82,3 Mio. USD, laut Börsenprospekt war es ein Verlust. Mit dem falschen Jahr wechselte die Reihe zweimal zwischen Gewinn und Verlust (2022 plus, 2023 minus, 2024 plus). Das wertet das Modell als stark schwankendes Geschäft und kürzt den Score um ein Drittel. Richtig ist ein einziger Wechsel von Verlust zu Gewinn, damit entfällt die Kürzung. Das falsche dritte Quartal 2026 spielt für den Sprung kaum eine Rolle: Der Score vor der Kürzung ändert sich nur wenig (85,9 auf 86,7).

## Erwartungen für den Tageslauf

Vier Einträge ab dem 24.12.2026 (`data-health/erwartungen/pr233.json`): die Scores von MWH, CMFC.AT und AIA.AT und der Rang von LB.

## Was offen bleibt

- 4565.T: Auch der Umsatz der ersten beiden Quartale 2026 ist beim Anbieter falsch verteilt (6.644 und 12.266 statt 11.256 und 7.654 Mio. JPY); die Summe stimmt. Dasselbe gilt für den Bruttogewinn (5.029 und 10.599 statt 10.137 und 5.491 Mio. JPY). Beides ist hier nicht berichtigt.
- SUNB, Quartal bis 31.10.2025: Das Nettoergebnis beim Anbieter ist 425,1 statt 436 Mio. USD, im Geschäftsjahr bis 30.04.2023 sind es 1.617,7 statt 1.605 Mio. USD. Beides ist hier nicht berichtigt.
- INVA, Jahr 2022: Der Anbieter nennt −36,9 Mio. USD, die Firma druckt für 2022 keine Zeile „Betriebsergebnis“. Woher der Wert stammt, ist ungeklärt.
- Kommt ein neuer falscher Betrag ohne Spiegelbild, fällt er nicht auf. Auch ein falsches Spiegelbild bleibt stehen, wenn ein Sondereffekt das EBIT oder das Nettoergebnis auf die falsche Seite zieht. Das traf 2 der 26 Spiegelbilder in der Tabelle (PPLI, zweites Quartal 2026, und ATVK 2023); beide löst die Tabelle.
- Außerhalb der USA wurden nur die Notierungen mit Spiegelbild geprüft, nicht jede Abweichung.
