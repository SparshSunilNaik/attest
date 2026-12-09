# Third-party licences

Attest is proprietary. **No project licence file exists, by design.** Third-party packages keep their own licences. The full notices, including each package's licence text, are generated into `web/public/THIRD-PARTY-NOTICES.txt` and shipped with every build (served at `/THIRD-PARTY-NOTICES.txt`). Regenerate them after any dependency change:

```bash
pnpm licences
```

## Audit result (2026-12-10)

There are 194 packages: 188 server runtime packages, plus 6 bundled into the browser build (React, React DOM, scheduler and three font families).

| Licence | Packages |
| --- | --- |
| MIT | 169 |
| ISC | 11 |
| Apache-2.0 | 3 (pdfjs-dist, crc-32, readdir-glob) |
| OFL-1.1 | 3 (Instrument Sans, Source Serif 4, JetBrains Mono) |
| BSD-3-Clause | 2 |
| MIT/X11, Unlicense, BlueOak-1.0.0, MIT AND Zlib | 1 each |
| MIT OR GPL-3.0-or-later | 1 (jszip; **used under MIT**) |
| **No licence declared** | **1: `buffers@0.1.1`** |

Dev-only tools are not shipped: Vite, Vitest, Playwright (Apache-2.0), axe-core (**MPL-2.0**, test-only), lightningcss (MPL-2.0, build-time only), TypeScript and Tailwind.

## Open issue: `buffers@0.1.1`

`buffers` reaches Attest only transitively, through ExcelJS → unzipper → binary. The published package contains no licence file or field. It is old, widely used software, but its terms cannot be confirmed from the package itself.

Attest uses ExcelJS to read workbooks *after* its own safe ZIP pre-validation, and to write response workbooks. The planned remediation is to read XLSX with Attest's own ZIP and XML reader (already used for DOCX and for write-back), and to drop or replace ExcelJS. Until then, treat this as a known licensing item to resolve before any commercial distribution.
