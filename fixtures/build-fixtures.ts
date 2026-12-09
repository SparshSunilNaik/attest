/**
 * Deterministic generator for the Attest evaluation fixture corpus.
 *
 *   node fixtures/build-fixtures.ts
 *
 * Writes every knowledge document and questionnaire under fixtures/corpus/<org>/ and
 * fixtures/holdout/<org>/. It never writes expected.json: those files are hand-authored
 * and must be kept in sync by hand if the documents below change.
 *
 * Every organisation, product, person-role, address and domain in this file is fictional.
 * Only `.example` and `.test` domains are used.
 *
 * Determinism: document metadata uses a fixed timestamp, and DOCX/XLSX packages are
 * re-zipped with fixed entry timestamps (see normalizeZip). Running the script twice
 * produces byte-identical output.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type FileChild,
} from 'docx';
import { unzipSync, zipSync, type Zippable } from 'fflate';

const ROOT = dirname(fileURLToPath(import.meta.url));
const FIXED_ISO = '2026-01-15T00:00:00Z';
const FIXED_DATE = new Date(FIXED_ISO);
// ZIP entries store DOS local time. Building the Date from local components makes the
// stored fields identical in every time zone.
const ZIP_MTIME = new Date(2026, 0, 15, 12, 0, 0);
const GENERATOR = 'Attest fixture generator';

const written: string[] = [];

function writeOut(rel: string, data: string | Uint8Array): void {
  const abs = join(ROOT, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, data);
  written.push(rel);
}

function textFile(lines: string[]): string {
  return lines.join('\n') + '\n';
}

/** Re-zip an OOXML package with fixed timestamps and fixed core-property dates. */
function normalizeZip(input: Uint8Array): Uint8Array {
  const entries = unzipSync(input);
  const out: Zippable = {};
  for (const [name, data] of Object.entries(entries)) {
    let bytes = data;
    if (name === 'docProps/core.xml') {
      const xml = new TextDecoder()
        .decode(data)
        .replace(/(<dcterms:created[^>]*>)[^<]*(<\/dcterms:created>)/, `$1${FIXED_ISO}$2`)
        .replace(/(<dcterms:modified[^>]*>)[^<]*(<\/dcterms:modified>)/, `$1${FIXED_ISO}$2`);
      bytes = new TextEncoder().encode(xml);
    }
    out[name] = [bytes, { mtime: ZIP_MTIME }];
  }
  return zipSync(out, { level: 6, mtime: ZIP_MTIME });
}

// ---------------------------------------------------------------------------------------
// PDF helpers (pdf-lib, Helvetica, explicit coordinates)
// ---------------------------------------------------------------------------------------

type Fonts = { regular: PDFFont; bold: PDFFont };
const A4: [number, number] = [595.28, 841.89];
const MARGIN = 56;
const CONTENT_W = A4[0] - 2 * MARGIN;
const INK = rgb(0.1, 0.12, 0.16);
const MUTED = rgb(0.38, 0.4, 0.45);
const ACCENT = rgb(0.06, 0.32, 0.4);
const RULE = rgb(0.6, 0.62, 0.66);
const HEADER_FILL = rgb(0.88, 0.91, 0.93);

async function createPdf(title: string, subject: string): Promise<{ doc: PDFDocument; fonts: Fonts }> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle(title);
  doc.setSubject(subject);
  doc.setAuthor(GENERATOR);
  doc.setCreator(GENERATOR);
  doc.setProducer('pdf-lib 1.17.1');
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return { doc, fonts: { regular, bold } };
}

type LineOpts = { size?: number; bold?: boolean; indent?: number; color?: RGB };

class Flow {
  page: PDFPage;
  fonts: Fonts;
  x: number;
  y: number;
  width: number;

  constructor(page: PDFPage, fonts: Fonts, x: number, y: number, width: number) {
    this.page = page;
    this.fonts = fonts;
    this.x = x;
    this.y = y;
    this.width = width;
  }

  line(text: string, opts: LineOpts = {}): void {
    const size = opts.size ?? 10;
    const font = opts.bold ? this.fonts.bold : this.fonts.regular;
    const indent = opts.indent ?? 0;
    const w = font.widthOfTextAtSize(text, size);
    if (w > this.width - indent) {
      throw new Error(`PDF line too wide (${w.toFixed(1)} > ${(this.width - indent).toFixed(1)}): ${text}`);
    }
    this.page.drawText(text, { x: this.x + indent, y: this.y, size, font, color: opts.color ?? INK });
    this.y -= size * 1.45;
  }

  lines(texts: string[], opts: LineOpts = {}): void {
    for (const t of texts) this.line(t, opts);
  }

  gap(n: number): void {
    this.y -= n;
  }

  heading(text: string, size = 12): void {
    this.gap(7);
    this.line(text, { size, bold: true, color: ACCENT });
    this.gap(2);
  }

  rule(): void {
    this.page.drawLine({
      start: { x: this.x, y: this.y + 6 },
      end: { x: this.x + this.width, y: this.y + 6 },
      thickness: 0.6,
      color: RULE,
    });
    this.gap(8);
  }
}

function newPage(doc: PDFDocument): PDFPage {
  return doc.addPage(A4);
}

function footer(page: PDFPage, fonts: Fonts, text: string): void {
  page.drawText(text, { x: MARGIN, y: 36, size: 8, font: fonts.regular, color: MUTED });
}

/** Draw a ruled table with explicit column widths; each cell is a single line of text. */
function drawTable(flow: Flow, colWidths: number[], rows: string[][], size = 9): void {
  const rowH = size * 2.4;
  const totalW = colWidths.reduce((a, b) => a + b, 0);
  if (totalW > flow.width + 0.01) throw new Error('table wider than flow');
  const x0 = flow.x;
  const top = flow.y + size + 2;
  rows.forEach((row, r) => {
    const rowTop = top - r * rowH;
    if (r === 0) {
      flow.page.drawRectangle({ x: x0, y: rowTop - rowH, width: totalW, height: rowH, color: HEADER_FILL });
    }
    let cx = x0;
    row.forEach((cell, c) => {
      const cw = colWidths[c] ?? 0;
      const font = r === 0 ? flow.fonts.bold : flow.fonts.regular;
      const w = font.widthOfTextAtSize(cell, size);
      if (w > cw - 8) throw new Error(`PDF table cell too wide: ${cell}`);
      flow.page.drawText(cell, { x: cx + 4, y: rowTop - rowH / 2 - size * 0.35, size, font, color: INK });
      cx += cw;
    });
  });
  const bottom = top - rows.length * rowH;
  for (let r = 0; r <= rows.length; r++) {
    const yy = top - r * rowH;
    flow.page.drawLine({ start: { x: x0, y: yy }, end: { x: x0 + totalW, y: yy }, thickness: 0.7, color: RULE });
  }
  let vx = x0;
  for (let c = 0; c <= colWidths.length; c++) {
    flow.page.drawLine({ start: { x: vx, y: top }, end: { x: vx, y: bottom }, thickness: 0.7, color: RULE });
    vx += colWidths[c] ?? 0;
  }
  flow.y = bottom - size * 2.2;
}

type ColItem = { h: string } | { t: string } | { gap: number };

function drawColumn(flow: Flow, items: ColItem[]): void {
  for (const item of items) {
    if ('h' in item) {
      flow.gap(5);
      flow.line(item.h, { size: 10, bold: true, color: ACCENT });
      flow.gap(1);
    } else if ('t' in item) {
      flow.line(item.t, { size: 9 });
    } else {
      flow.gap(item.gap);
    }
  }
}

/** Genuine two-column layout: both columns start at the same y, separated by a gutter rule. */
function twoColumns(page: PDFPage, fonts: Fonts, yStart: number, left: ColItem[], right: ColItem[]): number {
  const gutter = 22;
  const colW = (CONTENT_W - gutter) / 2;
  const lf = new Flow(page, fonts, MARGIN, yStart, colW);
  const rf = new Flow(page, fonts, MARGIN + colW + gutter, yStart, colW);
  drawColumn(lf, left);
  drawColumn(rf, right);
  const bottom = Math.min(lf.y, rf.y);
  const midX = MARGIN + colW + gutter / 2;
  page.drawLine({ start: { x: midX, y: yStart + 10 }, end: { x: midX, y: bottom + 8 }, thickness: 0.5, color: RULE });
  return bottom;
}

async function savePdf(rel: string, doc: PDFDocument): Promise<void> {
  const bytes = await doc.save({ useObjectStreams: false });
  writeOut(rel, bytes);
}

