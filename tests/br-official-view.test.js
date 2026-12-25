'use strict';
// tests/br-official-view.test.js: the list of Brazilian listings with official figures only (W17, Brazil). No network, only the committed store and made-up forms.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const B = require('../lib/br-cvm.js'), V = require('../lib/br-official-view.js'), W = require('../scripts/write-br-official-view.js');
const ROOT = path.join(__dirname, '..'), CNPJ = '11.111.111/0001-11', END = '2026-09-30';

/** Statement rows of a made-up firm: code -> [name, three months, three months a year before, nine months]. */
const DRE = { '3.01': [B.SALES, 1100, 1000, 3000], '3.02': ['Custo dos Bens e/ou Serviços Vendidos', -700, -650, -1900], '3.03': ['Resultado Bruto', 400, 350, 1100], '3.05': ['Resultado Antes do Resultado Financeiro e dos Tributos', 200, 180, 600],
  '3.09': ['Resultado Líquido das Operações Continuadas', 121, 101, 361], '3.11': ['Lucro/Prejuízo Consolidado do Período', 120, 100, 360], '3.11.01': ['Atribuído a Sócios da Empresa Controladora', 110, 95, 330], '3.11.02': ['Atribuído a Sócios Não Controladores', 10, 5, 30] };
const SPANS = [['ÚLTIMO', '2026-07-01', END, 1], ['PENÚLTIMO', '2025-07-01', '2025-09-30', 2], ['ÚLTIMO', '2026-01-01', END, 3]];
const rowsOf = (dre, over = {}, spans = SPANS) => Object.entries(dre).flatMap(([code, r]) => spans.map(([order, from, to, i]) => ({ CNPJ_CIA: CNPJ, DT_REFER: END, VERSAO: '2', MOEDA: 'REAL', ESCALA_MOEDA: 'MIL', ORDEM_EXERC: order,
  DT_INI_EXERC: from, DT_FIM_EXERC: to, CD_CONTA: code, DS_CONTA: r[0], VL_CONTA: r[i] === '' ? '' : Number(r[i]).toFixed(10), ST_CONTA_FIXA: /^3\.01\./.test(code) ? 'N' : 'S', ...over })));
const share = (over = {}) => ({ CNPJ_Companhia: CNPJ, Data_Referencia: '2026-01-01', Versao: '1', Valor_Mobiliario: 'Ações Ordinárias', Codigo_Negociacao: 'TEST3', Composicao_BDR_Unit: '', Mercado: 'Bolsa', Data_Fim_Negociacao: '', Data_Fim_Listagem: '', ...over });
const form = (over = {}) => ({ CNPJ_CIA: CNPJ, DT_REFER: END, VERSAO: '2', DENOM_CIA: 'TESTE S.A.', CATEG_DOC: 'ITR', ID_DOC: '200', DT_RECEB: '2026-11-05', LINK_DOC: 'http://example.test/200', ...over });
/** The made-up firm from raw rows to its row in the list. */
function firm({ con = rowsOf(DRE), ind = [], equity = [], index = [form()], register = [share()], ticker = 'TEST3.SA' } = {}) {
  const companies = B.readCompanies({ register, index, tables: (f, part) => ({ DRE_con: con, DRE_ind: ind, BPP_con: equity })[part] });
  const view = V.buildBrazilView({ tickers: [ticker], store: { sourceDate: '2026-12-20', receivedThrough: '2026-12-16', companies }, asOf: '2026-12-19', generatedAt: 'x' });
  return { row: view.rows[0], out: view.without[0] && [view.without[0].reason, view.without[0].detail], view, company: companies[CNPJ] };
}
const dre = (change) => { const d = structuredClone(DRE); change(d); return rowsOf(d); };

