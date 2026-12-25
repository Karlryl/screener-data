#!/usr/bin/env node
'use strict';
/**
 * scripts/build-br-cvm.js: builds external-data/br-cvm/store.json from saved files of CVM's open data (W17, Brazil). By hand, offline; it never fetches.
 * Only files with the sha256 below are read. For a newer download put its day and sha256 here. Of the register only the table of securities is opened: the others hold data of persons.
 *
 *   node scripts/build-br-cvm.js --raw <folder of the zip files> [--out <file>]
 */
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const Z = require('../lib/zip-stream.js'), B = require('../lib/br-cvm.js');
const { writeFileAtomic } = require('../lib/atomic-write.js');

const BASE = 'https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC/', DAY = '2026-12-20';
/** Kind and year -> sha256 of the file CVM made on DAY (its Last-Modified). */
const FILES = {
  FCA_2026: '4fbe3bcc7d248df49162a1d30e9a9e08aead495bc59988b9fd8e1b2426d86e27',
  ITR_2026: '51af3fffef3e7027409a9278733bf7c53085cc48f07cfed6650ad23bd0147cab',
  ITR_2025: '3808e5fb10e6b743e6e5073f8914534deac4e1d8f88bf2a1209ca1f524270aae',
  DFP_2026: 'c748caeafb7f736446a8d169a0ba9b6cb9702265536e042a883bbf141f82af76',
  DFP_2025: 'fd3336caa10657aa00ec32508ca1c87e662aef297f4c68c442abb1337d188a8c',
};
const INDEX = ['CNPJ_CIA', 'DT_REFER', 'VERSAO', 'DENOM_CIA', 'CATEG_DOC', 'ID_DOC', 'DT_RECEB', 'LINK_DOC'];
const STATEMENT = ['CNPJ_CIA', 'DT_REFER', 'VERSAO', 'MOEDA', 'ESCALA_MOEDA', 'ORDEM_EXERC', 'DT_FIM_EXERC', 'CD_CONTA', 'DS_CONTA', 'VL_CONTA', 'ST_CONTA_FIXA'];
const REGISTER = ['CNPJ_Companhia', 'Data_Referencia', 'Versao', 'Valor_Mobiliario', 'Codigo_Negociacao', 'Composicao_BDR_Unit', 'Mercado', 'Data_Fim_Negociacao', 'Data_Fim_Listagem'];

/** Opens a checked zip. @param {string} raw Folder. @param {string} id Key of FILES. @returns {function(string): string} Text of an entry by the middle part of its name. */
function open(raw, id) {
  const [kind, year] = id.toLowerCase().split('_'), stem = kind + '_cia_aberta_', bytes = fs.readFileSync(path.join(raw, stem + year + '.zip'));
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== FILES[id]) throw new Error(stem + year + '.zip is not the file that was checked');
  const p = Z.leseVerzeichnisZeiger(bytes.subarray(Math.max(0, bytes.length - Z.EOCD_MAX_SUCHE)), bytes.length), entries = Z.leseVerzeichnis(bytes.subarray(p.cdOffset, p.cdOffset + p.cdGroesse), p.anzahl);
  return (part) => {
    const name = stem + part + year + '.csv', e = entries.find((x) => x.name === name);
    if (!e) throw new Error(name + ' is missing');
    return new TextDecoder('windows-1252').decode(Z.entpackeEintrag(bytes.subarray(e.lfhOffset), e));
  };
}

function main(argv) {
  const arg = (n) => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1]; }, raw = arg('--raw');
  if (!raw) { console.error('usage: --raw <folder> [--out <file>]'); return 2; }
  const register = B.tableOf(open(raw, 'FCA_2026')('valor_mobiliario_'), 'FCA', REGISTER), want = new Set(Object.keys(B.readRegister(register)));
  const forms = Object.keys(FILES).filter((id) => !id.startsWith('FCA')), zips = Object.fromEntries(forms.map((id) => [id, open(raw, id)])), cache = {};
  const index = forms.flatMap((id) => B.tableOf(zips[id](''), id, INDEX, want).map((r) => ({ ...r, file: id })));
  const tables = (form, part) => {
    const k = form.file + part;
    if (!cache[k]) { cache[k] = new Map(); for (const r of B.tableOf(zips[form.file](part + '_'), k, STATEMENT, want)) (cache[k].get(r.CNPJ_CIA) || cache[k].set(r.CNPJ_CIA, []).get(r.CNPJ_CIA)).push(r); }
    return cache[k].get(form.CNPJ_CIA) || [];
  };
  const companies = B.readCompanies({ register, index, tables });
  const sources = Object.fromEntries(Object.entries(FILES).map(([id, sha256]) => [id, { url: BASE + id.slice(0, 3) + '/DADOS/' + id.toLowerCase().replace('_', '_cia_aberta_') + '.zip', sha256 }]));
  writeFileAtomic(arg('--out') || path.join(__dirname, '..', 'external-data', 'br-cvm', 'store.json'),
    B.serialiseStore({ schemaVersion: 1, currency: 'BRL', licence: B.LICENCE, attribution: B.ATTRIBUTION, sourceDate: DAY, receivedThrough: index.map((r) => r.DT_RECEB).sort().pop(), sources, companies }));
  const count = {};
  for (const c of Object.values(companies)) { const k = c.gap || (c.cells ? 'read' : 'other layout'); count[k] = (count[k] || 0) + 1; }
  console.log('[br-cvm] companies ' + want.size + ' ' + JSON.stringify(count));
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main };