// ---------------------------------------------------------------------------------------
// DOCX helpers
// ---------------------------------------------------------------------------------------

function dTitle(text: string): Paragraph {
  return new Paragraph({ text, heading: HeadingLevel.TITLE });
}
function dH1(text: string): Paragraph {
  return new Paragraph({ text, heading: HeadingLevel.HEADING_1 });
}
function dP(text: string): Paragraph {
  return new Paragraph({ children: [new TextRun(text)], spacing: { after: 120 } });
}
function dMeta(text: string): Paragraph {
  return new Paragraph({ children: [new TextRun({ text, italics: true, color: '5A6270' })], spacing: { after: 200 } });
}

type DocxRow = { cells: string[][]; header?: boolean; span?: boolean };

/** Table with a shaded header. A `span` row is a single merged cell across all columns. */
function dTable(widths: number[], rows: DocxRow[]): Table {
  const total = widths.reduce((a, b) => a + b, 0);
  return new Table({
    width: { size: total, type: WidthType.DXA },
    columnWidths: widths,
    rows: rows.map(
      (row) =>
        new TableRow({
          tableHeader: row.header ?? false,
          children: row.span
            ? [
                new TableCell({
                  columnSpan: widths.length,
                  width: { size: total, type: WidthType.DXA },
                  shading: { fill: 'EEF1F4', type: ShadingType.CLEAR, color: 'auto' },
                  children: [new Paragraph({ children: [new TextRun({ text: row.cells[0]?.[0] ?? '', bold: true })] })],
                }),
              ]
            : row.cells.map(
                (paras, c) =>
                  new TableCell({
                    width: { size: widths[c] ?? 1000, type: WidthType.DXA },
                    shading: row.header ? { fill: 'D5DEE6', type: ShadingType.CLEAR, color: 'auto' } : undefined,
                    children: (paras.length ? paras : ['']).map(
                      (t) => new Paragraph({ children: [new TextRun({ text: t, bold: row.header ?? false })] }),
                    ),
                  }),
              ),
        }),
    ),
  });
}

async function saveDocx(rel: string, title: string, description: string, children: FileChild[]): Promise<void> {
  const doc = new Document({
    creator: GENERATOR,
    lastModifiedBy: GENERATOR,
    title,
    description,
    revision: 1,
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    sections: [{ children }],
  });
  const buf = await Packer.toBuffer(doc);
  writeOut(rel, normalizeZip(new Uint8Array(buf)));
}

// ---------------------------------------------------------------------------------------
// XLSX helpers
// ---------------------------------------------------------------------------------------

function newWorkbook(): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = GENERATOR;
  wb.lastModifiedBy = GENERATOR;
  wb.created = FIXED_DATE;
  wb.modified = FIXED_DATE;
  return wb;
}

async function saveXlsx(rel: string, wb: ExcelJS.Workbook): Promise<void> {
  const buf = await wb.xlsx.writeBuffer();
  writeOut(rel, normalizeZip(new Uint8Array(buf as ArrayBuffer)));
}

const THIN: Partial<ExcelJS.Border> = { style: 'thin', color: { argb: 'FF9AA3AD' } };
const BOX: Partial<ExcelJS.Borders> = { top: THIN, left: THIN, bottom: THIN, right: THIN };

