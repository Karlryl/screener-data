'use strict';
/**
 * lib/br-cvm.js: reads the open data of the Brazilian securities regulator CVM (ITR quarterly forms, DFP annual forms, FCA register) into a small store
 * (W17, Brazil). Pure: no network, no file system. Only the cells of docs/w17/brasilien-ansicht.md are kept. No board and no data run reads it.
 *
 * CVM uses four layouts of the income statement with other rows under the same codes, so every row but the first one (3.01) is found by its name. The tables
 * hold only the newest version of a form. A cell that is not there is null, never zero; a zero stays a zero and is judged by lib/br-official-view.js.
 */
const { parseCvmCsv, monthsSpan } = require('./exchange-quarter-store.js');
/** Licence of the data, and so of the store and the list. */
const LICENCE = { name: 'Open Data Commons Open Database License (ODbL) v1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/' };
/** Notice a page that shows the figures must print (ODbL 4.3). */
const ATTRIBUTION = 'Contains information from "Cias Abertas: ITR, DFP and FCA" of the Comissão de Valores Mobiliários (CVM), obtained through Portal Dados Abertos CVM (https://dados.cvm.gov.br/), '
  + 'made available here under the Open Database License (ODbL), https://opendatacommons.org/licenses/odbl/1-0/. Growth rates are our own calculation.';
/** Name of row 3.01 in the layout of ordinary companies; banks and insurers have other names there. */
const SALES = 'Receita de Venda de Bens e/ou Serviços';
const SHARES = new Set(['Ações Ordinárias', 'Ações Preferenciais', 'Units']), CODE = /^[A-Z][A-Z0-9]{3}\d{1,2}B?$/, SCALE = { MIL: 1000, UNIDADE: 1 };
const ROWS = { cost: /^Custo dos Bens e\/ou Serviços Vendidos$/, grossProfit: /^Resultado Bruto$/, operatingIncome: /^Resultado Antes do Resultado Financeiro e dos Tributos$/ };
const CONSOLIDATED = { netIncomeTotal: /^Lucro(\/| ou )Prejuízo (Líquido )?Consolidado do Período$/, netIncomeParent: /^Atribuído a(os)? Sócios da Empresa Controladora$/, netIncomeMinorities: /^Atribuído a(os)? Sócios não Controladores$/i };
const PARENT_ONLY = { netIncomeTotal: /^Lucro(\/| ou )Prejuízo (Líquido )?do Período$/ };

/**
 * Rows of a CVM table, only those of the wanted companies. @param {string} text The table, decoded from Windows-1252. @param {string} name For the error. @param {string[]} columns Columns that must be there.
 * @param {Set<string>} [want] CNPJ, the first column. @returns {object[]} Rows by column name.
 */
function tableOf(text, name, columns, want) {
  const lines = text.split(/\r?\n/), head = lines[0].split(';'), missing = columns.filter((c) => !head.includes(c));
  if (missing.length || !/^CNPJ_/.test(head[0])) throw new Error(name + ': header lacks ' + (missing.join(', ') || 'CNPJ in front'));
  return parseCvmCsv(want ? [lines[0], ...lines.slice(1).filter((l) => want.has(l.slice(0, l.indexOf(';'))))].join('\n') : text, name);
}

/**
 * Companies with a trading code in the register, from the newest form of each. @param {object[]} rows FCA table valor_mobiliario.
 * @returns {Object<string, {codes: Object<string, string>, units?: string[]}>} CNPJ -> trading code -> market; units: what a unit consists of, as printed.
 */
function readRegister(rows) {
  const key = (r) => r.Data_Referencia + String(r.Versao).padStart(4, '0'), newest = {}, out = {};
  for (const r of rows) if (!(newest[r.CNPJ_Companhia] >= key(r))) newest[r.CNPJ_Companhia] = key(r);
  for (const r of rows) {
    const code = r.Codigo_Negociacao.trim().toUpperCase();
    if (key(r) !== newest[r.CNPJ_Companhia] || !SHARES.has(r.Valor_Mobiliario) || r.Data_Fim_Negociacao || r.Data_Fim_Listagem || !CODE.test(code)) continue;
    const c = out[r.CNPJ_Companhia] || (out[r.CNPJ_Companhia] = { codes: {} });
    c.codes[code] = r.Mercado;
    if (r.Valor_Mobiliario === 'Units' && r.Composicao_BDR_Unit) c.units = [...(c.units || []), r.Composicao_BDR_Unit];
  }
  return out;
}

/** The newest form of each company: last day of its period, then version. @param {object[]} rows Index tables of ITR and DFP. @returns {Object<string, object>} CNPJ -> index row. */
function newestForms(rows) {
  const out = {}, key = (r) => r.DT_REFER + String(r.VERSAO).padStart(4, '0') + r.DT_RECEB + r.ID_DOC.padStart(9, '0');
  for (const r of rows) if (!out[r.CNPJ_CIA] || key(r) > key(out[r.CNPJ_CIA])) out[r.CNPJ_CIA] = r;
  return out;
}

const yearBefore = (day) => day.slice(0, 4) - 1 + day.slice(4, 7);
const amount = (s) => (s.trim() === '' || !Number.isFinite(Number(s)) ? null : Number(s));

/**
 * The three-month column of a form and the column of the same months a year before, printed beside it.
 * @param {string} end Last day of the form's period. @param {{consolidated: object[], parentOnly: object[], equity: object[]}} tables Rows of this form and version.
 * @returns {object} Statement, layout, days, cells as [name, amount] in units of `scale` (revenue and its parts also with the amount a year before); or `gap`, why there are none.
 */
