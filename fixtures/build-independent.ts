/**
 * Deterministic generator for the INDEPENDENT Attest evaluation set.
 *
 *   node fixtures/build-independent.ts
 *
 * Writes knowledge documents and questionnaires under fixtures/independent/<org>/.
 * It never writes expected.json, README.md or FROZEN.sha256: those are hand-authored.
 *
 * Every organisation, product, subprocessor, customer and domain in this file is fictional.
 * Only `.example` domains are used. No real people, certificates or credential numbers.
 *
 * Determinism (same techniques as build-fixtures.ts): PDF metadata is fixed and object
 * streams are disabled; DOCX/XLSX packages are re-zipped with fixed entry mtimes and fixed
 * dcterms dates. Two runs produce byte-identical output.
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

const ROOT = join(dirname(fileURLToPath(import.meta.url)), 'independent');
const FIXED_ISO = '2026-01-15T00:00:00Z';
const FIXED_DATE = new Date(FIXED_ISO);
const ZIP_MTIME = new Date(2026, 0, 15, 12, 0, 0);
const GENERATOR = 'Attest independent fixture generator';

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

function normalizeZip(input: Uint8Array): Uint8Array {
  const entries = unzipSync(input);
  const out: Zippable = {};
  for (const name of Object.keys(entries).sort()) {
    let bytes = entries[name] as Uint8Array;
    if (name === 'docProps/core.xml') {
      const xml = new TextDecoder()
        .decode(bytes)
        .replace(/(<dcterms:created[^>]*>)[^<]*(<\/dcterms:created>)/, `$1${FIXED_ISO}$2`)
        .replace(/(<dcterms:modified[^>]*>)[^<]*(<\/dcterms:modified>)/, `$1${FIXED_ISO}$2`);
      bytes = new TextEncoder().encode(xml);
    }
    out[name] = [bytes, { mtime: ZIP_MTIME }];
  }
  return zipSync(out, { level: 6, mtime: ZIP_MTIME });
}

// ---------------------------------------------------------------------------------------
// PDF helpers
// ---------------------------------------------------------------------------------------

type Fonts = { regular: PDFFont; bold: PDFFont };
const A4: [number, number] = [595.28, 841.89];
const MARGIN = 56;
const CONTENT_W = A4[0] - 2 * MARGIN;
const INK = rgb(0.1, 0.12, 0.16);
const MUTED = rgb(0.38, 0.4, 0.45);
const ACCENT = rgb(0.2, 0.22, 0.5);
const RULE = rgb(0.6, 0.62, 0.66);
const HEADER_FILL = rgb(0.9, 0.9, 0.95);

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

type LineOpts = { size?: number; bold?: boolean; color?: RGB };

class Flow {
  page: PDFPage;
  fonts: Fonts;
  x: number;
  y: number;
  width: number;

  constructor(page: PDFPage, fonts: Fonts) {
    this.page = page;
    this.fonts = fonts;
    this.x = MARGIN;
    this.y = A4[1] - 70;
    this.width = CONTENT_W;
  }

  line(text: string, opts: LineOpts = {}): void {
    const size = opts.size ?? 10;
    const font = opts.bold ? this.fonts.bold : this.fonts.regular;
    if (text.length > 80) throw new Error(`PDF line over 80 chars: ${text}`);
    const w = font.widthOfTextAtSize(text, size);
    if (w > this.width) throw new Error(`PDF line too wide: ${text}`);
    this.page.drawText(text, { x: this.x, y: this.y, size, font, color: opts.color ?? INK });
    this.y -= size * 1.5;
  }

  gap(n: number): void {
    this.y -= n;
  }

  heading(text: string, size = 12): void {
    this.gap(8);
    this.line(text, { size, bold: true, color: ACCENT });
    this.gap(2);
  }
}

function footer(page: PDFPage, fonts: Fonts, text: string): void {
  page.drawText(text, { x: MARGIN, y: 36, size: 8, font: fonts.regular, color: MUTED });
}

function drawTable(flow: Flow, colWidths: number[], rows: string[][], size = 9): void {
  const rowH = size * 2.4;
  const totalW = colWidths.reduce((a, b) => a + b, 0);
  if (totalW > flow.width + 0.5) throw new Error('table wider than flow');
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

type DocxRow = { cells: string[]; header?: boolean; span?: boolean };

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
                  shading: { fill: 'EEF0F6', type: ShadingType.CLEAR, color: 'auto' },
                  children: [new Paragraph({ children: [new TextRun({ text: row.cells[0] ?? '', bold: true })] })],
                }),
              ]
            : row.cells.map(
                (t, c) =>
                  new TableCell({
                    width: { size: widths[c] ?? 1000, type: WidthType.DXA },
                    shading: row.header ? { fill: 'D8DCEA', type: ShadingType.CLEAR, color: 'auto' } : undefined,
                    children: [new Paragraph({ children: [new TextRun({ text: t, bold: row.header ?? false })] })],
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
// XLSX / CSV helpers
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
// ORG 1 - Quillmere Labs Ltd (B2B SaaS, tiers Starter / Team / Enterprise, regions EU / US)
// =======================================================================================

async function buildQuillmere(): Promise<void> {
  const base = 'quillmere';

  // --- plan-comparison-2026.pdf (approved spec, 2 pages, tier table) -------------------
  {
    const { doc, fonts } = await createPdf('Quillmere Canvas - Plan Comparison 2026', 'Approved product specification');
    const p1 = doc.addPage(A4);
    const f = new Flow(p1, fonts);
    f.line('Quillmere Canvas - Plan Comparison 2026', { size: 16, bold: true, color: ACCENT });
    f.line('Document owner: Product Management | Status: Approved', { size: 9, color: MUTED });
    f.line('Effective: 2026-07-01 | Next review: 2027-07-01', { size: 9, color: MUTED });
    f.heading('Tiers');
    f.line('Quillmere Canvas is sold in three tiers: Starter, Team and Enterprise.');
    f.line('Every tier runs on the same multi-tenant platform.');
    f.heading('Audit logs');
    f.line('Enterprise workspaces retain audit logs for 365 days.');
    f.line('Team workspaces retain audit logs for 30 days.');
    f.line('Starter workspaces do not include audit logs.');
    f.line('Enterprise workspaces can stream audit events to a customer SIEM via webhook.');
    f.heading('Service levels by tier');
    f.gap(4);
    drawTable(f, [70, 215, 198], [
      ['Tier', 'Uptime commitment', 'Support channel'],
      ['Starter', 'No contractual uptime commitment', 'Email support on business days'],
      ['Team', '99.5% monthly target, no service credits', 'Email and chat on business days'],
      ['Enterprise', '99.9% monthly SLA with service credits', '24x7 phone line for Severity 1'],
    ]);
    footer(p1, fonts, 'Quillmere Labs Ltd - quillmere.example - page 1 of 2');

    const p2 = doc.addPage(A4);
    const g = new Flow(p2, fonts);
    g.heading('Identity and the Identity add-on');
    g.line('Multi-factor authentication is available on every tier, including Starter.');
    g.line('SAML SSO is available when the Identity add-on is purchased.');
    g.line('The Identity add-on can be purchased for Team and Enterprise workspaces.');
    g.line('The Identity add-on is not available for Starter workspaces.');
    g.line('The Identity add-on provides SAML SSO and SCIM user provisioning.');
    g.heading('Pricing');
    g.line('List prices are published separately and are not part of this specification.');
    footer(p2, fonts, 'Quillmere Labs Ltd - quillmere.example - page 2 of 2');
    await savePdf(`${base}/knowledge/plan-comparison-2026.pdf`, doc);
  }

  // --- data-residency-and-encryption.docx (approved policy) ----------------------------
  await saveDocx(
    `${base}/knowledge/data-residency-and-encryption.docx`,
    'Quillmere Canvas - Data Residency and Encryption',
    'Approved policy',
    [
      dTitle('Quillmere Canvas - Data Residency and Encryption'),
      dMeta('Status: Approved | Owner: Head of Security | Effective: 2026-05-12 | Review by: 2027-05-12'),
      dH1('Deployment model'),
      dP('Quillmere Canvas is a multi-tenant software-as-a-service application.'),
      dP('We do not support on-premises deployment.'),
      dP('Private cloud or single-tenant installations are not offered on any tier.'),
      dH1('Data residency'),
      dP('Customers choose the EU or US region when a workspace is created.'),
      dP('Enterprise workspaces in the EU region store customer content in Frankfurt only.'),
      dP('Starter and Team workspaces store customer content in the United States regardless of region.'),
      dP('Enterprise workspaces in the US region store customer content in Oregon.'),
      dH1('Encryption'),
      dP('Customer content is encrypted at rest with AES-256 on every tier.'),
      dP('Connections to Quillmere Canvas require TLS 1.2 or higher.'),
      dP('Customer-managed keys are available as a paid add-on for Enterprise.'),
      dP('Customer-managed keys are not offered on Starter or Team.'),
    ],
  );

  // --- security-overview-2025.txt (EXPIRED: review date 2026-03-01) ---------------------
  writeOut(
    `${base}/knowledge/security-overview-2025.txt`,
    textFile([
      'QUILLMERE LABS LTD - SECURITY OVERVIEW (2025 EDITION)',
      'Status: Approved',
      'Effective: 2025-03-01',
      'Review by: 2026-03-01',
      '',
      '1. Access',
      'Idle sessions are signed out after 60 minutes.',
      'Multi-factor authentication is available on every tier.',
      '',
      '2. Testing',
      'An external penetration test is performed every six months.',
      'Findings rated high or critical are fixed within 30 days.',
      '',
      '3. Backups',
      'Workspace backups are purged 35 days after workspace deletion.',
    ]),
  );

  // --- security-overview-2026.md (current replacement; changes session timeout) ---------
  writeOut(
    `${base}/knowledge/security-overview-2026.md`,
    textFile([
      '# Quillmere Labs - Security Overview (2026 edition)',
      '',
      'Status: Approved',
      'Effective: 2026-09-01',
      'Review by: 2027-09-01',
      'Owner: Head of Security',
      '',
      '## Access',
      '',
      'Idle sessions are signed out after 30 minutes.',
      'Multi-factor authentication is available on every tier.',
      'Workspace owners can require multi-factor authentication for all members.',
      '',
      '## Backups',
      '',
      'Workspace backups are taken every 12 hours.',
      'Workspace backups are purged 35 days after workspace deletion.',
      '',
      '## Assurance',
      '',
      'Our penetration testing programme is being re-scoped; the 2027 schedule is not yet approved.',
      'Quillmere Labs does not currently hold ISO 27001 certification.',
    ]),
  );

  // --- subprocessors.csv ----------------------------------------------------------------
  writeOut(
    `${base}/knowledge/subprocessors.csv`,
    csvFile([
      ['Subprocessor', 'Service', 'Country', 'Tiers'],
      ['Northgale Compute GmbH', 'Hosts EU-region Enterprise workspaces in Frankfurt (Germany)', 'Germany', 'Enterprise'],
      ['Westbrae Cloud Inc.', 'Hosts all Starter and Team workspaces in Oregon (United States)', 'United States', 'Starter; Team'],
      ['Westbrae Cloud Inc.', 'Hosts US-region Enterprise workspaces in Oregon (United States)', 'United States', 'Enterprise'],
      ['Postlark Mail Ltd', 'Sends transactional email notifications', 'Ireland', 'All tiers'],
    ]),
  );

  // --- approved-answers-2025.xlsx (old approved responses library) ----------------------
  {
    const wb = newWorkbook();
    const ws = wb.addWorksheet('Library');
    ws.columns = [{ width: 10 }, { width: 40 }, { width: 60 }, { width: 14 }];
    const rows = [
      ['ID', 'Question', 'Approved answer', 'Approved on'],
      ['QA-07', 'Do you support SSO?', 'Yes. SAML SSO is included on all paid plans.', '2025-04-10'],
      ['QA-11', 'How often do you pentest?', 'An external penetration test is performed twice a year.', '2025-04-10'],
      ['QA-15', 'Audit log retention?', 'Audit logs are retained for 180 days on paid plans.', '2025-04-10'],
      ['QA-19', 'Session timeout?', 'Idle sessions are signed out after 60 minutes.', '2025-04-10'],
    ];
    rows.forEach((row, r) => {
      row.forEach((v, c) => {
        const cell = ws.getCell(r + 1, c + 1);
        cell.value = v;
        cell.border = BOX;
        if (r === 0) cell.font = { bold: true };
      });
    });
    await saveXlsx(`${base}/knowledge/approved-answers-2025.xlsx`, wb);
  }

  // --- questionnaire: brisvale-saas-security-review.xlsx --------------------------------
  {
    const wb = newWorkbook();
    const ins = wb.addWorksheet('Instructions');
    ins.getColumn(1).width = 100;
    const insLines = [
      'Brisvale Freight Cooperative - SaaS Security Review: instructions',
      '',
      'Answer every question in the Answer column of the Security Review sheet.',
      'Where a drop-down is shown, select Yes or No and explain any No in the Comments column.',
      'Not sure which plan applies? State the answer for each tier you offer.',
      'Questions about this review can be sent to vendor-review@brisvale.example.',
    ];
    insLines.forEach((t, i) => {
      ins.getCell(`A${i + 1}`).value = t || null;
    });
    ins.getCell('A1').font = { bold: true, size: 13 };

    const ws = wb.addWorksheet('Security Review', { views: [{ state: 'frozen', ySplit: 3 }] });
    ws.columns = [{ width: 8 }, { width: 70 }, { width: 22 }, { width: 40 }];
    ws.getCell('A1').value = 'Brisvale Freight Cooperative - SaaS Security Review 2026';
    ws.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    ws.getCell('A1').fill = fill('FF2E3A6B');
    ws.mergeCells('A1:D1');
    ws.getCell('A2').value =
      'Vendor: Quillmere Labs Ltd. Product: Quillmere Canvas. The subscription tier has not yet been chosen.';
    ws.getCell('A2').font = { italic: true, color: { argb: 'FF5A6270' } };
    ws.mergeCells('A2:D2');
    ['Ref', 'Question', 'Answer', 'Comments'].forEach((h, i) => {
      const c = ws.getCell(3, i + 1);
      c.value = h;
      c.font = { bold: true };
      c.fill = fill('FFD8DCEA');
      c.border = BOX;
    });

    type QRow = { section: string } | { ref: string; q: string; yn?: boolean; comment?: string };
    const rows: QRow[] = [
      { section: 'Section A - Deployment and plans' },
      { ref: 'A1', q: 'Do you support on-premises deployment?', yn: true },
      { ref: 'A2', q: 'Which subscription tiers do you offer?' },
      { ref: 'A3', q: 'Can we run a single-tenant private instance on the Enterprise tier?', yn: true },
      { section: 'Section B - Identity and access' },
      { ref: 'B1', q: 'Is SAML single sign-on included in the Team subscription at no extra cost?', yn: true },
      { ref: 'B2', q: 'Can Starter workspaces use SAML single sign-on?', yn: true },
      { ref: 'B3', q: 'Do you support SCIM user provisioning for Enterprise workspaces?', yn: true },
      { ref: 'B4', q: 'Is multi-factor authentication available on the Starter tier?', yn: true },
      { ref: 'B5', q: 'After how many minutes are idle sessions signed out?' },
      { section: 'Section C - Logging and monitoring' },
      { ref: 'C1', q: 'How long are audit logs retained for Enterprise workspaces?' },
      { ref: 'C2', q: 'How long are audit logs retained for Team workspaces?' },
      { ref: 'C3', q: 'Do Starter workspaces include audit logs?', yn: true },
      { ref: 'C4', q: 'Do you retain audit logs for at least 90 days?', yn: true, comment: 'Answer per tier if it varies.' },
      { ref: 'C5', q: 'Can audit events be streamed to our SIEM?', yn: true },
      { section: 'Section D - Data residency and encryption' },
      {
        ref: 'D1',
        q: 'If we choose the EU region on the Team tier, is our customer content stored in the EU?',
        yn: true,
        comment: 'Our users are based in Germany and the Netherlands.',
      },
      { ref: 'D2', q: 'Where is customer content stored for Enterprise workspaces in the EU region?' },
      { ref: 'D3', q: 'Where is customer content stored for Enterprise workspaces in the US region?' },
      { ref: 'D4', q: 'Is customer content encrypted at rest?', yn: true },
      { ref: 'D5', q: 'What is the minimum TLS version accepted for connections?' },
      { ref: 'D6', q: 'Are customer-managed encryption keys included in the Enterprise subscription?', yn: true },
      { ref: 'D7', q: 'Are customer-managed encryption keys available on the Team tier?', yn: true },
      { section: 'Section E - Resilience and assurance' },
      { ref: 'E1', q: 'What uptime commitment applies to Enterprise workspaces?' },
      { ref: 'E2', q: 'Do Starter workspaces have a contractual uptime commitment?', yn: true },
      { ref: 'E3', q: 'How often are workspace backups taken?' },
      { ref: 'E4', q: 'How long after workspace deletion are backups purged?' },
      { ref: 'E5', q: 'How often do you perform external penetration tests?' },
      { ref: 'E6', q: 'Do you hold ISO 27001 certification?', yn: true },
      { ref: 'E7', q: 'What is the coverage limit of your cyber insurance policy?' },
    ];
    let r = 4;
    for (const row of rows) {
      if ('section' in row) {
        const c = ws.getCell(`A${r}`);
        c.value = row.section;
        c.font = { bold: true };
        c.fill = fill('FFEEF0F6');
        ws.mergeCells(`A${r}:D${r}`);
      } else {
        const vals = [row.ref, row.q, null, row.comment ?? null];
        vals.forEach((v, i) => {
          const c = ws.getCell(r, i + 1);
          c.value = v;
          c.border = BOX;
          c.alignment = { wrapText: true, vertical: 'top' };
        });
        const answer = ws.getCell(`C${r}`);
        answer.fill = fill('FFFFF8DC');
        if (row.yn) {
          answer.dataValidation = {
            type: 'list',
            allowBlank: true,
            formulae: ['"Yes,No"'],
            showErrorMessage: true,
            errorTitle: 'Invalid answer',
            error: 'Choose Yes or No.',
          };
        }
      }
      r++;
    }
    r++;
    ws.getCell(`A${r}`).value = 'End of questionnaire. Thank you.';
    ws.mergeCells(`A${r}:D${r}`);

    const sc = wb.addWorksheet('Internal Scoring');
    sc.state = 'hidden';
    const scoring = [
      ['Reviewer scoring - internal only', ''],
      ['Criterion', 'Weight'],
      ['Does the vendor retain audit logs long enough for our investigations?', '3'],
      ['Is EU residency available for the plan we intend to buy?', '3'],
      ['Would we need to buy add-ons to meet the SSO requirement?', '2'],
    ];
    scoring.forEach((row, i) => {
      row.forEach((v, c) => {
        sc.getCell(i + 1, c + 1).value = v || null;
      });
    });
    await saveXlsx(`${base}/questionnaires/brisvale-saas-security-review.xlsx`, wb);
  }
}

// =======================================================================================
// ORG 2 - Brindlecote Hosting Ltd (managed hosting; Platinum / Silver support plans)
// =======================================================================================

async function buildBrindlecote(): Promise<void> {
  const base = 'brindlecote';

  await saveDocx(
    `${base}/knowledge/information-security-policy.docx`,
    'Brindlecote Hosting - Information Security Policy',
    'Approved policy ISP-07',
    [
      dTitle('Brindlecote Hosting - Information Security Policy'),
      dMeta('Policy ISP-07 | Status: Approved | Effective: 2026-04-01 | Review by: 2027-04-01'),
      dH1('Assurance'),
      dP('SOC 2 Type I report completed in 2026; Type II audit in progress.'),
      dP('The SOC 2 Type II audit observation period ends on 2027-03-31.'),
      dH1('Access control'),
      dP('User passwords must be at least 14 characters long.'),
      dP('Multi-factor authentication is mandatory for all administrative access.'),
      dP('Privileged access is reviewed every quarter.'),
      dH1('Backups'),
      dP('Customer backups for Managed Private Cloud are retained for 35 days.'),
      dP('Backups are encrypted with AES-256 before they leave the source host.'),
      dH1('Incident management'),
      dP("Security incidents affecting customer data are notified within the timeframe of the customer's support plan."),
      dP("Notifications are sent by email to the customer's registered security contact."),
      dH1('Customer testing'),
      dP("Customers may penetration test their own environment with five working days' notice."),
    ],
  );

  {
    const { doc, fonts } = await createPdf('Brindlecote Hosting - Service Level Agreement 2026', 'Approved SLA');
    const p1 = doc.addPage(A4);
    const f = new Flow(p1, fonts);
    f.line('Brindlecote Hosting - Service Level Agreement 2026', { size: 16, bold: true, color: ACCENT });
    f.line('Status: Approved | Effective: 2026-02-01 | Review by: 2027-02-01', { size: 9, color: MUTED });
    f.heading('Managed Private Cloud');
    f.gap(4);
    drawTable(f, [170, 313], [
      ['Commitment', 'Managed Private Cloud target'],
      ['Availability', '99.95% availability per calendar month'],
      ['Recovery point objective', 'RPO of 15 minutes for Managed Private Cloud'],
      ['Recovery time objective', 'RTO of 4 hours for Managed Private Cloud'],
    ]);
    f.line('Service credits apply when monthly availability falls below 99.95%.');
    f.heading('Managed Backup');
    f.line('Managed Backup has a recovery point objective (RPO) of 24 hours.');
    f.line('Managed Backup restores are completed within 8 hours of request.');
    f.heading('Support plans');
    f.line('Two support plans are offered: Platinum and Silver.');
    f.line('Plan-specific notification times are listed in the support plan schedule.');
    footer(p1, fonts, 'Brindlecote Hosting Ltd - brindlecote.example');
    await savePdf(`${base}/knowledge/service-level-agreement-2026.pdf`, doc);
  }

  writeOut(
    `${base}/knowledge/backup-standard-v2.md`,
    textFile([
      '# Backup Standard v2.0',
      '',
      'Status: Approved',
      'Effective: 2026-06-01',
      'Review by: 2027-06-01',
      'Supersedes: Backup Standard v1.0',
      'Applies to: Managed Private Cloud',
      '',
      '## Frequency',
      '',
      'Managed Private Cloud backups run every 6 hours.',
      '',
      '## Retention',
      '',
      'Managed Private Cloud backups are retained for 14 days.',
      '',
      '## Location',
      '',
      'Backup copies are stored in our Leeds data centre, separate from production in Manchester.',
      '',
      '## Restore testing',
      '',
      'A sample restore is tested every month for each customer environment.',
    ]),
  );

  writeOut(
    `${base}/knowledge/backup-standard-v1.txt`,
    textFile([
      'BACKUP STANDARD v1.0',
      'Status: Approved',
      'Effective: 2024-05-01',
      'Review by: 2027-01-31',
      'Applies to: Managed Private Cloud',
      '',
      'Managed Private Cloud backups run once every 24 hours.',
      'Backup copies are stored in our Leeds data centre.',
    ]),
  );

  writeOut(
    `${base}/knowledge/support-plans.csv`,
    csvFile([
      ['Plan', 'Support hours', 'Security incident notification', 'Priority 1 response'],
      ['Platinum', '24x7x365 support for all priorities', 'Customers notified of security incidents within 2 hours', '15 minutes'],
      [
        'Silver',
        'Business hours support, 08:00-18:00 UK time, weekdays',
        'Customers notified of security incidents within 24 hours',
        '4 business hours',
      ],
    ]),
  );

  {
    const { doc, fonts } = await createPdf('Brindlecote Hosting - Sales Deck Q3 2026', 'Sales enablement');
    const p1 = doc.addPage(A4);
    const f = new Flow(p1, fonts);
    f.gap(40);
    f.line('Brindlecote Hosting', { size: 26, bold: true, color: ACCENT });
    f.line('Hosting your board can stop worrying about', { size: 14, color: MUTED });
    f.gap(30);
    f.line('SOC 2 Type II certified infrastructure', { size: 18, bold: true });
    f.gap(8);
    f.line('100% uptime for Managed Private Cloud', { size: 18, bold: true });
    f.gap(8);
    f.line('Zero data loss with continuous replication', { size: 18, bold: true });
    footer(p1, fonts, 'Sales enablement material - not reviewed by Compliance - slide 1');
    const p2 = doc.addPage(A4);
    const g = new Flow(p2, fonts);
    g.line('Why customers switch to Brindlecote', { size: 20, bold: true, color: ACCENT });
    g.gap(20);
    g.line('Every customer hears about an incident within 1 hour', { size: 14 });
    g.line('UK data centres in Manchester and Leeds', { size: 14 });
    g.line('Engineers who answer the phone', { size: 14 });
    footer(p2, fonts, 'Sales enablement material - not reviewed by Compliance - slide 2');
    await savePdf(`${base}/knowledge/sales-deck-q3-2026.pdf`, doc);
  }

  // --- questionnaire: fennick-vale-hosting-due-diligence.docx ---------------------------
  const W = [900, 5400, 3000];
  const hdr: DocxRow = { cells: ['ID', 'Question', 'Response'], header: true };
  const q = (id: string, text: string): DocxRow => ({ cells: [id, text, ''] });
  const span = (text: string): DocxRow => ({ cells: [text], span: true });
  await saveDocx(
    `${base}/questionnaires/fennick-vale-hosting-due-diligence.docx`,
    'Fennick Vale Housing Trust - Hosting Supplier Due Diligence',
    'Supplier questionnaire',
    [
      dTitle('Fennick Vale Housing Trust - Hosting Supplier Due Diligence'),
      dMeta('Supplier: Brindlecote Hosting Ltd | Reference FVHT-PROC-2026-114'),
      dP('Please complete every Response cell and return this document to procurement@fennickvale.example by 2027-01-15.'),
      dP('Do you need more time? Contact the procurement team before the deadline.'),
      dP('Our support plan has not yet been chosen.'),
      dH1('Part 1 - Assurance and access control'),
      dTable(W, [
        hdr,
        q('1', 'Are you SOC 2 Type II certified?'),
        q('2', 'Has a SOC 2 Type I report been completed?'),
        q('3', 'Please provide a copy of your current SOC 2 Type II report.'),
        q('4', 'What is the minimum password length for user accounts?'),
        q('5', 'Do you require passwords of at least 12 characters?'),
        q('6', 'Is multi-factor authentication mandatory for administrative access?'),
        q('7', 'Do you hold ISO 27001 certification?'),
      ]),
      dH1('Part 2 - Availability, recovery and backups'),
      dTable(W, [
        hdr,
        span('Availability and recovery'),
        q('8', 'What monthly availability do you commit to for Managed Private Cloud?'),
        q('9', 'Do you guarantee 99.99% availability for Managed Private Cloud?'),
        q('10', 'What is your recovery point objective (RPO) for Managed Private Cloud?'),
        q('11', 'Is your RTO under 4 days?'),
        q('12', 'Can Managed Private Cloud be restored within 240 minutes of a major outage?'),
        span('Backups'),
        q('13', 'How often are Managed Private Cloud backups taken?'),
        q('14', 'How long are Managed Private Cloud backups retained?'),
        q('15', 'Are backups stored in a different data centre from production?'),
        q('16', 'Are backups encrypted?'),
        q('17', 'What is the recovery point objective for Managed Backup?'),
      ]),
      dH1('Part 3 - Incidents and support'),
      dTable(W, [
        hdr,
        q('18', 'On the Platinum support plan, within how many hours are customers notified of a security incident?'),
        q('19', 'On the Silver support plan, within how many hours are customers notified of a security incident?'),
        q('20', 'Do you notify every customer of a security incident within 24 hours?'),
        q('21', 'Do you notify every customer of a security incident within 4 hours?'),
        q('22', 'Is 24x7 support available?'),
      ]),
      dH1('Part 4 - Narrative responses'),
      dP('Answer each numbered question below in full.'),
      dP('23. Describe your backup arrangements for Managed Private Cloud, including frequency, retention and location.'),
      dP('Response:'),
      dP('24. State the recovery time objective for Managed Private Cloud in hours.'),
      dP('Response:'),
      dP('25. Describe how and within what timeframe a Silver plan customer is notified of a security incident.'),
      dP('Response:'),
      dP('26. Do you permit customers to penetration test their hosted environment? If yes, state any notice period.'),
      dP('Response:'),
      dP('27. Do you hold cyber liability insurance? If yes, state the cover limit.'),
      dP('Response:'),
      dH1('Declaration'),
      dP('I confirm that the responses in this document are accurate to the best of my knowledge.'),
      dP('Signed: ____________________  Role: ____________________  Date: __________'),
    ],
  );
}

// =======================================================================================
// ORG 3 - Corriebeck Analytics Ltd (small analytics agency; diverse answer types)
// =======================================================================================

async function buildCorriebeck(): Promise<void> {
  const base = 'corriebeck';

  writeOut(
    `${base}/knowledge/agency-profile.md`,
    textFile([
      '# Corriebeck Analytics Ltd - Agency Profile',
      '',
      'Status: Approved',
      'Effective: 2026-08-01',
      'Review by: 2027-08-01',
      '',
      '## Company',
      '',
      'Corriebeck Analytics Ltd was incorporated in Scotland on 2019-04-02.',
      'We employ 18 full-time staff across analytics, engineering and operations.',
      'Corriebeck Analytics is a small data analytics and dashboard agency.',
      '',
      '## Insurance',
      '',
      'Professional indemnity insurance cover is GBP 2,000,000 per claim.',
      '',
      '## Roles',
      '',
      'The Head of Operations acts as our data protection lead.',
      'Security questions can be sent to security@corriebeck.example.',
    ]),
  );

  await saveDocx(
    `${base}/knowledge/information-security-policy.docx`,
    'Corriebeck Analytics - Information Security Policy',
    'Approved policy v3.1',
    [
      dTitle('Corriebeck Analytics - Information Security Policy'),
      dMeta('Version 3.1 | Status: Approved | Effective: 2026-02-10 | Review by: 2027-02-10'),
      dH1('Policy governance'),
      dP('This policy is reviewed at least annually by the Head of Operations.'),
      dP('The last review of this policy was completed on 2026-02-10.'),
      dH1('Encryption'),
      dP('Client data is encrypted at rest using AES-256 full-disk and database encryption.'),
      dP('Laptops use full-disk encryption managed by our device management service.'),
      dH1('Authentication'),
      dP('Staff accounts require an authenticator app or a hardware security key.'),
      dP('SMS codes are not accepted as a second factor.'),
      dH1('Training'),
      dP('All staff complete security awareness training at induction and every quarter.'),
      dP('Training completion is tracked in the staff training register.'),
      dH1('Business continuity'),
      dP('A business continuity plan is maintained for client delivery.'),
      dP('The business continuity plan was last tested on 2026-05-20.'),
      dP('Project workspaces are backed up nightly to a separate storage account.'),
      dH1('Certification'),
      dP('Corriebeck Analytics does not hold ISO 27001 certification.'),
    ],
  );

  {
    const { doc, fonts } = await createPdf('Penetration Test Summary - Corriebeck Analytics Ltd', 'Executive summary');
    const p1 = doc.addPage(A4);
    const f = new Flow(p1, fonts);
    f.line('Penetration Test Summary - Corriebeck Analytics Ltd', { size: 16, bold: true, color: ACCENT });
    f.line('Executive summary for client distribution | Issued 2026-10-31', { size: 9, color: MUTED });
    f.heading('Engagement');
    f.line('Prepared by Halberry Thrane Security Ltd, an independent testing firm.');
    f.line('External test performed on 2026-09-16 against the client reporting portal.');
    f.line('Scope: client reporting portal, its public API and the staff sign-in page.');
    f.heading('Results');
    f.line('No critical or high severity findings were identified.');
    f.gap(4);
    drawTable(f, [90, 70, 323], [
      ['Severity', 'Findings', 'Status'],
      ['Critical', '0', 'None identified'],
      ['High', '0', 'None identified'],
      ['Medium', '2', 'Both remediated and retested by 2026-10-30'],
      ['Low', '4', 'Accepted or scheduled for Q1 2027'],
    ]);
    footer(p1, fonts, 'Halberry Thrane Security Ltd - halberry-thrane.example - summary only');
    await savePdf(`${base}/knowledge/pentest-summary-2026.pdf`, doc);
  }

  writeOut(
    `${base}/knowledge/data-handling-procedures.txt`,
    textFile([
      'CORRIEBECK ANALYTICS - CLIENT DATA HANDLING PROCEDURES',
      'Status: Approved',
      'Effective: 2026-03-15',
      'Review by: 2027-03-15',
      '',
      'Storage',
      "Client data is stored only in our cloud provider's London region.",
      'Client data is not transferred outside the United Kingdom.',
      '',
      'Subprocessors',
      'We use two subprocessors for client personal data:',
      '- Fernlow Hosting Ltd provides cloud infrastructure in London, United Kingdom.',
      '- Pellbrook Transfer Ltd provides secure file transfer from Manchester, United Kingdom.',
      '',
      'Retention',
      'Client datasets are deleted within 30 days of project close.',
      'Deletion is confirmed to the client in writing.',
    ]),
  );

  {
    const wb = newWorkbook();
    const ws = wb.addWorksheet('Summary');
    ws.columns = [{ width: 50 }, { width: 40 }];
    ws.getCell('A1').value = 'Staff security register - summary (as at 2026-11-01)';
    ws.getCell('A1').font = { bold: true };
    const rows = [
      ['Measure', 'Value'],
      ['Staff with completed background checks', '18 of 18 staff (100%)'],
      ['Security awareness training completion, Q3 2026', '18 of 18 staff completed training'],
      ['Hardware security keys issued', 'Issued to all 6 engineering staff'],
    ];
    rows.forEach((row, i) => {
      row.forEach((v, c) => {
        const cell = ws.getCell(i + 3, c + 1);
        cell.value = v;
        cell.border = BOX;
        if (i === 0) cell.font = { bold: true };
      });
    });
    await saveXlsx(`${base}/knowledge/staff-security-register.xlsx`, wb);
  }

  writeOut(
    `${base}/knowledge/questionnaire-answers-2025.csv`,
    csvFile([
      ['Question', 'Answer', 'Answered on'],
      ['Date of last penetration test', 'External penetration test completed on 2025-06-02.', '2025-07-01'],
      ['Security training frequency', 'All staff complete security awareness training once a year.', '2025-07-01'],
      ['Data deletion', 'Client datasets are deleted within 90 days of project close.', '2025-07-01'],
    ]),
  );

  // --- questionnaire: thornwick-supplier-questionnaire.csv ------------------------------
  const MC_SIZE = 'Micro (fewer than 10 staff); Small (10-49 staff); Medium (50-249 staff); Large (250+ staff)';
  writeOut(
    `${base}/questionnaires/thornwick-supplier-questionnaire.csv`,
    csvFile([
      ['Ref', 'Section', 'Question', 'Response type', 'Options', 'Response'],
      ['1.1', 'Organisation', 'Legal name of your organisation', 'Short text', '', ''],
      ['1.2', 'Organisation', 'Date of incorporation', 'Date (YYYY-MM-DD)', '', ''],
      ['1.3', 'Organisation', 'Number of full-time employees', '', '', ''],
      ['1.4', 'Organisation', 'Which of the following best describes your organisation?', 'Multiple choice', MC_SIZE, ''],
      ['1.5', 'Organisation', 'Name or role of your data protection lead', '', '', ''],
      ['2.1', 'Security governance', 'Do you have a documented information security policy?', 'Yes/No', '', ''],
      [
        '2.2',
        'Security governance',
        'Is your information security policy reviewed at least annually? If yes, give the date of the last review.',
        'Yes/No with explanation',
        '',
        '',
      ],
      ['2.3', 'Security governance', 'Do you encrypt client data at rest? If yes, describe the encryption used.', '', '', ''],
      ['2.4', 'Security governance', 'Do all staff complete security awareness training?', 'Yes/No', '', ''],
      [
        '2.5',
        'Security governance',
        'If you answered Yes to 2.4, describe how often training is completed and how completion is tracked.',
        'Free text',
        '',
        '',
      ],
      [
        '2.6',
        'Security governance',
        'Which second factors do staff use to sign in?',
        'Multiple choice',
        'SMS code; Authenticator app; Hardware security key; None',
        '',
      ],
      ['3.1', 'Testing', 'Have you had an independent penetration test in the last 12 months?', 'Yes/No', '', ''],
      ['3.2', 'Testing', 'Date of your most recent penetration test', '', '', ''],
      ['3.3', 'Testing', 'Attach your latest penetration test summary.', 'Attachment', '', ''],
      [
        '3.4',
        'Testing',
        'If you answered Yes to 3.1, how many critical or high severity findings remain open?',
        'Number',
        '',
        '',
      ],
      ['3.5', 'Testing', 'Do you hold ISO 27001 certification? If yes, attach the certificate.', '', '', ''],
      ['4.1', 'Data protection', 'Where is client data stored?', 'Multiple choice', 'UK only; UK and EEA; United States; Other', ''],
      ['4.2', 'Data protection', 'Do you use subprocessors to process client personal data?', 'Yes/No', '', ''],
      [
        '4.3',
        'Data protection',
        'If you answered Yes to 4.2, list each subprocessor, its service and its location.',
        '',
        '',
        '',
      ],
      ['4.4', 'Data protection', 'How many days after project close is client data deleted?', 'Number', '', ''],
      ['4.5', 'Data protection', 'Is client data transferred outside the United Kingdom?', '', '', ''],
      [
        '5.1',
        'Continuity',
        'Do you have a business continuity plan? If yes, state when it was last tested.',
        'Yes/No with explanation',
        '',
        '',
      ],
      ['5.2', 'Continuity', 'How often are project workspaces backed up?', '', '', ''],
      ['5.3', 'Continuity', 'Professional indemnity insurance cover per claim (GBP)', 'Number', '', ''],
      [
        '5.4',
        'Continuity',
        'Describe any personal data breaches in the last three years, including any reported to a regulator.',
        'Free text',
        '',
        '',
      ],
      ['5.5', 'Continuity', 'Please confirm you will accept our standard supplier terms.', '', '', ''],
      [
        '5.6',
        'Continuity',
        'Rate the maturity of your data governance from 1 (initial) to 5 (optimised).',
        '',
        '1; 2; 3; 4; 5',
        '',
      ],
      ['6.1', 'Attachments', 'Attach a copy of your information security policy.', '', '', ''],
      ['', '', 'End of questionnaire. Please return this file to supplier-assurance@thornwick.example.', '', '', ''],
    ]),
  );
}

// =======================================================================================

async function validate(): Promise<void> {
  for (const rel of written) {
    const bytes = readFileSync(join(ROOT, rel));
    const sha = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    let info = '';
    if (rel.endsWith('.pdf')) {
      info = `${(await PDFDocument.load(bytes)).getPageCount()} pages`;
    } else if (rel.endsWith('.xlsx')) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(bytes as unknown as ArrayBuffer);
      info = wb.worksheets.map((s) => `${s.name}${s.state === 'hidden' ? ' (hidden)' : ''}:${s.rowCount}r`).join(', ');
    } else if (rel.endsWith('.docx')) {
      const xml = unzipSync(new Uint8Array(bytes))['word/document.xml'];
      if (!xml) throw new Error(`${rel}: missing word/document.xml`);
      info = `${(new TextDecoder().decode(xml).match(/<w:p[ >]/g) ?? []).length} paragraphs`;
    } else {
      info = `${bytes.toString('utf8').split('\n').length - 1} lines`;
    }
    console.log(`${sha}  ${rel.padEnd(70)} ${info}`);
  }
}

async function main(): Promise<void> {
  for (const org of ['quillmere', 'brindlecote', 'corriebeck']) {
    for (const sub of ['knowledge', 'questionnaires']) {
      rmSync(join(ROOT, org, sub), { recursive: true, force: true });
    }
  }
  await buildQuillmere();
  await buildBrindlecote();
  await buildCorriebeck();
  await validate();
  console.log(`\n${written.length} files written. expected.json, README.md and FROZEN.sha256 are hand-authored.`);
}

await main();
