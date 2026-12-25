'use strict';
/**
 * lib/br-official-view.js: the list of Brazilian listings whose figures come from CVM's open data only (W17, Brazil). Pure, no network.
 *
 * Same strict rule as the US list, whose rowOf it calls: revenue and net income of the newest single quarter and revenue of the quarter a year before, all from the
 * columns printed in ONE form; every other listing stands in `without` with its reason. Nothing is subtracted, converted or filled. What CVM forms get wrong and is
 * caught here: zeros in place of missing figures, a parent's share that does not fit the total, and items in the revenue row that are not revenue.
 * Rules and proof: docs/w17/brasilien-ansicht.md.
 */
const { ATTRIBUTION, LICENCE, SALES } = require('./br-cvm.js');
const { rowOf } = require('./sec-official-view.js');
/** Name and version of the format. */
const SCHEMA = 'br-official-view/v1';
const VIEWER = 'https://www.rad.cvm.gov.br/ENETWeb/frmGerenciaPaginaFRE.aspx?CodigoTipoInstituicao=1&NumeroSequencialDocumento=';
/** What a page has to know about two rows. */
const NOTES = { operatingIncome: 'Resultado Antes do Resultado Financeiro e dos Tributos: before financial result and taxes; it includes the share in the results of affiliates and other operating income and expenses.',
  netIncome: "The parent's share. A company without a consolidated statement (statement: parent-only) prints one profit, which is its own." };
const FAIR = 'revenue-includes-fair-value-changes', MAYBE = 'revenue-may-include-other-items', OTHER = 'total-includes-other-income', INSURER = 'industry-form-not-read';
/**
 * Names printed under the revenue row, each read by hand on 2026-12-25: null is revenue or a deduction from it, a text is the reason to leave the listing out.
 * A name that is not here leaves the listing out too, until somebody has read it.
 */
const PARTS = { __proto__: null,
  ...Object.fromEntries(['Receitas', 'Mercados', 'Soluções Analíticas de Dados (Trillia)', 'Soluções para o Mercado de Capitais', 'Tecnologia & Plataformas', 'Receita Bruta', '(-) Deduções da Receita Bruta',
    'Receita Bruta de Vendas e/ou Serviços', 'Devoluções/Descontos/Impostos s/ Vendas', 'Impostos Incidentes sobre Vendas', 'Abatimentos', 'Receita de Venda e Serviços', 'Receita de Construção', 'Receitas de Construção',
    'Serviços de Água', 'Serviços de Esgoto', 'Receitas de Resíduo Sólido', 'Receita de Água de Reuso', 'Receita com venda de Imóveis', 'Receita com Shoppings centers e locações comerciais', 'Receita com Hotéis e Restaurantes',
    'Receita com operações aeroportuárias', 'Receita líquida com vendas de mercadorias', 'Softwares', SALES, 'Receita Operacional dos Produtos', 'Receita de implementação de infraestrutura, O&M e outras, líquidas',
    'Receita de infra, operação e manutenção, ganho de eficiência da implem da infra e outras líquidas', 'Receita de Infra, Correção Monet, Operação e Manutenção, e Outras, Líquidas',
    // Open questions of rule, see the document: return on the concession asset, sector asset of a distributor, a retailer's own credit business.
    'Remuneração dos ativos da concessão, líquida', 'Remuneração do Ativo de Contrato da Concessão', 'Receita de Ativo / Passivo Financeiro Setorial', 'Receita líquida com produtos e serviços financeiros'].map((k) => [k, null])),
  'Variação do valor justo dos ativos biológicos e do valor realizável líquido dos produtos agrícolas': FAIR, 'Atualização Ativo Financeiro VNR': FAIR, 'Marcação a mercado': FAIR,
  'Outras Receitas': OTHER, 'Receita de seguros (PAA)': INSURER, 'Receita de seguros (BBA)': INSURER, 'Receita de contrato de seguro': INSURER,
};
/**
 * Companies that print no such row under the revenue, but whose own papers show the item (read 2026-12-25; the proof of each stands in the document). By CNPJ: reason, name of the item, where it is shown.
 * MAYBE: the form lists the item in another statement and no other row of the income statement has room for it, so it is in the revenue or in the cost. An entry stays until somebody has read a newer form.
 */
