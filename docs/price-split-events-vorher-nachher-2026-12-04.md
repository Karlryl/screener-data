# 12-Monats-Kursänderung mit Yahoos Split-Ereignissen: Vorher/Nachher (04.12.2026)

**Auf einen Blick:** Mit den Split-Ereignissen von Yahoo kommen alle sechs Zeilen zurück, die #166 zurückhielt: Shimamura (8227.T) bereinigt mit −6,1 %, die fünf echten Kursstürze bzw. -sprünge mit ihrem Wert. Eine bisher gezeigte Zeile wird dafür zurückgehalten (558.SI, Kursreihe nur teilweise bereinigt). Unter den 1.280 abgerufenen Board-Zeilen sinkt die Zahl der leeren Werte (`jump`) von 17 auf 12: 6 kommen zurück, 1 wird neu zurückgehalten.

- Gleicher Stand für beide Seiten: Kursspeicher der Spitze von main (`_meta.updatedAt` 2026-12-04T04:34Z), Datentag 2026-12-04. Vorher = `lib/price12m.js` von #166 ohne Ereignisse, nachher = dieselbe Funktion mit den Ereignissen eines frischen Abrufs vom 04.12.2026 (derselbe Chart-Aufruf wie im Tageslauf).
- Abgerufen wurden die 17 Board-Zeilen mit `jump` und die 1.263 gezeigten Board-Zeilen mit einem Tagessprung nahe einem üblichen Split-Verhältnis außerhalb der #166-Liste (3:2, 5:4, 4:3, 5:2 …), zusammen 1.280 Ticker (1 Abruffehler). Die übrigen 8.423 Board-Zeilen können sich nur durch einen Split mit anderem Verhältnis ändern, gemessen wurde das nicht.

## Die sechs Zeilen aus #166

| Ticker | Board | Vorher | Nachher | Grund |
|---|---|---|---|---|
| 8227.T | full/consumer-discretionary | jump | −6,1 % | Yahoo meldet den Split 3:1 zum 19.02.2026, die Reihe springt am 18.02. (Verhältnis 0,336): bereinigt |
| PRIM | full/industrials | jump | −43,1 % | keine Split-Meldung im Abruf, also echter Kurssturz (06.05.2026) |
| GRAL | full/health-care | jump | +6,5 % | keine Split-Meldung, echter Kurssturz (20.02.2026) |
| WGS | full/health-care | jump | −61,0 % | keine Split-Meldung, echter Kurssturz (05.05.2026) |
| GPCR | survival | jump | −34,3 % | keine Split-Meldung, echter Kurssprung (08.12.2025) |
| ATVK | full/industrials | jump | −79,3 % | gemeldet ist nur der Reverse-Split 1:1.200 vom 20.01.2026, den die Reihe schon bereinigt hat; der Sprung vom 16.01. passt nicht dazu und gilt als echte Bewegung |

