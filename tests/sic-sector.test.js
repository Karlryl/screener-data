'use strict';
// tests/sic-sector.test.js: board sector and industry from the official SEC code, map and report (W17 step 5c, shadow).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const map = require('../configs/sic-board-map.json');
const { indexSicMap, sicSector } = require('../lib/sic-sector.js');
const { sectorRoute, structExcludeReason } = require('../src/scoring/router.js');
const { comparePlaces, summarise } = require('../scripts/sic-sector-report.js');
const index = indexSicMap(map), copy = () => structuredClone(map);
const firms = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sic-sector', 'firms.json'), 'utf8')).firms.map((f) => [f.snapshot.meta.ticker, f]));
const run = (ticker, board) => comparePlaces(firms[ticker].snapshot, sicSector(firms[ticker].sic, index), board);

// The industries today's snapshots carry (2026-12-19), by sector. A misspelt industry would route by sector alone and lose its exclusion.
const WORDS = {
  'Basic Materials': 'Agricultural Inputs; Aluminum; Building Materials; Chemicals; Coking Coal; Copper; Gold; Lumber & Wood Production; Other Industrial Metals & Mining; Other Precious Metals & Mining; Paper & Paper Products; Silver; Specialty Chemicals; Steel',
  'Communication Services': 'Advertising Agencies; Broadcasting; Electronic Gaming & Multimedia; Entertainment; Internet Content & Information; Publishing; Telecom Services',
  'Consumer Cyclical': 'Apparel Manufacturing; Apparel Retail; Auto & Truck Dealerships; Auto Manufacturers; Auto Parts; Department Stores; Footwear & Accessories; Furnishings, Fixtures & Appliances; Gambling; Home Improvement Retail; Internet Retail; Leisure; Lodging; Luxury Goods; Packaging & Containers; Personal Services; Recreational Vehicles; Residential Construction; Resorts & Casinos; Restaurants; Specialty Retail; Textile Manufacturing; Travel Services',
  'Consumer Defensive': 'Beverages - Brewers; Beverages - Non-Alcoholic; Beverages - Wineries & Distilleries; Confectioners; Discount Stores; Education & Training Services; Farm Products; Food Distribution; Grocery Stores; Household & Personal Products; Packaged Foods; Tobacco',
  Energy: 'Oil & Gas Drilling; Oil & Gas E&P; Oil & Gas Equipment & Services; Oil & Gas Integrated; Oil & Gas Midstream; Oil & Gas Refining & Marketing; Thermal Coal; Uranium',
  'Financial Services': 'Asset Management; Banks - Diversified; Banks - Regional; Capital Markets; Credit Services; Financial Conglomerates; Financial Data & Stock Exchanges; Insurance - Diversified; Insurance - Life; Insurance - Property & Casualty; Insurance - Reinsurance; Insurance - Specialty; Insurance Brokers; Mortgage Finance; Shell Companies',
  Healthcare: 'Biotechnology; Diagnostics & Research; Drug Manufacturers - General; Drug Manufacturers - Specialty & Generic; Health Information Services; Healthcare Plans; Medical Care Facilities; Medical Devices; Medical Distribution; Medical Instruments & Supplies; Pharmaceutical Retailers',
  Industrials: 'Aerospace & Defense; Airlines; Airports & Air Services; Building Products & Equipment; Business Equipment & Supplies; Conglomerates; Consulting Services; Electrical Equipment & Parts; Engineering & Construction; Farm & Heavy Construction Machinery; Industrial Distribution; Infrastructure Operations; Integrated Freight & Logistics; Marine Shipping; Metal Fabrication; Pollution & Treatment Controls; Railroads; Rental & Leasing Services; Security & Protection Services; Specialty Business Services; Specialty Industrial Machinery; Staffing & Employment Services; Tools & Accessories; Trucking; Waste Management',
  'Real Estate': 'REIT - Diversified; REIT - Healthcare Facilities; REIT - Hotel & Motel; REIT - Industrial; REIT - Mortgage; REIT - Office; REIT - Residential; REIT - Retail; REIT - Specialty; Real Estate - Development; Real Estate - Diversified; Real Estate Services',
  Technology: 'Communication Equipment; Computer Hardware; Consumer Electronics; Electronic Components; Electronics & Computer Distribution; Information Technology Services; Scientific & Technical Instruments; Semiconductor Equipment & Materials; Semiconductors; Software - Application; Software - Infrastructure; Solar',
  Utilities: 'Utilities - Diversified; Utilities - Independent Power Producers; Utilities - Regulated Electric; Utilities - Regulated Gas; Utilities - Regulated Water; Utilities - Renewable' };