const INSIDE = { __proto__: null,
  '03.220.438/0001-73': [FAIR, 'Atualização ativo financeiro (VNR)', 'release 3T26, page 22'], // EQTL3
  '06.272.793/0001-84': [FAIR, 'Atualização ativo financeiro (VNR)', "release 3T26 of the parent company, page 22"], // EQMA3B
  '15.139.629/0001-94': [MAYBE, 'Valor de Reposição Estimado da Concessão', 'cash flow'], // CEEB3
  '76.483.817/0001-20': [MAYBE, 'Valor justo do ativo indenizável da concessão', 'value added statement'], // CPLE3
  '03.467.321/0001-99': [MAYBE, 'Valor justo do ativo financeiro indenizável da concessão', 'cash flow'], // ENMT3
  '61.584.140/0001-49': [MAYBE, 'Valor justo do ativo financeiro indenizável da concessão', 'cash flow'], // REDE3
  '02.474.103/0001-19': [MAYBE, 'Ganhos não realizados em operações de trading', 'value added statement'], // EGIE3
  '21.389.501/0001-81': [MAYBE, 'Ativo financeiro indenizável', 'cash flow'], // PASS3
  '50.746.577/0001-15': [MAYBE, 'Ativo financeiro indenizável', 'cash flow of its subsidiary PASS3'], // CSAN3
  '61.856.571/0001-17': [MAYBE, 'Atualização do ativo financeiro da concessão', 'cash flow'], // CGAS3
  '02.429.144/0001-93': [MAYBE, 'Ativo financeiro da concessão', 'balance sheet'], // CPFE3
  '94.813.102/0001-70': [MAYBE, 'Ajuste a valor justo de commodities', 'cash flow'], // TTEN3
  '28.594.234/0001-23': [MAYBE, 'Efeito da compensação por restrição de geração de energia (curtailment)', 'cash flow'], // AURE3
  '06.047.087/0001-39': [INSURER, 'Receitas de operações com seguros', 'value added statement'], // RDOR3
};
const empty = (reason) => ({ value: null, reason }), order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const isName = (s) => typeof s === 'string' && s.trim() !== '' && s.length <= 200 && !/[<>\u0000-\u001f]/.test(s);

/**
 * Why the revenue row is not used, judged by the rows printed under it. @param {object} c Company of the store. @returns {{reason: string, detail: string}|null} Null when every part is revenue, or none is printed.
 */
function revenueFault({ parts = [], cells: { revenue } }) {
  if (!parts.length) return null;
  const names = parts.map(([, name]) => name), bad = names.find((n) => PARTS[n]) ?? names.find((n) => !Object.hasOwn(PARTS, n));
  if (bad !== undefined) return { reason: PARTS[bad] || 'part-of-revenue-not-read', detail: bad };
  const first = parts.filter(([code]) => /^3\.01\.\d\d$/.test(code)), off = (i) => Math.abs(first.reduce((s, p) => s + (p[i] ?? 0), 0) - (revenue[i - 1] ?? 0)) > first.length;
  return off(2) || off(3) ? { reason: 'parts-do-not-add-up-to-revenue', detail: 'rows under ' + revenue[0] } : null;
}

/** Why the parent's profit is not used. @param {object} c Company of the store. @returns {string|null} Null when it is good. */
function profitFault({ statement, cells, minorityEquity }) {
  const [total, parent, minorities] = ['netIncomeTotal', 'netIncomeParent', 'netIncomeMinorities'].map((k) => cells[k]?.[1] ?? null);
  if (total === null) return 'not-printed';
  if (total === 0) return 'filed-as-zero';
  if (statement === 'parent-only') return null;
  if (parent === null || minorities === null) return 'not-printed';
  if (parent === 0) return 'parent-share-filed-as-zero';
  if (Math.abs(parent + minorities - total) > 1) return 'parent-and-minorities-differ-from-the-total'; // one unit: each amount is rounded on its own
  return minorities === 0 && minorityEquity ? 'minorities-filed-as-zero-beside-minority-equity' : null;
}

/**
 * One company. @param {object} c Company of external-data/br-cvm/store.json. @param {string} [cnpj] Its number, for INSIDE. @returns {{row: object}|{reason: string, detail?: string}} Its row without ticker, or why it has none.
 */