function fill(argb: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function csvFile(rows: string[][]): string {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// =======================================================================================
// ORG 1 — Velloran Software Ltd (B2B SaaS, demo company)
// =======================================================================================

async function buildVelloran(): Promise<void> {
  const base = 'corpus/velloran';

  writeOut(
    `${base}/knowledge/company-profile.md`,
    textFile([
      '# Velloran Software Ltd - Company Profile',
      '',
      'Document owner: Head of Operations',
      'Status: Approved',
      'Last reviewed: 2026-09-01',
      '',
      '## Who we are',
      '',
      'Velloran Software Ltd was founded in 2017 and is headquartered in Leeds, United Kingdom.',
      'As of September 2026 the company employs 142 people across the United Kingdom and Ireland.',
      'We serve more than 380 business customers in professional services, logistics and manufacturing.',
      '',
      '## Products',
      '',
      'Velloran Meridian is our enterprise contract lifecycle management platform. It covers contract drafting, negotiation, approval workflows, obligation tracking and audit reporting for legal and procurement teams.',
      '',
      'Velloran Kite is a lightweight approvals and e-signature app for small teams. It is sold self-service with monthly billing and is designed for teams of up to 50 users.',
      '',
      'Both products are delivered as multi-tenant software as a service. No on-premises edition is offered.',
      '',
      '## Contact',
      '',
      'General enquiries: hello@velloran.example',
      'Customer support: support@velloran.example',
      'Security and privacy questions: trust@velloran.example',
    ]),
  );

  await saveDocx(
    `${base}/knowledge/technical-architecture.docx`,
    'Velloran Platform Technical Architecture',
    'Production architecture for Velloran Meridian and Velloran Kite',
    [
      dTitle('Velloran Platform Technical Architecture'),
      dMeta('Document ARC-002 | Version 4.2 | Approved by the Chief Technology Officer | Effective 2026-06-01 | Next review 2027-06-01'),
      dH1('1. Purpose'),
      dP('This document describes the production architecture shared by Velloran Meridian and Velloran Kite, and records where the two products differ.'),
      dH1('2. Hosting and Data Residency'),
      dP('Both products run on infrastructure provided by Stratocore Hosting B.V. in dedicated production accounts.'),
      dP('Velloran Meridian customers choose the Frankfurt (EU) or Northern Virginia (US) region at onboarding.'),
      dP('Meridian customer data never leaves the selected region, including backups.'),
      dP('Velloran Kite is hosted only in the Northern Virginia (US) region.'),
      dH1('3. Product Capability Comparison'),
      dP('The table below summarises the capabilities that differ between the two products.'),
      dTable(
        [2600, 3400, 3400],
        [
          { header: true, cells: [['Capability'], ['Velloran Meridian'], ['Velloran Kite']] },
          {
            cells: [
              ['Single sign-on (SSO)'],
              ['SAML 2.0 and OpenID Connect single sign-on'],
              ['Not supported; email and password sign-in only'],
            ],
          },
          { cells: [['SCIM user provisioning'], ['Supported via SCIM 2.0'], ['Not supported']] },
          {
            cells: [
              ['Customer user MFA'],
              ['Enforced through the customer identity provider or built-in TOTP'],
              ['Built-in TOTP, optional for each user'],
            ],
          },
          { cells: [['EU data residency'], ['Available in the Frankfurt (EU) region'], ['Not available; US region only']] },
          { cells: [['Audit log export'], ['Available via API and CSV download'], ['Not available']] },
          { cells: [['Uptime commitment'], ['99.9% monthly uptime target with service credits'], ['No uptime commitment']] },
        ],
      ),
      dH1('4. Encryption'),
      dP('Customer data at rest is encrypted with AES-256 in both products, including database snapshots and file storage.'),
      dP('All network connections to both products require TLS 1.2 or higher; older protocols are rejected.'),
      dP('Encryption keys are held in a managed key management service, are never exported in plaintext and are rotated annually.'),
      dH1('5. Backups and Recovery'),
      dP('Production databases for both products are backed up every 4 hours.'),
      dP('Backups are encrypted, stored in a separate account and retained for 35 days.'),
      dP('The recovery point objective (RPO) is 4 hours and the recovery time objective (RTO) is 12 hours for both products.'),
      dP('Restore tests are performed quarterly.'),
      dH1('6. Workforce Access'),
      dP('Velloran staff reach production systems only through a bastion host that requires hardware security key MFA.'),
      dP('Production access is granted just in time and expires after 8 hours.'),
      dH1('7. Logging and Monitoring'),
      dP('Security-relevant application and infrastructure logs are retained for 13 months and monitored by an on-call engineer.'),
    ],
  );

  {
    const { doc, fonts } = await createPdf('Information Security Policy', 'Velloran Software Ltd ISP-001 v3.1');
    const p1 = newPage(doc);
    const f = new Flow(p1, fonts, MARGIN, A4[1] - 70, CONTENT_W);
    f.line('Velloran Software Ltd', { size: 10, color: MUTED });
    f.gap(8);
    f.line('Information Security Policy', { size: 20, bold: true, color: ACCENT });
    f.gap(4);
    f.line('Policy ID: ISP-001   Version: 3.1   Status: Approved', { size: 9.5, color: MUTED });
    f.line('Effective: 2026-03-01   Next review: 2027-03-01   Owner: Head of Security', { size: 9.5, color: MUTED });
    f.gap(4);
    f.rule();
    f.heading('1. Purpose and scope');
    f.lines([
      'This policy sets the minimum security requirements for Velloran Software Ltd.',
      'It applies to all employees, contractors and systems that support',
      'Velloran Meridian and Velloran Kite.',
    ]);
    f.heading('2. Access control');
    f.lines([
      'Multi-factor authentication is mandatory for all workforce accounts.',
      'User access reviews are performed quarterly by system owners.',
      'Access is removed within one business day of an employee leaving.',
    ]);
    f.heading('3. Encryption');
    f.lines(['Data at rest must be encrypted using AES-256.', 'Data in transit must be protected with TLS 1.2 or higher.']);
    f.heading('4. Vulnerability management');
    f.lines([
      'Automated vulnerability scans run weekly against all production systems.',
      'Critical vulnerabilities must be remediated within 7 days of detection.',
      'High vulnerabilities must be remediated within 30 days of detection.',
      'Penetration testing scope and cadence are currently under review.',
    ]);
    footer(p1, fonts, 'ISP-001 v3.1 - Internal - Page 1 of 2');

    const p2 = newPage(doc);
    const g = new Flow(p2, fonts, MARGIN, A4[1] - 70, CONTENT_W);
    g.heading('5. Incident management');
    g.lines([
      'Security incidents are triaged by the on-call security engineer within 1 hour.',
      'Affected customers are notified within 72 hours of a confirmed data breach.',
      'Each incident receives a written post-incident review.',
    ]);
    g.heading('6. Personnel security');
    g.lines([
      'All employees complete security awareness training at least annually.',
      'Background checks are completed for new hires where permitted by law.',
    ]);
    g.heading('7. Business continuity');
    g.lines(['The business continuity plan is tested at least once a year.']);
    g.heading('8. Governance');
    g.lines([
      'This policy is approved by the Chief Executive Officer and reviewed annually.',
      'Exceptions require written approval from the Head of Security.',
    ]);
    footer(p2, fonts, 'ISP-001 v3.1 - Internal - Page 2 of 2');
    await savePdf(`${base}/knowledge/information-security-policy.pdf`, doc);
  }

  await saveDocx(
    `${base}/knowledge/data-processing-summary.docx`,
    'Data Processing Summary',
    'Summary of the Velloran data processing terms',
    [
      dTitle('Data Processing Summary'),
      dMeta('Applies to Velloran Meridian and Velloran Kite | Version 1.3 | Approved by the Data Protection Officer | Effective 2026-04-15 | Next review 2027-04-15'),
      dH1('Roles of the parties'),
      dP('Velloran acts as a data processor for customer data and as a data controller for account billing data.'),
      dH1('Categories of personal data'),
      dP('Signatory names, business email addresses, job titles, approval history and any personal data contained in uploaded contract documents.'),
      dH1('Subprocessors'),
      dP('Velloran uses three subprocessors: Stratocore Hosting B.V., Pellmark Mail Services Inc. and Ravelsoft Ticketing Ltd.'),
      dTable(
        [3200, 3600, 2600],
        [
          { header: true, cells: [['Subprocessor'], ['Service'], ['Location']] },
          { cells: [['Stratocore Hosting B.V.'], ['Cloud hosting, storage and backups'], ['Germany and United States']] },
          { cells: [['Pellmark Mail Services Inc.'], ['Transactional email delivery'], ['United States']] },
          { cells: [['Ravelsoft Ticketing Ltd'], ['Customer support ticketing'], ['Ireland']] },
        ],
      ),
      dP('Customers are notified at least 21 days before a new subprocessor is engaged.'),
      dH1('Data location'),
      dP('Velloran Meridian customer data is stored in the EU or US region selected by the customer.'),
      dP('Velloran Kite customer data is stored in the United States.'),
      dH1('International transfers'),
      dP('Transfers of personal data outside the UK and EEA rely on Standard Contractual Clauses and the UK Addendum.'),
      dH1('Personal data breach notification'),
      dP('Velloran will notify the customer within 48 hours of confirming a personal data breach affecting customer data.'),
      dH1('Return and deletion'),
      dP('Customers can export their data at any time during the subscription.'),
      dP('Customer data is deleted from production systems 90 days after contract termination.'),
      dH1('Contact'),
      dP('Privacy questions: privacy@velloran.example'),
    ],
  );

  writeOut(
    `${base}/knowledge/sla-notes.txt`,
    textFile([
      'VELLORAN SERVICE LEVEL NOTES',
      'Owner: Customer Success | Approved: 2026-05-10 | Applies from: 2026-05-10',
      '',
      'UPTIME',
      '- Velloran Meridian has a 99.9% monthly uptime target, measured per calendar month.',
      '- Service credits apply to Meridian when monthly uptime falls below 99.9%.',
      '- Velloran Kite is provided on a best-effort basis without an uptime commitment.',
      '',
      'SUPPORT',
      '- Standard support hours are 08:00 to 18:00 UK time, Monday to Friday, excluding UK public holidays.',
      '- Meridian Premium Support covers Severity 1 incidents 24 hours a day, 7 days a week.',
      '- Severity 1 initial response target with Premium Support: 1 hour.',
      '- Kite customers are supported by email during standard support hours only.',
      '',
      'MAINTENANCE',
      '- Planned maintenance is announced at least 5 business days in advance on https://status.velloran.example.',
    ]),
  );

  writeOut(
    `${base}/knowledge/data-retention-policy-v2.md`,
    textFile([
      '# Data Retention Policy',
      '',
      'Policy ID: DRP-002',
      'Version: 2.0',
      'Status: Approved',
      'Effective: 2024-02-01',
      '',
      '## Customer data',
      '',
      'Customer data is deleted within 30 days after contract termination.',
      '',
      '## Backups',
      '',
      'Backups are retained for 30 days.',
      '',
      '## Logs',
      '',
      'Audit logs are retained for 12 months.',
    ]),
  );

  await saveDocx(`${base}/knowledge/data-retention-policy-v3.docx`, 'Data Retention Policy', 'Velloran DRP-003 version 3.0', [
    dTitle('Data Retention Policy'),
    dMeta('Policy ID: DRP-003 | Version 3.0 | Status: Approved | Effective 2026-02-01 | Next review 2027-02-01'),
    dH1('1. Document control'),
    dP('This version supersedes Data Retention Policy v2.0 (effective 2024-02-01).'),
    dH1('2. Customer data'),
    dP('Customer data is deleted 90 days after contract termination.'),
    dP('During those 90 days customers may request an export of their data.'),
    dH1('3. Backups'),
    dP('Backups are retained for 35 days and then expire automatically.'),
    dH1('4. Logs'),
    dP('Security and audit logs are retained for 13 months.'),
    dH1('5. Exceptions'),
    dP('Legal holds override these periods until the hold is released.'),
  ]);

  {
    const wb = newWorkbook();
    const ws = wb.addWorksheet('Approved Responses');
    ws.columns = [{ width: 8 }, { width: 52 }, { width: 62 }, { width: 24 }, { width: 14 }];
    ws.getCell('A1').value = 'Velloran - Approved questionnaire responses (library export 2024-05-20)';
    ws.getCell('A1').font = { bold: true, size: 12 };
    ws.mergeCells('A1:E1');
    const rows: string[][] = [
      ['Ref', 'Question', 'Approved answer', 'Approved by', 'Approved on'],
      ['R-014', 'Do you perform annual third-party penetration tests?', 'Yes, an independent penetration test is performed annually.', 'Head of Security', '2024-05-20'],
      ['R-015', 'Is customer data encrypted at rest?', 'Yes. Customer data at rest is encrypted with AES-256.', 'Head of Security', '2024-05-20'],
      ['R-016', 'How long is customer data retained after termination?', 'Customer data is deleted within 30 days after contract termination.', 'Data Protection Officer', '2024-05-20'],
      ['R-017', 'Do you support single sign-on?', 'Yes, SAML 2.0 single sign-on is supported for Velloran Meridian.', 'Head of Product', '2024-05-20'],
      ['R-018', 'Are employees required to use MFA?', 'Yes, MFA is mandatory for all workforce accounts.', 'Head of Security', '2024-05-20'],
    ];
    rows.forEach((r, i) => {
      const row = ws.getRow(i + 2);
      r.forEach((v, c) => {
        const cell = row.getCell(c + 1);
        cell.value = v;
        cell.border = BOX;
        cell.alignment = { wrapText: true, vertical: 'top' };
        if (i === 0) {
          cell.font = { bold: true };
          cell.fill = fill('FFDDE5EC');
        }
      });
    });
    await saveXlsx(`${base}/knowledge/approved-responses-2024.xlsx`, wb);
  }

  // --- Vendor questionnaire (from the fictional customer Brackenmoor Logistics plc) ---
  {
    const wb = newWorkbook();
    const ins = wb.addWorksheet('Instructions');
    ins.getColumn(1).width = 110;
    const insLines: [number, string, boolean][] = [
      [1, 'Brackenmoor Logistics plc - Vendor Security Questionnaire', true],
      [3, 'Purpose', true],
      [4, 'This questionnaire helps Brackenmoor assess the security and privacy practices of suppliers that will process our data.', false],
      [6, 'How to complete', true],
      [7, 'Answer every question on the Questionnaire sheet in the Answer column (column D).', false],
      [8, 'Use the Comments column to explain any qualifications, exceptions or product differences.', false],
      [9, 'Yes/No questions must be answered using the drop-down list.', false],
      [10, 'Have you answered every question before returning the file? Incomplete submissions will be returned.', false],
      [12, 'Return the completed workbook to vendor-risk@brackenmoor.example by 31 January 2027.', false],
    ];
    for (const [r, text, bold] of insLines) {
      const c = ins.getCell(`A${r}`);
      c.value = text;
      c.font = bold ? { bold: true, size: r === 1 ? 14 : 11 } : { size: 11 };
      c.alignment = { wrapText: true };
    }

    const ws = wb.addWorksheet('Questionnaire', { views: [{ state: 'frozen', ySplit: 4 }] });
    ws.columns = [{ width: 7 }, { width: 66 }, { width: 40 }, { width: 26 }, { width: 40 }];
    ws.getCell('A1').value = 'Brackenmoor Logistics plc - Vendor Security Questionnaire 2026';
    ws.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    ws.getCell('A1').fill = fill('FF1F4E5F');
    ws.mergeCells('A1:E1');
    ws.getCell('A2').value = 'Version 2026.2 - return to vendor-risk@brackenmoor.example by 2027-01-31';
    ws.getCell('A2').font = { italic: true, color: { argb: 'FF5A6270' } };
    ws.mergeCells('A2:E2');
    const header = ws.getRow(4);
    ['ID', 'Question', 'Response type', 'Answer', 'Comments'].forEach((h, i) => {
      const c = header.getCell(i + 1);
      c.value = h;
      c.font = { bold: true };
      c.fill = fill('FFD5DEE6');
      c.border = BOX;
    });

    type QRow = { section: string } | { id: string; q: string; type: string; options?: string[] };
    const YN = 'Yes/No';
    const rows: QRow[] = [
      { section: 'Section A - Company Profile' },
      { id: 'A.1', q: "What is your company's full legal name?", type: 'Short text' },
      { id: 'A.2', q: 'In which year was the company founded?', type: 'Number' },
      { id: 'A.3', q: 'How many people does the company currently employ?', type: 'Number' },
      { id: 'A.4', q: 'Where is the company headquartered?', type: 'Short text' },
      { id: 'A.5', q: 'Briefly describe each product you offer and its intended users.', type: 'Free text' },
      { id: 'A.6', q: 'What is the annual subscription price for 250 users?', type: 'Number' },
      { id: 'A.7', q: 'What is the coverage limit of your cyber liability insurance policy?', type: 'Number' },
      { section: 'Section B - Data Protection and Privacy' },
      { id: 'B.1', q: 'Is data encrypted?', type: YN },
      { id: 'B.2', q: 'Can customer data be hosted exclusively in the EU?', type: YN },
      { id: 'B.3', q: 'How many days after contract termination is customer data deleted?', type: 'Number' },
      { id: 'B.4', q: 'Within how many hours will you notify us of a personal data breach?', type: 'Number' },
      { id: 'B.5', q: 'List all subprocessors that process customer data and their locations.', type: 'Free text' },
      { id: 'B.6', q: 'What mechanism do you rely on for international transfers of personal data?', type: 'Short text' },
      {
        id: 'B.7',
        q: 'In what capacity do you process our data?',
        type: 'Multiple choice',
        options: ['Controller', 'Processor', 'Joint controller'],
      },
      { id: 'B.8', q: 'Which categories of personal data will you process?', type: 'Free text' },
      { section: 'Section C - Security Controls' },
      { id: 'C.1', q: 'Do you support SSO?', type: YN },
      { id: 'C.2', q: 'Is multi-factor authentication mandatory for all employee accounts?', type: YN },
      {
        id: 'C.3',
        q: 'How often are user access reviews performed?',
        type: 'Multiple choice',
        options: ['Monthly', 'Quarterly', 'Annually', 'Not performed'],
      },
      {
        id: 'C.4',
        q: 'How frequently do you run vulnerability scans against production?',
        type: 'Multiple choice',
        options: ['Daily', 'Weekly', 'Monthly', 'Quarterly'],
      },
      { id: 'C.5', q: 'What is your remediation timeframe for critical vulnerabilities?', type: 'Short text' },
      { id: 'C.6', q: 'Do you perform annual third-party penetration tests?', type: YN },
      { id: 'C.7', q: 'What was the date of your most recent third-party penetration test?', type: 'Date (YYYY-MM-DD)' },
      { id: 'C.8', q: 'Is your organisation certified to ISO/IEC 27001?', type: YN },
      { id: 'C.9', q: 'Do all employees complete security awareness training at least annually?', type: YN },
      { section: 'Section D - Availability and Support' },
      { id: 'D.1', q: 'What monthly uptime percentage do you commit to?', type: 'Number' },
      { id: 'D.2', q: 'What is your Recovery Point Objective (RPO) in hours?', type: 'Number' },
      { id: 'D.3', q: 'What is your Recovery Time Objective (RTO) in hours?', type: 'Number' },
      { id: 'D.4', q: 'How often are production backups taken and how long are they retained?', type: 'Free text' },
      { id: 'D.5', q: 'What are your standard support hours?', type: 'Short text' },
      { id: 'D.6', q: 'Do you provide 24x7 support?', type: YN },
    ];
    let r = 5;
    for (const row of rows) {
      if ('section' in row) {
        const c = ws.getCell(`A${r}`);
        c.value = row.section;
        c.font = { bold: true, color: { argb: 'FF1F4E5F' } };
        c.fill = fill('FFEEF1F4');
        c.border = BOX;
        ws.mergeCells(`A${r}:E${r}`);
      } else {
        const typeText = row.options ? `${row.type}: ${row.options.join(' / ')}` : row.type;
        const values = [row.id, row.q, typeText, null, null];
        values.forEach((v, i) => {
          const c = ws.getCell(r, i + 1);
          c.value = v;
          c.border = BOX;
          c.alignment = { wrapText: true, vertical: 'top' };
        });
        const answer = ws.getCell(`D${r}`);
        answer.fill = fill('FFFFF8DC');
        if (row.type === YN) {
          answer.dataValidation = {
            type: 'list',
            allowBlank: true,
            formulae: ['"Yes,No"'],
            showErrorMessage: true,
            errorTitle: 'Invalid answer',
            error: 'Choose Yes or No.',
          };
        } else if (row.options) {
          answer.dataValidation = {
            type: 'list',
            allowBlank: true,
            formulae: [`"${row.options.join(',')}"`],
            showErrorMessage: true,
            errorTitle: 'Invalid answer',
            error: 'Choose one of the listed options.',
          };
        }
      }
      r++;
    }
    r++;
    ws.getCell(`A${r}`).value = 'End of questionnaire. Thank you for your time.';
    ws.getCell(`A${r}`).font = { italic: true, color: { argb: 'FF5A6270' } };
    ws.mergeCells(`A${r}:E${r}`);

    const sc = wb.addWorksheet('Scoring');
    sc.state = 'hidden';
    sc.columns = [{ width: 12 }, { width: 10 }, { width: 10 }, { width: 70 }];
    const scoring: (string | number)[][] = [
      ['Question ID', 'Weight', 'Critical', 'Reviewer prompt'],
      ['B.1', 5, 'No', 'Does the vendor encrypt both at rest and in transit?'],
      ['B.4', 10, 'Yes', 'Is the breach notification time 48 hours or less?'],
      ['C.1', 4, 'No', 'Does SSO cover every product in scope?'],
      ['C.6', 8, 'Yes', 'Did the vendor attach a penetration test summary letter?'],
      ['C.8', 6, 'No', 'Is a certificate copy attached?'],
      ['D.1', 7, 'Yes', 'Is the committed uptime at least 99.9%?'],
    ];
    scoring.forEach((rowVals, i) => {
      rowVals.forEach((v, c) => {
        const cell = sc.getCell(i + 1, c + 1);
        cell.value = v;
        if (i === 0) cell.font = { bold: true };
      });
    });

    await saveXlsx(`${base}/questionnaires/brackenmoor-vendor-security-questionnaire.xlsx`, wb);
  }
}

// =======================================================================================
// ORG 2 — Tamberlin Ridge Consulting Ltd (IT consultancy)
// =======================================================================================

async function buildTamberlin(): Promise<void> {
  const base = 'corpus/tamberlin-ridge';

  writeOut(
    `${base}/knowledge/company-overview.md`,
    textFile([
      '# Tamberlin Ridge Consulting - Company Overview',
      '',
      'Approved by: Managing Director',
      'Date: 2026-08-14',
      '',
      '## At a glance',
      '',
      '- Registered name: Tamberlin Ridge Consulting Ltd',
      '- Founded: 2011, in Cardiff, Wales',
      '- Head office: Cardiff, Wales, with a satellite office in Swansea',
      '- Headcount: 64 permanent staff, including 41 field and service desk engineers',
      '',
      '## Services',
      '',
      'Tamberlin Ridge provides two service lines to small and mid-sized organisations:',
      '',
      '1. Managed IT Support - service desk, endpoint management, patching and backup for client IT estates.',
      '2. Cloud Migration Advisory - assessment, planning and hands-on migration of client workloads to cloud platforms.',
      '',
      '## Service desk',
      '',
      'The service desk operates 07:00 to 19:00 UK time, Monday to Friday.',
      'Managed IT Support clients also have an out-of-hours emergency phone line for Priority 1 faults.',
      '',
      '## Contact',
      '',
      'Enquiries: hello@tamberlin.example',
    ]),
  );

  await saveDocx(
    `${base}/knowledge/security-handbook.docx`,
    'Tamberlin Ridge Information Security Handbook',
    'Information security policy and handbook, version 2.3',
    [
      dTitle('Tamberlin Ridge Information Security Handbook'),
      dMeta('Version 2.3 | Approved by the Managing Director | Effective 2026-07-01 | Review due 2027-07-01'),
      dH1('1. Scope and governance'),
      dP('This handbook is the information security policy of Tamberlin Ridge Consulting Ltd and is approved by the Managing Director.'),
      dP('Our ISMS is aligned with ISO 27001 principles; certification is planned.'),
      dP('No certification audit has been scheduled yet.'),
      dH1('2. Identity and access'),
      dP('Multi-factor authentication is enforced on all staff accounts, including email and remote access.'),
      dP('Privileged access to client environments is brokered through a privileged access management vault with full session recording.'),
      dP('Client credentials are never stored outside the vault.'),
      dP('All staff pass a background check before they are given access to client systems.'),
      dH1('3. Devices and patching'),
      dP('All company laptops use full-disk encryption enforced by device management.'),
      dP('Critical security patches are applied to managed client endpoints within 14 days of release.'),
      dP('Endpoint detection and response software is installed on all company devices.'),
      dH1('4. Awareness'),
      dP('Staff complete security awareness training on joining and every year thereafter.'),
      dP('Phishing simulation exercises are run quarterly for all staff.'),
      dH1('5. Incident handling'),
      dP('Clients are notified of security incidents affecting their data within 24 hours of discovery.'),
      dP('Every incident is logged, investigated and closed with a lessons-learned note.'),
    ],
  );

  writeOut(
    `${base}/knowledge/data-handling-standard.txt`,
    textFile([
      'TAMBERLIN RIDGE CONSULTING LTD',
      'CLIENT DATA HANDLING STANDARD (DHS-01)',
      'Version 1.1 - Approved 2026-03-02 - Next review 2027-03-02',
      '',
      '1. Location',
      'All client data hosted by Tamberlin Ridge is stored in UK data centres.',
      '',
      '2. Subprocessors',
      'Corvelle Workspace provides our email, file storage and collaboration tools.',
      'Pinewharf Backup Ltd provides offsite backup storage in the UK.',
      'No other third party has access to client data.',
      '',
      '3. Backups',
      'Backups of hosted client data run nightly and are retained for 30 days.',
      '',
      '4. End of engagement',
      'Client data is returned or securely deleted within 60 days of the engagement ending.',
      'A certificate of deletion is provided on request.',
    ]),
  );

  writeOut(
    `${base}/knowledge/continuity-summary.md`,
    textFile([
      '# Business Continuity Summary',
      '',
      'Owner: Operations Director | Approved: 2026-05-05 | Next review: 2027-05-05',
      '',
      '## Objectives for hosted services',
      '',
      '- Recovery time objective (RTO): 8 hours',
      '- Recovery point objective (RPO): 24 hours',
      '',
      '## Testing',
      '',
      'The business continuity plan was last tested on 2026-04-22 with a full office-loss scenario.',
      'The plan is tested at least annually.',
      '',
      '## Alternate working',
      '',
      'All staff can work remotely, and the service desk can be run entirely from home.',
    ]),
  );

  {
    const { doc, fonts } = await createPdf('Tamberlin Ridge Consulting - Capabilities', 'Marketing brochure, Spring 2026');
    const p1 = newPage(doc);
    p1.drawRectangle({ x: 0, y: A4[1] - 150, width: A4[0], height: 150, color: ACCENT });
    p1.drawText('Tamberlin Ridge Consulting', { x: MARGIN, y: A4[1] - 80, size: 26, font: fonts.bold, color: rgb(1, 1, 1) });
    p1.drawText('IT that just works, for organisations that cannot afford downtime', {
      x: MARGIN,
      y: A4[1] - 108,
      size: 12,
      font: fonts.regular,
      color: rgb(0.9, 0.95, 0.96),
    });
    const f = new Flow(p1, fonts, MARGIN, A4[1] - 190, CONTENT_W);
    f.heading('Who we are', 15);
    f.lines(
      [
        'For fifteen years we have kept the IT of growing organisations running smoothly.',
        'We are an ISO 27001 certified, security-first consultancy.',
        'Trusted by more than 120 organisations across Wales and the South West.',
      ],
      { size: 11 },
    );
    f.heading('Managed IT Support', 15);
    f.lines(
      [
        'Our friendly service desk resolves most issues on the first call.',
        'Proactive patching keeps every device protected.',
        'Backups are monitored daily so nothing is ever lost.',
      ],
      { size: 11 },
    );
    footer(p1, fonts, 'Tamberlin Ridge Consulting - Capabilities brochure - Spring 2026');

    const p2 = newPage(doc);
    const g = new Flow(p2, fonts, MARGIN, A4[1] - 80, CONTENT_W);
    g.heading('Cloud Migration Advisory', 15);
    g.lines(
      [
        'We plan and deliver cloud migrations with zero data loss.',
        'Fixed-price discovery workshops get your project moving in weeks, not months.',
      ],
      { size: 11 },
    );
    g.heading('Why clients choose us', 15);
    g.lines(
      [
        '- ISO 27001 certified security practices',
        '- UK-based engineers and UK-hosted data',
        '- Fixed monthly pricing with no hidden extras',
      ],
      { size: 11 },
    );
    g.gap(10);
    g.line('Contact hello@tamberlin.example to book a free consultation.', { size: 11, bold: true });
    footer(p2, fonts, 'Edition: Spring 2026 - Marketing material, not a contractual document');
    await savePdf(`${base}/knowledge/capabilities-brochure.pdf`, doc);
  }

  // --- Questionnaire DOCX (from the fictional client Merrowfield Housing Trust) ---
  const q = (id: string, ...question: string[]): DocxRow => ({ cells: [[id], question, ['']] });
  const W = [900, 5600, 3000];
  const hdr: DocxRow = { header: true, cells: [['ID'], ['Question'], ['Response']] };
  await saveDocx(
    `${base}/questionnaires/merrowfield-supplier-assurance.docx`,
    'Supplier Assurance Questionnaire',
    'Merrowfield Housing Trust supplier assurance questionnaire MHT-SAQ-2026-07',
    [
      dTitle('Supplier Assurance Questionnaire'),
      dP('Issued by Merrowfield Housing Trust to prospective managed IT service providers'),
      dMeta('Reference: MHT-SAQ-2026-07'),
      dH1('Instructions'),
      dP('Answer every question in the Response column. Where a question does not apply, write N/A and explain why.'),
      dP('Do you need more time? Contact procurement@merrowfield.example before the deadline.'),
      dH1('Part 1: Organisation'),
      dTable(W, [
        hdr,
        q('Q1', 'Please state your registered company name.'),
        q('Q2', 'In what year was your organisation founded?'),
        q('Q3', 'How many permanent staff do you employ?'),
        q('Q4', 'What are your service desk hours of operation?'),
        q('Q5', 'Is support available 24 hours a day, 7 days a week?'),
        q('Q6', 'What is the limit of your professional indemnity insurance cover?'),
      ]),
      dH1('Part 2: Information Security'),
      dTable(W, [
        hdr,
        { span: true, cells: [['Certifications and governance']] },
        q('Q7', 'Is your organisation currently certified to ISO/IEC 27001?'),
        q('Q8', 'Provide your ISO/IEC 27001 certificate number and the name of the certification body.'),
        q('Q9', 'Do you have a documented information security policy approved by senior management?'),
        { span: true, cells: [['Access control']] },
        q('Q10', 'Is multi-factor authentication enforced for all staff accounts?'),
        q('Q11', 'How do you control privileged access to client systems?'),
        q('Q12', 'Are staff background-checked before being given access to client systems?'),
        { span: true, cells: [['Operations security']] },
        q('Q13', 'Are company laptops protected with full-disk encryption?'),
        q('Q14', 'Within how many days are critical security patches applied to managed endpoints?'),
        q(
          'Q15',
          'How often do you run phishing simulation exercises for staff?',
          'Select one: Monthly / Quarterly / Annually / Not performed',
        ),
      ]),
      dH1('Part 3: Data Protection'),
      dTable(W, [
        hdr,
        q('Q16', 'In which country is client data hosted?'),
        q('Q17', 'Within how many hours will you notify us of a security incident affecting our data?'),
        q('Q18', 'How long after the end of an engagement is client data returned or deleted?'),
        q('Q19', 'List the subprocessors that will have access to our data.'),
      ]),
      dH1('Part 4: Additional Questions'),
      dMeta('Note: answer questions 20 to 23 below each question in no more than 300 words.'),
      dP('20. Describe your backup arrangements for hosted client data, including frequency and retention.'),
      dP('Response:'),
      dP('21. What are your recovery time and recovery point objectives for hosted services?'),
      dP('Response:'),
      dP('22. When was your business continuity plan last tested?'),
      dP('Response:'),
      dP('23. Describe any personal data breaches you have reported to a regulator in the last three years.'),
      dP('Response:'),
      dH1('Declaration'),
      dP('I confirm that the information provided in this questionnaire is accurate and complete.'),
      dP('Signed: ____________________   Date: ____________'),
    ],
  );
}

// =======================================================================================
// ORG 3 — Kestrava Security Operations Ltd (MSSP)
// =======================================================================================

async function buildKestrava(): Promise<void> {
  const base = 'corpus/kestrava';

  writeOut(
    `${base}/knowledge/company-factsheet.md`,
    textFile([
      '# Kestrava Security Operations Ltd - Fact Sheet',
      '',
      'Status: Approved by the Chief Operating Officer on 2026-10-01',
      '',
      '## Company',
      '',
      '- Kestrava Security Operations Ltd was founded in 2014 in Glasgow, Scotland.',
      '- We employ 210 people, of whom 96 are security analysts.',
      '- Security operations centres: Glasgow (primary) and Belfast (secondary).',
      '',
      '## Services',
      '',
      '- Kestrava Vigil MDR: managed detection and response, offered in Essentials and Advanced tiers.',
      '- Kestrava Perimeter: managed firewall operation and change management.',
      '',
      '## Assurance',
      '',
      '- An independent penetration test of the Kestrava SOC platform is commissioned every year.',
      '- The most recent penetration test was completed on 2026-08-14.',
      '- All SOC analysts are security vetted before they are given access to customer data.',
    ]),
  );

  {
    const { doc, fonts } = await createPdf('Kestrava SOC Service Description', 'Version 3.0, effective 2026-04-01');
    const p1 = newPage(doc);
    const f = new Flow(p1, fonts, MARGIN, A4[1] - 70, CONTENT_W);
    f.line('Kestrava SOC Service Description', { size: 20, bold: true, color: ACCENT });
    f.line('Version 3.0 | Approved | Effective 2026-04-01 | Review by 2027-03-31', { size: 9.5, color: MUTED });
    f.gap(4);
    f.rule();
    twoColumns(
      p1,
      fonts,
      f.y - 4,
      [
        { h: '1. Monitoring coverage' },
        { t: 'Vigil MDR is staffed 24 hours a day, 365 days a year.' },
        { t: 'Both SOCs can run the full service if one site' },
        { t: 'becomes unavailable.' },
        { h: '2. Incident notification' },
        { t: 'When an analyst confirms a security incident,' },
        { t: 'the customer is called and emailed.' },
        { t: 'Customers are notified within 1 hour of confirmation.' },
        { t: 'Every P1 incident gets a named incident manager.' },
        { h: '3. Access to customer environments' },
        { t: 'Analysts reach customer environments only through' },
        { t: 'the Kestrava jump service.' },
        { t: 'Analyst access requires phishing-resistant MFA.' },
        { t: 'Sessions are recorded and kept for 12 months.' },
      ],
      [
        { h: '4. Platform resilience' },
        { t: 'The SOC platform has an RTO of 4 hours.' },
        { t: 'The SOC platform has an RPO of 15 minutes.' },
        { t: 'Failover between sites is tested twice a year.' },
        { h: '5. Data protection' },
        { t: 'Telemetry is encrypted in transit with TLS 1.2+.' },
        { t: 'Telemetry is encrypted at rest with AES-256.' },
        { t: 'See the Data Protection and Retention Statement' },
        { t: 'for storage location and subprocessors.' },
        { h: '6. Customer reporting' },
        { t: 'Monthly service reports are issued by the fifth' },
        { t: 'working day of each month.' },
        { t: 'Quarterly service reviews are held with' },
        { t: 'Advanced tier customers.' },
      ],
    );
    footer(p1, fonts, 'Kestrava SOC Service Description v3.0 - Page 1 of 2');

    const p2 = newPage(doc);
    const g = new Flow(p2, fonts, MARGIN, A4[1] - 70, CONTENT_W);
    g.heading('7. Service tiers and targets');
    g.line('The table below sets out the response targets and log retention for each tier.');
    g.gap(10);
    drawTable(
      g,
      [80, 158, 112, 133],
      [
        ['Service tier', 'Coverage', 'P1 response', 'Log retention'],
        ['Vigil Essentials', '24x7 monitoring and triage', 'Within 60 minutes, 24x7', 'Logs retained for 90 days'],
        ['Vigil Advanced', '24x7 monitoring and threat hunting', 'Within 15 minutes, 24x7', 'Logs retained for 12 months'],
        ['Perimeter', 'Changes in UK business hours only', 'Within 4 business hours', 'Logs retained for 30 days'],
      ],
    );
    g.heading('8. Service exclusions');
    g.lines([
      'Incident response retainers and on-site forensics are quoted separately.',
      'Pricing is set out in each customer order form.',
    ]);
    footer(p2, fonts, 'Kestrava SOC Service Description v3.0 - Page 2 of 2');
    await savePdf(`${base}/knowledge/soc-service-description-2026.pdf`, doc);
  }

  await saveDocx(`${base}/knowledge/incident-response-plan-v1-4.docx`, 'Incident Response Plan', 'Kestrava IRP-01 version 1.4', [
    dTitle('Incident Response Plan'),
    dMeta('Document IRP-01 | Version 1.4 | Approved 2023-04-01 | Review by: 2025-03-31'),
    dH1('1. Purpose'),
    dP('This plan defines how Kestrava detects, escalates and resolves security incidents affecting customers.'),
    dH1('2. Escalation path'),
    dP('Incidents are escalated from the triage analyst to the shift lead and then to the duty incident manager.'),
    dH1('3. Customer notification'),
    dP('Customers are notified within 4 hours of an incident being confirmed.'),
    dH1('4. Exercises'),
    dP('Incident response tabletop exercises are run twice a year.'),
    dH1('5. Review'),
    dP('This plan is reviewed annually by the Head of Security Operations.'),
  ]);

  writeOut(
    `${base}/knowledge/data-protection-and-retention.txt`,
    textFile([
      'KESTRAVA SECURITY OPERATIONS LTD',
      'DATA PROTECTION AND RETENTION STATEMENT',
      'Reference: KSO-DPR-02 | Approved: 2026-06-15 | Review: 2027-06-15',
      '',
      'STORAGE LOCATION',
      'Customer log data is stored only in UK data centres.',
      'Primary and secondary storage are hosted by Brightvault Colocation Ltd in Glasgow and Manchester.',
      '',
      'SUBPROCESSORS',
      'Brightvault Colocation Ltd - data centre hosting (UK).',
      'Quillon Case Management Ltd - incident ticketing (UK).',
      '',
      'RETENTION',
      'Customer log data is retained for 12 months on all service tiers.',
      'Incident case records are retained for 6 years after closure.',
      '',
      'DELETION',
      'On contract exit, customer log data is deleted within 30 days.',
    ]),
  );

  writeOut(
    `${base}/knowledge/assurance-roadmap-draft.md`,
    textFile([
      '# Assurance Roadmap 2027 (DRAFT)',
      '',
      '> DRAFT for discussion - not approved. Do not quote to customers.',
      '',
      '## Planned certifications',
      '',
      '- We intend to start a SOC 2 Type II observation period in 2027.',
      '- ISO 27001 certification will be considered after SOC 2.',
      '',
      '## Service improvements under consideration',
      '',
      '- Reduce the customer notification target to 30 minutes for Vigil Advanced.',
      '- Extend Vigil Essentials log retention to 12 months.',
    ]),
  );

  // --- PDF questionnaire (from the fictional client Fenwhistle Mutual) ---
  {
    const { doc, fonts } = await createPdf('MSSP Due Diligence Questionnaire', 'Fenwhistle Mutual FM-DDQ-2026-11');
    const question = (flow: Flow, num: string, first: string, cont?: string): void => {
      flow.line(`${num}. ${first}`);
      if (cont) flow.line(cont, { indent: 16 });
      flow.gap(5);
    };
    const p1 = newPage(doc);
    const f = new Flow(p1, fonts, MARGIN, A4[1] - 70, CONTENT_W);
    f.line('Fenwhistle Mutual', { size: 11, color: MUTED });
    f.gap(8);
    f.line('MSSP Due Diligence Questionnaire', { size: 18, bold: true, color: ACCENT });
    f.line('Reference FM-DDQ-2026-11 | Please answer each question in the response pack.', { size: 9.5, color: MUTED });
    f.gap(4);
    f.rule();
    f.lines([
      'This questionnaire forms part of our supplier onboarding process. Answer each',
      'numbered question in full. Section headings are for guidance only.',
    ]);
    f.heading('Section 1: Service Overview');
    question(f, '1', 'What managed security services do you provide to customers?');
    question(f, '2', 'In what year was your company founded?');
    question(f, '3', 'Where are your security operations centres located?');
    question(f, '4', 'Is your security operations centre staffed 24 hours a day, every day of the year,', 'including public holidays?');
    question(f, '5', 'How many security analysts do you employ?');
    f.heading('Section 2: Incident Response');
    question(f, '6', 'What is your guaranteed response time for Priority 1 alerts on your highest', 'service tier?');
    question(f, '7', 'Within what timeframe will you notify us after you confirm a security incident', 'affecting our environment?');
    question(f, '8', 'Do you have a documented incident response plan that has been reviewed in the', 'last 12 months?');
    question(f, '9', 'How often do you run incident response tabletop exercises?');
    question(f, '10', 'Will a named incident manager be assigned to Priority 1 incidents?');
    footer(p1, fonts, 'Fenwhistle Mutual - Confidential - Page 1 of 2');

    const p2 = newPage(doc);
    const g = new Flow(p2, fonts, MARGIN, A4[1] - 70, CONTENT_W);
    g.heading('Section 3: Data Handling');
    question(g, '11', 'In which country will our log data be stored?');
    question(g, '12', 'How long will our log data be retained?');
    question(g, '13', 'Is telemetry encrypted both in transit and at rest? Please state the protocols', 'and algorithms used.');
    question(g, '14', 'Which subprocessors will have access to our log data?');
    question(g, '15', 'Can our log data be stored exclusively within the European Union?');
    g.heading('Section 4: Assurance and Commercial');
    question(g, '16', 'Do you commission an independent penetration test of your platform at least', 'annually?');
    question(g, '17', 'On what date was your most recent penetration test completed?');
    question(g, '18', 'Do you hold a current ISO/IEC 27001 certificate?');
    question(g, '19', 'What is the limit of indemnity of your cyber insurance policy?');
    question(g, '20', 'What is the monthly fee for the Vigil Advanced tier for 1,000 endpoints?');
    g.gap(8);
    g.line('End of questionnaire.', { bold: true });
    footer(p2, fonts, 'Fenwhistle Mutual - Confidential - Page 2 of 2');
    await savePdf(`${base}/questionnaires/fenwhistle-mssp-due-diligence.pdf`, doc);
  }

  writeOut(
    `${base}/questionnaires/fenwhistle-supplementary-quick-check.csv`,
    csvFile([
      ['ID', 'Category', 'Question', 'Answer type', 'Response'],
      ['QC-01', 'Monitoring', 'Do you provide 24x7 monitoring for the Vigil Essentials tier?', 'Yes/No', ''],
      ['QC-02', 'Monitoring', 'What is the Priority 1 response target for the Vigil Essentials tier?', 'Free text', ''],
      ['QC-03', 'Access', 'Is phishing-resistant MFA required for analyst access to customer environments?', 'Yes/No', ''],
      ['QC-04', 'Data', 'What is the log retention period for the Vigil Advanced tier?', 'Free text', ''],
      ['QC-05', 'Incident', 'Within how many hours are customers notified of a confirmed incident?', 'Number', ''],
      ['QC-06', 'Assurance', 'Do you hold a SOC 2 Type II report?', 'Yes/No', ''],
      ['QC-07', 'People', 'Are SOC analysts security vetted before accessing customer data?', 'Yes/No', ''],
      ['QC-08', 'Incident', 'Describe the escalation path an incident follows, from the triage analyst onwards.', 'Free text', ''],
      ['QC-09', 'Resilience', 'What is the recovery time objective (RTO) for your SOC platform?', 'Free text', ''],
      ['QC-10', 'Firewall', 'Are Perimeter firewall change requests handled outside UK business hours?', 'Yes/No', ''],
    ]),
  );
}

// =======================================================================================
// HOLDOUT — Quorvel Insight Partners B.V. (data-analytics consultancy)
// =======================================================================================

async function buildQuorvel(): Promise<void> {
  const base = 'holdout/quorvel-insight';

  writeOut(
    `${base}/knowledge/about-quorvel.md`,
    textFile([
      '# About Quorvel Insight Partners',
      '',
      '_Reviewed by the managing partners, 2026-10-20_',
      '',
      'Quorvel Insight Partners B.V. is an independent data-analytics consultancy.',
      'Our head office is in Utrecht, the Netherlands.',
      'The firm was established in 2019 and today has a team of 38 consultants and engineers.',
      '',
      '## What we do',
      '',
      'We build analytics pipelines, data models and executive dashboards for mid-market clients.',
      '',
      '## Working with us',
      '',
      'Client support is available 09:00 to 17:30 CET on Dutch business days.',
      'Email: desk@quorvel.test',
    ]),
  );

  {
    const { doc, fonts } = await createPdf('Security Controls Overview', 'Quorvel Insight Partners, version 1.2');
    const p1 = newPage(doc);
    const f = new Flow(p1, fonts, MARGIN, A4[1] - 70, CONTENT_W);
    f.line('Quorvel Insight Partners B.V.', { size: 10, color: MUTED });
    f.gap(8);
    f.line('Security Controls Overview', { size: 20, bold: true, color: ACCENT });
    f.line('Version 1.2 | Approved by the Managing Partners', { size: 9.5, color: MUTED });
    f.line('Effective 2026-05-01 | Review 2027-05-01', { size: 9.5, color: MUTED });
    f.gap(4);
    f.rule();
    f.heading('A. Protecting client datasets');
    f.lines([
      'Client datasets are encrypted at rest with AES-256 in our analytics workspace.',
      'Data in transit is protected with TLS 1.2 as the minimum version.',
      'Access to a client dataset is granted per project and revoked at project close.',
    ]);
    f.heading('B. Identity');
    f.lines(['Every Quorvel account requires multi-factor authentication at sign-in.', 'Shared accounts are not permitted.']);
    f.heading('C. Resilience');
    f.lines(['Workspace backups are taken daily and kept for 30 days.', 'Restores are rehearsed every quarter.']);
    footer(p1, fonts, 'Security Controls Overview v1.2 - page 1/2');

    const p2 = newPage(doc);
    const g = new Flow(p2, fonts, MARGIN, A4[1] - 70, CONTENT_W);
    g.heading('D. Testing and assurance');
    g.lines([
      'An external firm performs a penetration test of our workspace every year.',
      'The latest external penetration test was completed on 2026-03-09.',
      'Internal vulnerability scans run monthly.',
    ]);
    g.heading('E. Certifications');
    g.lines(['Quorvel does not currently hold any formal security certification.']);
    footer(p2, fonts, 'Security Controls Overview v1.2 - page 2/2');
    await savePdf(`${base}/knowledge/security-controls-overview.pdf`, doc);
  }

  await saveDocx(`${base}/knowledge/client-data-handling.docx`, 'Client Data Handling Rules', 'Quorvel client data handling rules v2.0', [
    dTitle('Client Data Handling Rules'),
    dMeta('Version 2.0 | Effective 2026-06-01 | Review 2027-06-01 | Replaces the Privacy FAQ of February 2023'),
    dH1('Where data lives'),
    dP('Client data is processed and stored only in the Netherlands, within the European Union.'),
    dH1('Who else touches the data'),
    dP('Glimmerstack Compute B.V. hosts our analytics workspace.'),
    dP('Tallowmere Mail B.V. delivers our notification emails and never receives client datasets.'),
    dH1('Backups'),
    dP('Workspace backups are kept for 14 days before they are overwritten.'),
    dH1('Breach notification'),
    dP('We tell the client about a personal data breach within 36 hours of becoming aware of it.'),
    dH1('End of project'),
    dP('Client data is destroyed 45 days after project closure, unless the client asks for earlier deletion.'),
  ]);

  writeOut(
    `${base}/knowledge/privacy-faq-2023.txt`,
    textFile([
      'QUORVEL PRIVACY FAQ',
      'Last updated: 2023-02-10',
      '',
      'Q: How fast will you tell us about a data breach?',
      'A: We notify affected clients within 72 hours.',
      '',
      'Q: When is our data deleted?',
      'A: Client data is deleted within 14 days of the project ending.',
      '',
      'Q: Where is our data stored?',
      'A: In the Netherlands.',
    ]),
  );

  writeOut(
    `${base}/knowledge/past-response-2025.csv`,
    csvFile([
      ['Question', 'Answer', 'Approved on'],
      ['Do you hold ISO 27001 certification?', 'No. An ISO 27001 certification audit is scheduled for Q4 2025.', '2025-07-01'],
      ['Is MFA required for all staff?', 'Yes, MFA is required for all staff accounts.', '2025-07-01'],
      ['What is your support window?', '09:00 to 17:00 CET, Monday to Friday.', '2025-07-01'],
    ]),
  );

  // --- XLSX questionnaire (from the fictional client Wrenfield Retail Group) ---
  {
    const wb = newWorkbook();
    const readme = wb.addWorksheet('Read me');
    readme.getColumn(1).width = 100;
    const readmeLines: [number, string][] = [
      [1, 'Wrenfield Retail Group - supplier due diligence'],
      [3, 'Please complete columns E and F of the Due Diligence tab.'],
      [4, 'Reference the document that supports each answer in the Evidence reference column.'],
      [5, 'Where something is not in place, say so plainly rather than leaving the cell empty.'],
    ];
    for (const [r, t] of readmeLines) {
      readme.getCell(`A${r}`).value = t;
      if (r === 1) readme.getCell(`A${r}`).font = { bold: true, size: 13 };
    }

    const ws = wb.addWorksheet('Due Diligence', { views: [{ state: 'frozen', ySplit: 3 }] });
    ws.columns = [{ width: 6 }, { width: 14 }, { width: 64 }, { width: 18 }, { width: 30 }, { width: 26 }];
    ws.getCell('A1').value = 'Wrenfield Retail Group - Supplier Due Diligence';
    ws.getCell('A1').font = { bold: true, size: 13 };
    ws.mergeCells('A1:F1');
    ws.getCell('A2').value = 'Supplier to complete columns E and F.';
    ws.getCell('A2').font = { italic: true };
    ws.mergeCells('A2:F2');
    ['No.', 'Topic', 'Requirement / Question', 'Answer format', 'Supplier response', 'Evidence reference'].forEach((h, i) => {
      const c = ws.getCell(3, i + 1);
      c.value = h;
      c.font = { bold: true };
      c.fill = fill('FFE4E9D8');
      c.border = BOX;
    });
    const YN = 'Yes / No';
    const qs: [string, string, string][] = [
      ['Organisation', 'Confirm the city and country of your head office.', 'Free text'],
      ['Organisation', 'State your total headcount.', 'Number'],
      ['Organisation', 'During which hours can we reach your support team?', 'Free text'],
      ['Security', 'Are client datasets encrypted at rest? If so, name the algorithm.', YN],
      ['Security', 'What is the minimum TLS version accepted for data in transit, and which cipher suites are allowed?', 'Free text'],
      ['Security', 'Is multi-factor authentication mandatory for every account?', YN],
      ['Privacy', 'In which country or countries will our data be processed?', 'Free text'],
      ['Privacy', 'How many days after project closure is client data destroyed?', 'Number'],
      ['Privacy', 'What is the maximum time, in hours, before you inform us of a personal data breach?', 'Number'],
      ['Privacy', 'Which subprocessors will be involved in handling our data?', 'Free text'],
      ['Resilience', 'For how many days are backups kept?', 'Number'],
      ['Assurance', 'Is an external penetration test carried out every year?', YN],
      ['Assurance', 'Date of the latest external penetration test', 'Date (YYYY-MM-DD)'],
      ['Assurance', 'Does your firm hold ISO/IEC 27001 certification?', YN],
      ['Commercial', 'What is the limit of your professional indemnity insurance?', 'Number'],
    ];
    qs.forEach(([topic, text, fmt], i) => {
      const r = i + 4;
      [String(i + 1), topic, text, fmt, null, null].forEach((v, c) => {
        const cell = ws.getCell(r, c + 1);
        cell.value = v;
        cell.border = BOX;
        cell.alignment = { wrapText: true, vertical: 'top' };
      });
      if (fmt === YN) {
        ws.getCell(`E${r}`).dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: ['Lookups!$A$1:$A$3'],
        };
      }
    });

    const lk = wb.addWorksheet('Lookups');
    lk.state = 'hidden';
    ['Yes', 'No', 'Partially'].forEach((v, i) => {
      lk.getCell(`A${i + 1}`).value = v;
    });
    lk.getCell('C1').value = 'Internal: is this supplier business-critical?';
    lk.getCell('C2').value = 'Internal: has procurement approved the budget?';
    await saveXlsx(`${base}/questionnaires/wrenfield-supplier-due-diligence.xlsx`, wb);
  }
}

// =======================================================================================
// Validation: re-open what was written
// =======================================================================================

async function validate(): Promise<void> {
  for (const rel of written) {
    const abs = join(ROOT, rel);
    const bytes = readFileSync(abs);
    const sha = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    let info = '';
    if (rel.endsWith('.pdf')) {
      const pdf = await PDFDocument.load(bytes);
      info = `${pdf.getPageCount()} pages`;
    } else if (rel.endsWith('.xlsx')) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(bytes as unknown as ArrayBuffer);
      info = wb.worksheets.map((s) => `${s.name}${s.state === 'hidden' ? ' (hidden)' : ''}:${s.rowCount}r`).join(', ');
    } else if (rel.endsWith('.docx')) {
      const entries = unzipSync(new Uint8Array(bytes));
      const xml = entries['word/document.xml'];
      if (!xml) throw new Error(`${rel}: missing word/document.xml`);
      const paras = (new TextDecoder().decode(xml).match(/<w:p[ >]/g) ?? []).length;
      info = `${paras} paragraphs`;
    } else {
      info = `${bytes.toString('utf8').split('\n').length - 1} lines`;
    }
    console.log(`${sha}  ${rel.padEnd(78)} ${info}`);
  }
}

async function main(): Promise<void> {
  for (const dir of [
    'corpus/velloran',
    'corpus/tamberlin-ridge',
    'corpus/kestrava',
    'holdout/quorvel-insight',
  ]) {
    for (const sub of ['knowledge', 'questionnaires']) {
      rmSync(join(ROOT, dir, sub), { recursive: true, force: true });
    }
  }
  await buildVelloran();
  await buildTamberlin();
  await buildKestrava();
  await buildQuorvel();
  await validate();
  console.log(`\n${written.length} fixture files written. expected.json files are hand-authored and were not touched.`);
}

await main();
