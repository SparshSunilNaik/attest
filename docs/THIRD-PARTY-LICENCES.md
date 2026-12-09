# Third-party licences

Attest is proprietary. **No project licence file exists, by design.** Third-party packages keep their own licences. The full notices, including each package's licence text, are generated into `web/public/THIRD-PARTY-NOTICES.txt` and shipped with every build (served at `/THIRD-PARTY-NOTICES.txt`). Regenerate them after any dependency change:

```bash
pnpm licences
```

## Audit result (Session 02, 2026-12-10)

There are 96 packages: 90 server runtime packages, plus 6 bundled into the browser build (React, React DOM, scheduler and the three font families Schibsted Grotesk, Source Serif 4 and JetBrains Mono). `pnpm run licences` reports **no licence issues**.

| Licence | Packages |
| --- | --- |
| MIT | 77 |
| ISC | 8 |
| Apache-2.0 | 3 (pdfjs-dist, crc-32, readdir-glob) |
| OFL-1.1 | 3 (Schibsted Grotesk, Source Serif 4, JetBrains Mono) |
| BSD-3-Clause | 2 (duplexer2, ieee754) |
| BlueOak-1.0.0 | 1 (graceful-fs, a permissive licence) |
| MIT AND Zlib | 1 (pako) |
| MIT OR GPL-3.0-or-later | 1 (jszip; **used under MIT**) |
| No licence declared | **0** |

Dev-only tools are not shipped: Vite, Vitest, Playwright (Apache-2.0), axe-core (**MPL-2.0**, test-only), lightningcss (MPL-2.0, build-time only), TypeScript and Tailwind.

`pdfjs-dist` (Apache-2.0) is now also used in the browser, lazily, to render original PDFs; its worker file is part of the build and its notice is in the bundled notices file.

## Resolved: `buffers@0.1.1` (Session 01 open issue)

**Finding.** `buffers@0.1.1` reached Attest only transitively: `exceljs@4.4.0 → unzipper@0.10.14 → binary@0.3.0 → buffers@0.1.1`. The published package has no `license` field, no licence file and no licence statement in its README, so its terms cannot be established from the package.

**Usage.** Attest calls only ExcelJS's in-memory `xlsx.load` and `xlsx.writeBuffer`. `unzipper` is used by ExcelJS solely for its streaming `WorkbookReader`, which Attest never calls (XLSX write-back edits the package with Attest's own ZIP and XML code; ExcelJS reads the result only to compare it).

**Remediation.** `pnpm-workspace.yaml` overrides ExcelJS's `unzipper` to `0.12.3` (MIT, published 31 July 2024, pinned exactly). That release no longer depends on `binary` or `buffers`; its dependencies are bluebird, fs-extra, duplexer2, node-int64 and graceful-fs, all permissively licensed. The override also removes the old `fstream`/`rimraf`/`glob` chain (about 100 packages).

**Fidelity.** Typecheck, all unit and integration tests, the evaluation integrity gates (including write-back fidelity, which compares every cell, formula, merge, validation and style of the original and the completed workbook) and the browser export tests pass unchanged after the override. Workbook reading and writing paths are unchanged because the overridden package is not on them.

**Remaining note.** The override targets a dependency of ExcelJS 4.4.0 that ExcelJS itself does not pin to 0.12. If a future ExcelJS release changes how it uses `unzipper`, re-run `pnpm run licences` and the write-back tests before upgrading.