test('the printed three-month columns of one form, in whole reais; nine months never stand as a quarter', () => {
  const { row: r } = firm();
  assert.deepEqual([r.revenue.value, r.revenueYearBefore.value, r.netIncome.value, r.operatingIncome.value, r.grossProfit.value], [1100000, 1000000, 110000, 200000, 400000]);
  assert.deepEqual([r.start, r.end, r.startYearBefore, r.endYearBefore, r.currency, r.revenue.unit, r.revenue.derivation], ['2026-07-01', END, '2025-07-01', '2025-09-30', 'BRL', 'BRL', 'reported-3M']);
  assert.deepEqual(r.revenueGrowth, { value: 10, unit: 'percent' });
  assert.deepEqual([r.revenue.label, r.netIncome.label], [B.SALES, 'Atribuído a Sócios da Empresa Controladora'], 'the names of the form');
  assert.deepEqual([r.version, r.newestFiled, r.statement, r.exchange, 'cik' in r, 'olderQuarter' in r], [2, '2026-11-05', 'consolidated', 'B3', false, false]);
  assert.match(r.newestUrl, /NumeroSequencialDocumento=200$/);
  assert.deepEqual(firm({ con: rowsOf(DRE, {}, SPANS.slice(2)) }).out, ['no-three-month-column', 'ITR ' + END]);
  assert.equal(firm({ con: rowsOf(DRE, {}, [['ÚLTIMO', '2026-04-01', '2026-06-30', 1], ...SPANS.slice(1)]) }).out[0], 'no-three-month-column', 'three months that end before the form does are not the newest quarter');
  assert.equal(firm({ con: rowsOf(DRE, { ESCALA_MOEDA: 'UNIDADE' }) }).row.revenue.value, 1100, 'the scale is read');
  assert.equal(firm({ con: rowsOf(DRE, { ESCALA_MOEDA: 'MILHAO' }) }).out[0], 'other-scale');
  assert.equal(firm({ con: rowsOf(DRE, { MOEDA: 'DOLAR' }) }).out[0], 'other-currency');
  assert.equal(firm({ con: [...rowsOf(DRE), ...rowsOf({ '3.01': [B.SALES, 1, 1, 1] })] }).out[0], 'a-row-twice');
});

test('the newest form counts, in its newest version; an annual one has no quarter and nothing older takes its place', () => {
  const old = form({ VERSAO: '1', ID_DOC: '100', DT_RECEB: '2026-11-01' });
  assert.match(firm({ index: [form(), old] }).row.newestUrl, /=200$/);
  assert.equal(firm({ index: [old] }).out[0], 'no-income-statement', 'the tables hold only the newest version');
  assert.deepEqual(firm({ index: [form(), form({ CATEG_DOC: 'DFP', DT_REFER: '2026-12-31', VERSAO: '1' })], con: [...rowsOf(DRE), ...rowsOf(DRE, { DT_REFER: '2026-12-31', VERSAO: '1' }, [['ÚLTIMO', '2026-01-01', '2026-12-31', 1]])] }).out, ['no-three-month-column', 'DFP 2026-12-31']);
});

test("net income is found by its name: the parent's share, not the total, not the continued business", () => {
  const moved = dre((d) => { d['3.13'] = d['3.11']; d['3.13.01'] = d['3.11.01']; d['3.13.02'] = d['3.11.02']; d['3.11'] = ['Lucro Antes das Participações', 999, 999, 999]; delete d['3.11.01']; delete d['3.11.02']; });
  assert.equal(firm({ con: moved }).row.netIncome.value, 110000);
  const none = 'no-net-income-in-the-newest-quarter';
  assert.deepEqual(firm({ con: dre((d) => { d['3.11.01'][1] = 0; }) }).out, [none, 'parent-share-filed-as-zero']);
  assert.deepEqual(firm({ con: dre((d) => { d['3.11.01'][1] = 0; d['3.11.02'][1] = 0; }) }).out, [none, 'parent-share-filed-as-zero'], 'the total never stands in');
  assert.deepEqual(firm({ con: dre((d) => { d['3.11.01'][1] = 108; }) }).out, [none, 'parent-and-minorities-differ-from-the-total']);
  assert.ok(firm({ con: dre((d) => { d['3.11.01'][1] = 109; }) }).row, 'one thousand is rounding');
  assert.deepEqual(firm({ con: dre((d) => { delete d['3.11.02']; }) }).out, [none, 'not-printed']);
  const all = dre((d) => { d['3.11.01'][1] = 120; d['3.11.02'][1] = 0; }), equity = (v) => rowsOf({ '2.03.09': ['Participação dos Acionistas Não Controladores', v, v, v] }, {}, [['ÚLTIMO', '', END, 1]]);
  assert.ok(firm({ con: all, equity: equity(0) }).row);
  assert.deepEqual(firm({ con: all, equity: equity(500) }).out, [none, 'minorities-filed-as-zero-beside-minority-equity']);
});

