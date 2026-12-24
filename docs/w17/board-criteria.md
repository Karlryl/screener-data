# W17 5c: what belongs on which board (criteria, version 2, 24.12.2026)

Written before the bulk reading, by the AI, not yet reviewed by the other AI. These criteria replace the vendor's sector words once Yahoo is off.
They describe the 13 boards as `src/scoring/router.js` builds them today and settle the cases it leaves to a vendor label.
I knew the 40 firms of the first comparison when I wrote this, so those 40 are no fair test of the criteria; a fresh sample is.

## How a firm is decided

1. **Source:** the firm's newest annual report (10-K, 20-F, 40-F): business description plus the note that splits revenue. A firm without one:
   the registration statement. Never a vendor word, never today's board, never the difference between the two.
2. **Split:** put every reported revenue line on a board with the table below and add up per board.
3. **Decision:** the board with the largest sum wins if it leads the second by at least 10 points of total revenue. A smaller lead is `unclear`.
   Below 50 % the result is marked `plurality`. Lines that cannot be placed count for nobody; if they could change the winner or make a tie, the firm is `unclear`.
4. **No split reported:** the main product of the description decides, if there is one. Otherwise `unclear`.
5. **What is sold decides,** not who buys it and not how it is made. The exceptions are named in the table.
6. **Exclusions come first** and use the same sums. An open exclusion question means no board.
7. Two readers decide independently, each with document, place and the sums. If they differ, a third one reads. Without a majority the firm stays off
   the boards and is listed as `nicht zugeordnet`.

## Boards

| Board | Belongs here | Does not |
| --- | --- | --- |
| semiconductors | chips, chip designs sold as licences, wafers, machines and test equipment made mainly for chip makers | chip design software (software); solar cells (tech-hardware); optical modules (tech-hardware) |
| tech-hardware | computers, storage, network and radio devices, consumer electronics, electronic components and sensors, contract electronics makers, measuring and test instruments, solar cells, modules and inverters, distribution of electronics | instruments mainly for laboratories in medicine and biology (health-care); motors, switchgear, power supply for buildings and factory automation (industrials) |
| software-comm-services | software as licence or subscription, whatever industry buys it; search, social networks, advertising, streaming, film, music, games, publishing, information databases by subscription, sports teams, concerts and other events people watch | ratings, indices and exchanges (financials); network access (excluded as telecom) |
| it-services | consulting and integration for IT, running systems or processes for clients (payroll and benefits processing included), rented computing capacity, domain and hosting services | software where the subscription is the product; staffing and co-employment (industrials) |
| health-care | drugs, biotech, devices, diagnostics, laboratory tools and services for medicine and biology, contract research and manufacturing of drugs, hospitals and care, health plans, drug distribution, animal health | software for health firms (software); non-prescription consumer health brands (consumer-staples) |
| consumer-staples | food, drink, tobacco and nicotine, cannabis without drug approval, household and personal care, cosmetics, non-prescription consumer health, pet food, farm products, food distribution, grocery and drug stores, general stores whose food and consumables are the largest group | seeds and crop protection (materials) |
| consumer-discretionary | cars and parts, car dealers, shops and online shops for other goods, clothing, furniture, household appliances, home builders, restaurants, hotels, casinos, cruises, parks, fitness, travel booking, marketplaces for goods and meals, toys and sports goods, education, services for private households | consumer electronics (tech-hardware); trucks for business (industrials) |
| industrials | aerospace and defence, machinery, electrical equipment, building products (windows, doors, heating, cooling), construction and engineering, airlines, rail, road, freight, passenger transport platforms, ships that do not carry oil or gas, waste, uniforms, security, facility services, staffing, business consulting, equipment rental, distribution of industrial goods | raw building materials (materials) |
| financials | brokers, investment banks, asset managers living on fees, exchanges, ratings, indices and financial data, payment networks and processors, insurance brokers, crypto trading and mining | everything under "Exclusions" |
| energy | oil and gas production, drilling, field services and equipment, refining, fuel distribution, pipelines, liquefied gas, tankers for oil and gas, thermal coal, uranium mining and enrichment | gas distribution to end customers (utilities) |
| utilities | electricity, gas distribution, water; independent power producers and operators of wind and solar parks | makers of the equipment |
| materials | chemicals, paint, industrial gases, fertiliser, seeds and crop protection, metals and mining, coking coal, steel, cement, stone, wood, paper, packaging of any material | finished parts made for one industry, such as jet engine parts (that industry) |
| real-estate | trusts and companies that own and let property (offices, homes, hotels, towers, data centers, timberland), property brokers and managers, land and commercial developers | home builders (consumer-discretionary); mortgage trusts (excluded) |

