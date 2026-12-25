'use strict';
// tests/br-official-view.test.js: the list of Brazilian listings with official figures only (W17, Brazil). No network, only the committed store and made-up forms.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const B = require('../lib/br-cvm.js'), V = require('../lib/br-official-view.js'), W = require('../scripts/write-br-official-view.js'), { main: buildStore } = require('../scripts/build-br-cvm.js');
const ROOT = path.join(__dirname, '..'), CNPJ = '11.111.111/0001-11', END = '2026-09-30';

/** Written out here a second time, so that a slip in a table of the code or in the store shows. Companies read by hand and in the list of 2026-12-25: number, form that was read, then in thousand reais
 * revenue, revenue a year before, net income, operating income, gross profit. */
const IN_LIST = {
  ABEV3: ['07.526.557/0001-00', '161890', 21594570, 20847262, 4245393, 5560829, 11006273],
  ALOS3: ['05.878.397/0001-32', '162058', 731114, 678318, 291260, 547318, 572845],
  ALPA3: ['61.079.117/0001-05', '162098', 1239658, 1115800, 175511, 203784, 653171],
  ASAI3: ['06.057.223/0001-71', '162076', 19000000, 18956000, 384000, 1406000, 3663000],
  AXIA3: ['00.001.180/0001-26', '161996', 10036821, 10002503, 1111913, 2484255, 3862687],
  BRAV3: ['12.091.809/0001-55', '162192', 3388210, 3058639, -155682, 991705, 1361751],
  CBAV3: ['61.409.892/0001-73', '161995', 2654278, 2251954, 579210, 399260, 526946],
  CEGR3: ['33.938.119/0001-69', '162677', 1201497, 1276974, 170017, 280227, 417962],
  CSMG3: ['17.281.106/0001-03', '162144', 2397881, 2114591, 335744, 555721, 975780],
  CURY3: ['08.797.760/0001-83', '162236', 1837697, 1416926, 313913, 432702, 725488],
  CYRE3: ['73.178.600/0001-18', '162416', 2381626, 2128446, 481452, 495306, 808659],
  DIRR3: ['16.614.075/0001-00', '162147', 1159092, 1157823, 200736, 293708, 499493],
  FLRY3: ['60.840.055/0001-31', '162045', 2485008, 2190979, 264307, 441783, 718072],
  GGPS3: ['09.229.201/0001-30', '162453', 4693336, 4462324, 159677, 348955, 705417],
  GOAU3: ['92.690.783/0001-09', '161846', 18690518, 17983143, 555977, 2712971, 3350950],
  HYPE3: ['02.932.074/0001-91', '161863', 2435816, 2227247, 523150, 706516, 1493740],
  INTB3: ['82.901.000/0001-27', '161879', 1176541, 1124689, 176620, 141543, 384284],
  ISAE3: ['02.998.611/0001-04', '161951', 2333689, 2558971, 913850, 1386394, 1061064],
  ITSA3: ['61.532.644/0001-15', '162174', 2336000, 2128000, 4955000, 5068000, 565000],
  JHSF3: ['08.294.224/0001-65', '162417', 855324, 516707, 287000, 510394, 555803],
  LREN3: ['92.754.738/0001-62', '162059', 3521992, 3563472, 246446, 247804, 2169227],
  MDIA3: ['07.206.816/0001-15', '162435', 2738286, 2784387, 157777, 151494, 899863],
  MGLU3: ['47.960.950/0001-21', '162170', 8943630, 9026651, -10701, 350521, 2825639],
  MULT3: ['07.816.890/0001-53', '161900', 846030, 617538, 383175, 562151, 669466],
  NATU3: ['71.673.990/0001-77', '162433', 5037667, 5194075, 48917, 229658, 3309969],
  ORVR3: ['11.421.994/0001-36', '162506', 1090324, 281050, 28364, 166455, 346503],
  RADL3: ['61.585.865/0001-51', '161943', 11409006, 10580432, 408247, 814826, 3797301],
  RAIL3: ['02.387.241/0001-60', '162521', 3953907, 3819265, 429461, 1444280, 1813283],
  RENT3: ['16.670.085/0001-55', '162080', 12277968, 10731975, 1125365, 2516060, 3490729],
  SAPR3: ['76.484.013/0001-45', '162447', 1940442, 1804171, 302532, 552558, 1075122],
  SMFT3: ['07.594.978/0001-78', '161993', 2348717, 1824155, 212038, 575389, 1023868],
  SMTO3: ['51.466.860/0001-56', '162186', 1872121, 1738644, 50903, 141350, 253827],
  TOTS3: ['53.113.791/0001-22', '161966', 1977813, 1465620, 237872, 357870, 1409642],
  UNIP3: ['33.958.695/0001-78', '162428', 1282783, 1260883, -13899, 35286, 238233],
  USIM3: ['60.894.730/0001-05', '161914', 6202422, 6604238, 229193, 352382, 642474],
  WEGE3: ['84.429.695/0001-11', '161774', 10860809, 10271522, 1665222, 2082525, 3570493],
};
/** All other board listings of 2026-12-19. */
const OUT = {
  'code-not-in-the-register': 'ALUP3 BPAC3 CMIN3 EQPA3 MBRF3',
  'industry-form-not-read': 'RDOR3 SAUD3',
  'no-net-income-in-the-newest-quarter': 'ENEV3 FRAS3 GMAT3 KLBN3 TAEE3',
  'revenue-includes-compensation': 'MOTV3',
  'revenue-includes-fair-value-changes': 'CLSC3 EQMA3B EQTL3 SLCE3 VALE3 VBBR3',
  'revenue-may-include-other-items': 'AURE3 CEEB3 CGAS3 CPFE3 CPLE3 CSAN3 ECOR3 EGIE3 ENMT3 PASS3 REDE3 TTEN3',
  'total-includes-other-income': 'B3SA3',
  'year-before-on-another-basis': 'PRIO3',
};
/** Companies out because their papers show an item inside the revenue, or in one of two columns. */
const BY_PAPER = {
  EQTL3: ['03.220.438/0001-73', 'revenue-includes-fair-value-changes'],
  EQMA3B: ['06.272.793/0001-84', 'revenue-includes-fair-value-changes'],
  CEEB3: ['15.139.629/0001-94', 'revenue-may-include-other-items'],
  CPLE3: ['76.483.817/0001-20', 'revenue-may-include-other-items'],
  ENMT3: ['03.467.321/0001-99', 'revenue-may-include-other-items'],
  REDE3: ['61.584.140/0001-49', 'revenue-may-include-other-items'],
  EGIE3: ['02.474.103/0001-19', 'revenue-may-include-other-items'],
  PASS3: ['21.389.501/0001-81', 'revenue-may-include-other-items'],
  CSAN3: ['50.746.577/0001-15', 'revenue-may-include-other-items'],
  CGAS3: ['61.856.571/0001-17', 'revenue-may-include-other-items'],
  CPFE3: ['02.429.144/0001-93', 'revenue-may-include-other-items'],
  TTEN3: ['94.813.102/0001-70', 'revenue-may-include-other-items'],
  AURE3: ['28.594.234/0001-23', 'revenue-may-include-other-items'],
  ECOR3: ['04.149.454/0001-80', 'revenue-may-include-other-items'],
  VALE3: ['33.592.510/0001-54', 'revenue-includes-fair-value-changes'],
  MOTV3: ['02.846.056/0001-97', 'revenue-includes-compensation'],
  PRIO3: ['10.629.105/0001-68', 'year-before-on-another-basis'],
  RDOR3: ['06.047.087/0001-39', 'industry-form-not-read'],
};

