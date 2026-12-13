'use strict';
const holidays = require('../configs/edgar-holidays.json');

function dailyIndexUrl(kind, day) {
  const d = new Date(day + 'T00:00:00Z');
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== day) throw new Error('invalid index day');
  return `https://www.sec.gov/Archives/edgar/daily-index/${day.slice(0, 4)}/QTR${Math.floor(d.getUTCMonth() / 3) + 1}/${kind}.${day.replace(/-/g, '')}.idx`;
}

/** URL of a dated SEC daily form index (form.*.idx; SEC stopped publishing it on 07.12.2026, 403 since).
 * @param {string} day ISO UTC day.
 * @returns {string} SEC archive URL.
 */
function formIndexUrl(day) { return dailyIndexUrl('form', day); }

/** URL of a dated SEC daily company index (company.*.idx, published for every index day incl. after 07.12.2026).
 * @param {string} day ISO UTC day.
 * @returns {string} SEC archive URL.
 */
function companyIndexUrl(day) { return dailyIndexUrl('company', day); }

/** Whether EDGAR has a regular daily index on this day.
 * @param {string} day ISO UTC day.
 * @returns {boolean} False on weekends and known EDGAR holidays.
 */
function isIndexDay(day) {
  const d = new Date(day + 'T00:00:00Z');
  return d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !holidays.years?.[day.slice(0, 4)]?.includes(day.replace(/-/g, ''));
}

/** Whether a text is a complete SEC daily index (form or company layout; the real company header wraps onto two lines).
 * @param {string} text Full index text.
 * @returns {boolean} True when the column header and the dashed separator are present.
 */
function isDailyIndexText(text) {
  if (typeof text !== 'string') return false;
  const head = text.split(/\r?\n/).slice(0, 20).join('\n');
  return /Form Type/.test(head) && /Company Name/.test(head) && /\bCIK\b/.test(head) &&
    /Date Filed\s+File Name/.test(head) && /^-{5,}/m.test(head);
}

/** Parse SEC's fixed-column daily index rows (form.idx: form first; company.idx: company name first),
 * ignoring the header and separator. The form column is located from the header line.
 * @param {string} text Full form.idx or company.idx text.
 * @returns {object[]} Rows with form, cik, dateFiled and fileName.
 */
function parseFormIndex(text) {
  const rows = [];
  const lines = text.split(/\r?\n/);
  const header = lines.find(line => /Form Type/.test(line) && /Company Name/.test(line));
  const formCol = header ? header.indexOf('Form Type') : 0;
  for (const line of lines) {
    const tail = /\s(\d{1,10})\s+(\d{4}-?\d{2}-?\d{2})\s+(\S+)\s*$/.exec(line);
    if (!tail || line.length <= formCol) continue;
    // Form types may contain single spaces ("SC 13G/A"); columns are separated by two or more spaces.
    const form = line.slice(formCol).trim().split(/\s{2,}/)[0];
    // Numeric forms are real ("4", "144"); only a slice that reached the CIK column is not a form.
    if (!form || form === tail[1]) continue;
    rows.push({ form, cik: tail[1].padStart(10, '0'), dateFiled: tail[2].replace(/-/g, ''), fileName: tail[3] });
  }
  return rows;
}

module.exports = { formIndexUrl, companyIndexUrl, isIndexDay, isDailyIndexText, parseFormIndex };
