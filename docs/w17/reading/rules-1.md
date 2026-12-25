# Which board does a company belong to? Reading rules (version 2, 22.12.2026)

For each company you get parts of its own newest annual report. Decide what it mainly sells. Use only this text, never what you remember about the
company, never the sector word of a data vendor. If your memory and the text disagree, the text counts.

1. **Exclusions first.** If one of the exclusions below fits, `main` is its code. If you cannot rule an exclusion out, `main` is `unclear`.
2. **Place the revenue rows.** Take the table that says what is sold (product or segment; the one whose rows you can place). Give every row a board,
   an exclusion code, or `none` when the row says nothing about what is sold (a region, "other", an elimination). Use the description to understand what
   stands behind a row's name. Do not add up; a script does.
3. **No usable table:** the main product or service of the description decides (`basis` = `description`).
4. **What is sold decides,** not who buys it and not how it is made. The table names the exceptions. A machine for hospitals is health-care because the
   table says so; software for hospitals is software.
5. **Unclear stays unclear.** Two boards about equally strong, or a text that does not say what is sold (only history, strategy or definitions): `main` is
   `unclear`, and `why` says what is missing. Never guess.
6. `quote`: up to 25 words copied letter by letter from DESCRIPTION or SEGMENTS that show what the company sells. A script checks it against the text. If only the
   revenue rows show it, copy a row name.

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
| bank | takes deposits and interest is the largest income |
| lender | interest and gains on own loans are the largest income |
| insurer | premiums are the largest revenue; health plans are the exception (health-care) |
| mortgage trust | a trust whose assets are mainly mortgages or mortgage securities |
| investment vehicle | closed-end fund, business development company, shell or blank-cheque company, holding whose income is the value change of its stakes |

Codes: `telecom`, `bank`, `lender`, `insurer`, `mortgage-trust`, `investment-vehicle`.

## Hard cases, decided

| Question | Decision | Certainty | Counterargument (for information, the decision stands) |
| --- | --- | --- | --- |
| Packaging | materials | 85 % | today's vendor word puts it with consumer goods, so about a dozen firms move |
| Payroll processing | it-services | 70 % | common industry schemes put it with business services |
| Concerts, leagues, teams | software-comm-services | 75 % | the visitor buys leisure like a trip to a park; a venue has other margins than software |
| Measuring instruments | tech-hardware | 70 % | many are built into factories and aircraft and sell like machinery |
| Consumer health brands | consumer-staples | 80 % | some products are regulated as drugs |
| Rented computing capacity | it-services | 65 % | heavy investment, closer to a utility than to consulting |
| 10 points of lead | as in rule 3 | 65 % | a firm near the line can change its board with one annual report; a change therefore needs two reports in a row or a lead of 20 points |


## Answer

One JSON object per company and line, in the order of the file, no other text:
`{"cik":"0000000000","basis":"product|segment|description","rows":{"P1":"software-comm-services","P2":"none"},"main":"software-comm-services","quote":"...","why":"at most 15 words","sure":85}`
`rows` is `{}` for basis `description`. `sure` is your certainty in percent that `main` is right by these rules.