/** Statement rows of a made-up firm: code -> [name, three months, three months a year before, nine months]. */
const DRE = { '3.01': [B.SALES, 1100, 1000, 3000], '3.02': ['Custo dos Bens e/ou Serviços Vendidos', -700, -650, -1900], '3.03': ['Resultado Bruto', 400, 350, 1100], '3.05': ['Resultado Antes do Resultado Financeiro e dos Tributos', 200, 180, 600],
  '3.09': ['Resultado Líquido das Operações Continuadas', 121, 101, 361], '3.11': ['Lucro/Prejuízo Consolidado do Período', 120, 100, 360], '3.11.01': ['Atribuído a Sócios da Empresa Controladora', 110, 95, 330], '3.11.02': ['Atribuído a Sócios Não Controladores', 10, 5, 30] };
const SPANS = [['ÚLTIMO', '2026-07-01', END, 1], ['PENÚLTIMO', '2025-07-01', '2025-09-30', 2], ['ÚLTIMO', '2026-01-01', END, 3]];
const rowsOf = (dre, over = {}, spans = SPANS) => Object.entries(dre).flatMap(([code, r]) => spans.map(([order, from, to, i]) => ({ CNPJ_CIA: CNPJ, DT_REFER: END, VERSAO: '2', MOEDA: 'REAL', ESCALA_MOEDA: 'MIL', ORDEM_EXERC: order,
  DT_INI_EXERC: from, DT_FIM_EXERC: to, CD_CONTA: code, DS_CONTA: r[0], VL_CONTA: r[i] === '' ? '' : Number(r[i]).toFixed(10), ST_CONTA_FIXA: /^3\.01\./.test(code) ? 'N' : 'S', ...over })));
