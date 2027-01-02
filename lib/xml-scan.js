'use strict';
/**
 * lib/xml-scan.js: walks through an XML text once and reports elements with their real namespaces (W17, France).
 *
 * No library, no DOM: annual reports are up to some hundred megabytes, mostly pictures inside attributes. Nothing outside the text is ever loaded. A document type with
 * its own declarations (the way to entities) is refused, and so is a text whose tags do not close in order: a report that is not well-formed proves no figure.
 */
const fail = (code, detail) => Object.assign(new Error('[xml-scan] ' + code + (detail ? ': ' + detail : '')), { code });
const NAMED = { __proto__: null, amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Text with its character references resolved. @param {string} s Raw text. @returns {string|null} Null when a reference is not one of XML itself. */
function decode(s) {
  let ok = true;
  const out = s.replace(/&([^;&]*);?/g, (all, name) => {
    const n = /^#x([0-9a-f]{1,6})$/i.exec(name), d = /^#(\d{1,7})$/.exec(name), code = n ? parseInt(n[1], 16) : d ? Number(d[1]) : null;
    if (all.endsWith(';') && code !== null && code > 0 && code <= 0x10ffff) return String.fromCodePoint(code);
    if (all.endsWith(';') && name in NAMED) return NAMED[name];
    ok = false;
    return '';
  });
  return ok ? out : null;
}

/** Position of the bracket that ends a tag, brackets inside quotes skipped. */
function tagEnd(s, i) {
  for (; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 62) return i;
    if (c === 34 || c === 39) { i = s.indexOf(c === 34 ? '"' : "'", i + 1); if (i < 0) break; }
  }
  throw fail('not-well-formed', 'open tag');
}

/** Attributes of one tag, values longer than 2000 characters left out (pictures). */
function attributes(raw) {
  const out = { __proto__: null }, re = /([^\s=/"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (let m; (m = re.exec(raw));) {
    if (m[1] in out) throw fail('not-well-formed', 'attribute twice');
    const v = m[2] ?? m[3];
    out[m[1]] = v.length > 2000 ? '' : decode(v);
  }
  return out;
}

/**
 * Walks through the text. @param {string} s The XML.
 * @param {{open?: Function, close?: Function, text?: Function}} on open({ns, local, attrs, resolve, at}) for every start tag, close({ns, local, at}) for every end, text(raw, at)
 *   for every run of text. `resolve(prefix)` gives the namespace a prefix stands for at this place. @returns {void}
 */
function scan(s, on) {
  const stack = [];
  let scope = { __proto__: null, xml: 'http://www.w3.org/XML/1998/namespace' }, i = s.charCodeAt(0) === 0xfeff ? 1 : 0, roots = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt !== i) {
      const run = s.slice(i, lt < 0 ? s.length : lt);
      if (stack.length) on.text?.(run, i); else if (run.trim()) throw fail('not-well-formed', 'text outside the root');
      if (lt < 0) break;
    }
    if (s.startsWith('<!--', lt)) { i = s.indexOf('-->', lt + 4) + 3; if (i < 3) throw fail('not-well-formed', 'comment'); continue; }
    if (s.startsWith('<?', lt)) { i = s.indexOf('?>', lt + 2) + 2; if (i < 2) throw fail('not-well-formed', 'instruction'); continue; }
    if (s.startsWith('<![CDATA[', lt)) {
      const end = s.indexOf(']]>', lt);
      if (end < 0 || !stack.length) throw fail('not-well-formed', 'cdata');
      on.text?.(s.slice(lt + 9, end).replace(/&/g, '&amp;'), lt);
      i = end + 3; continue;
    }
    if (s.startsWith('<!', lt)) {
      const end = tagEnd(s, lt);
      if (stack.length || roots || !/^<!DOCTYPE\s/i.test(s.slice(lt, lt + 12)) || s.slice(lt, end).includes('[')) throw fail('document-type-with-declarations');
      i = end + 1; continue;
    }
    const end = tagEnd(s, lt + 1);
    if (s[lt + 1] === '/') {
      const name = s.slice(lt + 2, end).trim(), top = stack.pop();
      if (!top || top.name !== name) throw fail('not-well-formed', '</' + name.slice(0, 40) + '>');
      on.close?.({ ns: top.ns, local: top.local, at: lt });
      scope = top.outer; i = end + 1; continue;
    }
    const empty = s[end - 1] === '/', raw = s.slice(lt + 1, empty ? end - 1 : end), name = /^[^\s/]+/.exec(raw)?.[0];
    if (!name) throw fail('not-well-formed', 'nameless tag');
    if (!stack.length && roots++) throw fail('not-well-formed', 'second root');
    const attrs = attributes(raw.slice(name.length)), outer = scope;
    for (const k in attrs) if (k === 'xmlns' || k.startsWith('xmlns:')) { if (scope === outer) scope = { __proto__: null, ...outer }; scope[k === 'xmlns' ? '' : k.slice(6)] = attrs[k]; }
    const inner = scope, colon = name.indexOf(':'), ns = inner[colon < 0 ? '' : name.slice(0, colon)] ?? null, local = name.slice(colon + 1);
    if (colon >= 0 && ns === null) throw fail('not-well-formed', 'prefix without a namespace');
    on.open?.({ ns, local, attrs, resolve: (p) => inner[p] ?? null, at: lt });
    if (empty) { on.close?.({ ns, local, at: end }); scope = outer; } else stack.push({ name, ns, local, outer });
    i = end + 1;
  }
  if (stack.length || !roots) throw fail('not-well-formed', 'open element at the end');
}

module.exports = { scan, decode };
