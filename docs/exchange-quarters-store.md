# Exchange-quarters store (Tag 1399)

Append-only record of revenue as printed by exchange-fed sources, kept for the pair guard and the
gap fill of `lib/exchange-quarter-check.js` (Tag 1403, `docs/exchange-quarter-check.md`). That step runs in
mode `fill-only` (`configs/exchange-quarter-policy.json`): it fills an empty third quarter of 2025 at read time, so
this store moves board numbers.

| File | Source | Content |
|---|---|---|
| `external-data/exchange-quarters/cn.json` | Eastmoney `RPT_F10_FINANCE_GINCOME` (general companies) and `RPT_F10_FINANCE_SINCOME` (securities firms), whole market per period, filtered to `watchlist.json` | Year-to-date revenue in yuan as printed: `total` = `TOTAL_OPERATE_INCOME`, `operate` = `OPERATE_INCOME`, `reportType` (一季报/中报/三季报/年报), `noticeDate` |
| `external-data/exchange-quarters/tw.json` | MOPS `POST https://mops.twse.com.tw/mops/api/t164sb04`, one company and season per call | The row `營業收入合計` (or `收益合計` for securities/futures firms) with the printed column titles, in thousand TWD |

**Taiwan, step 1 (W17, 25.12.2026).** `exchange-quarters.yml` still fills `tw.json` from MOPS and now also reads the
government open data into `external-data/tw-openapi/` (`scripts/fetch-tw-openapi.js`, terms in `docs/w17/taiwan-ansicht.md`),
because those files hold only the newest period. No board reads that store.
Step 2, a change of its own, ends the MOPS call. Reason: [TWSE says](https://eshop.twse.com.tw/en/mops/about) it provides MOPS,
and its [terms](https://www.twse.com.tw/en/terms/use.html) forbid downloads by program without its consent. They do not name
MOPS, and no page was found that exempts it.

What the end of the MOPS reads alone would do to the present boards (an earlier version of this text said 53 firms; that was counted in files that hold only
part of the listings):
- 83 Taiwan listings carry a third quarter of 2025 from `tw.json` (`pit.revenueQExchange` in `board-history/2026-12-25`).
- A fill ends with the listing's next full fetch that is more than 8 days after the last MOPS read (`maxStoreAgeDays` is
  measured against the snapshot's `fetchedAt`), not on one day. With a last read on 30.12.2026 and the refresh after 30 days
  about 49 would be gone by 15.01. and all 83 by 25.01.2027 (count of the fourth reader; ours was 46 and 81).
- Measured with two full export runs on the data day 19.12.2026 (86 fills that day; code of 22.12., its files for this check equal to
  main of 25.12.), the second with the store too old: growth
  changes for 83 listings, 81 of them with a fill; 78 fall back to fiscal year 2025, 5 show none (3029, 4576, 4991, 6561, 7799); median
  change 23 points, 44 by more than 20, 20 change the sign; 37 of them stand on a list. The Rule of 40 list loses 10 Taiwan
  listings (2337 and 2344 from the first ten) and gains one, the list of all boards loses 3 and gains 2. Scores of 4,467 listings elsewhere move too, by 0.1
  in the median and 2.0 at most, because they are measured against all others.
- **The official Taiwan list does not prevent this: no board reads it.** It holds the same quarter for 71 of the 83, all equal
  to the MOPS value within 0.1 percent.

Writer: `scripts/fetch-exchange-quarters.js`, run by `.github/workflows/exchange-quarters.yml`
(daily 13:47 UTC; branch runs are dry runs). Precedent for storing Eastmoney data:
`scripts/build-cnannual.js` lines 19-21 (owner decision of 19.08.2026). Banks and insurers are
not stored (their tables are not verified). The legacy host `mopsov.twse.com.tw` (robots
`Disallow: /`) is never called.

## Shape

```
{ "schemaVersion": 1, "market": "CN", "currency": "CNY", "unit": 1,
  "tables": { "GINCOME": "通用", "SINCOME": "证券" }, "about": "...",
  "sources":   { "cn-20261002T070107Z": { "fetchedAt", "endpoint", "periods", "calls", "requests": [...],
                                          "absent": { "<period>": ["<ticker not read again>"] } } },
  "companies": { "600064.SS": { "secucode": "600064.SH",
      "ytd": { "2025-09-30": [ { "table": "GINCOME", "reportType": "三季报",
                 "total": 2399700641.02, "operate": 2399700641.02, "noticeDate": "2025-10-31",
                 "confirmedBy": [ { "src", "fetchedAt", "updateDate": "2025-10-31" } ] } ] } } } }
```

Taiwan: `companies["6446.TW"] = { companyId, seasons: { "114Q3": [ { reportType, line,
columns: [["114年第3季", 3893772], ...], confirmedBy } ] }, noData: { "115Q3": { at, code } } }`;
each Taiwan source lists the keys it read (`read: ["6446.TW 114Q3", ...]`).

## Rules

- **Append-only.** Same numbers again: no new observation; a confirmation is appended only when
  Eastmoney's `UPDATE_DATE` changes. Every other re-reading is recorded once per run in the source
  entry (China: `periods` minus `absent`; Taiwan: `read`), and `lastConfirmedAt()` returns the
  newest run that read a key again. One confirmation per observation and fetch would rewrite every
  company line on every run (about 2.2 MB more per China run). Different numbers:
  a new observation is appended (restatement signal). Nothing is removed; `assertAppendOnly`
  checks the new file against the old one before every atomic write. `noData` is bookkeeping for
  the Taiwan queue and not part of the guarantee.
- **Windows.** China: the 7 quarter ends before today plus the fiscal-year end before the oldest
  (02.10.2026: 2024-12-31 .. 2026-09-30). Taiwan: the 5 quarter ends before today as MOPS seasons;
  a season is first asked 25 days after its quarter end.
- **Cadence and caps.** China: daily in the report seasons 15.03.-05.05., 15.07.-05.09.,
  15.10.-20.11., at most every 6 days otherwise; cap 220 calls (06-30 and 12-31
  answers carry about twice the rows of 03-31 and 09-30). Taiwan: never-fetched keys (board rows first, then rows with quarter gaps), then the newest season of each company every 7 days;
  cap 600 calls; pause 1.5 s per host.
- **Failure.** China: any odd answer aborts the market without writing. Taiwan: 406 (not filed)
  waits 3 days, no revenue line or a rejected company id (`公司代號格式錯誤`) waits 30 days, other
  failures are skipped and counted; 10 in a row or at least 5 and more than 20 % abort without
  writing. Exit code 1 on any abort.
- **Rejected ids.** `公司代號格式錯誤` counts as `bad-id` only for an id with a letter and no stored
  seasons: the preferred shares 1312A and 2002A, the only two such ids in the watchlist. For an
  all-digit id, or a company with stored seasons, it is a failure, because MOPS serves every listed
  numeric id; a systemic answer of that kind therefore aborts like any other systemic failure. A
  share threshold on the bad-id count would not work: on a quiet day the two preferred ids are 2 of
  2 calls, while a systemic answer in the fill phase hits up to 600 numeric ids.

## Derivation helpers (`lib/exchange-quarter-store.js`)

`chinaSingleQuarters` (YTD -> single quarter with the 一季报 -> 中报 -> 三季报 -> 年报 chain check;
anything else = unchecked), `taiwanSeasonValues` (column titles checked per season: season 1 is
`[YTD, quarter, prior YTD, prior quarter]` or only `[YTD, prior YTD]`, seasons 2-3 `[quarter, prior quarter, YTD, prior YTD]`,
season 4 `[FY, prior FY]`; YTD must start on 01-01), `taiwanSingleQuarters` (Q4 = FY - 9M, TWD),
`lastConfirmedAt`.
Used by `lib/exchange-quarter-check.js`, which `prepareSnapshot` calls at read time (mode off).
