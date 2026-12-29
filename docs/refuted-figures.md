# Refuted figures: the table, the report and the days to look

`configs/refuted-figures.json` empties the three-year revenue growth of firms whose two years stand on different bases (28.12.2026). A person checks the filings and adds a row, the table empties. No rule empties anything by itself, and the report only names firms.

## How a row works (`lib/refuted-figures.js`)
- It acts on its `listings` only, never on another firm with the same revenues.
- The filter leaves the growth out and shows the one German sentence of the row. Every other field stays.
- The loader refuses a row whose amounts do not prove it, and a missing or damaged table. What happens then:
  - A damaged table on main: the blocking tests of the daily run (`Test-Gate blockierend (pre-pull)` in `daily-pull.yml`) fail and stop the run before the pull. Nothing is published, and the files of the day before stay, the filter included.
  - Only the filter step fails (`Build and check filter universe`, fail-soft): it prints a warning, the rest of the day is published, and there is no filter file that day. The job `feed-fill-waechter` then finds no feed and turns red.

## Three-year growth (`growth`, called by `scripts/write-filter-universe.js`)
After a sale the annual report prints the newest three years without the business. The fourth year, the oldest one of the growth, stays as it was first filed, with the business. A row acts only while both year ends agree within 20 days and both revenues within 0.5 %, so the next annual report ends it.
What a row has to prove is that the two years stand on different scopes: the newest report shows the business as discontinued, the oldest year stands as first filed, and it holds the business. The last part is normally its printed revenue in that year (more than 2 % of it). `left.covers` says what the printed amount is:
- `exact`: the business itself. Either the filing prints the oldest year without it (`oldestWithout`), or a year printed twice differs by exactly this amount (`middleYear`).
- `segment`: the segment the filing names as the one that left; a small part stayed.
- `at least`: only a part of what left is printed.
- `named`: no filing found prints the amount. The report on the oldest year itself names the business as working, and a year printed twice shows its weight (`middleYear`). Five sources. The sentence says that the amount is missing and invents none.
The business need not be sold yet. What counts is that the newest year is printed without it.
The revenue of a whole product line that also holds business that stayed is never given as the amount. A purchase is no reason either: growth by purchase is growth.

## Days to look
A person starts the report, nothing starts it by itself. First on **Monday 01.02.2027** (the first Monday of February), then every Monday until mid-April, the last time on **Thursday 15.04.2027**. Most annual reports for 2026 appear in these weeks, and most rows end with them; in 2026 single reports of these firms came as late as 05.03. and reach the packets some days later. Once more on Monday 23.08.2027 for BILL.

    gh run download <run id> -R Karlryl/screener-data -n snapshots -D <folder outside the repository>
    node scripts/refuted-figures-report.js --dirs=<folder with the packets>

It reads the packets of that data day. It writes nothing and is no gate, and the daily run never calls it. Without any packet it stops with an error, and firms without a packet are named, watched firms without a year end too.

**A firm under "Three-year growth not checked yet":** its next annual report is in, and the reason stands at the end of the line.
- A firm of `growthWatch`: a business left or was put up for sale in 2026, or the revenue rule changed. If it left, the years 2024 to 2026 are now without the business, 2023 is as first filed. Open both annual reports, add a `growth` row or an entry in `growthLooked`.
- "the oldest year is not on the new basis": the row ended, but the packet still holds the year that is now the oldest in another amount than the newest report prints. The growth shown then compares two bases again. Add a `growth` row for the new pair of years. This is expected for Markel: on 26.12.2026 its packet still had 2023 with 15,803.6 and 2024 with 16,620.8 m USD on the old definition, the annual report of 26.02.2026 prints 14,279.6 and 14,813.5 (`growthReprinted`).

The second check needs a year printed twice in the table. Nine rows have none (Callaway, DuPont, Teleflex, Genesis Energy, ePlus, BrightSpring, Cryoport, Griffon, EverCommerce); on 26.12.2026 their packets already held the next oldest year as printed anew.

**"year ends missing, filter shows no growth":** the packet does not say when its years end. The filter then shows neither a growth nor the sentence, and nobody can say whether the row has ended. Look again the next Monday.

**A row that ended:** nothing to do unless the firm also stands under "not checked yet". The row stays as a record.
