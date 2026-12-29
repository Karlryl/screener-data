# Refuted figures: the table, the report and the days to look

`configs/refuted-figures.json` is the only place that empties a figure because its trailing revenue is wrong (28.12.2026). An automatic rule was built first and refused in review: an amended annual report, a missing balance-sheet tag and a second small sale each misled it. So a person checks, the table empties, and the detection only reports.

## The error
Trailing revenue = last fiscal year + months of this year - same months of last year. A business sold after the annual report is still in the fiscal year, but the newest report prints last year's months without it. The sum then belongs to no company. The same happens when a firm changes how it reports revenue (BILL).

## How a row works (`lib/refuted-figures.js`, called by `scripts/fcf-ttm-overlay.js apply`)
- It acts on its `listings` only, never on a firm with the same revenue (Marriott and Resideo both have 7,581.0 m USD).
- A store row (SEC, Yahoo) names its own period: the row acts while the period end agrees within 20 days and the revenue within 0.5 %. A new report or a repaired sum ends it; nobody has to remove it.
- A packet names no period for its trailing revenue, only the newest end of its quarter list. That list can be one report ahead of the revenue (Hecla on 06.08.2026), one behind, or empty. So the ratios of the packet (P/S, EV/Sales, gross and EBITDA margin) stay empty whenever its revenue is the refuted sum itself, within one part in a million, whatever quarter the packet names, also with none. The sentence names the period of the row. A revenue that is only near the sum (within 0.5 %) needs the same quarter. Any other revenue of the packet is shown (for BILL see `yearLeg`).
- Why one part in a million: Yahoo stores the revenue rounded to single precision. On 27.12.2026 the 18 listings lay at most 0.033 parts in a million from the filed sum. Of 10,503 listings with five quarters none had two successive trailing revenues that close. The row acts on its own listings only, so another firm with the same amount is not touched.
- `fits`: for the same period a margin on a revenue that does not belong to the reported cash flow stays empty too.
- `yearLeg` (BILL only): the fiscal year to 30.06.2026 is the first summand until August 2027, so the sums to 31.12.2026 and 31.03.2027 are mixed again. A quarter end proves nothing here, because the quarter list of a packet can be ahead of its revenue or behind it. The ratios of the packet are shown only for
  - a checked `right` revenue,
  - the SEC sum less `offset`, or the SEC sum itself once it starts from another year (a newly printed one, or the year to 30.06.2027),
  - from the report of August 2027 on also the revenue of the Yahoo row, unless it is the SEC sum that still starts from the refuted year,
  - the revenue of the fiscal year itself while the packet names 30.06.2026 as its newest quarter end and no store is already on a period between that day and 30.06.2027. Without a quarter end in the packet it stays empty.

  Everything else stays empty with a sentence, until one of the two stores has the period. The sentence names a period only while packet, SEC entry and Yahoo row agree on it. This proof is asked after August 2027 too, so after each report the ratios can be empty until packet and one store are on the same period. It ends when a person takes the row out: possible once the packets of all three listings (BILL, 0M5.DE, 1BILL.MI) carry the revenue to 30.06.2027 and the SEC entry proves it. The report does not remind of it. "ended" in the report speaks of the SEC entry only.
  The FCF margin of a Yahoo row for a period in the window needs the SEC entry of that period and its sum: less `offset`, or as it stands once it starts from a newly printed year.
- The emptied field has the form of a hand-table hold with one German sentence; every reader treats it as missing.

## Gross margin (`margins`)
A row of a firm that sold a business empties the gross margin only with its own proof: the margin of the filings, term by term, lies more than 2 points away from the vendor's. A vendor that repairs the margin keeps it. Hecla has a row for this field alone, its other ratios are held by the hand table.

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
A person starts the report, nothing starts it by itself. First on **Monday 01.02.2027** (the first Monday of February), then every Monday until mid-April, the last time on **Thursday 15.04.2027**. Most annual reports for 2026 appear in these weeks, and most rows end with them; in 2026 the last reports for the calendar year 2025 came on 12.03. (EverCommerce, in the table) and 10.04. (ASP Isotopes, watched), and they reach the packets some days later. Once more on Monday 23.08.2027 for BILL.

    node scripts/refuted-figures-report.js --scan

It reads the committed stores and, with `--scan`, the filed data of about 1,700 US firms (one request each, `SEC_CONTACT` must be set). It writes nothing and is no gate. The daily run never calls it, and no program that writes a figure loads the detection.

**A firm under "Not checked yet":** open the newest 10-Q, note on discontinued operations, and the last 10-K.
1. The firm still owns the business at the period end, or the fiscal year already leaves it out: add an entry to `looked` with period and one sentence.
2. The sum mixes both: add a row. `parts` are the four filed amounts and the sold business's revenue in the current months, `right` the revenue on one basis with its distance of more than 2 %, `sources` the report, page, link and quote. The loader refuses a row whose amounts do not give the refuted sum. FCF margin belongs into `fields` only when the right margin is worked out and lies more than 2 % away. Then the usual review.
3. The right revenue cannot be worked out: `looked`, with that sentence.

**A firm under "Three-year growth not checked yet":** its business left in 2026 and the annual report for 2026 is in. The years 2024 to 2026 are now without the business, 2023 is as first filed. Open both annual reports, add a `growth` row or an entry in `growthLooked`. A firm already in the growth table comes back here when its newest year has moved on and its new oldest year still stands as first filed ("on the old basis"). `middleYear` and `middleYears` hold the amounts for that comparison. For the nine rows without such amounts the report names the firm in any case and says so. The report only names, the growth is shown until a row is added: on 28.12.2026 this concerned Markel alone, whose packet still had 2023 and 2024 on the old definition.

**"year ends missing, filter shows no growth":** the packet does not say when its years end. The filter then shows neither a growth nor the sentence, and nobody can say whether the row has ended. Look again the next Monday. Watched firms without a year end are named in a line of their own.

**A row that ended:** the new report is read and neither a Yahoo row nor a packet of the listings read still carries the old sum. Nothing to do, the row stays as a record (BILL: see `yearLeg`).
**"new report, old sum still in …":** nothing to do on the first Monday. The ratios of a packet named there stay empty until the listing is pulled again. Still there a week later: look why the listing is not pulled.
**"the packet still carries the old sum beside another quarter":** the quarter list has moved, the revenue has not. The ratios stay empty, whatever the state of the row says.
**"packet without quarter end, only the refuted amount itself is recognised":** the packet carries another revenue and names no period. It is shown (for BILL only as under `yearLeg`); compare it with `right`.
**"no newer report, look why":** the firm has left the exchange or stopped reporting (Arcosa, last trade 22.10.2026).
**"the new sum mixes two bases again":** a new row for the new period.