const share = (over = {}) => ({ CNPJ_Companhia: CNPJ, Data_Referencia: '2026-01-01', Versao: '1', Valor_Mobiliario: 'Ações Ordinárias', Codigo_Negociacao: 'TEST3', Composicao_BDR_Unit: '', Mercado: 'Bolsa', Data_Fim_Negociacao: '', Data_Fim_Listagem: '', ...over });
const form = (over = {}) => ({ CNPJ_CIA: CNPJ, DT_REFER: END, VERSAO: '2', DENOM_CIA: 'TESTE S.A.', CATEG_DOC: 'ITR', ID_DOC: '200', DT_RECEB: '2026-11-05', LINK_DOC: 'http://example.test/200', ...over });
/** The made-up firm from raw rows to its row in the list. */
function firm({ con = rowsOf(DRE), ind = [], equity = [], index = [form()], register = [share()], ticker = 'TEST3.SA', read = { [CNPJ]: '200' } } = {}) {
  const companies = B.readCompanies({ register, index, tables: (f, part) => ({ DRE_con: con, DRE_ind: ind, BPP_con: equity })[part] });
  const view = V.buildBrazilView({ tickers: [ticker], store: { sourceDate: '2026-12-20', receivedThrough: '2026-12-16', companies }, asOf: '2026-12-25', generatedAt: 'x', read: read ?? undefined });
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

test('a company whose own papers show such an item is out, though its form prints no such row', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(V.INSIDE).map(([k, v]) => [k, v[0]])), Object.fromEntries(Object.values(BY_PAPER)));
  const { company } = firm();
  for (const [cnpj, reason] of Object.values(BY_PAPER)) {
    assert.ok(V.listingOf(company, CNPJ, { [CNPJ]: '200' }).row);
    const r = V.listingOf(company, cnpj, { [cnpj]: '200' });
    assert.equal(r.reason, reason, 'also when somebody has read the form');
    assert.match(r.detail, /^.{5,} \(.{5,}\)$/, 'the item and where it is shown');
  }
});

