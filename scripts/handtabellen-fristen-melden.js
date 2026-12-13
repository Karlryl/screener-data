'use strict';
/**
 * Untangle finding F002 (13.11.2026): the deadline report of the share-count hand table (lib/handtabellen-fristen.js) ran
 * only inside scripts/tageslauf-erwartungen.js, which no workflow starts. Rows marked withholdUnverified stop applying after
 * their reviewBy and the board market cap goes empty (lib/market-cap-guard.js), so 13 of 15 such rows would have blanked a
 * market cap by 31.12.2026 without any visible notice. This CLI runs in the daily-pull scoring job right after the filter
 * universe and prints every deadline line as a GitHub warning plus the step summary. Reporting only: exit code is always 0,
 * a missing input is named, never read as an all-clear. It never invents or extends a share count.
 *
 * Drift (05.12.2026, ANDG): it also names every market-cap hand-table row whose vendor value no longer matches the row
 * (lib/handtabellen-fristen.js drift), read from today's snapshots (--snapshots, default FINDASH_SNAPSHOTS_DIR or snapshots).
 *
 *   node scripts/handtabellen-fristen-melden.js [--universum <filter/universum.json>] [--tabelle <share-count table>] [--ads <ADS table>]
 *     [--snapshots <dir>] [--datum YYYY-MM-DD] [--tage 30]
 */
const fs = require('node:fs');
const path = require('node:path');
const { fristen, drift } = require('../lib/handtabellen-fristen.js');
const { safeSnapshotFilename } = require('../lib/snapshot-fs.js');

const ROOT = path.resolve(__dirname, '..');
const DEFAULTS = {
  universum: path.join(ROOT, 'outputs', 'findash-export', 'v1', 'filter', 'universum.json'),
  tabelle: path.join(ROOT, 'configs', 'share-count-hand-table.json'),
  ads: path.join(ROOT, 'configs', 'ads-hand-table.json'),
};

const arg = (argv, name) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : undefined; };

/**
 * Builds the report lines; GitHub warnings for deadlines that empty a board value, notices for the rest.
 * @param {string[]} argv Command-line arguments.
 * @param {object} env Environment (RUN_DATE_UTC is the data day).
 * @returns {{lines: string[], faellt: number}} Output lines and the number of expiring withholdUnverified rows.
 */
function melden(argv, env) {
  const datum = arg(argv, 'datum') || (/^\d{4}-\d{2}-\d{2}/.test(env.RUN_DATE_UTC || '') ? env.RUN_DATE_UTC.slice(0, 10) : new Date().toISOString().slice(0, 10));
  const tage = Number(arg(argv, 'tage') || 30);
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  let universum, tabelle;
  try {
    universum = read(arg(argv, 'universum') || DEFAULTS.universum).rows;
    if (!Array.isArray(universum)) throw new Error('filter/universum.json ohne rows');
    tabelle = read(arg(argv, 'tabelle') || DEFAULTS.tabelle);
    // Codex review round 1: valid JSON with the wrong shape must not read as "no deadline".
    if (!tabelle || typeof tabelle !== 'object' || Array.isArray(tabelle)) throw new Error('Handtabelle ist kein Objekt');
    const kaputt = Object.entries(tabelle).filter(([k, v]) => !k.startsWith('_') && (!v || typeof v !== 'object' || Array.isArray(v))).map(([k]) => k);
    if (kaputt.length) throw new Error(`Handtabelle mit ungültigen Zeilen: ${kaputt.slice(0, 5).join(', ')}`);
    if (tabelle._holds !== undefined && (!tabelle._holds || typeof tabelle._holds !== 'object' || Array.isArray(tabelle._holds))) throw new Error('Handtabelle mit ungültigem _holds');
  } catch (err) {
    return { lines: [`::warning title=Handtabelle Fristen::Die Fristen der Aktienzahl-Handtabelle sind heute nicht prüfbar (${err.message}); das ist keine Entwarnung.`], faellt: 0 };
  }
  const r = fristen({ tabelle, universum, datum, tage });
  const lines = r.zeilen.map(z => (/^(Frist|Hinweis|Warnung)/.test(z) ? `::warning title=Handtabelle Fristen::${z}` : z));
  if (!r.zeilen.length) lines.push(`Keine Frist der Aktienzahl-Handtabelle in den nächsten ${tage} Tagen (Datentag ${datum}).`);
  let d = null;
  try {
    const dir = arg(argv, 'snapshots') || env.FINDASH_SNAPSHOTS_DIR || path.join(ROOT, 'snapshots');
    if (!fs.statSync(dir).isDirectory()) throw new Error(`${dir} ist kein Ordner`);
    const lese = t => { try { return read(path.join(dir, safeSnapshotFilename(t))); } catch (err) { if (err.code === 'ENOENT') return null; throw err; } };
    d = drift({ tabelle, adsTabelle: read(arg(argv, 'ads') || DEFAULTS.ads), lese, universum });
    lines.push(...d.zeilen.map(z => (/^Handtabelle greift nicht mehr/.test(z) ? `::warning title=Handtabelle Drift::${z}` : z)));
    const messbar = d.geprueft - d.nichtMessbar.length;
    if (!d.driftend.length && messbar > 0) lines.push(`Alle ${messbar} messbaren Zeilen der Börsenwert-Handtabellen passen zum heutigen Anbieterwert (Datentag ${datum}).`);
    else if (!d.driftend.length && !d.geprueft) lines.push(`::warning title=Handtabelle Drift::Die Börsenwert-Handtabellen enthalten keine Zeilen, es gibt nichts zu prüfen (Datentag ${datum}); keine Entwarnung.`);
    else if (!d.driftend.length) lines.push(`::warning title=Handtabelle Drift::Heute ist keine der ${d.geprueft} Zeilen der Börsenwert-Handtabellen messbar (Datentag ${datum}); nichts messbar, keine Entwarnung.`);
  } catch (err) {
    lines.push(`::warning title=Handtabelle Drift::Ob die Börsenwert-Handtabellen noch zum Anbieterwert passen, ist heute nicht prüfbar (${err.message}); das ist keine Entwarnung.`);
  }
  return { lines, faellt: r.faellt.length, driftend: d ? d.driftend.length : null };
}

if (require.main === module) {
  let out;
  try { out = melden(process.argv.slice(2), process.env); }
  catch (err) { out = { lines: [`::warning title=Handtabelle Fristen::Fristenbericht fehlgeschlagen (${err.message}); das ist keine Entwarnung.`] }; }
  for (const l of out.lines) console.log(l);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, ['### Fristen und Drift der Börsenwert-Handtabellen', '', ...out.lines.map(l => '- ' + l.replace(/^::warning title=[^:]*::/, '')), ''].join('\n') + '\n'); }
    catch (err) { console.log(`::warning::Step-Summary nicht schreibbar (${err.message})`); }
  }
  process.exitCode = 0;
}

module.exports = { melden };
