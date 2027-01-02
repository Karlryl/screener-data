> **Auf einen Blick: Kassenreichweite und Warnlampe rechnen wieder, aber nur noch mit Kasse samt kurzfristigen Geldanlagen aus einem einzigen Jahresbericht. Die Zahlen kommen nach und nach zurück, sobald eine Firma neu abgerufen wurde.**
>
> * Am ersten Tag ändert sich nichts gegenüber dem Zwischenstand vom 28.12.2026. Jede Firma mit Geldabfluss hat eine leere Reichweite und den Vermerk, dass die Lampe nicht beurteilbar ist.
> * Nach allen Abrufen tragen in SURVIVAL nach der Stichprobe 105 von 108 Firmen wieder eine Zahl. 35 Lampen sind an. Vorher waren es 66, davon gehen 29 aus, weil das Geld nach der Stichprobe länger reicht, und 2 bleiben offen.
> * Kein Score und kein Rang außerhalb von SURVIVAL ändert sich.
>
> Entwurf zur blinden Prüfung, noch keine Freigabe.

## Was falsch war

Der Screener hat nur die reine Kasse gelesen. Viele Biotechnologiefirmen halten ihr Geld aber in kurzfristigen Anleihen und sahen deshalb fast mittellos aus.

| Firma | Kasse | Kasse und kurzfristige Anlagen | Abfluss im Jahr | Reichweite alt | Reichweite richtig |
|---|---:|---:|---:|---:|---:|
| Enliven (ELVN) | 98,9 Mio. | 462,6 Mio. | 70,5 Mio. | 5,6 Quartale | 26,3 Quartale |
| Joby (JOBY) | 240,8 Mio. | 1.407,9 Mio. | 563,8 Mio. | 1,7 Quartale | 10,0 Quartale |
| Ionis (IONS) | 372,3 Mio. | 2.677,4 Mio. | 325,7 Mio. | 4,6 Quartale | 32,9 Quartale |

Alle Beträge in US-Dollar zum 31.12.2025, am 27.12.2026 bei Yahoo abgerufen.

## Die Regel

* **Ein Bericht, ein Urteil.** Bei Firmen mit Geldabfluss wird die Antwort des Anbieters direkt nach dem Abruf einmal geprüft. Kasse, kurzfristige Anlagen und Geldfluss müssen aus demselben und dem neuesten Jahresbericht stammen. Das Ergebnis wird als eigenes Feld gespeichert, und nur dieses Feld bestimmt ihre Reichweite und ihre Lampe.
* **Im Zweifel leer.** Fehlt bei einer Firma mit Geldabfluss eine nötige Angabe, ist ein Datum unlesbar, widersprechen sich die Teile der Bilanz oder gibt es schon einen neueren Bericht, bleibt das Feld leer und die Zeile trägt den Vermerk „nicht beurteilbar“. Ein älteres Jahr springt nie ein.
* **Zu alt gilt nicht.** Liegt das Ende des neuesten Berichts beim Abruf mehr als 550 Tage zurück, wird nicht gerechnet.
* **Die Lampe** ist an, wenn das Geld weniger als 8 Quartale reicht. Genau 8 Quartale gelten nicht als kurz.
* **Ohne Geldabfluss** bleibt alles wie bisher, in SURVIVAL steht 9999 für unbegrenzt.

## Was die Regel kostet

Grundlage sind die gespeicherten Firmendateien und die veröffentlichten Listen vom 26.12.2026. Für die letzte Spalte lief die Antwort des Anbieters vom 27.12.2026 (nur die Bilanz) durch den echten Abrufweg. Der Geldfluss stammt dabei aus den gespeicherten Dateien.

| SURVIVAL, 108 Firmen mit einer Zahl am 26.12. | 26.12.2026 | Erster Tag | Nach allen Abrufen |
|---|---:|---:|---:|
| Reichweite als Zahl | 108 | 0 | 105 |
| Lampe an | 66 | 0 | 35 |
| Lampe aus, weil das Geld nachweislich reicht | 42 | 0 | 70 |
| offen, mit Vermerk | 0 | 108 | 3 |

* **Offen bleiben drei Firmen.** Bei BRVE liefert der Anbieter die nötige Zeile nicht. Bei OICT ist der neueste Geldfluss leer. Bei TRAX ist die Ergebnisrechnung schon ein Jahr weiter als Bilanz und Geldfluss.
* **Die Rückkehr dauert.** Nach dem 30-Tage-Takt sind 7 dieser Firmen sofort fällig, 15 innerhalb von 7 Tagen, 38 innerhalb von 14 Tagen und alle innerhalb von 30 Tagen. Fällig heißt nicht abgerufen, denn jede Nacht hat nur Platz für eine begrenzte Zahl von Abrufen.
* **Manche warten länger.** Bei 139 von 16.095 Firmen wurde der letzte Abruf der Bilanzdaten zurückgewiesen, meist wegen fehlender oder älterer Umsatzangaben. Dort kommt das Feld erst, wenn ein Abruf wieder angenommen wird. Unter den 108 Firmen betrifft das nur BRVE.
* **Firmen ohne Geldabfluss bleiben, wie sie sind.** Ist der neueste Geldfluss lesbar und nicht negativ, spielt die übrige Bilanz keine Rolle. Nur wo der neueste Geldfluss selbst keinen lesbaren Betrag oder kein lesbares Datum hat, kommt der Vermerk „nicht beurteilbar“ dazu. Nach den gespeicherten Dateien betrifft das 11 von 12.419 Firmen, keine davon steht in SURVIVAL.
* **In der ganzen Stichprobe** von 292 Firmen gab es nach den Abrufen 240 Zahlen, und keine weicht von der Zeile des Anbieters ab. 51 Firmen blieben offen, 24 davon ohne jede Angabe zum Geldfluss.

## Grenzen

* Bei Firmen ohne Geldabfluss wird nicht geprüft, ob es schon einen neueren Bericht gibt. Dort kann „unbegrenzt“ wie bisher auf einem älteren Jahr beruhen. Nach den gespeicherten Dateien zeigt die Ergebnisrechnung bei etwa 255 von 12.419 Firmen schon ein neueres Jahr als der Geldfluss.
* Ob ein Bericht zu alt ist, wird nur beim Abruf geprüft. Wird ein späterer Abruf zurückgewiesen, bleibt die gespeicherte Datei mit ihrem damaligen Urteil stehen, auch wenn sie dadurch älter wird.
* Lässt der Anbieter den neuesten Jahresbericht ganz weg, merkt der Screener das nur, wenn die Ergebnisrechnung, die zweite Antwort des Anbieters oder die gespeicherte Datei das neuere Jahr zeigt. Fehlt es überall, fällt es erst nach 550 Tagen auf.
* Die Stichprobe enthält nur die Bilanz. Ob die Geldflüsse von heute noch den gespeicherten entsprechen, wurde nicht geprüft.
* Das Feld braucht etwa 110 Zeichen je Firma, zusammen rund 1,8 MB. Es enthält nur veröffentlichte Beträge börsennotierter Firmen.