test('a form nobody has read is out, also a newer form or version of a company that was read', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(V.READ)), Object.fromEntries(Object.values(IN_LIST).map(([cnpj, id]) => [cnpj, id])));
  const [alos] = IN_LIST.ALOS3;
  assert.ok(V.listingOf(store.companies[alos], alos).row);
  assert.deepEqual(firm({ read: null }).out, ['form-not-read-by-hand', 'ITR ' + END + ', number 200'], 'the table of the code is the default');
  assert.deepEqual(firm({ index: [form({ ID_DOC: '201' })] }).out, ['form-not-read-by-hand', 'ITR ' + END + ', number 201']);
  assert.equal(firm({ read: { constructor: '200' } }).out[0], 'form-not-read-by-hand');
  const s = structuredClone(store);
  for (const c of Object.values(s.companies)) if (c.form) c.form.id = '9' + c.form.id;
  const view = build(BOARD, s);
  assert.deepEqual([view.rows.length, view.counts.without['form-not-read-by-hand']], [0, Object.keys(IN_LIST).length], 'a new quarter passes nowhere by itself');
  assert.equal(view.without.find((w) => w.ticker === 'VALE3.SA').reason, 'revenue-includes-fair-value-changes', 'what was found before stays');
});

test('the names under the revenue row that are no revenue', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(V.PARTS).filter(([, r]) => r)), {
    'Variação do valor justo dos ativos biológicos e do valor realizável líquido dos produtos agrícolas': 'revenue-includes-fair-value-changes', 'Atualização Ativo Financeiro VNR': 'revenue-includes-fair-value-changes',
    'Marcação a mercado': 'revenue-includes-fair-value-changes', 'Outras Receitas': 'total-includes-other-income', 'Receita de seguros (PAA)': 'industry-form-not-read', 'Receita de seguros (BBA)': 'industry-form-not-read', 'Receita de contrato de seguro': 'industry-form-not-read' });
  assert.equal(Object.keys(V.PARTS).length, 40, 'a new name is a decision: read it, then count it here');
});

test('every cell from the right column: what does not fit leaves the listing out', () => {
  const q = (from, to) => [SPANS[0], ['PENÚLTIMO', from, to, 2], SPANS[2]], extra = (rows) => firm({ con: [...rowsOf(DRE), ...rows] });
  const quarter = firm({ con: rowsOf(DRE, {}, q('2025-04-01', '2025-06-30')) });
  assert.deepEqual([quarter.out[0], quarter.company.endYearBefore], ['no-quarter-a-year-before', undefined], 'another quarter of the year before is not even stored');
  assert.equal(firm({ con: rowsOf(DRE, {}, q('2025-01-01', '2025-09-30')) }).out[0], 'no-quarter-a-year-before', 'nine months of the year before');
  assert.equal(extra(rowsOf({ '3.01': [B.SALES, 1, 1, 1] }, {}, [SPANS[1]])).out[0], 'a-row-twice', 'also in the column a year before');
  assert.equal(extra(rowsOf({ '3.12': DRE['3.11'] })).out[0], 'a-row-twice', 'one name, two rows');
  assert.equal(extra(rowsOf({ '3.12': ['Resultado Bruto', 7, 7, 7] }, { ST_CONTA_FIXA: 'N' })).row.grossProfit.value, 400000, "a company's own row does not count as one of the form");
  assert.equal(extra(rowsOf({ '3.12': ['Outro', 1, 1, 1] }, { ESCALA_MOEDA: 'UNIDADE' })).out[0], 'other-scale', 'two scales in one form');
  assert.equal(extra(rowsOf({ '3.01': [B.SALES, 5, 5, 5] }, { DT_REFER: '2026-06-30' })).row.revenue.value, 1100000, 'rows of another form of the company');
  const other = firm({ con: [...rowsOf(DRE), ...rowsOf({ '3.01.01': ['Receita Bruta', 1100, 0, 0] }, {}, [SPANS[0]]), ...rowsOf({ '3.01.01': ['Outro nome', 0, 1000, 0] }, {}, [SPANS[1]])] });
  assert.equal(other.out[0], 'parts-do-not-add-up-to-revenue', 'the same code under another name is another row');
  const all = dre((d) => { d['3.11.01'][1] = 120; d['3.11.02'][1] = 0; }), old = rowsOf({ '2.03.09': ['Participação dos Acionistas Não Controladores', 5, 5, 5] }, {}, [['PENÚLTIMO', '', '2025-12-31', 1]]);
  assert.ok(firm({ con: all, equity: old }).row, 'minority equity of an older day');
  assert.throws(() => B.tableOf('CNPJ_CIA;VERSAO\n1;2', 'x', ['CNPJ_CIA', 'DT_REFER']), /header lacks DT_REFER/);
  assert.throws(() => B.tableOf('VERSAO;CNPJ_CIA\n1;2', 'x', ['CNPJ_CIA']), /CNPJ in front/);
});

