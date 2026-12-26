# W17: official annual figures of French listings from DILA's open data (prototype)

Shadow draft for ten firms. No board, export or workflow reads any of this. An empty field with a reason is better than a wrong figure.

## Source, licence, attribution

| | |
|---|---|
| Source | <https://echanges.dila.gouv.fr/OPENDATA/AMF/>: regulated information that issuers deposit with the AMF, published by DILA (info-financiere.gouv.fr) |
| Licence | Licence Ouverte / Open Licence 2.0 (data sheet of DILA, 25 March 2025, page 3; text: <https://github.com/etalab/licence-ouverte/blob/master/LO.md>) |
| Robots | the host has no `robots.txt` (404 on 2026-12-26). The API of www.info-financiere.gouv.fr is closed to robots by its own `robots.txt` and is not used |
| Account, rate limit | none needed, none stated; the prototype aims at one request per second; its first requests on 2026-12-26 were briefly faster |

Attribution line per company, as DILA asks (producer, long address, file name, file date), built by `attributionOf`:

`Source: Info-financiere.gouv.fr/DILA, https://echanges.dila.gouv.fr/OPENDATA/AMF/<folder>/<file>, <file>, <file date>`

The reuser must also follow requests for corrections that DILA posts in the forum of the data set on data.gouv.fr. Nothing here does that yet.
Only bare figures are taken; no report text or page is republished. No page seen says that issuers licensed their reports to DILA.

## What the source holds

- One filing is a metadata file (`MD….xml`: name, ISIN, ticker, LEI, type, title, date) and one content file (`FC…`).
- **Content files** lie open under `<depositor>/<year>/<month>/`. Filings that were not sent to the market, among them most registration documents of large
  companies, lie under the placeholder year: `<depositor>/8888/01/`. Whoever reads only the real years misses them.
- **Metadata files** exist only inside the archives `amf-gz_<ddmmyyyy>_<hhmm>.tar.gz` in the top folder, several a day, together with all content of that slot. In
  2026 a day in spring has up to some hundred megabytes, the month of April 2026 about 5.4 GB, the whole year about 19 GB.
- Archives go back to January 2019, year folders to 2008. Report packages (ZIP or `.xbri`) were found from 2021 on.
- Type `003000` is the annual financial report, `300005` with `003000` a registration document that holds it, `004000` the half-year report.
- An annual package holds one XHTML page with inline XBRL. Half-year reports are PDF: the AMF's own list of formats allows nothing else for them.

## Rules

1. **Join.** Never by name. The metadata of the filing names the board's ticker (`joinedBy: metadata-of-the-filing`); or another filing of the same company names
   ticker and LEI, and the report itself carries that LEI (`lei-in-another-filing`). An LEI with a wrong check number counts as missing.
2. **One report.** A package with a hostile path, a wrong checksum, an absurd size or more than one report is refused as a whole; XML with its own declarations too.
3. **Consolidated only.** A fact with any dimension is never taken.
4. **One value.** All tags of one element, period and unit must give the same value. Different values empty the figure, also when they differ only by rounding.
5. **Exact number.** Declared number format, scale and sign; an unknown format, scale or sign empties the figure. The unit is one ISO 4217 currency; nothing is converted.
6. **Years.** The newest year tagged in the report and the year that ends the day before it starts, both from this one report. December is never assumed.
7. **Elements.** Revenue `Revenue`; when it is not tagged, `RevenueFromContractsWithCustomers`, but only when no other kind of revenue stands beside it. Gross
   profit `GrossProfit`, operating income `ProfitLossFromOperatingActivities`, net income `ProfitLossAttributableToOwnersOfParent`. The cell names its element.
8. **Company elements** fill no cell. The filer's anchoring only says "wider" or "narrower" than a standard element, never "the same", so no anchoring proves equality.
   The empty cell names the element and its anchor.
9. **Growth** has one decimal and is empty when the rounding of the print can move it by a point or more, or when the years differ by more than seven days.

`lib/esef-package.js` opens the archive, `lib/xml-scan.js` walks the XML, `lib/ixbrl-facts.js` reads the tags, `lib/fr-official-view.js` builds the list in the format
`country-official-view/v1`, `scripts/write-fr-official-view.js` writes it from files on disk (no network) and refuses to when its own check finds anything.

## Coverage of the 130 board listings ending in `.PA` (state 2026-12-26)

Counted from the folder listings of all 362 depositors, from the metadata in the small archives, and from the table of contents and first part of every ZIP or `.xbri` of the last
sixteen months. Reading every filing's own metadata would need the archives that hold the packages, at least 7 GB; that was not done.

| Annual report package for a year ended since 2025-09-01 | Listings |
|---|---|
| joined by an identifier (ticker in a metadata file, then the same LEI in the package or its file name) | 46 |
| only the file name points to the company (for example `accor-2025-12-31-1-FR.xhtml`), not joined | 60 |
| only an older package found, joined by LEI (CARM) | 1 |
| nothing found that could be joined | 23 |

- The 46 are a lower bound, and only seven of them were opened in full. For the others, that a readable income statement is inside is not proven.
- The 60 prove nothing for a single company: file names are free text. One of them carries a wrong year in its name.
- The 23 do not prove a gap in the source. 107 of the 130 tickers were seen in a metadata file at all; 72 bare XHTML or HTML pages of the period were not looked at; companies
  whose home state is not France (Stellantis, Montepino) need not file in France.
- **Half-year reports.** Machine-readable: none among the packages looked at, and the AMF's list of formats allows PDF only. How many of the 130 filed one was not
  counted: only one (SU) was seen in the metadata that was read, and that says nothing about the others.

Identifiers that did not fit, all left unjoined:

| Board | In the source |
|---|---|
| AMUN Amundi | the metadata seen gives the ticker `ALUN` (ISIN FR0004125920) |
| AYV Ayvens | the metadata gives the former ticker `ALD` |
| DEC JCDecaux | the LEI in the metadata (9695009KV7AFPDEI5S30) is not the one in the package named after the company (969500G83IPSX1HQL497) |
| VETO Vetoquinol | one metadata file has a mistyped LEI, caught by its check number |
| IPN Ipsen | two valid LEI in different metadata files |

Names that differ although the ticker fits: TFI "TF1 SA" and "TELEVISION FRANCAISE 1"; VU "Vusion S.A." and "VUSIONGROUP". Both are the same company under another name.

## The ten companies

Chosen before any of their reports was opened. The board list holds no ordinary bank or insurer; Amundi, with statements in bank form, was to stand in.

| Ticker | Result |
|---|---|
| OR, SU, RI, IPS, RCO | all four figures for both years |
| VRLA | revenue, operating income, net income; gross profit is not tagged |
| SAN | no row: sales are tagged `RevenueFromSaleOfGoods` with `OtherRevenue` beside it, and no total is tagged. The other three figures are in the report |
| AMUN | no row: `filing-names-another-ticker` |
| LSS | no row: `no-filing-with-this-ticker-seen` in the metadata read |
| MTU | no row: `not-fetched-within-the-download-limit`; the package (161/8888/01/FC161625791_20260424.zip, 47 MB) is joined by LEI but was not opened |

RCO is joined by the metadata of the filing itself, the other five by the LEI in another filing.

## Not proven

- The figures have not been checked by a second reader yet, and no bank or insurer was read at all.
- That the package read is the newest version: corrections (`REC`, `ADD`) show only in the metadata of the filing, which was read for RCO alone. The same report often lies there twice.
- The joins through another filing rest on an LEI typed by hand in that filing; the report must carry the same one, so a typing error leads to an empty row, not to another company.
- The date shown is the date of the file on the server. For `.xbri` files it can be months after the filing (many were laid down again on 2026-07-10).
- A daily run would have to read the archives (about 19 GB a year) or the listings of all depositors, `8888` included.
