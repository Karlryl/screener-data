'use strict';
/**
 * lib/sic-sector.js: board sector and industry of a firm from its official SEC industry code (W17 step 5c, shadow).
 *
 * The map (configs/sic-board-map.json) is decided from the SEC's own code titles, never from what a vendor says about the
 * firms. A code whose title does not decide the board stays "ungeklaert" with its reason; there is no fallback and no guess.
 */
const { sectorRoute } = require('../src/scoring/router.js');

const pad = (c) => (/^\d{1,4}$/.test(String(c ?? '').trim()) ? String(c).trim().padStart(4, '0') : null);

/**
 * Checks a map and makes it quick to read. Throws on a map that could assign a board silently wrong.
 * @param {object} map Content of configs/sic-board-map.json.
 * @returns {{version: string, byCode: Map<string, object>}} One entry per official code.
 */
function indexSicMap(map) {
  if (!map?.mapVersion || !map.codes || !Array.isArray(map.groups)) throw new Error('sic map: mapVersion, codes or groups missing');
  const byCode = new Map();
  for (const g of map.groups) {
    const open = g.state === 'ungeklaert', at = 'sic map, group ' + (g.codes || []).join(' ') + ': ';
    if (!g.reason) throw new Error(at + 'no reason');
    if (g.state && !open) throw new Error(at + 'unknown state ' + g.state);
    if (open ? g.sector || g.industry : !g.sector || !g.industry || typeof g.industryExact !== 'boolean') throw new Error(at + 'state and sector/industry disagree');
    // A misspelt word would send the firm to "no-sector" without a trace, so the router itself has to know the pair.
    if (!open && sectorRoute({ meta: { sector: g.sector, industry: g.industry } }) === 'unrouted') throw new Error(at + 'the router does not know ' + g.sector);
    for (const c of g.codes) {
      if (!map.codes[c]) throw new Error(at + c + ' is not in the official list');
      if (byCode.has(c)) throw new Error(at + c + ' is decided twice');
      byCode.set(c, g);
    }
  }
  const without = Object.keys(map.codes).filter((c) => !byCode.has(c));
  if (without.length) throw new Error('sic map: codes without a decision: ' + without.join(' '));
  return { version: map.mapVersion, byCode };
}

/**
 * Sector and industry in the words src/scoring/router.js reads, for one official code.
 * @param {string|number|null} sic Code as the SEC gives it for the registrant ("3674", "100").
 * @param {{version: string, byCode: Map<string, object>}} index Result of indexSicMap.
 * @returns {{sector: string|null, industry: string|null, industryExact: boolean, openExclusion: string|null, sic: string|null, mapVersion: string, state: 'mapped'|'ungeklaert', reason: string}}
 *   industryExact false: the word is right for the board only, not for display. openExclusion: the router leaves part of the
 *   code out by a rule the code cannot answer.
 */
function sicSector(sic, index) {
  const code = pad(sic), hit = code && index.byCode.get(code);
  const none = (reason) => ({ sector: null, industry: null, industryExact: false, openExclusion: null, sic: code, mapVersion: index.version, state: 'ungeklaert', reason });
  if (!code) return none(sic === null || sic === undefined || String(sic).trim() === '' ? 'sic-missing' : 'sic-unreadable');
  if (!hit) return none('sic-not-in-official-list');
  if (hit.state === 'ungeklaert') return none(hit.reason);
  return { sector: hit.sector, industry: hit.industry, industryExact: hit.industryExact, openExclusion: hit.openExclusion || null, sic: code, mapVersion: index.version, state: 'mapped', reason: hit.reason };
}

module.exports = { indexSicMap, sicSector };
