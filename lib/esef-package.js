'use strict';
/**
 * lib/esef-package.js: opens one ESEF report package (a ZIP) in memory and hands out the one report and its linkbases (W17, France).
 *
 * A file from the web is data, never trusted: nothing is written to disk, no path inside the archive is ever used as a path, and an archive with a hostile name,
 * an absurd size, a wrong checksum or more than one report is refused as a whole. Some filers wrap the package in a second ZIP; one such layer is opened, not more.
 */
const zlib = require('zlib');
const { leseVerzeichnisZeiger, leseVerzeichnis } = require('./zip-stream.js');

/** Limits of one archive: entries, bytes of one unpacked entry, bytes of all together, and how often larger a big entry may get. */
const LIMITS = { entries: 5000, entry: 400e6, total: 800e6, ratio: 200, ratioFrom: 20e6 };
const DATA_DESCRIPTOR = 8, ENCRYPTED = 1;
const fail = (code, detail) => Object.assign(new Error('[esef-package] ' + code + (detail ? ': ' + detail : '')), { code });

/**
 * Is a name inside an archive harmless? @param {string} name Name as printed in the archive.
 * @returns {boolean} False for absolute paths, drive letters, backslashes, control characters and any step upwards.
 */
function safeName(name) {
  return typeof name === 'string' && name !== '' && name.length <= 500 && !/[\\\u0000-\u001f:]/.test(name) && !name.startsWith('/') && !name.split('/').includes('..');
}

/**
 * The entries of an archive, checked before anything is unpacked. @param {Buffer} buf The archive. @param {object} [limits] See LIMITS.
 * @returns {Array<{name: string, methode: number, compressedSize: number, uncompressedSize: number, lfhOffset: number}>} Files only, no folders.
 */
function entriesOf(buf, limits = LIMITS) {
  let entries;
  try {
    const p = leseVerzeichnisZeiger(buf, buf.length);
    if (p.anzahl > limits.entries) throw fail('archive-too-large', p.anzahl + ' entries');
    if (p.cdOffset + p.cdGroesse > buf.length) throw fail('archive-unreadable', 'directory outside the file');
    entries = leseVerzeichnis(buf.subarray(p.cdOffset, p.cdOffset + p.cdGroesse), p.anzahl);
  } catch (e) { throw e.code && e.message.startsWith('[esef') ? e : fail('archive-unreadable', e.message); }
  const seen = new Set();
  let total = 0;
  for (const e of entries) {
    if (!safeName(e.name)) throw fail('hostile-path-in-the-archive', JSON.stringify(e.name.slice(0, 80)));
    if (seen.has(e.name)) throw fail('archive-unreadable', 'two entries of one name');
    seen.add(e.name);
    total += e.uncompressedSize;
    if (e.uncompressedSize > limits.entry || total > limits.total) throw fail('archive-too-large', e.name.slice(-60));
    if (e.uncompressedSize > limits.ratioFrom && e.uncompressedSize > limits.ratio * Math.max(1, e.compressedSize)) throw fail('archive-too-large', 'ratio of ' + e.name.slice(-60));
  }
  return entries.filter((e) => !e.name.endsWith('/'));
}

/**
 * Unpacks one entry; never more bytes than the directory promised, and only with the right checksum.
 * @param {Buffer} buf The archive. @param {object} entry One entry of entriesOf. @returns {Buffer} Its bytes.
 */
function unpack(buf, entry) {
  const at = entry.lfhOffset;
  if (at + 30 > buf.length || buf.readUInt32LE(at) !== 0x04034b50) throw fail('archive-unreadable', 'no local header');
  const flags = buf.readUInt16LE(at + 6), start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28), raw = buf.subarray(start, start + entry.compressedSize);
  if (flags & ENCRYPTED) throw fail('archive-unreadable', 'encrypted');
  if (raw.length !== entry.compressedSize) throw fail('archive-unreadable', 'entry cut short');
  let out;
  try { out = entry.methode === 0 ? raw : entry.methode === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, entry.uncompressedSize) }) : null; } catch (e) { throw fail('archive-unreadable', e.message); }
  if (!out) throw fail('archive-unreadable', 'method ' + entry.methode);
  if (out.length !== entry.uncompressedSize) throw fail('archive-unreadable', 'size differs from the directory');
  // The checksum stands in the local header, or behind the data when the writer streamed.
  const tail = start + entry.compressedSize, stated = !(flags & DATA_DESCRIPTOR) ? buf.readUInt32LE(at + 14)
    : tail + 8 <= buf.length ? buf.readUInt32LE(buf.readUInt32LE(tail) === 0x08074b50 ? tail + 4 : tail) : null;
  if (stated === null || zlib.crc32(out) !== stated) throw fail('archive-unreadable', 'checksum');
  return out;
}

const text = (bytes) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw fail('report-not-utf-8'); } };

/**
 * Opens a report package. The report lies in a folder `reports`; where there is none, the only page of the archive is the report. @param {Buffer} buf Bytes of the ZIP as filed. @param {object} [limits] See LIMITS.
 * @returns {{path: string, report: string, definitions: string[], wrapped: boolean}} Name and text of the one report, texts of the definition linkbases (anchoring), and whether a second ZIP lay around it.
 */
function openPackage(buf, limits = LIMITS, depth = 0) {
  const files = entriesOf(buf, limits).filter((e) => !/(^|\/)(__MACOSX\/|\.)/.test(e.name));
  const pages = files.filter((e) => /\.(xhtml|html|htm)$/i.test(e.name)), inside = pages.filter((e) => /(^|\/)reports\//i.test(e.name)), reports = inside.length ? inside : pages;
  if (!reports.length) {
    const inner = files.filter((e) => /\.(zip|xbri)$/i.test(e.name));
    if (depth || inner.length !== 1) throw fail('no-report-in-the-package');
    const r = openPackage(unpack(buf, inner[0]), limits, depth + 1);
    return { ...r, path: inner[0].name + '!' + r.path, wrapped: true };
  }
  if (reports.length > 1) throw fail('several-reports-in-the-package', reports.length + '');
  return { path: reports[0].name, report: text(unpack(buf, reports[0])), wrapped: depth > 0,
    definitions: files.filter((e) => /def[^/]*\.xml$/i.test(e.name) && e.uncompressedSize < 20e6).map((e) => text(unpack(buf, e))) };
}

/** A report filed as a bare page, without a package. @param {Buffer} bytes The file. @returns {object} Same shape as openPackage; without linkbases. */
const pageOf = (bytes) => { if (bytes.length > LIMITS.entry) throw fail('archive-too-large', 'page'); return { path: '', report: text(bytes), wrapped: false, definitions: [] }; };

module.exports = { pageOf, openPackage, entriesOf, unpack, safeName, LIMITS };