test('version is a number and goes before the day of receipt', () => {
  const late = form({ VERSAO: '1', ID_DOC: '100', DT_RECEB: '2026-12-01' });
  assert.match(firm({ index: [form(), late] }).row.newestUrl, /=200$/);
  assert.equal(B.newestForms([form({ VERSAO: '10', ID_DOC: '10' }), form({ VERSAO: '9', ID_DOC: '9' })])[CNPJ].ID_DOC, '10');
  assert.deepEqual(B.readRegister([share({ Versao: '10' }), share({ Versao: '9', Codigo_Negociacao: 'OLDS3' })])[CNPJ].codes, { TEST3: 'Bolsa' });
});

test('amounts that cannot be used, and the edges of rounding', () => {
  const none = 'no-net-income-in-the-newest-quarter', ind = (v) => rowsOf({ ...Object.fromEntries(['3.01', '3.02', '3.03', '3.05'].map((k) => [k, DRE[k]])), ...(v === null ? {} : { '3.11': ['Lucro/Prejuízo do Período', v, 66, 200] }) });
  assert.deepEqual(firm({ con: [], ind: ind(0) }).out, [none, 'filed-as-zero']);
  assert.deepEqual(firm({ con: [], ind: ind(null) }).out, [none, 'not-printed']);
  assert.equal(firm({ con: [], ind: ind(-5) }).row.netIncome.value, -5000, 'a loss is a figure');
  assert.deepEqual(firm({ con: dre((d) => { d['3.01'][1] = -4; d['3.02'][1] = 404; }) }).out, ['no-revenue-in-the-newest-quarter', 'negative-revenue']);
  assert.deepEqual(firm({ con: dre((d) => { d['3.11.01'][1] = 112; }) }).out, [none, 'parent-and-minorities-differ-from-the-total'], 'two thousand are no rounding');
  assert.equal(firm({ con: dre((d) => { d['3.03'][1] = 402; }) }).row.grossProfit.reason, 'columns-do-not-add-up');
  const parts = (a, b) => firm({ con: dre((d) => { d['3.01.01'] = ['Receita Bruta', a, b, a]; }) });
  assert.ok(parts(1101, 1001).row);
  assert.deepEqual([parts(1102, 1000).out[0], parts(1100, 1002).out[0]], Array(2).fill('parts-do-not-add-up-to-revenue'), 'in both columns');
  assert.equal(firm({ index: [form({ DENOM_CIA: '<b>TESTE' })] }).out[0], 'no-name-in-the-register');
  const { row } = firm();
  assert.deepEqual([row.revenue.filed, row.netIncome.filed, row.revenueYearBefore.filed], Array(3).fill('2026-11-05'), 'the day of receipt, not the end of the quarter');
});

