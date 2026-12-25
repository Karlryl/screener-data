# W17, Brazil: listings with official figures only (`br-official-view/v1`)

> **PARKED, 2026-12-25, not released.** Order of the leader: figures for the USA come first. The amounts are right (a second blind reader recalculated 180 of 180 from the raw files), the choice of companies is not settled. Nothing here may be shown before the points in "Second blind reading" at the end are decided.

Status 2026-12-25: draft on top of 337ae877. A blind review of commit a9cff22 did not release it; this state answers its findings and has not been reviewed itself. Not reviewed by the other AI, not merged, not live, no step in the data run. No board reads the files. Same strict rule as the US list (`amtliche-ansicht.md`): a company appears only if every company figure shown comes from an official report. All amounts are in Brazilian reais, the currency of the forms; nothing is converted and no quarter is calculated.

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

`write` and `check` refuse, with exit code 1: a file that is not exactly what the store gives, a store more than 200 days older than the list, an `asOf` that is no real day or lies before the day of the store, fewer than 40 Brazilian board listings, an empty list, less than half of the listings, a guarded term. `write` then writes nothing. If no guarded terms are configured, both say so. Because the store is of 2026-12-20 and the board listings are of 2026-12-19, the list is dated by the day it was made (`--as-of 2026-12-25`), not by the day of the boards.

`lib/br-cvm.js` reads, `lib/br-official-view.js` decides. Growth and the three-figure rule are those of the US list (`rowOf`).

## Rules
- **Listing to company:** the register must print the very code, as a trading code still in use or in what a unit consists of (Klabin: "1 KLBN3 + 4 KLBN4"). Nothing is matched by name.
- **Form:** the newest one, in its newest version. The tables hold only that version. An annual form has no three-month column: the listing is then out, and no older quarter takes its place.
- **Quarter:** only a printed three-month column that ends with the form. The year before is the column beside it in the same form, so the company has normally put both into today's presentation. Not always: PRIO3 (below) changed its presentation and left the old column as it was.
- **Consolidated or parent-only:** a consolidated statement that is there counts, even if it holds zeros. Eleven of the 95 Brazilian listings in the universe file only a parent-only one; it is then their whole report, and the row says `statement: "parent-only"`.
- **Revenue:** row 3.01, only in the layout of ordinary companies ("Receita de Venda de Bens e/ou Serviços").
- **Net income:** found by its printed name, never by code. The parent's share plus the minorities must give the printed total (one thousand off is rounding). A zero beside a total, or minorities of zero beside minority equity in the balance sheet, takes the listing out. The total never stands in.
- **Zero is not a figure.** Revenue filed as 0 is no revenue of zero.
- **What is inside the revenue:** every name printed under row 3.01 is in the table `PARTS`, read by hand; a name that is not there takes the listing out until somebody has read it. The parts must add up to the revenue. `INSIDE` holds the companies whose own papers show such an item although no row under 3.01 does (below).
- **Only what somebody has read:** `READ` holds, per company, the number of the form whose papers were read (table below). Any other company, and any newer form or version of these, stands in `without` as `form-not-read-by-hand` with the number of its form. So a new quarter brings nobody in by itself, and neither does a new board listing.
- **Operating income** is "Resultado Antes do Resultado Financeiro e dos Tributos". It includes the share in the results of associates (row 3.04.06) and other operating items (Itaúsa: 5,068 million on 2,336 million of revenue). The row "Lucro operacional" that some companies print in their reports leaves the associates out. The difference is exactly row 3.04.06 in all four cases found, in thousand reais: ABEV3 22,768, CBAV3 38,627, ORVR3 minus 2,289, VALE3 minus 1,011,000. `notes` says so; a page should too.
- **Gross profit** is empty where no cost is printed or the columns do not add up.

## Who stands in it, board listings of 2026-12-19
All forms end on 2026-09-30.

