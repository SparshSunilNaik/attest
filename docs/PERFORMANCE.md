# Performance

## Session 02 comparison (2026-12-10, Apple M4, Node 26.15)

Same benchmark (`pnpm bench`, 18,152 passages) and the same machine as the Session 01 baseline. Peak RSS covers the whole benchmark process, including generating its test documents.

| Measure | Session 01 | Session 02 | Change |
| --- | --- | --- | --- |
| Retrieval, 200 queries | p50 3.3 ms, p95 9.3 ms | p50 3.3 ms, p95 9.4 ms | unchanged |
| Evidence assessment, 100 questions | 462 ms | 526 ms | +14% (structured propositions and scope checks) |
| Draft from evidence, 500 questions | 2,948 ms | 3,353 ms | +14% (≈6.7 ms per question; structured claim verification) |
| Studio: open a question (API) | p50 5 ms, p95 11 ms | p50 5.4 ms, p95 11.6 ms | unchanged within noise |
| Write-back, 500 answers (with fidelity check) | 91 ms | 94 ms | unchanged |
| 4 imports + 50 searches together | 396 ms (searches 223 ms) | 378 ms (searches 224 ms) | unchanged |
| Benchmark peak RSS | ≈ 0.5 GB | 528 MB (process maximum 585 MB) | unchanged |
| Server start to `/api/health` | ≈ 0.3 s | 0.22 s | faster |
| Initial JavaScript | 324 KB (95 KB gzip) | **254 KB (79 KB gzip)** | −22%: pages are now loaded on demand |
| CSS | 33 KB | 48 KB (10 KB gzip) | +45%: the new design system |

**Loaded on demand.** Response Studio 61 KB, Knowledge 30 KB, Intake 27 KB, Settings 27 KB, Delivery 13 KB. The original-PDF viewer (pdf.js, 445 KB plus a 1.27 MB worker, 132 KB + 378 KB gzip) loads only when someone opens the Original PDF tab.

**Streaming backups.** Backing up a data folder with 384 MB of incompressible files raised peak RSS by about 70 MB (334 → 405 MB) and took 5.6 s; verification took 0.34 s. Before Session 02 the whole archive was built in memory.

**Batch drafting** runs one question at a time on its own job lane; evidence-only batches run beside imports, and model batches share the single model lane, so a batch never starves interactive search.

**Not measured:** browser frame timing for the thread animation (it is a single SVG path drawn over 260 ms and redrawn on scroll with `requestAnimationFrame`), and any model latency (no model was run).

---

# Session 01 performance (historical)

These are observed results from `pnpm bench` on 2026-12-10, on an Apple M4 MacBook Air (10 cores, 24 GB RAM) running macOS 27.2.1 and Node 26.15.0. Each figure comes from one run. The inputs are synthetic, fictional documents generated at run time.

Peak RSS is the whole benchmark process. That includes the in-process generation of the test documents and the parser worker threads, so it **overstates** what the server needs for the same work.

| Phase | Wall time | Notes | Peak RSS |
| --- | --- | --- | --- |
| Import DOCX: 4,000 paragraphs and 20 tables (repetitive synthetic text, 0.05 MB compressed) | 181 ms | parse in worker + index | 374 MB |
| Import XLSX: 10 sheets × 1,500 rows (0.45 MB) | 446 ms | 15,000 sheet-row passages | 484 MB |
| Import PDF: 200 pages (0.29 MB) | 480 ms | pdf.js text layer | 504 MB |
| Retrieval: 200 queries over **18,152 passages** | p50 **3.3 ms**, p95 **9.3 ms**, max 10.4 ms | BM25 (FTS5), lexical only | 494 MB |
| Evidence assessment: 100 questions | 462 ms total (≈4.6 ms each) | retrieval, sufficiency and conflict facets | 495 MB |
| Incremental reindex: replace the large DOCX | 279 ms | de-index old revision, index new one | 500 MB |
| Questionnaire import + extraction: 100 questions | 115 ms | 100/100 extracted | 496 MB |
| Questionnaire import + extraction: 500 questions | 137 ms | 500/500 extracted | 500 MB |
| Draft from evidence (no AI): 100 / 500 questions | 593 ms / 2,948 ms | ≈6 ms per question | ≤ 492 MB |
| Approve 100 / 500 revisions | 11 ms / 57 ms | | |
| Studio: open a question (answer view + evidence) | p50 **5 ms**, p95 **11 ms** | API cost of switching questions | |
| Export 500 reviewed answers | CSV 19 ms · XLSX 49 ms · DOCX 63 ms · **write-back 91 ms (fidelity check included, passed)** | | 533 MB |
| Simultaneous: 4 DOCX imports + 50 searches | 396 ms total; searches completed in 223 ms while indexing | ingest lane runs 2 parsers at a time | 534 MB |

**Database growth.** 18,152 passages, including about 15,000 single-row passages from the large workbook, took the database to **38 MB**. The cost is dominated by per-row segments, passages and the FTS index. Spreadsheet-heavy knowledge bases cost about 1.9 KB per row.

**Model response time** was **not measured**: no local model is installed. Model calls are serialised, so only one runs at a time, and the time per draft is stored on each model revision (`model_ms`) for future measurement.

**UI responsiveness.** The Studio's per-question API cost is about 5–11 ms. The Playwright suites drive every workspace in Chromium and WebKit without timing failures. No browser frame-timing profile was recorded in this session.

## Resource controls

- Parser worker: 120 s timeout and a 768 MB V8 old-space limit, enforced and tested. Ingest concurrency is 2. Model concurrency is 1.
- Upload limit: 40 MB by default (`ATTEST_MAX_UPLOAD_MB`).
- ZIP limits: 4,000 entries, 120 MB per entry and 300 MB in total, plus a suspicious-ratio check.
- Spreadsheet limit: 400,000 non-empty cells. PDF limit: 1,500 pages.
- Backups are built in memory. Very large data folders (several GB) would need a streaming implementation, which is not done.

## Session 03 (2026-12-11, same machine and benchmark as Session 02)

| Phase | Session 02 baseline | Session 03 |
| --- | --- | --- |
| Retrieval, 200 queries over 18,152 passages | p50 3.3 ms, p95 9.3 ms | p50 3.3 ms, p95 9.3 ms |
| Evidence assessment, 100 questions | 526 ms | 505 ms |
| Draft from evidence (no AI), 100 / 500 questions | 675 / 3,327 ms | 656 / 3,194 ms |
| Studio open, 100 questions | p50 5.4 ms, p95 11.4 ms | p50 5.3 ms, p95 11.4 ms |
| Export write-back, 500 answers | 103 ms | 104 ms |
| Import 200-page PDF | 1,035 ms | 471 ms (variation between runs; no PDF change) |
| Peak RSS | 528 MB | 537 MB |

The deeper checks (all statements per clause, parts, region aliases) first made assessment 21% and drafting 25% slower. One cached, combined pattern per name list brought both below the baseline. Real-model latency was not measured, because no real model was run. Remote requests run as jobs or awaited calls with cancellation; the interface stays responsive and batch requests are paced.

Page weight: initial JavaScript 254.7 KB (79.8 KB gzip), unchanged from Session 02; CSS 49.7 KB (10.4 KB gzip); Response Studio chunk 65.9 KB (lazy); the PDF viewer (445 KB plus a 1.27 MB worker) loads only when an original PDF is opened.