function readStatement(end, { consolidated, parentOnly, equity }) {
  // A firm files a parent-only statement alone when it has nothing to consolidate. A consolidated one that is there counts, whatever it holds.
  const rows = consolidated.length ? consolidated : parentOnly, statement = consolidated.length ? 'consolidated' : 'parent-only';
  if (!rows.length) return { gap: 'no-income-statement' };
  if (rows.some((r) => r.MOEDA !== 'REAL')) return { gap: 'other-currency' };
  if (rows.some((r) => !SCALE[r.ESCALA_MOEDA] || r.ESCALA_MOEDA !== rows[0].ESCALA_MOEDA)) return { gap: 'other-scale' };
  const column = (order, fits) => {
    const mine = rows.filter((r) => r.ORDEM_EXERC === order && monthsSpan(r.DT_INI_EXERC, r.DT_FIM_EXERC) === 3 && fits(r)), byCode = new Map();
    for (const r of mine) if (byCode.has(r.CD_CONTA)) return { twice: true }; else byCode.set(r.CD_CONTA, r);
    return { mine, byCode, start: mine[0]?.DT_INI_EXERC, end: mine[0]?.DT_FIM_EXERC };
  };
  const now = column('ÚLTIMO', (r) => r.DT_FIM_EXERC === end);
  if (now.twice) return { gap: 'a-row-twice' };
  if (!now.mine.length) return { gap: 'no-three-month-column' };
  const before = column('PENÚLTIMO', (r) => r.DT_FIM_EXERC.slice(0, 7) === yearBefore(end));
  if (before.twice) return { gap: 'a-row-twice' };
  const revenue = now.byCode.get('3.01'), layout = revenue?.DS_CONTA.trim();
  if (!revenue) return { gap: 'no-revenue-row' };
  if (layout !== SALES) return { statement, layout };
  // The same code in the column a year before, and only under the same name.
  const cell = (r) => { const b = before.byCode.get(r.CD_CONTA); return [r.DS_CONTA.trim(), amount(r.VL_CONTA), b && b.DS_CONTA === r.DS_CONTA ? amount(b.VL_CONTA) : null]; };
  const cells = { revenue: cell(revenue) };
  for (const [k, name] of Object.entries({ ...ROWS, ...(consolidated.length ? CONSOLIDATED : PARENT_ONLY) })) {
    const found = now.mine.filter((r) => r.ST_CONTA_FIXA === 'S' && name.test(r.DS_CONTA.trim()));
    if (found.length > 1) return { gap: 'a-row-twice' };
    if (found.length) cells[k] = cell(found[0]).slice(0, 2);
  }
  const parts = now.mine.filter((r) => /^3\.01\./.test(r.CD_CONTA)).map((r) => [r.CD_CONTA, ...cell(r)]).filter(([, , a, b]) => a !== 0 || b);
  const minority = equity.filter((r) => r.ORDEM_EXERC === 'ÚLTIMO' && r.DT_FIM_EXERC === end && r.ST_CONTA_FIXA === 'S' && /não controladores/i.test(r.DS_CONTA)).map((r) => amount(r.VL_CONTA));
  return { statement, layout, start: now.start, ...(before.mine.length ? { startYearBefore: before.start, endYearBefore: before.end } : {}), scale: SCALE[rows[0].ESCALA_MOEDA], cells,
    ...(parts.length ? { parts } : {}), ...(minority.length ? { minorityEquity: minority.reduce((a, b) => a + b, 0) } : {}) };
}

/**
 * The store: for every company with a trading code its newest form. @param {{register: object[], index: object[], tables: function(object, string): object[]}} o
 *   FCA rows; index rows of all years; tables(form, 'DRE_con'|'DRE_ind'|'BPP_con') gives the rows of a form's company in the form's file.
 * @returns {Object<string, object>} CNPJ -> company.
 */
function readCompanies({ register, index, tables }) {
  const companies = readRegister(register), forms = newestForms(index.filter((r) => companies[r.CNPJ_CIA])), out = {};
  for (const [cnpj, c] of Object.entries(companies)) {
    const f = forms[cnpj];
    if (!f) { out[cnpj] = { ...c, gap: 'no-form' }; continue; }
    const rows = (t) => tables(f, t).filter((r) => r.CNPJ_CIA === cnpj && r.DT_REFER === f.DT_REFER && r.VERSAO === f.VERSAO);
    out[cnpj] = { name: f.DENOM_CIA, ...c, form: { type: f.CATEG_DOC, end: f.DT_REFER, version: Number(f.VERSAO), received: f.DT_RECEB, id: f.ID_DOC, link: f.LINK_DOC },
      ...readStatement(f.DT_REFER, { consolidated: rows('DRE_con'), parentOnly: rows('DRE_ind'), equity: rows('BPP_con') }) };
  }
  return out;
}

/** One line per company. @param {object} store Head and companies. @returns {string} JSON text. */
function serialiseStore({ companies, ...head }) {
  const line = (k, v) => JSON.stringify(k) + ':' + JSON.stringify(v);
  return '{' + [...Object.entries(head).map(([k, v]) => line(k, v)), '"companies":{\n' + Object.keys(companies).sort().map((k) => line(k, companies[k])).join(',\n') + '\n}'].join(',\n') + '}\n';
}

module.exports = { LICENCE, ATTRIBUTION, SALES, tableOf, readRegister, newestForms, readStatement, readCompanies, serialiseStore };
