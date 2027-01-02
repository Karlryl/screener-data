# Fixtures: French filings from DILA's open data

Real files, cut down. Producer DILA (Info-financiere.gouv.fr/DILA), Licence Ouverte / Open Licence 2.0. Fetched 2026-12-26.

| File here | Filed as | Date of the file | What was done |
|---|---|---|---|
| `MD953635280_20260630.xml` | in <https://echanges.dila.gouv.fr/OPENDATA/AMF/amf-gz_30062026_2000.tar.gz> | 2026-06-30 | unchanged: metadata of Rémy Cointreau's registration document |
| `remy-cointreau-2026-03-31.xhtml` | page inside <https://echanges.dila.gouv.fr/OPENDATA/AMF/953/8888/01/FC953635280_20260630.zip> | 2026-06-30 | cut down, see below |
| `MDBWR156015_20240328.xml` | in <https://echanges.dila.gouv.fr/OPENDATA/AMF/amf-gz_28032024_2200.tar.gz> | 2024-03-28 | unchanged: metadata of a news release of Verallia, not of its annual report |
| `verallia-2025-12-31.xhtml` | page inside <https://echanges.dila.gouv.fr/OPENDATA/AMF/922/8888/01/FC922621024_20260326.xbri> | 2026-07-10 | cut down, see below |

Cut down means: the opening tag of the page, the table rows that hold the figures and one row of the statement of changes in equity whose tags carry a dimension, and the
contexts and the unit those rows use, all as filed. Styles and classes, all other rows, all text and all pictures were left out. No number, tag, sign, scale or date was changed.
The tests put the page into an archive of their own; the archive is not a filed one.