function listingOf(c, cnpj) {
  const { form, cells } = c;
  if (c.gap) return { reason: c.gap, ...(form ? { detail: form.type + ' ' + form.end } : {}) };
  if (c.layout !== SALES) return { reason: INSURER, detail: c.layout };
  const url = VIEWER + form.id, amountOf = (label, v) => ({ value: v * c.scale, unit: 'BRL', label, derivation: 'reported-3M', form: form.type, filed: form.received, url });
  const positive = (label, v) => (v === null ? empty('not-printed') : v === 0 ? empty('filed-as-zero') : v < 0 ? empty('negative-revenue') : amountOf(label, v));
  const plain = (cell) => (!cell || cell[1] === null ? empty('not-printed') : cell[1] === 0 ? empty('filed-as-zero') : amountOf(...cell));
  const { revenue, cost, grossProfit, operatingIncome } = cells, bad = profitFault(c), inside = INSIDE[cnpj], fault = revenueFault(c) || (inside ? { reason: inside[0], detail: inside[1] + ' (' + inside[2] + ')' } : null);
  if (fault) return fault;
  const gross = !cost?.[1] ? empty('no-cost-printed') : Math.abs(revenue[1] + cost[1] - grossProfit?.[1]) <= 1 ? plain(grossProfit) : empty('columns-do-not-add-up');
  const now = { start: c.start, end: form.end, revenue: positive(revenue[0], revenue[1]), grossProfit: gross, operatingIncome: plain(operatingIncome),
    netIncome: bad ? empty(bad) : amountOf(...(c.statement === 'parent-only' ? cells.netIncomeTotal : cells.netIncomeParent)) };
  const before = c.endYearBefore ? [{ start: c.startYearBefore, end: c.endYearBefore, revenue: positive(revenue[0], revenue[2]) }] : [];
  const r = rowOf({ cik: null, currency: 'BRL', newestFiled: form.received, newestUrl: url, quarters: [now, ...before] });
  if (!r.row) return r;
  const { cik, ...row } = r.row; // number of an SEC filer
  return { row: { statement: c.statement, version: form.version, ...row } };
}

/** The company of a trading code: the register has to print the very code, as a code of its own or in what a unit consists of. @param {object} companies Of the store. @param {string} code e.g. "KLBN3". @returns {{cnpj: string}|{reason: string, detail: string}} */
function companyOf(companies, code) {
  const inUnit = (c) => (c.units || []).some((u) => u.toUpperCase().split(/[^A-Z0-9]+/).includes(code));
  const found = Object.keys(companies).filter((k) => Object.hasOwn(companies[k].codes, code) || inUnit(companies[k]));
  if (found.length === 1) return { cnpj: found[0] };
  if (found.length) return { reason: 'code-of-several-companies', detail: found.length + ' companies' };
  const near = Object.values(companies).flatMap((c) => Object.keys(c.codes)).filter((k) => k.slice(0, 4) === code.slice(0, 4)).sort();
  return { reason: 'code-not-in-the-register', detail: near.length ? 'the register has ' + near.join(', ') : 'no code ' + code.slice(0, 4) };
}

/**
 * The list. @param {{tickers: string[], store: object, asOf: string, generatedAt: string}} o Board listings; external-data/br-cvm/store.json.
 * @returns {object} The published object; rows by name, without by ticker.
 */
function buildBrazilView({ tickers, store, asOf, generatedAt }) {
  const rows = [], without = [];
  for (const ticker of [...new Set(tickers)].sort(order)) {
    const code = ticker.replace(/\.SA$/, ''), m = companyOf(store.companies, code), c = store.companies[m.cnpj], r = !c ? m : isName(c.name) ? listingOf(c, m.cnpj) : { reason: c.gap || 'no-name-in-the-register' };
    if (r.row) rows.push({ ticker, name: c.name, code, exchange: 'B3', cnpj: m.cnpj, sourceDate: store.sourceDate, ...r.row }); else without.push({ ticker, ...(isName(c?.name) ? { name: c.name } : {}), ...r });
  }
  // The newest calendar quarter anybody in the list has; a row with an older one says so.
  const newestQuarterEnd = rows.map((r) => r.end).filter((d) => /-(03-31|06-30|09-30|12-31)$/.test(d)).sort().pop() || null;
  for (const r of rows) if (r.end < newestQuarterEnd) r.olderQuarter = true;
  rows.sort((a, b) => order(a.name.toLowerCase(), b.name.toLowerCase()) || order(a.ticker, b.ticker));
  const count = {};
  for (const { reason } of without) count[reason] = (count[reason] || 0) + 1;
  return { schema: SCHEMA, asOf, generatedAt, currency: 'BRL', newestQuarterEnd, sourceDate: store.sourceDate, receivedThrough: store.receivedThrough, licence: LICENCE, attribution: ATTRIBUTION, notes: NOTES,
    counts: { listings: rows.length + without.length, rows: rows.length, companies: new Set(rows.map((r) => r.cnpj)).size, withGrowth: rows.filter((r) => Number.isFinite(r.revenueGrowth.value)).length, without: count }, rows, without };
}

module.exports = { buildBrazilView, listingOf, companyOf, revenueFault, profitFault, PARTS, INSIDE, SCHEMA };