## Exclusions

| Reason | Test on the filing |
| --- | --- |
| telecom | access to telephone, internet, cable or satellite networks is the largest revenue |
| bank | takes deposits, and net interest is more than all other income together |
| lender | net interest and gains or losses on own loans are more than all other income together |
| insurer | premiums are the largest revenue; health plans are the exception (health-care) |
| mortgage trust | a trust whose assets are mainly mortgages or mortgage securities |
| investment vehicle | closed-end fund, business development company, shell or blank-cheque company, holding whose income is the value change of its stakes |

**Bank and lender, version 2 (decided by Codex on 2026-12-24, 90 %).** Net interest is interest income less interest expense, before provisions for credit losses, for the whole group and one full fiscal year;
the other income rows are added up without counting one twice. Costs of funding are taken off once. Repaid loans and the whole proceeds of loans sold are no income; fees for arranging or servicing loans do not count as interest.
Rule 3 holds here too: a lead under 10 points of net revenue is `unclear`, and so is a split of the funding costs that decides the case and is not reported. Version 1 left open whether interest counts before or after its expense and what it is compared with.
Fiscal 2025, USD million, net interest against the rest of net revenue: Morgan Stanley 10,046 against 60,599 and American Express 17,364 against 54,865 (no bank by this test); Goldman Sachs 13,559 against 44,724 (no bank);
Schwab 11,750 against 12,171, 49 %, so `unclear` where version 1 had `bank`. Off the boards either way. The four figures come from the filings' own tagged amounts. Eleven more firms were called bank or lender by a reader under version 1. Clear under version 2: Ally (6,176 against 1,738), SoFi (2,219 against 1,394), Rocket (3,932 with gains on loans sold, against 2,763), Credit Acceptance (1,679 against 175),
Enova (2,771 against 42) stay excluded. PennyMac (1,036 against 1,011) and HA Sustainable (59 against 49, gains on assets sold counted in full) are `unclear`. Not settled by these rows: Encore and Jefferson (bought debts), Dave (one revenue row) and Hercules (excluded anyway, as a vehicle or a lender).
None of the eleven gets a board by the change.
Strongest counterargument: a firm with a thin margin can carry large credit risks all the same; the test describes the main business, not the balance sheet.

The router keeps its own checks on the figures (no gross profit at lenders, negative revenue at funds). If the reading and those checks disagree,
the firm is `unclear`.

## Decisions that needed a judgement

| Question | Decision | Certainty | Strongest counterargument |
| --- | --- | --- | --- |
| Packaging | materials | 85 % | today's vendor word puts it with consumer goods, so about a dozen firms move |
| Payroll processing | it-services | 70 % | common industry schemes put it with business services |
| Concerts, leagues, teams | software-comm-services | 75 % | the visitor buys leisure like a trip to a park; a venue has other margins than software |
| Measuring instruments | tech-hardware | 70 % | many are built into factories and aircraft and sell like machinery |
| Consumer health brands | consumer-staples | 80 % | some products are regulated as drugs |
| Rented computing capacity | it-services | 65 % | heavy investment, closer to a utility than to consulting |
| 10 points of lead | as in rule 3 | 65 % | a firm near the line can change its board with one annual report; a change therefore needs two reports in a row or a lead of 20 points |

## Decided on 24.12.2026, not in the table yet (proposals of the AI, judged by the other AI)

They count from the next reading on. The readings in the file were made without them, so no firm changes by this list.

| Question | Decision | Certainty | Firms |
| --- | --- | --- | --- |
| Income of an insurer from premiums and from investing them | counts together | 95 % | Corebridge |
| Measuring instruments built for factories, energy or aircraft | industrials | 75 % | AMETEK; Fortive and Ralliant need a reading of their own |
| Wholesale to trades (pool, roofing, plumbing) | industrials | 70 % | Pool |
| Shops that mainly sell cosmetics | consumer-staples | 85 % | Ulta |

Not accepted, so the table stays: filling stations with a shop (85 %), timber trusts by segment profit (90 %), auctions of vehicles and machines (80 %), all laboratory instruments under health-care (85 %).

## A SEC code without reading

A code decides alone only if its official definition, with everything it excludes, fits one board completely; the reason is written down per code.
One known counterexample makes the code ambiguous, then every firm with that code is read, new ones too. A sample checks the translation but never
releases a code. All other firms are read.