test('a parent-only statement counts only when no consolidated one is there, and the row says so', () => {
  const ind = rowsOf({ ...Object.fromEntries(['3.01', '3.02', '3.03', '3.05'].map((k) => [k, DRE[k]])), '3.11': ['Lucro/Prejuízo do Período', 77, 66, 200] });
  const { row } = firm({ con: [], ind });
  assert.deepEqual([row.statement, row.netIncome.value, row.netIncome.label], ['parent-only', 77000, 'Lucro/Prejuízo do Período']);
  assert.equal(firm({ con: dre((d) => { for (const r of Object.values(d)) r.fill(0, 1); }), ind }).out[0], 'no-revenue-in-the-newest-quarter', 'zeros in the consolidated one are not replaced');
  assert.equal(firm({ con: dre((d) => { d['3.11.01'][1] = 0; }), ind }).out[1], 'parent-share-filed-as-zero', 'nor is a missing share');
});

test('zero is not a figure', () => {
  assert.deepEqual(firm({ con: dre((d) => { d['3.01'][1] = 0; }) }).out, ['no-revenue-in-the-newest-quarter', 'filed-as-zero']);
  assert.deepEqual(firm({ con: dre((d) => { d['3.01'][2] = 0; }) }).out, ['no-revenue-a-year-before', 'filed-as-zero']);
  assert.deepEqual(firm({ con: dre((d) => { d['3.01'][2] = ''; }) }).out, ['no-revenue-a-year-before', 'not-printed']);
  assert.deepEqual(firm({ con: rowsOf(DRE, {}, [SPANS[0]]) }).out[0], 'no-quarter-a-year-before');
  assert.deepEqual(firm({ con: dre((d) => { d['3.05'][1] = 0; }) }).row.operatingIncome, { value: null, reason: 'filed-as-zero' });
  assert.deepEqual(firm({ con: dre((d) => { d['3.02'][1] = 0; d['3.03'][1] = 1100; }) }).row.grossProfit, { value: null, reason: 'no-cost-printed' }, 'revenue is not repeated as gross profit');
  assert.deepEqual(firm({ con: dre((d) => { d['3.03'][1] = 390; }) }).row.grossProfit, { value: null, reason: 'columns-do-not-add-up' });
});

test('banks and insurers are out by the name of their revenue row', () => {
  assert.deepEqual(firm({ con: dre((d) => { d['3.01'][0] = 'Receitas da Intermediação Financeira'; }) }).out, ['industry-form-not-read', 'Receitas da Intermediação Financeira']);
});

test('what stands under the revenue row decides: fair value, other income, credit losses and names nobody has read are out', () => {
  const parts = (...p) => firm({ con: dre((d) => p.forEach(([name, a, b], i) => { d['3.01.0' + (i + 1)] = [name, a, b, a]; })) });
  assert.ok(parts(['Receita Bruta', 1300, 1200], ['(-) Deduções da Receita Bruta', -200, -200]).row);
  assert.deepEqual(parts(['Receita Operacional dos Produtos', 900, 990], ['Marcação a mercado', 200, 10]).out, ['revenue-includes-fair-value-changes', 'Marcação a mercado']);
  assert.deepEqual(parts(['Receita Bruta', 1100, 990], ['Marcação a mercado', 0, 10]).out, ['revenue-includes-fair-value-changes', 'Marcação a mercado'], 'only the year before holds it');
  assert.ok(parts(['Receita Bruta', 1100, 1000], ['Marcação a mercado', 0, 0]).row, 'an empty row holds nothing');
  assert.equal(parts(['Receita Bruta', 1000, 1000], ['Outras Receitas', 100, 0]).out[0], 'total-includes-other-income');
  assert.deepEqual(parts(['Receita Bruta', 1200, 1000], ['Perdas esperadas', -100, 0]).out, ['part-of-revenue-not-read', 'Perdas esperadas']);
  assert.equal(parts(['Receita Bruta', 1000, 1000]).out[0], 'parts-do-not-add-up-to-revenue');
  assert.deepEqual(parts(['constructor', 1100, 1000]).out, ['part-of-revenue-not-read', 'constructor']);
});

