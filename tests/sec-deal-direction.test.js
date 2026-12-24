'use strict';
// tests/sec-deal-direction.test.js: an 8-K with item 2.01 counts as a purchase only when nothing in it could be a sale (W17). Sentences from real 8-Ks, shortened.
const test = require('node:test'), assert = require('node:assert/strict');
const { dealKind } = require('../lib/sec-deal-direction.js');
const HEAD = '<p>Item&#160;2.01.</p><p>Completion of Acquisition or Disposition of Assets.</p>', kind = (text, name) => dealKind(HEAD + '<p>' + text + '</p><p>Item 9.01 Financial Statements and Exhibits.</p>', name);

test('purchases by the filer', () => {
  assert.equal(kind('On July 31, 2026, the Company completed the previously announced acquisition of Celero Commerce.', 'DELUXE CORP'), 'purchase');
  assert.equal(kind('On July 16, 2026, Baker Hughes completed its acquisition of Chart in accordance with the Merger Agreement.', 'Baker Hughes Co'), 'purchase');
  assert.equal(kind('Merger Sub merged with and into Level AI, with Level AI surviving the Merger as a wholly owned subsidiary of the Company.', 'Five9, Inc.'), 'purchase');
  assert.equal(kind('Willis Dallas Ltd. (the "Purchaser"), a wholly owned subsidiary of Example Corporation (the "Company"), completed the acquisition of Target Ltd. The Company completed its acquisition of Target through the Purchaser.', 'EXAMPLE CORP'), 'unclear', 'a buyer named by role is only the filer when the text says so');
  assert.equal(kind('Example Corporation (the "Purchaser") completed its acquisition of Target Ltd. The Purchaser acquired all shares.', 'EXAMPLE CORP'), 'purchase');
});

test('sales, spin-offs, a takeover of the filer and texts that do not tell are unclear', () => {
  for (const [text, name] of [
    ['On October 1, 2026, the Company effected the Distribution and completed the separation of its seed operating segment.', 'Corteva, Inc.'],
    ['On August 7, 2026, the Company completed the previously announced sale to Yum China of the rights to the Pizza Hut business in the PRC.', 'YUM BRANDS INC'],
    ['The OEM Purchaser acquired the OEM Business from the Company.', 'TELEFLEX INC'],
    ['Merger Sub merged with and into the Company, with the Company surviving.', 'MARKETAXESS HOLDINGS INC'],
    ['The Company completed the acquisition of Example Ltd. The Company also completed the sale of its Example business.', 'EXAMPLE INC'], // invented: both in one filing
    ['On October 1, 2026, Buyer completed its acquisition of all of the outstanding equity interests in Widgets LLC, a wholly owned subsidiary of the Company.', 'EXAMPLE INC'], // invented, as the next five: somebody else bought
    ['The Company announced that Buyer completed its acquisition of the Widgets business.', 'EXAMPLE INC'],
    ['The Company announced that Other Ltd. completed the acquisition of the Widgets business.', 'EXAMPLE INC'],
    ['Other Ltd. completed the previously announced acquisition of the Widgets business.', 'EXAMPLE INC'],
    ['With the consent of the Company, Other Ltd. completed its acquisition of Widgets LLC, a wholly owned subsidiary of the Company.', 'EXAMPLE INC'],
    ['The Company completed its acquisition of Example Industries. Another affiliate disposed of its factories.', 'EXAMPLE INC'],
    ['The information set forth in Item 1.01 is incorporated by reference into this Item 2.01.', 'EXAMPLE INC'],
  ]) assert.equal(kind(text, name), 'unclear', text);
  assert.equal(dealKind('', 'EXAMPLE INC'), 'unclear');
  assert.equal(dealKind('<p>Item 1.01 Entry into a Material Definitive Agreement. The Buyer will acquire all shares.</p>', 'Grindr Inc.'), 'unclear', 'no item 2.01 and no results either');
});

test('item 2.01 that only refers to the note before it is read together with that note', () => {
  const note = (text) => dealKind('<p>Introductory Note</p><p>' + text + '</p>' + HEAD + '<p>The information set forth in the Introductory Note is incorporated by reference into this Item 2.01.</p><p>Item 9.01</p>', 'TIDEWATER INC');
  assert.equal(note('Tidewater Inc. completed its acquisition of all outstanding capital stock of Example.'), 'purchase');
  assert.equal(note('Tidewater Inc. completed the sale of all outstanding capital stock of Example.'), 'unclear');
});

test('quarterly results filed under the wrong item are no deal, unless they speak of a sale', () => {
  const results = (more) => dealKind('<p>Item 2.02 Results of Operations and Financial Condition</p><p>On August 3, 2026, the Company announced its results.' + more + '</p>', 'ONEOK INC');
  assert.deepEqual([results(''), results(' The Company completed the sale of its Example business.'), results(' Our wholly owned subsidiary disposed of its manufacturing business.'), results(' Discontinued operations lost 3 million.')], ['no-deal', 'unclear', 'unclear', 'unclear']);
});

test('a broken character code does not stop the run', () => {
  assert.equal(kind('The Company completed its acquisition of Example&#99999999; Ltd.', 'EXAMPLE INC'), 'purchase');
});
