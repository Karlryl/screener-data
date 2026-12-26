# Sorting companies by what earns their money

You are given excerpts from the newest annual report of a company: how it describes itself, its segments, and its revenue split. Your question for each one: **for what do its customers mainly pay?** Then name the shelf that fits. There are thirteen shelves and six reasons to leave a company off the shelves.

Work through a company like this:

- **First, in your own words:** what is sold? Write it into `sells` (up to 12 words) before you think of a shelf.
- **Is it off the shelves?** Compare with the six reasons below. One that applies becomes `main`. One that might apply and that the excerpt does not settle makes `main` `unclear`.
- **Go through the revenue split.** Pick the split that shows what is sold (`product` or `segment`). Each of its rows gets a shelf or an off-shelf reason; a row that only names a region, a leftover or an elimination gets `none`. The company's own text explains what a row name means. `main` is what most revenue belongs to. A script adds up the shares and leaves the company open when the first is less than 10 percentage points ahead of the second, so report the rows honestly even if they do not support `main`.
- **No split that helps?** Then `basis` is `description` and the main product or service in the text decides.
- **Now argue against yourself:** which other shelf has the best case? Write it into `other` with the reason. If you cannot say why it loses, `main` is `unclear`.

Only the excerpt counts. Do not use what you know about the company, its share price or any data vendor's sector. The buyer's trade and the way of making a thing do not matter, only the thing sold, except where a shelf below says otherwise. Leaving a company open is a good answer when the excerpt is about history, strategy or definitions only; a guess is the worst answer.

## The shelves

**health-care**: medicines, biotech, medical devices, diagnostics; instruments, supplies and services for medical and biological laboratories; research and production for drug makers; hospitals and care; health plans; wholesale of medicines; animal health. Software sold to health firms goes to software-comm-services, health brands sold without prescription to consumer-staples.

**consumer-staples**: what a household uses up: food, drinks, tobacco and nicotine, cannabis that is no approved drug, cleaning and personal care, cosmetics, health brands without prescription, pet food; also farm products, food wholesale, supermarkets and drug stores, and general stores in which food and consumables are the largest group. Seeds and crop protection are materials.

**consumer-discretionary**: what private people buy by choice: cars, car parts and car dealers, clothing, furniture, household appliances, newly built homes, toys, sports goods; shops and online shops for such goods; restaurants, hotels, casinos, cruises, parks, fitness, travel booking; marketplaces for goods and meals; education; services for private households. Consumer electronics are tech-hardware, trucks for business are industrials.

**industrials**: aircraft and defence, machines, electrical equipment (motors, switchgear, power supply for buildings, factory automation), building products such as windows, doors, heating and cooling, construction and engineering; airlines, rail, road, freight, passenger transport platforms, ships other than oil and gas tankers; waste, uniforms, security, facility services, staffing and co-employment, business consulting, equipment rental, wholesale of industrial goods. Raw building materials are materials.

**materials**: chemicals, paint, industrial gases, fertiliser, seeds, crop protection, metals and mining, coking coal, steel, cement, stone, wood, paper, and packaging whatever it is made of. A finished part made for one industry belongs to that industry (a jet engine part: industrials).

**energy**: production of oil and gas, drilling, oilfield services and equipment, refining, fuel distribution, pipelines, liquefied gas, oil and gas tankers, coal for power stations, uranium mining and enrichment. Gas delivered to end customers is utilities.

**utilities**: supply of electricity, gas or water; independent power producers; operators of wind and solar parks. Makers of the equipment are not.

**semiconductors**: chips, chip designs licensed to others, wafers, and machines or test equipment made mainly for chip makers. Software for designing chips is software-comm-services; solar cells and optical modules are tech-hardware.

**tech-hardware**: computers, storage, network and radio devices, consumer electronics, electronic components and sensors, contract makers of electronics, measuring and test instruments, solar cells, modules and inverters, wholesale of electronics. Laboratory instruments for medicine and biology are health-care.

**software-comm-services**: software, licensed or by subscription, whatever trade uses it; search, social networks, advertising, streaming, film, music, games, publishing, information databases by subscription; sports teams, concerts and other events with an audience. Ratings, indices and exchanges are financials.

**it-services**: IT consulting and integration; running systems or whole processes for clients, payroll and benefits processing included; rented computing capacity; domains and hosting. If the subscription to a program is itself the product, it is software-comm-services.

**financials**: brokers, investment banks, asset managers paid by fees, exchanges, ratings, indices and financial data, payment networks and payment processing, insurance brokers, crypto trading and mining.

**real-estate**: owners that let property (offices, homes, hotels, towers, data centers, timberland), property brokers and managers, developers of land and commercial property. Home builders are consumer-discretionary.

## Off the shelves

- `bank`: it takes deposits, and interest is its largest income.
- `lender`: interest and gains on its own loans are the largest income.
- `insurer`: premiums are the largest revenue (health plans are the exception: health-care).
- `telecom`: access to telephone, internet, cable or satellite networks is the largest revenue.
- `mortgage-trust`: a trust that holds mainly mortgages or mortgage securities.
- `investment-vehicle`: closed-end fund, business development company, shell or blank-cheque company, or a holding whose income is the change in value of its stakes.

## What you write

One line of JSON per company, in the order of the file and nothing else:
`{"cik":"0000000000","sells":"...","basis":"product|segment|description","rows":{"P1":"energy","P2":"none"},"main":"energy","other":"materials: ...","quote":"...","why":"at most 15 words","sure":85}`

- `rows` holds every row of the chosen split by its label (P1, P2 … for product, S1, S2 … for segment); it is `{}` for `description`.
- `quote`: at most 25 words from the description or the segment part, copied character by character, that show what is sold. If only the split shows it, copy a row name.
- `sure`: how likely, in percent, someone careful with the same excerpt and these rules reaches the same `main`.