test("a company whose own papers show such an item inside is out, though its form prints no such row", () => {
  for (const [cnpj, [reason, , where]] of Object.entries(V.INSIDE)) {
    const { company } = firm();
    assert.ok(V.listingOf(company, CNPJ).row);
    assert.deepEqual([V.listingOf(company, cnpj).reason, V.listingOf(company, cnpj).detail.endsWith('(' + where + ')')], [reason, true]);
  }
});

test('a listing counts only if the register prints its very code', () => {
  const unit = (text, code = 'TEST11') => [share({ Valor_Mobiliario: 'Units', Codigo_Negociacao: code, Composicao_BDR_Unit: text })];
  assert.ok(firm({ register: unit('1 TEST3 + 4 TEST4') }).row, 'named in what the unit consists of');
  assert.deepEqual(firm({ register: unit('1 ON e 2 PN') }).out, ['code-not-in-the-register', 'the register has TEST11']);
  assert.deepEqual(firm({ ticker: 'TEST4.SA' }).out, ['code-not-in-the-register', 'the register has TEST3']);
  assert.equal(firm({ register: [share({ Codigo_Negociacao: '25585' })] }).out[0], 'code-not-in-the-register');
  assert.equal(firm({ register: [share({ Data_Fim_Negociacao: '2026-03-01' })] }).out[0], 'code-not-in-the-register', 'no longer traded');
  assert.equal(firm({ register: [share({ Valor_Mobiliario: 'Debêntures' })] }).out[0], 'code-not-in-the-register');
  assert.equal(firm({ register: [share(), share({ Versao: '2', Codigo_Negociacao: 'NEWS3' })] }).out[0], 'code-not-in-the-register', 'only the newest form of the register counts');
  assert.equal(firm({ register: [share(), share({ CNPJ_Companhia: '22.222.222/0001-22' })] }).out[0], 'code-of-several-companies');
});

const store = JSON.parse(fs.readFileSync(path.join(ROOT, 'external-data/br-cvm/store.json'), 'utf8'));
const build = (tickers, s = store) => V.buildBrazilView({ tickers, store: s, asOf: '2026-12-19', generatedAt: '2026-12-25T15:00:00.000Z' });

