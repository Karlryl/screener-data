# W17 s4f and s4g: how the sign, the margin rule and sold operations fit together

Status 2026-12-24: draft for the review by the other AI. Nothing of it is live. Both steps act only on the official statement store and on records that `lib/official-snapshot.js` builds.

## s4f: a proven negative sign is settled

The rule for missing margins (#258, switch `W17_MARGIN_GAP`, off) gives a firm a stand-in rank where its margin is unknown. A firm whose free cash flow is proven negative (s4e) loses the margin term in the axis anyway, as a firm with a known negative amount does. It is therefore settled and gets no stand-in rank.

## s4g: no margin from two different firms

**The fault.** A firm that sells a part of its business shows revenue for the operations it keeps. Its cash flow statement usually shows the operating cash flow of the whole firm. A margin from the two is too high or too low. Crown Castle 2025: revenue 4,264 million without the fiber business, operating cash flow 3,057 million of which 1,185 million belong to the fiber business; the free cash flow margin came out at 67 percent.

**The rule.**

1. The printed statements of a filing say how much belongs to operations sold or given up: their operating cash flow, or, where the filing does not name it, their result in the income statement.
2. From one percent of revenue on, no free cash flow margin is built. This holds for the margin of the newest fiscal year (used by #258) and for that of the last twelve months, where every report whose period lies in those twelve months can object.
3. The amount of the free cash flow stays, and so does the group a firm takes from it: the total is a true figure of the whole firm.
4. The record says so in `cashFlowScope`; the margin rule reads it and gives no year margin.

**Why the result only as a stand-in.** A filing that names no cash flow of the sold part need not say how large it was. The result is the only printed trace. It can be small while the cash flow was large, so the rule misses such firms; and a gain on the sale makes it large while little cash flowed, so the rule then empties a margin that was right. An empty margin is the smaller fault.

## Before and after, data day 2026-12-19

Same prices, list of firms, dates and code except for this change. Store `statements-regeln-l` against `statements-regeln-m`.

- **Store:** 45 firms carry the note for their newest year. 29 of them had a year margin and lose it; 8 firms lose the margin of the last twelve months. No amount and no other figure changed. All firms reached were listed with the row that decided and read once: each is the operating cash flow or the result of operations sold or given up.
- **Boards, switch of #258 off** (`lauf-l` against `lauf-m0`): 1,369 firms scored in both, no change of group. 64 scores move by 0.05 points or more, 2 by more than 1: Carrier 47.7 to 45.5, Standard Motor Products 54.7 to 53.5.
- **Boards, switch on** (`lauf-l1` against `lauf-m1`): 305 scores move by 0.05 or more, 8 by more than 1. Largest: Crown Castle 49.7 to 35.6, Global Net Lease 49.3 to 41.9, Ingevity 30.4 to 27.4, Martin Marietta 67.1 to 65.1.
- **What the switch itself does** on the official records (`lauf-m0` against `lauf-m1`): no firm gained or lost, 201 scores move by more than 1 point, 10 by more than 5, mostly landlords, whose margin of the twelve months is unknown.
- **Poison run:** twelve kinds of falsified vendor figures changed 0 records.
- 24 deliberate breaks of s4g and 4 of s4f, none stays unnoticed.

Rows that look alike and do not count: a gain on a plant or house sold by a firm that goes on (Century Aluminum, Nabors, NextEra), the cash balance of sold operations (General Electric), the money from the sale (SPX), one row for all three sections (Restaurant Brands; there the result decides).

## Limits

- Sold parts that a filing neither names in the cash flow statement nor shows a result for stay unseen.
- The annual report can object to the twelve months although the sold part left before they began.
- The net margin mixes in the same way, because net income holds the result of sold operations. This step does not touch it.
- A firm that sells a part without calling it discontinued operations keeps it in revenue and cash flow alike, so nothing is mixed there.
