'use strict';
/**
 * lib/sic-release.js: which SEC industry codes decide a board alone, and which firms are read (W17 step 5c, shadow).
 *
 * configs/sic-code-release.json releases a code only if its whole definition fits one board. Everything else, a code the file
 * does not name and a firm without a code are read from the firm's annual report.
 */
const BOARDS = Object.freeze(['semiconductors', 'tech-hardware', 'software-comm-services', 'it-services', 'health-care', 'consumer-staples',
  'consumer-discretionary', 'industrials', 'financials', 'energy', 'utilities', 'materials', 'real-estate']);

const pad = (c) => (/^\d{1,4}$/.test(String(c ?? '').trim()) ? String(c).trim().padStart(4, '0') : null);

/**
 * Checks the release file and makes it quick to read. Throws on a file that could release a board without a basis.
 * @param {object} file Content of configs/sic-code-release.json.
 * @returns {{version: string, byCode: Map<string, object>}} One entry per listed code.
 */
function indexSicRelease(file) {
  if (!file?.releaseVersion || !file.codes) throw new Error('sic release: releaseVersion or codes missing');
  const byCode = new Map();
  for (const [code, e] of Object.entries(file.codes)) {
    const at = 'sic release, code ' + code + ': ';
    if (!/^\d{4}$/.test(code)) throw new Error(at + 'not a four digit code');
    if (e.state !== 'alone' && e.state !== 'read') throw new Error(at + 'unknown state ' + e.state);
    if (!e.reason || !/^https:\/\/www\.osha\.gov\//.test(e.url || '')) throw new Error(at + 'reason or official URL missing');
    if (!['industry', 'major-group', 'no'].includes(e.definitionRead)) throw new Error(at + 'definitionRead missing');
    if (e.state === 'read' && e.board !== null) throw new Error(at + 'a code to be read carries a board');
    if (e.state === 'alone' && !BOARDS.includes(e.board)) throw new Error(at + 'unknown board ' + e.board);
    if (e.state === 'alone' && e.definitionRead === 'no') throw new Error(at + 'released without its definition read');
    byCode.set(code, e);
  }
  return { version: file.releaseVersion, byCode };
}

/**
 * Whether a firm's code decides its board alone.
 * @param {string|number|null} sic Code as the SEC gives it for the registrant ("3674", "100").
 * @param {{byCode: Map<string, object>}} index Result of indexSicRelease.
 * @returns {{sic: string|null, state: 'alone'|'read', board: string|null, why: 'released'|'code-to-be-read'|'code-not-listed'|'no-code'}}
 */
function releaseFor(sic, index) {
  const code = pad(sic), hit = code && index.byCode.get(code);
  if (hit && hit.state === 'alone') return { sic: code, state: 'alone', board: hit.board, why: 'released' };
  return { sic: code, state: 'read', board: null, why: !code ? 'no-code' : hit ? 'code-to-be-read' : 'code-not-listed' };
}

/**
 * Listings, firms and codes on each side.
 * @param {Array<{ticker: string, cik: string, sic: string}>} listings Board listings with their SEC code.
 * @param {{byCode: Map<string, object>}} index Result of indexSicRelease.
 * @returns {object} alone and read, each with listings, firms, codes; read also by reason.
 */
function countRelease(listings, index) {
  const side = () => ({ listings: 0, firms: new Set(), codes: new Set() });
  const sides = { alone: side(), read: side() }, readWhy = {};
  for (const l of listings) {
    const r = releaseFor(l.sic, index), s = sides[r.state];
    s.listings++; s.firms.add(l.cik); if (r.sic) s.codes.add(r.sic);
    if (r.state === 'read') readWhy[r.why] = (readWhy[r.why] || 0) + 1;
  }
  const flat = (s) => ({ listings: s.listings, firms: s.firms.size, codes: s.codes.size });
  return { alone: flat(sides.alone), read: { ...flat(sides.read), why: readWhy } };
}

module.exports = { BOARDS, indexSicRelease, releaseFor, countRelease };
