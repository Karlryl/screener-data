# W17 s2: deadline rules and where they were read (22.12.2026)

Code: `lib/filing-deadlines.js`. Only rules quoted below are coded; everything else stays empty with `rule-not-verified`.

## SEC (United States)

| Rule | Official text | Quote |
| --- | --- | --- |
| 10-Q: 40 / 45 days | [Form 10-Q](https://www.sec.gov/files/form10-q.pdf), General Instruction A.1 | "40 days after the end of the fiscal quarter for large accelerated filers and accelerated filers" ... "45 days ... for all other registrants" |
| 10-K: 60 / 75 / 90 days | [Form 10-K](https://www.sec.gov/files/form10-k.pdf), General Instruction A(2) | "60 days ... for large accelerated filers", "75 days ... for accelerated filers", "90 days ... for all other registrants" |
| 20-F: four months | [Form 20-F](https://www.sec.gov/files/form20-f.pdf), General Instruction A(b) | "within the four months after the end of the fiscal year" |
| 40-F: no SEC date | [Form 40-F](https://www.sec.gov/files/form40-f.pdf), General Instruction D(3) | "filed the same day the information included therein is due to be filed with any securities commission ... in Canada" (Canadian deadline not read) |
| Extension after Form 12b-25 | [17 CFR 240.12b-25](https://www.ecfr.gov/current/title-17/section-240.12b-25) | notice "no later than one business day after the due date"; annual "no later than the fifteenth calendar day", quarterly "no later than the fifth calendar day following the prescribed due date" |
| Weekend, holiday | [17 CFR 240.0-3(a)](https://www.ecfr.gov/current/title-17/section-240.0-3) | "may be filed on the first business day following" |
| Filer status | [17 CFR 240.12b-2](https://www.ecfr.gov/current/title-17/section-240.12b-2) | determined "at the end of the issuer's fiscal year"; governs that annual report and the following year's reports |
| First 10-Q of a new registrant | [17 CFR 240.13a-13(a)](https://www.ecfr.gov/current/title-17/section-240.13a-13) | "within 45 days after the effective date of the registration statement or on or before the date ... required ... whichever is later" (effective date not held: empty) |
| Transition reports | [17 CFR 240.13a-10](https://www.ecfr.gov/current/title-17/section-240.13a-10) | period runs from the later of the period end or the date of the decision (date not held: empty) |

Holidays: 5 U.S.C. 6103 as listed by [OPM](https://www.opm.gov/policy-data-oversight/pay-leave/federal-holidays/); 2026 also on the
[EDGAR calendar](https://www.sec.gov/submit-filings/filer-support-resources/edgar-calendar). Extra closures treated as holidays:
[24.12.2024](https://www.sec.gov/newsroom/whats-new/edgar-closed-24-25-december-2024),
[09.01.2025](https://www.sec.gov/newsroom/whats-new/edgar-closed-january-9-2025),
[24. and 26.12.2025](https://www.sec.gov/newsroom/whats-new/edgar-will-be-closed-december-24-2025-through-december-26-2025).
Closures before December 2024 and any announced for December 2026 were not searched.

## Other markets (statutory count only; no weekend or holiday rule was read, so the date is never later than the true one)

| Market | Annual / half / quarter | Official text | Quote |
| --- | --- | --- | --- |
| Korea | 90 / 45 / 45 days | [law.go.kr, Capital Markets Act art. 159](https://law.go.kr/LSW/lsLawLinkInfo.do?lsJoLnkSeq=1000911679&chrClsCd=010202), [art. 160](https://www.law.go.kr/LSW/lsLawLinkInfo.do?lsJoLnkSeq=1000911681&chrClsCd=010202) | "각 사업연도 경과 후 90일 이내", "그 기간 경과 후 45일 이내" |
| Taiwan | 3 months / 45 / 45 days | [Securities and Exchange Act art. 36](https://law.moj.gov.tw/ENG/LawClass/LawAll.aspx?pcode=G0400001) | "Within three months after the close of each fiscal year", "Within 45 days after the end of the first, second, and third quarters" |
| Japan | 3 months / 60 days (45 for non-financial listed) / none | [金融商品取引法 24条, 24条の5](https://laws.e-gov.go.jp/law/323AC0000000025) | "当該事業年度経過後三月以内", "四十五日以内", "六十日以内" |
| Brazil | 3 months / 45 / 45 days | [Resolução CVM 80, art. 30 and 31](https://conteudo.cvm.gov.br/export/sites/cvm/legislacao/resolucoes/anexos/001/resol080consolid.pdf) | "pelo emissor nacional em até 3 (três) meses", "no prazo de 45 (quarenta e cinco) dias" |
| India | 60 / 45 / 45 days | [SEBI LODR reg. 33(3)](https://www.sebi.gov.in/sebi_data/attachdocs/jun-2026/1780915347745.pdf) | "within forty-five days of end of each quarter, other than the last quarter", "within sixty days from the end of the financial year" |
| Hong Kong | 3 / 2 months / none | [Main Board Listing Rules 13.49(1), (6)](https://www.hkex.com.hk/-/media/HKEX-Market/Listing/Rules-and-Guidance/Listing-Rules-Contingency/Main-Board-Listing-Rules/Equity-Securities/chapter_13.pdf) | "not later than three months after the end of the financial year", "not later than two months after the end of that period of six months" |
| China | 4 / 2 months / not verified | [CSRC order 226 art. 13](https://www.gov.cn/gongbao/2025/issue_12026/202505/content_7022576.html) | "年度报告应当在每个会计年度结束之日起四个月内，中期报告应当在每个会计年度的上半年结束之日起两个月内" |

Not verified, therefore not coded: China quarterly reports (set by exchange rules, not read), Japan's quarterly earnings digest
(exchange rule, not read), Hong Kong quarterly (GEM rules not read), Korea's extension for consolidated first-time filers and
foreign companies (seen only in a search result). India's last quarter is covered by the annual 60 days.