| | Listings |
| --- | --- |
| Brazilian listings on the boards (non-empty `b`) | 69 |
| **in the list, all with growth** | **36** |
| `revenue-may-include-other-items`: AURE3, CEEB3, CGAS3, CPFE3, CPLE3, CSAN3, ECOR3, EGIE3, ENMT3, PASS3, REDE3, TTEN3 | 12 |
| `revenue-includes-fair-value-changes`: CLSC3, EQMA3B, EQTL3, SLCE3, VALE3, VBBR3 | 6 |
| `code-not-in-the-register`: ALUP3, BPAC3, CMIN3, EQPA3, MBRF3 | 5 |
| `no-net-income-in-the-newest-quarter`: GMAT3, KLBN3, TAEE3 (parent's share filed as zero), ENEV3, FRAS3 (does not fit the total) | 5 |
| `industry-form-not-read`: RDOR3, SAUD3 (insurance revenue) | 2 |
| `revenue-includes-compensation`: MOTV3 | 1 |
| `year-before-on-another-basis`: PRIO3 | 1 |
| `total-includes-other-income`: B3SA3 ("Outras Receitas", 4.6 of 3,075 million) | 1 |
| `form-not-read-by-hand`: none today | 0 |

36 of 69 is just above the half that `write` and `check` ask for: with two more listings out, nothing is written any more.

Each stands in `without` with `reason` and `detail`. The study before (`schluss.json`) counted all 95 listings of the universe; 26 of them are on no board.

### Items in the revenue that no row under it names
Four listings show the item in the rows under 3.01 (CLSC3, SLCE3, VBBR3, and SAUD3 for insurance). For the others it was found in the companies' own papers. Amounts in million reais.

**Shown in the revenue:** EQTL3 and EQMA3B, "Atualização ativo financeiro" (VNR, replacement value of the concession asset) in the table of gross operating revenue, [release 3T26](https://investidor10.com.br/acoes/link_comunicado/EQTL3/53115/), page 22. EQTL3: 10, a year before 42. EQMA3B: 1, a year before **minus 64 of 1,777**, so its printed growth of 10.6 % would mislead. VALE3: changes in the fair value of contracts with provisional prices are shown as sales revenue, 205 in nine months of 156,154; the amount of the quarter is not printed (report in reais, note 7, page 20; report in dollars, page 19).

**Compensation printed inside the revenue** (`revenue-includes-compensation`): MOTV3, note 21, page 93 of its quarterly report. "Receita de reequilíbrio" of ViaQuatro 24, a year before **894**, of SPVias 0 and 63; "Reequilíbrio de isenções judiciais" 26 and 20; "Mitigação de risco de demanda projetada" 93 and 34. Net revenue 5,559 and 5,674: the printed growth of minus 2.0 % would hide a rise of about 16 % without the ViaQuatro row (estimate, deductions not adjusted).

**Two columns on different bases** (`year-before-on-another-basis`): PRIO3, note 23, page 40. The revenue of the year-before quarter (3,563) is printed after "Despesas de comercialização" of 231; since 2025-12-31 these costs stand in the cost of sales (785 in the newest quarter). Printed growth 135 %, on one basis about 121 %.

RDOR3 has "Receitas de operações com seguros" of 25,677 (gross, nine months) in its value added statement, beside a net revenue of 44,242.

**In the revenue or in the cost, place not printed** (`revenue-may-include-other-items`). The form lists the item in another statement, and the rows for other operating income and financial income have no room for it: too small in nine months or in the quarter, or broken down without it. That is a conclusion, not a printed fact, and for TTEN3, AURE3 and ECOR3 the cost is possible too.

| Listing | Item | Nine months, beside revenue | Why no other row |
| --- | --- | --- | --- |
| CEEB3 | "Valor de Reposição Estimado da Concessão", cash flow | 636 of 14,279 | no row for other income |
| ENMT3 | "Valor justo do ativo financeiro indenizável da concessão", cash flow | 228 of 7,476 | other income 8; financial income broken down |
| REDE3 | the same | 343 of 15,448 | other income 17; financial income broken down |
| CPLE3 | "Valor justo do ativo indenizável da concessão", receipts of the value added statement | 317 of 20,939 | other income 190 |
| EGIE3 | "Ganhos não realizados em operações de trading", receipts of the value added statement | 13 of 10,590 | other income fully explained by other items |
| PASS3 | "Ativo financeiro indenizável", cash flow | 184 of 11,227 | notes 23 and 24 of its [quarterly report](https://filemanager-cdn.mziq.com/published/17eafccb-2e4b-40d4-8da2-1ba38e6d4676/3642a325-fde7-4845-9e06-89175f087add) break both rows down without it; page 24 puts 33.7 of the same kind into the gross profit of the year-before quarter |
| CGAS3 | "Atualização do ativo financeiro da concessão", cash flow | 38 of 7,246 | subsidiary of PASS3: the same notes |
| CSAN3 | the item of PASS3 | as PASS3 | consolidates PASS3 (the same sector assets of 422 stand in both balance sheets) |
| CPFE3 | "Ativo financeiro da concessão", balance sheet: 1,929 on 2026-09-30, 29,624 at the end of 2025 | update not named; "Outros" of 919 in the cash flow | the value added statement shows no other receipts but construction. **The weakest case:** most of the asset has moved to intangible assets during the year; kept out because the year-before quarter still had it |
| TTEN3 | "Ajuste a valor justo de commodities", cash flow | 322 of 14,762; about 213 in the third quarter | in the quarter other income 7, financial income 112. The cost is as likely |
| AURE3 | "Efeito da compensação por restrição de geração de energia (curtailment)", cash flow | 364 of 9,433, all in the third quarter | in the quarter other operating items minus 44, financial income 57. The cost is as likely |
| ECOR3 | "Provisão direito reequilibrio/Haveres e deveres Ecovias Sul" (compensation for a toll rise that was not applied), cash flow | 40 of 9,158, a year before 60 of 8,138; **about 21 in the year-before quarter**, 0.2 in the newest | rests on the first half of 2025: 39 booked in even steps of about 20 a quarter, other operating items only 4. In the third quarter of 2025 (204) and the first of 2026 (42, when 39 was booked) that row does have room. Other financial income 18 in nine months of 2025; note 25 (revenue) does not name the item |

### What was read, company by company
For every company in the list but CEGR3 and RENT3 the note on revenue was read in its own printed report, and that report, the cash flow and the value added statement were searched for items that are no sales: fair value, indemnity, futures, compensation, rebalancing, hedge, subsidy, hyperinflation, other income. "Nothing" means: gross sales less returns, discounts and taxes. Page = page of the PDF. Amounts in million reais, newest quarter and a year before unless noted; 9M = nine months.

| Listing | Note on revenue | What was found |
| --- | --- | --- |
| ABEV3 | 16, page 78 | **government grants inside the revenue, 9M 1,292 (1,139), 2.0 %**; hyperinflation accounting for Argentina |
| ALOS3 | 18, page 43 | rent, parking, services, key money; "Outros" 0 (9); rents spread evenly over the contract |
| ALPA3 | 26, page 34 | nothing; tax incentives lower the taxes |
| ASAI3 | 20, page 62 | nothing |
| AXIA3 | 25 and 28, pages 63, 68 | construction 1,791 (1,182); return on transmission assets ("Receita contratual") 1,128 (1,367); "Outras receitas" 157 (171) |
| BRAV3 | 27, page 75 | nothing; hedges stand in the financial result |
| CBAV3 | page 24 | **hedge result inside, 9M minus 45 (minus 93)**. Energy futures, 9M 41 (376 a year before), stand in other operating income (note 7, page 28) |
| CEGR3 | **only the CVM form could be read**, no report found | no such name in the cash flow; other operating income 9M 11 |
| CSMG3 | pages 24, 73 | construction 366 (263). The update of the concession asset stands in financial income (page 94), grants in other income (page 92) |
| CURY3 | 20, page 103 | nothing |
| CYRE3 | 23, page 103 | provisions for cancelled sales |
| DIRR3 | 18, page 91 | present value adjustment 6 (minus 14); provision for cancelled sales minus 51 |
| FLRY3 | page 46 | nothing |
| GGPS3 | 32, page 110 | nothing; indemnity assets stand in other operating items (page 33) |
| GOAU3 | 24, page 67 | nothing; hyperinflation in the financial result (page 63) |
| HYPE3 | 26, page 74 | nothing |
| INTB3 | 26, page 60 | nothing; tax credits lower the taxes (page 49) |
| ISAE3 | release, page 49 | construction 1,429 (1,517); return on concession assets 727 (1,061); "Outras Receitas" 11 (10) |
| ITSA3 | 18, page 86 | nothing. Fair value of biological assets stands in the **cost** (note 19, page 86) |
| JHSF3 | 18, page 98 | "Outras Receitas" 9M 44 (12). Fair value of investment property has its own row (page 68) |
| LREN3 | 33, page 104 | financial products and services 496 (net), the credit business; hyperinflation in the financial result (page 54) |
| MDIA3 | page 89 | nothing; investment grants lower the cost |
| MGLU3 | 25, page 40; page 45 | reversal of the present value adjustment of instalment sales inside gross revenue, 9M of 2025: 696 |
| MULT3 | 21, page 83 | key money minus 5 (minus 6); property sales 288 (93); "Outras" 5 (4) |
| NATU3 | 26, page 88 | nothing; hyperinflation accounting for Argentina (page 37) |
| ORVR3 | 21, page 85 | only gross, taxes and cancellations, not broken down. Growth of 288 %: a group bought, consolidated from 2026-06-12 (page 22) |
| RADL3 | 22, page 96 | nothing |
| RAIL3 | page 98 | nothing; insurance payments not in this note |
| RENT3 | **only the CVM form could be read**, the investor page refused | gains on the sale of cars and subsidiaries in the cash flow; no rows under 3.01 |
| SAPR3 | 23, page 74 | construction net of its cost; **"Doações efetuadas por Clientes" 12 (7)**; "Outras Receitas" 4 (2). The concession asset stands in the financial result (page 76) |
| SMFT3 | 22, page 33 | plans and fees; "Outras" 9M 291, not explained |
| SMTO3 | 25, pages 71 and 72 | **hedge result inside, minus 2 (105 of 1,739)**; **ethanol subsidy, six months 52**; sales of decarbonisation credits, six months 10 (page 69). Fair value of biological assets, a loss of 45 in six months, stands in the **cost** (note 7, page 24) |
| TOTS3 | 26, page 82 | nothing |
| UNIP3 | 27, page 88; page 33 | nothing in the note. Inside the revenue: hyperinflation and currency effect for Argentina, 35 (minus 49); the company's own adjusted revenue is 1,248 (1,310), **a fall of 5 % instead of a rise of 2 %** |
| USIM3 | 27, page 96; page 64 | **hedge result inside, 9M 26 (minus 32)** |
| WEGE3 | 21, page 56 | long contracts by progress, 9M 3,687; grants of 231 (note 29), place not looked up |

The papers of the companies in `INSIDE` were read only as far as the tables above say. MULT3's parent share is 383,175 thousand in the consolidated statement and 383,269 in the parent-only one. The items for which CBAV3, CSMG3, ITSA3, SAPR3 and SMTO3 were looked at stand outside the revenue, as the pages named show. So does ECOR3's indexation of an indemnity asset (financial income, page 68); ECOR3 is out for the other item.

## Checks
- **Second calculation:** an own script in Python, with its own parser, straight from the zip files: 180 amounts in 36 rows, 0 differences; growth, days, version, day of receipt, name and number of the form the same; the same reasons for the listings out (the 18 out by reading the papers are a reading, not a calculation).
- **Printed reports, 34 of the 36 listings** (all but CEGR3 and RENT3). Six were compared here (ALOS3, CYRE3, FLRY3, ISAE3, RAIL3, SMFT3): revenue, revenue a year before, net income, operating income and gross profit agree within the rounding of tables in millions. For 32 further companies three separate readers wrote the figures down from the reports without the list, and a script compared them: 155 of 159 amounts equal; the other four are the operating income explained above. Four of these 32 (ECOR3, MOTV3, PRIO3, VALE3) are out now; for the 28 left it is 136 of 139.
- **Where those reports come from:** the companies' investor pages. ALPA3, ASAI3 and UNIP3 refused; their reports were found by web search on the file host the companies use (mziq.com). That the host's file is the company's own rests on the content.
- **Scale:** four times the quarter against the vendor's sales of a year, 39 of the 40 listings of the first state: no factor of a thousand anywhere. The vendor's figure served only for this.
- **Breaks:** 45 deliberate breaks here; on a copy the 70 of the blind review and its follow-up, and each of the 54 lines of `INSIDE` and `READ` removed alone. All turn a test red. The tables `READ`, `INSIDE` and the reasons in `PARTS`, all figures of all rows and all reasons are written out a second time in the test. That guards against slips, not against an item that was overlooked in a report.

## Open questions of rule
1. **Fair value in the revenue of electricity companies.** The strict reading takes 12 electricity and gas listings out (CEEB3, CGAS3, CLSC3, CPFE3, CPLE3, CSAN3, EGIE3, ENMT3, EQMA3B, EQTL3, PASS3, REDE3), most for 0.1 to 4.5 percent of the revenue. If they may stay with a note, up to 12 come back. TTEN3 and AURE3 need their notes read first. VBBR3 (0.1 percent) is the same question for a fuel seller; SLCE3 (24 percent) is not.
2. **Decided strictly, open to another view:** VALE3 (fair value of provisional prices, 0.1 percent of revenue), MOTV3 (compensation that the company counts as contract revenue), ECOR3 (compensation, place not printed), PRIO3 (year-before quarter on another basis; its newest quarter is good, only growth is not).
3. **Kept inside the revenue, open to another view:** hedge results of sales (SMTO3: 105 of 1,739 in the year-before quarter, printed growth 8 %, without the hedge about 15 %; CBAV3 9M minus 45; USIM3 9M 26); government grants tied to sales (ABEV3 9M 1,292; SMTO3 six months 52); donations of customers (SAPR3 12); construction revenue (AXIA3 1,791, ISAE3 1,429, CSMG3 366); the credit business of retailers (LREN3 496; MGLU3's present value adjustment); hyperinflation accounting (UNIP3, ABEV3, NATU3; for UNIP3 it turns the sign of the growth).
4. **"Outras Receitas" is not treated alike.** B3SA3 is out because the form prints the name under 3.01 (4.6 of 3,075). AXIA3 (157), JHSF3 (9M 44), ISAE3 (11), MULT3 (5), SAPR3 (4), ALOS3 (0, a year before 9) and SMFT3 (9M 291) print such a line only in their notes and stay. Either B3SA3 comes back or these go.
5. **Insurance revenue** in the ordinary layout (RDOR3, SAUD3).
6. **Return on the concession asset** (AXIA3 1,128, ISAE3 727) and sector assets of distributors: kept as revenue.
7. **The parent's share from the parent-only statement** of the same form would fill GMAT3, KLBN3, TAEE3 (and CMIN3). Not built.
8. **Codes:** ALUP3 (the register has only the unit ALUP11, "1 ON E 2 PN") and EQPA3 (the register still has the old code CELP3) would pass the other checks. In the whole register no first four letters belong to two companies (352 looked at), which would carry ALUP3, not EQPA3. BPAC3 is a bank in any case, CMIN3 has no parent's share, MBRF3 is listed under its former name.

## Not proven
- An item that a company puts into its revenue without naming it, or names in a way nobody looked for. Many reports show tables as pictures; SMTO3's and ITSA3's were looked at, others may have been missed by the word search.
- CEGR3 and RENT3: no printed report read or compared.
- Whether other companies changed their presentation without restating the year before. PRIO3 was found through a footnote to its revenue note; nobody searched the others for this.
- Where the item of CEEB3, CPLE3, EGIE3, CPFE3, ENMT3, REDE3, TTEN3, AURE3 and ECOR3 really stands; WEGE3's grants and SMFT3's "Outras".
- In several notes only the nine months are printed; the amount of the quarter is then unknown.
- The page address `newestUrl` follows a pattern tried on one form; it asks people for a captcha. The store also keeps CVM's own link.
- Large growth stands as printed: ORVR3 +288 % (a purchase, see the table), JHSF3 +66 % (cause not looked at).

## Format
As `sec-official-view/v1`, with these differences: `code`, `exchange` (B3), `cnpj` (number of the company), `sourceDate` (day of CVM's files), `statement`, `version` instead of `cik` and `file`; `olderQuarter: true` where a row ends before `newestQuarterEnd`; top level `currency`, `sourceDate`, `receivedThrough`, `newestQuarterEnd`, `licence`, `attribution`, `notes`. Every amount carries `derivation: "reported-3M"`, `form`, `filed`, `url`; `label` is the Portuguese row name. Names are spelled as at CVM (capitals).

## Next quarters
- **Fourth quarter: there is no form for it.** As soon as a company files its annual form (until the end of March) it leaves the list, until the first-quarter form comes in May. To keep it, the year minus nine months would have to be calculated. That is a rule of its own: of 92 companies 7 later restated the nine months of revenue of 2025, and the two ways give very different quarters (MOTV3 3,245 or 5,246 million). Not built.
- CVM replaces its files every week and keeps no older version of a form. A regular run would have to append to the store what was there before. The store of today is one state.
- For a new download: day and sha256 into the script, new names under 3.01 into `PARTS`, **the papers of every company read again and the number of the new form put into `READ` and into the test**; until then the list is empty and is not written. A company in `INSIDE` stays out until its entry is removed by hand.
- PRIO3: with the form of the fourth quarter or later both columns stand on the new basis.
- The register of 2027 is a new file; the script names 2026.

## Second blind reading, 2026-12-25 (59cdcd1): not released
Taken over as reported, not corrected in the code, except where a line says so. "Remark" means a sentence beside the figure.

1. **RENT3 and CEGR3 stand in `READ` although nobody read their papers.** By the rule of this branch both have to go. Then 34 of 69 listings are left and `write` refuses; the half limit needs another basis, for example a comparison with the last list.
2. **Government grants inside the revenue:** SMTO3 (51.9 in six months), ABEV3 (1,291.8 in nine months, 2.0 %; note 17 has a grants row of its own in other operating income, overlap open). VALE3, EGIE3 and VBBR3 are out for about 0.1 %, so the rule is uneven.
3. **ASAI3 and RADL3:** products left the prepaid sales tax in the state of Sao Paulo, so the tax moved from the cost to a deduction from sales. ASAI3 says its base of 2025 "does not fully reflect these effects" (page 20): gross +2.7 %, list +0.2 %. RADL3 (page 96): gross +16.0 %, list +7.8 %. The table above says "nothing" for both, which is not true. It is the question of PRIO3.
4. **DIRR3:** a provision for cancelled sales of 50.9 in the quarter, none a year before; growth 0.1 % printed, about 4.4 % without it.
5. **Hedge results** stay in (SMTO3, CBAV3, USIM3), fair value takes VALE3 and VBBR3 out. SMTO3: 7.7 % printed, about 14.7 % without.
6. **ISAE3:** minus 8.8 % printed, +4.9 % without the return on the concession asset; the release also names a changed accounting of a sector charge from August 2025.
7. **"Outras Receitas"** is decided by where the name is printed. ISAE3's own row ends in "e outras liquidas" and passes, B3SA3 is out.
8. **`check` has no clock:** an old list stays good for ever, and the 200 days run from the day of the store. A smaller list of listings gives fewer rows without a warning.
9. Corrections to the text above: ECOR3's other row has no room in the third quarter of 2025 either (202.7 of 203.6 is a reversal of an impairment), which makes its exclusion stronger. Not mentioned above: ORVR3's receivable of 772.8 from rebalancing (pages 34, 36), CYRE3's present value adjustment (page 36).

**Rule proposed by the reader:** judge by what the item is, not by its name or size. Money from customers stays, also under "Outras"; grants, compensation and fair value go; an unexplained collective row above 1 % goes until it is explained; known special items get a remark. That leaves 29 to 32 rows.
