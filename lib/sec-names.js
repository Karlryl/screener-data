'use strict';
/**
 * lib/sec-names.js: what a name out of an answer of SEC has to look like before it becomes part of a path or an address (W17 step 10).
 */

/**
 * Checks an accession number.
 * @param {*} x Accession number as the filing lists write it, 0000000000-YY-000000.
 * @returns {boolean} Whether it is one and nothing else.
 */
const isAccession = (x) => typeof x === 'string' && /^\d{10}-\d{2}-\d{6}$/.test(x);
/**
 * Checks the number of a firm.
 * @param {*} x CIK with its leading zeros.
 * @returns {boolean} Whether it has exactly ten digits.
 */
const isCik = (x) => typeof x === 'string' && /^\d{10}$/.test(x);
/**
 * Checks the name of a document.
 * @param {*} x Name of a document in the folder of its filing.
 * @returns {boolean} False for an empty name, a path, a query and control characters.
 */
const isFileName = (x) => typeof x === 'string' && /^[^/\\?#\x00-\x1f\x7f]+$/.test(x) && !/^\.+$/.test(x);

module.exports = { isAccession, isCik, isFileName };