test('a listing counts only if the register prints its very code', () => {
  const unit = (text, code = 'TEST11') => [share({ Valor_Mobiliario: 'Units', Codigo_Negociacao: code, Composicao_BDR_Unit: text })];
  assert.ok(firm({ register: unit('1 TEST3 + 4 TEST4') }).row, 'named in what the unit consists of');
  assert.deepEqual(firm({ register: unit('1 ON e 2 PN') }).out, ['code-not-in-the-register', 'the register has TEST11']);
  assert.deepEqual(firm({ ticker: 'TEST4.SA' }).out, ['code-not-in-the-register', 'the register has TEST3']);
  assert.deepEqual(B.readRegister([share({ Codigo_Negociacao: '25585' })]), {}, 'not a trading code');
  assert.equal(firm({ register: [share({ Data_Fim_Negociacao: '2026-03-01' })] }).out[0], 'code-not-in-the-register', 'no longer traded');
  assert.equal(firm({ register: [share({ Data_Fim_Listagem: '2026-03-01' })] }).out[0], 'code-not-in-the-register', 'no longer listed');
  assert.ok(firm({ register: [share({ Valor_Mobiliario: 'Ações Preferenciais' })] }).row, 'preferred shares are shares');
  assert.equal(firm({ register: [share({ Valor_Mobiliario: 'Debêntures' })] }).out[0], 'code-not-in-the-register');
  assert.equal(firm({ register: [share(), share({ Versao: '2', Codigo_Negociacao: 'NEWS3' })] }).out[0], 'code-not-in-the-register', 'only the newest form of the register counts');
  assert.equal(firm({ register: [share(), share({ CNPJ_Companhia: '22.222.222/0001-22' })] }).out[0], 'code-of-several-companies');
});

const store = JSON.parse(fs.readFileSync(path.join(ROOT, 'external-data/br-cvm/store.json'), 'utf8'));
const BOARD = [...Object.keys(IN_LIST), ...Object.values(OUT).flatMap((s) => s.split(' '))].map((c) => c + '.SA');
const build = (tickers, s = store) => V.buildBrazilView({ tickers, store: s, asOf: '2026-12-25', generatedAt: '2026-12-25T15:00:00.000Z' });