test('stored data: figures as printed in the reports of the companies, and why the known cases are out', () => {
  const view = build(['ALOS3.SA', 'FLRY3.SA', 'SMFT3.SA', 'RAIL3.SA', 'PASS3.SA', 'CYRE3.SA', 'ISAE3.SA', 'ALOS3.SA', 'ENEV3.SA', 'KLBN3.SA', 'SLCE3.SA', 'ITUB3.SA', 'TIMS3.SA', 'BRAP3.SA', 'BPAC3.SA', 'ALUP3.SA', 'RDOR3.SA']);
  const got = Object.fromEntries(view.rows.map((r) => [r.code, [r.revenue.value, r.revenueYearBefore.value, r.netIncome.value].map((v) => v / 1000)]));
  assert.deepEqual(got, { ALOS3: [731114, 678318, 291260], FLRY3: [2485008, 2190979, 264307], SMFT3: [2348717, 1824155, 212038], RAIL3: [3953907, 3819265, 429461], CYRE3: [2381626, 2128446, 481452], ISAE3: [2333689, 2558971, 913850] });
  assert.deepEqual(Object.fromEntries(view.without.map((w) => [w.ticker, w.reason])), { 'ALUP3.SA': 'code-not-in-the-register', 'BPAC3.SA': 'code-not-in-the-register', 'BRAP3.SA': 'no-revenue-in-the-newest-quarter', 'ENEV3.SA': 'no-net-income-in-the-newest-quarter',
    'ITUB3.SA': 'industry-form-not-read', 'KLBN3.SA': 'no-net-income-in-the-newest-quarter', 'PASS3.SA': 'revenue-may-include-other-items', 'RDOR3.SA': 'industry-form-not-read', 'SLCE3.SA': 'revenue-includes-fair-value-changes', 'TIMS3.SA': 'no-revenue-a-year-before' });
  assert.equal(view.counts.listings, 16, 'none disappears, none stands twice');
  assert.match(view.attribution, /https:\/\/dados\.cvm\.gov\.br\/.*https:\/\/opendatacommons\.org\/licenses\/odbl\/1-0\//, 'the licence demands database and licence');
  assert.match(view.licence.name, /ODbL/);
  assert.equal(store.licence.url, view.licence.url, 'the store is under the same licence');
});

test('a row with an older quarter keeps its own days and says so', () => {
  const s = structuredClone(store), c = Object.values(s.companies).find((x) => x.codes.ALOS3);
  Object.assign(c, { start: '2026-04-01', startYearBefore: '2025-04-01', endYearBefore: '2025-06-30' }); c.form.end = '2026-06-30';
  const view = build(['ALOS3.SA', 'FLRY3.SA'], s);
  assert.deepEqual([view.newestQuarterEnd, view.rows.map((r) => [r.code, r.end, r.olderQuarter])], [END, [['ALOS3', '2026-06-30', true], ['FLRY3', END, undefined]]]);
});

test('the store names no person and holds the source of every form', () => {
  const text = JSON.stringify(store);
  assert.doesNotMatch(text, /@|\d{3}\.\d{3}\.\d{3}-\d{2}/, 'no mail address, no CPF');
  for (const s of Object.values(store.sources)) assert.ok(/^https:\/\/dados\.cvm\.gov\.br\/dados\/.*\.zip$/.test(s.url) && /^[0-9a-f]{64}$/.test(s.sha256));
  for (const c of Object.values(store.companies)) if (c.form) assert.ok(c.form.version > 0 && /^\d{4}-\d\d-\d\d$/.test(c.form.received) && c.form.link.endsWith('=' + c.form.id));
});

test('the check builds the list again and refuses any other file', () => {
  const tickers = ['ALOS3.SA', 'FLRY3.SA'], data = { store }, text = (v) => JSON.stringify(v) + '\n', view = build(tickers);
  assert.deepEqual(W.viewErrors(text(view), tickers, data), []);
  const wrong = JSON.parse(text(view)); wrong.rows[0].revenue.value += 1000;
  assert.deepEqual(W.viewErrors(text(wrong), tickers, data), ['the list is not what the store gives']);
  assert.deepEqual([W.viewErrors('{', tickers, data), W.viewErrors('{"schema":"x"}', tickers, data)], [['no JSON'], ['schema']]);
  const few = ['ALOS3.SA', 'XXXX3.SA', 'YYYY3.SA'];
  assert.ok(W.viewErrors(text(build(few)), few, data).some((e) => /only 1 of 3/.test(e)));
  assert.deepEqual(W.boardListings({ rows: [{ t: 'ALOS3.SA', b: 'x' }, { t: 'PETR3.SA' }, { t: '2330.TW', b: 'x' }, { t: 'SA', b: 'x' }] }), ['ALOS3.SA']);
});

test('no part of the screener reads the new files but these', () => {
  const allowed = new Set(['lib/br-cvm.js', 'lib/br-official-view.js', 'scripts/write-br-official-view.js', 'scripts/build-br-cvm.js']), hits = [];
  for (const dir of ['lib', 'scripts', 'src', '.github/workflows']) for (const f of fs.existsSync(path.join(ROOT, dir)) ? fs.readdirSync(path.join(ROOT, dir), { recursive: true }) : []) {
    const p = (dir + '/' + f).replace(/\\/g, '/');
    if (/\.(js|yml)$/.test(p) && !allowed.has(p) && /br-official-view|br-cvm/.test(fs.readFileSync(path.join(ROOT, p), 'utf8'))) hits.push(p);
  }
  assert.deepEqual(hits, []);
});
