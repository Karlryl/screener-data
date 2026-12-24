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

test('the filer may be named with its form, its short name or through its own subsidiary (real wordings)', () => {
  for (const [text, name] of [
    ['Vertiv Corporation, an Ohio corporation ("Buyer") and subsidiary of Vertiv Holdings Co, a Delaware corporation (the "Company"), completed the acquisition (the "Acquisition") of Utility Innovation Holdings, Inc.', 'Vertiv Holdings Co'],
    ['On August 28, 2026, the Company, through a wholly owned subsidiary, completed its previously announced acquisition of Kanebridge pursuant to the Equity Purchase Agreement.', 'Hillman Solutions Corp.'],
    ['On December 10, 2026, Franklin Electric Co., Inc. ("Franklin Electric") announced that it completed the acquisition (the "Transaction") of Challenge Pumps Holdings Pty Ltd.', 'FRANKLIN ELECTRIC CO INC'],
    ['The Company completed the acquisition of Cyberhawk Holdings Limited, a private company limited by shares.', 'Ondas Inc.'],
  ]) assert.equal(kind(text, name), 'purchase', text);
});

test('the word item 2.01 inside a sentence is no heading, and a sale in item 2.01 counts wherever a purchase stands (Azenta sold B Medical Systems)', () => {
  const azenta = (deal) => dealKind('<p>Item 1.01. Entry into a Material Definitive Agreement.</p><p>On July 1, 2026, in connection with the closing of the Transaction (as defined in Item 2.01 below), Azenta Germany GmbH, a wholly owned subsidiary of Azenta, Inc. (the "Company"), entered into a Vendor Loan Agreement.</p>' + HEAD + '<p>On July 1, 2026, Azenta Germany GmbH, a wholly owned subsidiary of the Company, ' + deal + ' pursuant to the Sale and Purchase Agreement.</p><p>Item 9.01 Financial Statements and Exhibits.</p>', 'Azenta, Inc.');
  assert.equal(azenta('completed the sale of the entire issued share capital of B Medical Systems to Thelema'), 'unclear');
  assert.equal(dealKind(HEAD + '<p>The Company completed its acquisition of Target Ltd.' + ' More about the target.'.repeat(20) + '</p><p>Item 8.01 Other Events.</p><p>The Company also completed the sale of its Widgets business.</p>', 'EXAMPLE INC'), 'unclear', 'a sale under another item (invented)');
  assert.equal(dealKind('<p>Item 1.01. Entry into a Material Definitive Agreement.</p><p>At the closing (as defined in Item 2.01 below) the Company purchased notes of Northstar.</p>' + HEAD + '<p>The closing took place on July 1, 2026.' + ' The parties gave the usual assurances.'.repeat(10) + '</p>', 'EXAMPLE INC'), 'unclear', 'what stands under item 1.01 is not read as the deal of item 2.01 (invented)');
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
    // Invented, from the reviews of 2026-12-24: a buyer who is not the filer in every place where the filer's name stands near.
    ["The Company announced the completion of Northstar Holdings' acquisition of all of the outstanding equity interests in Widgets LLC.", 'EXAMPLE INC'],
    ['Prior to closing, Widgets LLC was wholly owned by the Company. The Company acquired Target Ltd.', 'EXAMPLE INC'],
    ['Pursuant to the agreement between the Company and Northstar Holdings, Northstar Holdings acquired all of the outstanding shares of Widgets.', 'EXAMPLE INC'],
    ['The Company acquired Target Ltd. Northstar Holdings acquired all of the outstanding shares of Widgets from us.', 'EXAMPLE INC'],
    ['Northstar Holdings, which competes with the Company, acquired Widgets LLC.', 'EXAMPLE INC'],
    ['A fund affiliated with the Company acquired Widgets LLC.', 'EXAMPLE INC'],
    ['The Company completed the acquisition of Widgets LLC by Northstar Holdings.', 'EXAMPLE INC'],
    ['The Company completed the previously announced acquisition of its Widgets business.', 'EXAMPLE INC'],
    ['The Company acquired 20% of Northstar Holdings in exchange for its Widgets business.', 'EXAMPLE INC'],
    ['The Company completed the acquisition of Gadgets. In addition, it reported the divestment of Widgets.', 'EXAMPLE INC'],
    ['The Company acquired Gadgets. Widgets is no longer a subsidiary of the Company.', 'EXAMPLE INC'],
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
  assert.deepEqual([results(' Our laboratory products business is now owned by Northstar Holdings.'), results(' A news release about our former Widgets business is furnished.'), results(' Widgets left the group on October 1, 2026, after a long search for a partner.'), results(' As announced on October 1, 2026, Northstar now owns Widgets.'), dealKind('<p>Item 2.02 Results of Operations and Financial Condition</p><p>Widgets left the group on October 1, 2026.</p>', 'ONEOK INC')], ['unclear', 'unclear', 'unclear', 'unclear', 'unclear'], 'invented');
  assert.equal(dealKind('<p>(Former name or former address, if changed since last report)</p><p>Item 2.02 Results of Operations and Financial Condition</p><p>On August 3, 2026, we announced our results.</p>', 'ONEOK INC'), 'no-deal', 'the cover of every 8-K speaks of a former name');
});

test('a broken character code does not stop the run', () => {
  assert.equal(kind('The Company completed its acquisition of Target&#99999999; Ltd.', 'EXAMPLE INC'), 'purchase');
});