test('stored data: every figure of every row, and every listing that is out with its reason', () => {
  const view = build([...BOARD, 'ALOS3.SA']), k = (a) => (a.value === null ? null : a.value / 1000);
  assert.deepEqual(Object.fromEntries(view.rows.map((r) => [r.code, [r.cnpj, r.newestUrl.split('=').pop(), k(r.revenue), k(r.revenueYearBefore), k(r.netIncome), k(r.operatingIncome), k(r.grossProfit)]])), IN_LIST);
  assert.deepEqual(Object.fromEntries(view.without.map((w) => [w.ticker.slice(0, -3), w.reason])), Object.fromEntries(Object.entries(OUT).flatMap(([reason, codes]) => codes.split(' ').map((c) => [c, reason]))));
  assert.equal(view.counts.listings, 69, 'none disappears, none stands twice');
  for (const r of view.rows) assert.deepEqual([r.start, r.end, r.startYearBefore, r.endYearBefore, r.sourceDate, r.version], ['2026-07-01', END, '2025-07-01', '2025-09-30', '2026-12-20', 1], r.code);
  assert.deepEqual([view.sourceDate, view.receivedThrough], ['2026-12-20', '2026-12-16']);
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

test('the check builds the list again and refuses any other file, a stale store, a wrong day and a short list', () => {
  const data = { store }, text = (v) => JSON.stringify(v) + '\n', view = build(BOARD), at = (asOf, s = store) => W.viewErrors(text(V.buildBrazilView({ tickers: BOARD, store: s, asOf, generatedAt: 'x' })), BOARD, { store: s });
  assert.deepEqual(W.viewErrors(text(view), BOARD, data), []);
  const wrong = JSON.parse(text(view)); wrong.rows[0].revenue.value += 1000;
  assert.deepEqual(W.viewErrors(text(wrong), BOARD, data), ['the list is not what the store gives']);
  assert.deepEqual([W.viewErrors('{', BOARD, data), W.viewErrors('{"schema":"x"}', BOARD, data)], [['no JSON'], ['schema']]);
  assert.deepEqual([at('2026-12-20'), at('2027-07-08')], [[], []], 'the day of the store and 200 days later');
  assert.deepEqual(at('2027-07-09'), ['the store is 201 days old']);
  assert.match(at('2026-12-19')[0], /the store of 2026-12-20 is newer/);
  for (const day of ['kein Tag', '2026-02-30', '2027-1-5', null, undefined]) assert.match(at(day)[0], /^no day/, String(day));
  assert.match(at('2026-12-25', { ...store, sourceDate: undefined })[0], /^no day/);
  assert.ok(W.viewErrors(text(build([])), [], data).includes('an empty list'));
  const some = BOARD.slice(0, 39), many = [...BOARD.slice(0, 36), ...Array.from({ length: 37 }, (_, i) => 'XX' + (10 + i) + '3.SA')];
  assert.deepEqual(W.viewErrors(text(build(some)), some, data), ['only 39 Brazilian listings on the boards']);
  assert.deepEqual(W.viewErrors(text(build(BOARD.slice(0, 40))), BOARD.slice(0, 40), data), []);
  assert.deepEqual(W.viewErrors(text(build(many)), many, data), ['only 36 of 73 listings']);
  assert.deepEqual(W.boardListings({ rows: [{ t: 'ALOS3.SA', b: 'x' }, { t: 'PETR3.SA' }, { t: '2330.TW', b: 'x' }, { t: 'SA', b: 'x' }] }), ['ALOS3.SA']);
});

test('write and check end with 1 on an error, and write then writes nothing', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'br-view-')), f = (n) => path.join(dir, n), said = [], old = process.env.PII_GUARD_TERMS;
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); if (old === undefined) delete process.env.PII_GUARD_TERMS; else process.env.PII_GUARD_TERMS = old; });
  t.mock.method(console, 'error', (m) => said.push(m)); t.mock.method(console, 'log', () => {});
  fs.writeFileSync(f('u.json'), JSON.stringify({ rows: BOARD.map((x) => ({ t: x, b: 'x' })) })); fs.writeFileSync(f('few.json'), JSON.stringify({ rows: BOARD.map((x) => ({ t: x })) }));
  const write = (u, day, out) => W.main(['write', '--universe', f(u), '--as-of', day, '--out', f(out)]), check = (u, file) => W.main(['check', '--universe', f(u), '--file', f(file)]);
  assert.deepEqual([write('u.json', '2026-12-25', 'a.json'), check('u.json', 'a.json')], [0, 0]);
  assert.deepEqual([write('u.json', '2027-12-19', 'b.json'), write('u.json', 'kein Tag', 'b.json'), write('few.json', '2026-12-25', 'b.json'), check('few.json', 'a.json')], [1, 1, 1, 1]);
  assert.equal(fs.existsSync(f('b.json')), false);
  assert.match(said[0], /not written: the store is 364 days old/);
  process.env.PII_GUARD_TERMS = 'smartfit escola';
  assert.deepEqual([check('u.json', 'a.json'), write('u.json', '2026-12-25', 'b.json'), said.pop()], [1, 1, '[br-official-view] not written: a guarded term']);
  assert.equal(W.main([]), 2);
});

test('the store is built only from the files that were checked', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'br-raw-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'fca_cia_aberta_2026.zip'), 'another file');
  assert.throws(() => buildStore(['--raw', dir, '--out', path.join(dir, 'x.json')]), /fca_cia_aberta_2026\.zip is not the file that was checked/);
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts/build-br-cvm.js'), 'utf8'), new RegExp("DAY = '" + store.sourceDate + "'"), 'day of the script and of the store');
});

test('no part of the screener reads the new files but these', () => {
  const allowed = new Set(['lib/br-cvm.js', 'lib/br-official-view.js', 'scripts/write-br-official-view.js', 'scripts/build-br-cvm.js']), hits = [];
  for (const dir of ['lib', 'scripts', 'src', '.github/workflows']) for (const f of fs.existsSync(path.join(ROOT, dir)) ? fs.readdirSync(path.join(ROOT, dir), { recursive: true }) : []) {
    const p = (dir + '/' + f).replace(/\\/g, '/');
    if (/\.(js|yml)$/.test(p) && !allowed.has(p) && /br-official-view|br-cvm/.test(fs.readFileSync(path.join(ROOT, p), 'utf8'))) hits.push(p);
  }
  assert.deepEqual(hits, []);
});