test('every official code is decided once, in words the router reads, with a reason', () => {
  assert.equal(Object.keys(map.codes).length, map.source.codes);
  assert.equal(index.byCode.size, map.source.codes);
  for (const [code, g] of index.byCode) {
    assert.match(code, /^\d{4}$/);
    assert.ok(map.codes[code].title && g.reason.length > 10, code);
    if (g.state !== 'ungeklaert') assert.ok(WORDS[g.sector]?.split('; ').includes(g.industry), code + ': ' + g.sector + ' / ' + g.industry);
  }
});
test('banks, insurers and telecom stay out, brokers of insurance stay in, education goes where the router sends it', () => {
  const s = (sic) => { const x = sicSector(sic, index); return { meta: { sector: x.sector, industry: x.industry } }; };
  for (const sic of ['6021', '6022', '6029', '6035', '6036']) assert.equal(structExcludeReason(s(sic)), 'balance-sheet-bank', sic);
  for (const sic of ['6311', '6321', '6331', '6351', '6361', '6399']) assert.equal(structExcludeReason(s(sic)), 'insurer', sic);
  for (const sic of ['4812', '4813', '4822']) assert.equal(structExcludeReason(s(sic)), 'telecom', sic);
  assert.equal(structExcludeReason(s('6411')), null);
  assert.equal(sectorRoute(s('8200')), 'consumer-discretionary');
});
test('a code comes back with its source; an unclear, missing or unknown code gives no sector at all', () => {
  assert.deepEqual(sicSector('100', index), { sector: 'Consumer Defensive', industry: 'Farm Products', industryExact: true, openExclusion: null, sic: '0100', mapVersion: map.mapVersion, state: 'mapped', reason: index.byCode.get('0100').reason });
  assert.equal(sicSector(3674, index).industry, 'Semiconductors');
  assert.equal(sicSector('6798', index).openExclusion, 'mortgage-reit', 'the code cannot tell mortgage trusts from the others');
  for (const [sic, reason] of [['', 'sic-missing'], [null, 'sic-missing'], [undefined, 'sic-missing'], ['36x4', 'sic-unreadable'], ['1234', 'sic-not-in-official-list'], ['6770', index.byCode.get('6770').reason]]) {
    const r = sicSector(sic, index);
    assert.deepEqual([r.state, r.sector, r.industry, r.reason], ['ungeklaert', null, null, reason], String(sic));
  }
});
test('a broken map is refused, not used', () => {
  const broken = (change, message) => { const m = copy(); change(m); assert.throws(() => indexSicMap(m), message); };
  broken((m) => m.groups[1].codes.push('0100'), /0100 is decided twice/);
  broken((m) => m.groups[0].codes.shift(), /codes without a decision: 0100/);
  broken((m) => m.groups[0].codes.push('9999'), /9999 is not in the official list/);
  broken((m) => { delete m.groups[0].reason; }, /no reason/);
  broken((m) => { m.groups[0].sector = 'Landwirtschaft'; }, /the router does not know Landwirtschaft/);
  broken((m) => { delete m.groups[0].industry; }, /state and sector\/industry disagree/);
  broken((m) => { m.groups.find((g) => g.state).sector = 'Energy'; }, /state and sector\/industry disagree/);
  broken((m) => { m.groups[0].state = 'unsure'; }, /unknown state unsure/);
  broken((m) => { delete m.mapVersion; }, /mapVersion/);
});
test('real listings: same board, other board, newly excluded, unclear, and no longer excluded', () => {
  assert.equal(run('RMBS', 'semiconductors').change, 'same');
  const lrcx = run('LRCX', 'semiconductors');
  assert.deepEqual([lrcx.today.on, lrcx.then.on, lrcx.change], ['semiconductors', 'industrials', 'other-board']);
  const cof = run('COF', 'financials');
  assert.deepEqual([cof.today.on, cof.then.reason, cof.change], ['financials', 'balance-sheet-bank', 'newly-excluded']);
  const googl = run('GOOGL', 'software-comm-services');
  assert.deepEqual([googl.then.on, googl.then.reason, googl.change], [null, 'no-sector', 'ungeklaert']);
  const ritm = run('RITM', null);
  assert.deepEqual([ritm.today.reason, ritm.then.on, ritm.change], ['mortgage-reit', 'real-estate', 'comes-in']);
  assert.equal(run('RMBS', null).change, 'not-shown-today', 'routed today already, so the code did not bring it in');
  assert.equal(firms.LRCX.snapshot.meta.industry, 'Semiconductor Equipment & Materials', 'the input is not changed');
});
test('an unclear code that would reach a board stops the run; a listing the data gate holds is not blamed on the code', () => {
  assert.throws(() => comparePlaces(firms.GOOGL.snapshot, { state: 'ungeklaert', sector: 'Technology', industry: null }, 'software-comm-services'), /an unclear code reached software-comm-services/);
  const held = { ...firms.RMBS.snapshot, marketCap: { value: null, missing: true } };
  assert.equal(comparePlaces(held, sicSector('3674', index), 'semiconductors').change, 'held-by-data-gate');
});
test('the counts of the report add up and name both directions', () => {
  const row = (ticker, board) => ({ ticker, cik: ticker, sic: firms[ticker].sic, sicTitle: 'x', board, marketCap: firms[ticker].snapshot.marketCap.value, kept: true, ...run(ticker, board) });
  const s = summarise([row('RMBS', 'semiconductors'), row('LRCX', 'semiconductors'), row('COF', 'financials'), row('GOOGL', 'software-comm-services'), row('RITM', null)]);
  assert.deepEqual(s.change, { same: 1, 'other-board': 1, 'newly-excluded': 1, ungeklaert: 1 });
  assert.deepEqual(s.boards.semiconductors, { today: 2, stay: 1, goToOtherBoard: 1, goExcluded: 0, goUngeklaert: 0, comeFromOtherBoard: 0, comeFromOutside: 0, then: 1 });
  assert.deepEqual([s.boards.industrials.comeFromOtherBoard, s.boards['real-estate'].comeFromOutside], [1, 1]);
  for (const [name, b] of Object.entries(s.boards)) {
    assert.equal(b.today, b.stay + b.goToOtherBoard + b.goExcluded + b.goUngeklaert, name);
    assert.equal(b.then, b.stay + b.comeFromOtherBoard + b.comeFromOutside, name);
  }
  assert.deepEqual(s.otherBoard, { 'semiconductors -> industrials': { listings: 1, marketCapUsd: firms.LRCX.snapshot.marketCap.value, tickers: ['LRCX'] } });
  assert.ok(s.groupsBelow.then.includes('semiconductors|profitable 1'));
});