Gegenprobe 8227.T: Nikkei zeigt den Schluss vom 04.12.2026 mit 3.394 Yen wie der Speicher, und den Jahresschluss 2025 split-bereinigt mit 3.406,7 Yen, also 10.220 / 3 (Yahoo-Rohkurs vom 30.12.2025: 10.220). Der Speicher führt Yahoos adjclose, also mit Dividenden: Start 10.845,9 / 3 = 3.615,3, Änderung −6,1 %. Nur nach Kursen (Rohschluss 11.080 / 3 = 3.693,3) wären es −8,1 %; die Differenz sind die Dividenden, wie bei allen anderen Zeilen. Vorher stand dort falsch −68,7 % (#151), mit #166 nichts.

## Weitere geänderte Zeile

| Ticker | Board | Vorher | Nachher | Grund |
|---|---|---|---|---|
| 558.SI | semiconductors, full/semiconductors | +67,6 % | jump | Gratisaktien 1 für 4 zum 09.01.2026 (SGX-Meldung, von Yahoo als Split 5:4 geführt). Yahoos adjclose ist nur teilweise bereinigt: bis 31.12.2025 schon auf neuem Niveau, 02. bis 07.01.2026 roh (Anstieg 1,268 am 02.01., Rückgang 0,789 am 08.01.). Eine Bereinigung aller Kurse vor dem Sprung hätte den Dezember doppelt bereinigt (+109,5 % statt richtig rund +67,6 %); bei so einer gemischten Grundlage wird der Wert zurückgehalten. Die alten +67,6 % waren richtig, weil Anfang und Ende des Fensters auf derselben Grundlage stehen. |

Regel dazu (Grundsatz: lieber ein leeres Feld als ein falsches): Bereinigt wird nur, wenn der ganze Fensterteil vor dem Sprung nachweislich auf einer einheitlichen, unbereinigten Grundlage steht. Bewegt sich die Reihe dort an einem Tag um die Hälfte des Split-Faktors oder mehr (gemessen im Logarithmus, für 5:4 also ab etwa ±12 %), kann dort eine Teilbereinigung enden; dann bleibt der Wert leer (`jump`). Dasselbe gilt, wenn zwei Sprünge zum selben Ereignis passen. Die Ereignisse zählen außerdem nur, wenn sie aus demselben Abruf stammen wie der neueste Kurs der Reihe; eine ältere Ereignisdatei (etwa weil ihr Neuschreiben scheiterte) gilt als unbekannt. Eine Teilstück-Bereinigung, die 558.SI wiederherstellen könnte, ist ein möglicher Folgeauftrag, nicht Teil dieses PR.

Nachmessung am selben Abend (04.12.2026, ein Abruf für Kurse und Ereignisse zusammen, wie im Tageslauf, auf dem Speicher von oben): 8227.T −6,1 %, PRIM −46,4 %, GRAL +3,2 %, WGS −62,8 %, GPCR −39,1 %, ATVK −79,7 %, 558.SI leer (vorher +64,7 %). Die Werte weichen von der Tabelle oben ab, weil der Abruf einen neueren Kurs enthält.

## Was nicht bereinigt wird

Drei Ereignisse unter Faktor 1,2 hätten im ersten Messlauf einen gewöhnlichen Tag „bereinigt“: 006800.KS (1,007:1, die Reihe war bei Yahoo schon bereinigt, die Bereinigung hätte doppelt gezählt), 5286.KL (203:200) und MOD (1086:1000, Art des Ereignisses nicht geprüft). Solche kleinen Ereignisse bereinigen deshalb nie; die Zeilen bleiben wie vorher (+23,1 %, +96,0 %, −6,0 %).

Weiter zurückgehalten (`jump`) bleiben 11 Zeilen mit einem Tagessprung über Faktor 3, den kein gemeldeter Split erklärt. Vier davon haben eine Split-Meldung, die nicht passt: 6949.TW (20:1 zum 27.08., Sprung erst drei Handelstage später am 01.09.), EMBJ (4:1 zum 16.11., Sprung 0,240 statt 0,25, also 4 % daneben), KRSA (1:7 zum 09.09., Sprung am 01.04.) und 1566.HK (1:10 zum 07.08., dazu mehrere Fehlkurse mit Faktor 10). Zurückhalten ist hier richtig, weil eine Bereinigung auf Verdacht falsche Zahlen zeigen könnte.

## Nachmessung 13.12.2026 (nach dem Merge von main)

Gleicher Datentag für beide Arme: Kursspeicher von main (`_meta` vom 12.12.2026), je Kandidat ein frischer Abruf über den Abrufweg dieses Zweigs (Kurse und Split-Ereignisse zusammen, wie im Tageslauf), dann auf genau dieser Reihe die 12-Monats-Änderung mit dem Code von main (ohne Ereignisse) und mit dem Code dieses Zweigs (mit den Ereignissen des Abrufs), Datentag 13.12.2026. Kandidaten: alle 9.121 Board-Ticker des Exports vom 12.12.2026, die bei main leer (`jump`) sind oder im 12-Monats-Fenster einen Tag nahe einem Split-Verhältnis (6:5, 5:4, 4:3, 3:2, 2, 5:2, 3, 4, 5, 10 und Kehrwerte, ±3 %) haben: 2.416 Ticker, 0 Abruffehler.

| Ticker | Board (Rang 12.12.) | main | dieser Zweig |
|---|---|---|---|
| 8227.T | full/consumer-discretionary (542) | leer (jump) | −5,3 % (Split 3:1 zum 19.02.2026 bereinigt) |
| PRIM | full/industrials (1003) | leer (jump) | −53,0 % |
| GRAL | full/health-care, unprofitable (198) | leer (jump) | +5,7 % |
| WGS | full/health-care (479) | leer (jump) | −68,1 % |
| ATVK | full/industrials, unprofitable (121) | leer (jump) | −82,7 % |
| 558.SI | full/semiconductors und semiconductors (62) | +47,5 % | leer (jump, gemischte Grundlage) |

Alle anderen 2.410 Kandidaten zeigen in beiden Armen denselben Wert. GPCR (survival) ist seit dem 12.12. auch bei main gezeigt, weil der Sprung vom 08.12.2025 aus dem 12-Monats-Fenster gefallen ist; die Erwartung dazu ist gestrichen. Weiter leer bleiben 10 Zeilen (CMRF, OPA.JO, 6949.TW, KRSA, CDLR, EMBJ, 2020.OL, KELYB, 558.SI, 1566.HK). Skript: `C:\Users\Anwender\.codex\t\pr-rueckstau\pr168-remeasure.js`, Ergebnis `pr168-remeasure-2026-12-13.json`.
