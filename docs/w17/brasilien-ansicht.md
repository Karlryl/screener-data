# W17, Brazil: listings with official figures only (`br-official-view/v1`)

Status 2026-12-25: draft on top of 337ae877. Not reviewed by the other AI, not merged, not live, no step in the data run. No board reads the files. Same strict rule as the US list (`amtliche-ansicht.md`): a company appears only if every company figure shown comes from an official report. All amounts are in Brazilian reais, the currency of the forms; nothing is converted and no quarter is calculated.

## The source and its terms
Publisher: Comissão de Valores Mobiliários (CVM), the securities regulator. Companies file these forms with it.

| Used for | Dataset |
| --- | --- |
| Quarterly forms (ITR 2025, 2026) | [cia_aberta-doc-itr](https://dados.cvm.gov.br/dataset/cia_aberta-doc-itr) |
| Annual forms (DFP 2025, 2026), only to see whether a newer form is there | [cia_aberta-doc-dfp](https://dados.cvm.gov.br/dataset/cia_aberta-doc-dfp) |
| Trading codes (register FCA 2026, table `valor_mobiliario` only) | [cia_aberta-doc-fca](https://dados.cvm.gov.br/dataset/cia_aberta-doc-fca) |

- Free, no account: "disponíveis como serviço público gratuito a qualquer pessoa física ou jurídica" ([terms](https://dados.cvm.gov.br/about)).
- Licence: "Licença Aberta para Bases de Dados (ODbL) do Open Data Commons", on all three pages. [Text](https://opendatacommons.org/licenses/odbl/1-0/).
- The portal asks to name the source ("deverá citar a fonte dos dados obtidos") and not to show the data "de forma incorreta ou enganosa".
- What follows (own reading, no legal advice): a page made from the data needs a notice (4.3); a published file with extracted figures is itself under the ODbL and names it (4.2, 4.4); the file or the method must be offered in machine-readable form (4.6). So the store and the list carry `licence` and `attribution`, and **a page that shows the list must print `attribution`.** Brazil stays in a file of its own: data that cannot be under the ODbL must not be mixed in.
- [robots.txt](https://dados.cvm.gov.br/robots.txt): 10 seconds between requests, `/api/` closed, `/dados/` open.
- The other tables of the register hold names, tax numbers and addresses of persons. They are never opened; nothing of them is in the repository.

## How it is made
1. `scripts/build-br-cvm.js` reads the five zip files of 2026-12-20 from disk (sha256 pinned in the script, address and sha256 in the store) and writes `external-data/br-cvm/store.json`. It never fetches. Per company with a trading code (335): name, codes, newest form (type, last day, version, day of receipt, number, link), the cells needed with their printed names, and the rows under the revenue row.
2. `scripts/write-br-official-view.js write` makes the list from the store and the board listings, `check` builds it again and compares.

`lib/br-cvm.js` reads, `lib/br-official-view.js` decides. Growth and the three-figure rule are those of the US list (`rowOf`).

## Rules
- **Listing to company:** the register must print the very code, as a trading code still in use or in what a unit consists of (Klabin: "1 KLBN3 + 4 KLBN4"). Nothing is matched by name.
- **Form:** the newest one, in its newest version. The tables hold only that version. An annual form has no three-month column: the listing is then out, and no older quarter takes its place.
- **Quarter:** only a printed three-month column that ends with the form. The year before is the column beside it in the same form, so both are in today's presentation.
- **Consolidated or parent-only:** a consolidated statement that is there counts, even if it holds zeros. Eleven of the 95 Brazilian listings in the universe file only a parent-only one; it is then their whole report, and the row says `statement: "parent-only"`.
- **Revenue:** row 3.01, only in the layout of ordinary companies ("Receita de Venda de Bens e/ou Serviços").
- **Net income:** found by its printed name, never by code. The parent's share plus the minorities must give the printed total (one thousand off is rounding). A zero beside a total, or minorities of zero beside minority equity in the balance sheet, takes the listing out. The total never stands in.
- **Zero is not a figure.** Revenue filed as 0 is no revenue of zero.
- **What is inside the revenue:** every name printed under row 3.01 is in the table `PARTS`, read by hand; a name that is not there takes the listing out until somebody has read it. The parts must add up to the revenue. `INSIDE` holds the companies whose own papers show the same thing without such a row (below).
- **Operating income** is "Resultado Antes do Resultado Financeiro e dos Tributos". It includes the share in the results of affiliates and other operating items (Itaúsa: 5,068 million on 2,336 million of revenue). `notes` says so; a page should too.
- **Gross profit** is empty where no cost is printed or the columns do not add up.

## Who stands in it, board listings of 2026-12-19
All forms end on 2026-09-30.

| | Listings |
| --- | --- |
| Brazilian listings on the boards (non-empty `b`) | 69 |
| **in the list, all with growth** | **46** |
| `revenue-includes-fair-value-changes`: CEEB3, CLSC3, CPLE3, EGIE3, ENMT3, EQMA3B, EQTL3, REDE3, SLCE3, VBBR3 | 10 |
| `code-not-in-the-register`: ALUP3, BPAC3, CMIN3, EQPA3, MBRF3 | 5 |
| `no-net-income-in-the-newest-quarter`: GMAT3, KLBN3, TAEE3 (parent's share filed as zero), ENEV3, FRAS3 (does not fit the total) | 5 |
| `industry-form-not-read`: RDOR3, SAUD3 (insurance revenue) | 2 |
| `total-includes-other-income`: B3SA3 ("Outras Receitas", 4.6 of 3,075 million) | 1 |

Each stands in `without` with `reason` and `detail`. The study before (`schluss.json`) counted all 95 listings of the universe; 26 of them are on no board.

### Revenue that holds something else although no row says so
Four listings show it in the rows under 3.01 (CLSC3, SLCE3, VBBR3, and SAUD3 for insurance). For eight more it was found in the companies' own papers:

| Listing | What | Size | Shown where |
| --- | --- | --- | --- |
| EQTL3 | update of the concession asset to replacement value (VNR) | 10 million; 42 a year before | table of gross operating revenue, [release 3T26](https://investidor10.com.br/acoes/link_comunicado/EQTL3/53115/), page 22 |
| EQMA3B | the same | 1 million; **minus 64 a year before, of 1,777**, so its growth of 10.6 % would mislead | same page, column MA |
| CEEB3 | "Valor de Reposição Estimado da Concessão" | 636 of 14,279 million in nine months | cash flow of the form |
| ENMT3 | "Valor justo do ativo financeiro indenizável da concessão" | 228 of 7,476 in nine months | cash flow |
| REDE3 | the same | 343 of 15,448 in nine months | cash flow |
| CPLE3 | "Valor justo do ativo indenizável da concessão" | 317 of 20,939 in nine months | value added statement, among receipts |
| EGIE3 | "Ganhos não realizados em operações de trading" | 13 of 10,590 in nine months | value added statement, among receipts |
| RDOR3 | "Receitas de operações com seguros" | 25,677 million gross in nine months, beside a net revenue of 44,242 | value added statement, among receipts |

For the two Equatorial companies the place is printed. For CEEB3, ENMT3, REDE3, CPLE3 and EGIE3 it is a conclusion: the rows for other income (and, where broken down, for financial income) are too small or already explained, so the gain can only be in the revenue or, less likely, taken off the cost.

## Checks
- **Second calculation:** an own script in Python, with its own parser, straight from the zip files: 230 amounts in 46 rows, 0 differences; growth, days, version, day of receipt, name and number of the form the same; the same reasons for the listings out (the eight of the table above are a reading, not a calculation).
- **Printed reports on disk:** of the ten drawn for the study, seven are in the list (ALOS3, CYRE3, FLRY3, ISAE3, PASS3, RAIL3, SMFT3). Revenue, revenue a year before and net income agree in all seven, within the rounding of tables in millions. Gross profit agrees in all seven, operating income in six on the page; for PASS3 the page has no such row (its EBITDA less depreciation gives it). EQTL3 is now out, EMBJ3 and SANB3 are on no board.
- **Scale:** four times the quarter against the vendor's sales of a year, 45 of 46 listings: no factor of a thousand anywhere. The vendor's figure served only for this.
- **Breaks:** 34 deliberate breaks of code and store, each turns a test red.

## Open questions of rule
1. **Fair value in the revenue of electricity companies.** By the rule as given it takes eight of them out (CEEB3, CLSC3, CPLE3, EGIE3, ENMT3, EQMA3B, EQTL3, REDE3). The amounts are 0.1 to 4.5 percent of the revenue, and other companies of the branch may hold the same without showing it. If they may stay with a note, up to eight come back. VBBR3 (0.1 percent) is the same question for a fuel seller; SLCE3 (24 percent) is not.
2. **Insurance revenue** in the ordinary layout (RDOR3, SAUD3).
3. **"Outras Receitas"** of the exchange operator B3SA3: read as other income; it may be plain other revenue.
4. **Kept as revenue, open to another view:** return on the concession asset of power lines (ISAE3), sector assets of distributors, construction revenue of concessions, the credit business of a retailer (LREN3).
5. **The parent's share from the parent-only statement** of the same form would fill GMAT3, KLBN3, TAEE3 (and CMIN3). Not built.
6. **Codes:** ALUP3 (the register has only the unit ALUP11, "1 ON E 2 PN") and EQPA3 (the register still has the old code CELP3) would pass the other checks. In the whole register no first four letters belong to two companies (352 looked at), which would carry ALUP3, not EQPA3. BPAC3 is a bank in any case, CMIN3 has no parent's share, MBRF3 is listed under its former name.

## Not proven
- What stands inside the revenue of the companies that print no rows under it. A search over their cash flow and value added statements found nothing that must be in the revenue, but it is no proof. Most likely to hold fair value: CPFE3 (distributor), CGAS3 ("Atualização do ativo financeiro da concessão", 38 million in nine months, place not shown), AURE3 (energy futures), TTEN3 (commodities), SMTO3 and ITSA3 (biological assets).
- The rows of listings on no board were not read this way. ENGI3 or CMIG3 on a board would come in unread.
- 39 of the 46 rows were not held against a printed report.
- The page address `newestUrl` follows a pattern tried on one form; it asks people for a captcha. The store also keeps CVM's own link.
- Large growth stands as printed: ORVR3 +288 %, PRIO3 +135 %, JHSF3 +66 %. The causes were not looked at. MOTV3's profit of 3,424 million includes discontinued business.

## Format
As `sec-official-view/v1`, with these differences: `code`, `exchange` (B3), `cnpj` (number of the company), `sourceDate` (day of CVM's files), `statement`, `version` instead of `cik` and `file`; `olderQuarter: true` where a row ends before `newestQuarterEnd`; top level `currency`, `sourceDate`, `receivedThrough`, `newestQuarterEnd`, `licence`, `attribution`, `notes`. Every amount carries `derivation: "reported-3M"`, `form`, `filed`, `url`; `label` is the Portuguese row name. Names are spelled as at CVM (capitals).

## Next quarters
- **Fourth quarter: there is no form for it.** As soon as a company files its annual form (until the end of March) it leaves the list, until the first-quarter form comes in May. To keep it, the year minus nine months would have to be calculated. That is a rule of its own: of 92 companies 7 later restated the nine months of revenue of 2025, and the two ways give very different quarters (MOTV3 3,245 or 5,246 million). Not built.
- CVM replaces its files every week and keeps no older version of a form. A regular run would have to append to the store what was there before. The store of today is one state.
- For a new download: day and sha256 into the script, new names under 3.01 into `PARTS`, and the companies in `INSIDE` and those named under "Not proven" read again.
- The register of 2027 is a new file; the script names 2026.
