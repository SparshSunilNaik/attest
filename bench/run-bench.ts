/**
 * Performance benchmark on synthetic, fictional inputs (generated at run time, never committed).
 * Records OBSERVED wall time and peak resident memory per phase. Model inference is not measured
 * because no local model is installed (reported separately when available).
 *
 *   node bench/run-bench.ts
 */
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { Document, Packer, Paragraph, HeadingLevel, Table, TableRow, TableCell, TextRun } from 'docx';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createContext } from '../server/src/main.ts';
import { createWorkspace } from '../server/src/services/workspaces.ts';
import { importDocument } from '../server/src/services/documents.ts';
import { attachQuestionnaire, createProject, listQuestions } from '../server/src/services/projects.ts';
import { search } from '../server/src/retrieval/search.ts';
import { assessQuestion } from '../server/src/answer/assess.ts';
import { ACK_NOT_FULLY_SUPPORTED, approvalBarrier } from '../server/src/answer/verify.ts';
import { draftExtractive } from '../server/src/answer/draft.ts';
import { answerView, decide } from '../server/src/review/service.ts';
import { createExport } from '../server/src/export/service.ts';

const ROOT = new URL('..', import.meta.url).pathname;
const TOPICS = ['encryption at rest uses AES-256 for all customer databases', 'backups run every 4 hours and are retained for 35 days', 'multi-factor authentication is required for administrators', 'incident notification occurs within 48 hours of confirmation', 'access reviews are performed quarterly by system owners', 'logs are retained for 13 months in a separate account', 'vulnerability scans run weekly against production', 'disaster recovery is tested twice a year', 'subprocessors are listed in the data processing addendum', 'support is available from 08:00 to 18:00 on business days'];
const sentence = (i: number) => `Clause ${i}: the fictional company states that ${TOPICS[i % TOPICS.length]} for service area ${i % 37}, subject to review ${1 + (i % 9)}.`;

let peak = 0;
const sampler = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 25);
async function phase<T>(name: string, fn: () => Promise<T>, results: Record<string, unknown>[], extra: (r: T) => Record<string, unknown> = () => ({})) {
  peak = process.memoryUsage().rss;
  const t0 = performance.now();
  const r = await fn();
  const ms = Math.round(performance.now() - t0);
  const row = { phase: name, ms, peakRssMb: Math.round(peak / 1048576), ...extra(r) };
  results.push(row);
  console.log(JSON.stringify(row));
  return r;
}

async function makeDocx(paragraphs: number): Promise<Uint8Array> {
  const children: (Paragraph | Table)[] = [];
  for (let i = 0; i < paragraphs; i++) {
    if (i % 40 === 0) children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(`Section ${i / 40 + 1}`)] }));
    children.push(new Paragraph({ children: [new TextRun(sentence(i) + ' ' + sentence(i + 1))] }));
    if (i % 200 === 199) children.push(new Table({ rows: Array.from({ length: 12 }, (_, r) => new TableRow({ children: ['Control', 'Owner', 'Frequency'].map((h, c) => new TableCell({ children: [new Paragraph(r === 0 ? h : `${h} value ${i}-${r}-${c}`)] })) })) }));
  }
  return new Uint8Array(await Packer.toBuffer(new Document({ sections: [{ children }] })));
}

async function makeXlsx(sheets: number, rows: number): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  for (let s = 0; s < sheets; s++) {
    const ws = wb.addWorksheet(`Register ${s + 1}`);
    ws.addRow(['ID', 'Control', 'Statement', 'Owner']);
    for (let r = 0; r < rows; r++) ws.addRow([`C-${s}-${r}`, `Control ${r}`, sentence(s * rows + r), `Team ${r % 7}`]);
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

async function makePdf(pages: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let p = 0; p < pages; p++) {
    const page = pdf.addPage([612, 792]);
    page.drawText(`Chapter ${p + 1}`, { x: 50, y: 740, size: 16, font });
    for (let l = 0; l < 40; l++) page.drawText(sentence(p * 40 + l).slice(0, 95), { x: 50, y: 710 - l * 16, size: 9, font });
  }
  return pdf.save();
}

async function makeQuestionnaire(n: number): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Questionnaire');
  ws.addRow(['ID', 'Question', 'Response type', 'Answer', 'Comments']);
  const stems = ['Describe how %s.', 'Do you confirm that %s?', 'How often %s?', 'Explain whether %s.'];
  for (let i = 0; i < n; i++) {
    if (i % 25 === 0) { const r = ws.addRow([`Section ${i / 25 + 1}`]); ws.mergeCells(r.number, 1, r.number, 5); }
    ws.addRow([`Q${i + 1}`, stems[i % 4]!.replace('%s', TOPICS[i % TOPICS.length]!), i % 4 === 1 ? 'Yes/No' : 'Free text', '', '']);
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

const dir = mkdtempSync(join(tmpdir(), 'attest-bench-'));
const ctx = createContext({ dataDir: dir, today: '2026-12-09', ollamaUrl: 'http://127.0.0.1:9', parseTimeoutMs: 300_000, parseMemoryMb: 1024 });
ctx.jobs.start();
const results: Record<string, unknown>[] = [];
const dbSize = () => { let s = 0; for (const f of ['attest.sqlite', 'attest.sqlite-wal']) { try { s += statSync(join(dir, f)).size; } catch { /* */ } } return Math.round(s / 1024); };
try {
  const ws = createWorkspace(ctx, { name: 'Bench Co (fictional)', reviewerName: 'Bench' });
  const docx = await makeDocx(4000);
  const xlsx = await makeXlsx(10, 1500);
  const pdf = await makePdf(200);
  console.log(`Inputs: DOCX ${(docx.length / 1048576).toFixed(2)} MB (4,000 paragraphs + tables), XLSX ${(xlsx.length / 1048576).toFixed(2)} MB (10 sheets × 1,500 rows), PDF ${(pdf.length / 1048576).toFixed(2)} MB (200 pages)`);

  for (const [name, bytes, file] of [['Import moderately large DOCX', docx, 'big.docx'], ['Import multi-sheet XLSX', xlsx, 'register.xlsx'], ['Import 200-page PDF', pdf, 'long.pdf']] as const) {
    await phase(name, async () => { importDocument(ctx, { workspaceId: ws.id, role: 'knowledge', fileName: file, bytes, authority: 'approved_policy' }); await ctx.jobs.whenIdle(); }, results, () => ({ dbKb: dbSize() }));
  }
  const passages = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM passages WHERE indexed = 1')!.n;
  console.log(`Indexed passages: ${passages}`);

  const queries = Array.from({ length: 200 }, (_, i) => `${['How', 'Do you', 'Describe', 'What'][i % 4]} ${TOPICS[i % TOPICS.length]!.split(' ').slice(0, 4).join(' ')}?`);
  await phase(`Retrieval: 200 queries over ${passages} passages`, async () => {
    const times: number[] = [];
    for (const q of queries) { const t = performance.now(); await search(ctx, ws.id, q, { limit: 8 }); times.push(performance.now() - t); }
    times.sort((a, b) => a - b);
    return times;
  }, results, (t) => ({ p50ms: +t[Math.floor(t.length * 0.5)]!.toFixed(1), p95ms: +t[Math.floor(t.length * 0.95)]!.toFixed(1), maxMs: +t[t.length - 1]!.toFixed(1) }));
  await phase('Evidence assessment: 100 questions', async () => { for (const q of queries.slice(0, 100)) await assessQuestion(ctx, ws.id, { text: q, type: 'long_text' }, { scope: null }); }, results);

  const replaced = await makeDocx(4000);
  const docId = ctx.db.get<{ id: string }>("SELECT id FROM documents WHERE name = 'big'")!.id;
  await phase('Incremental reindex: replace the large DOCX', async () => { importDocument(ctx, { workspaceId: ws.id, role: 'knowledge', fileName: 'big.docx', bytes: new Uint8Array([...replaced.slice(0, replaced.length)]), replaceDocumentId: docId }); await ctx.jobs.whenIdle(); }, results, () => ({ dbKb: dbSize() }));

  for (const n of [100, 500]) {
    const proj = createProject(ctx, ws.id, { name: `Q${n}` });
    const qx = await makeQuestionnaire(n);
    await phase(`Questionnaire import + extraction: ${n} questions`, async () => { attachQuestionnaire(ctx, ws.id, proj.id, `q${n}.xlsx`, qx); await ctx.jobs.whenIdle(); return listQuestions(ctx, ws.id, proj.id).length; }, results, (c) => ({ extracted: c }));
    const qs = listQuestions(ctx, ws.id, proj.id);
    await phase(`Draft from evidence (no AI): ${n} questions`, async () => { for (const q of qs) await draftExtractive(ctx, ws.id, q.id); }, results, () => ({ perQuestionMs: undefined }));
    // Drafts that are not answers (confirmation-only, undecided Yes/No, team notes) cannot be approved; they are skipped and counted.
    await phase(`Approve ${n} revisions`, async () => {
      let approved = 0;
      for (const q of qs) { const v = answerView(ctx, ws.id, q.id); if (approvalBarrier({ questionType: q.type, yesNo: v.current!.yesNo, text: v.current!.text, claims: v.current!.verification.claims })) continue; approved++; decide(ctx, ws.id, q.id, { revisionId: v.current!.id, textHash: v.current!.textHash, decision: 'approved', acknowledge: [...v.current!.verification.warnings.filter((w) => w.severity === 'blocker').map((w) => w.code), ...(v.current!.supportState === 'supported' ? [] : [ACK_NOT_FULLY_SUPPORTED])] }); }
      return approved;
    }, results, (approved) => ({ approved }));
    await phase(`Question list with answer summaries (review queue): ${n} questions`, async () => listQuestions(ctx, ws.id, proj.id).filter((q) => q.answer).length, results, (withAnswer) => ({ withAnswer }));
    await phase(`Studio API: open ${Math.min(n, 100)} questions (answer + evidence)`, async () => {
      const t: number[] = [];
      for (const q of qs.slice(0, 100)) { const s = performance.now(); answerView(ctx, ws.id, q.id); await assessQuestion(ctx, ws.id, { text: q.text, type: q.type }, { scope: null }); t.push(performance.now() - s); }
      return t.sort((a, b) => a - b);
    }, results, (t) => ({ p50ms: +t[Math.floor(t.length / 2)]!.toFixed(1), p95ms: +t[Math.floor(t.length * 0.95)]!.toFixed(1) }));
    for (const kind of ['csv', 'xlsx', 'docx', 'xlsx_writeback'] as const) {
      await phase(`Export ${kind}: ${n} reviewed answers`, () => createExport(ctx, ws.id, proj.id, kind, 'approved_only'), results, (r) => ({ bytes: r.size, ...(kind === 'xlsx_writeback' ? { fidelityOk: (r.summary as unknown as { fidelity: { ok: boolean } }).fidelity.ok } : {}) }));
    }
  }

  await phase('Simultaneous: 4 imports + 50 searches in parallel', async () => {
    const imports = [0, 1, 2, 3].map(async (i) => importDocument(ctx, { workspaceId: ws.id, role: 'knowledge', fileName: `par${i}.docx`, bytes: await makeDocx(600 + i) }));
    await Promise.all(imports);
    const t = performance.now();
    await Promise.all(queries.slice(0, 50).map((q) => search(ctx, ws.id, q)));
    const searchMs = performance.now() - t;
    await ctx.jobs.whenIdle();
    return searchMs;
  }, results, (s) => ({ searchesWhileIndexingMs: Math.round(s) }));

  const report = { at: new Date().toISOString(), machine: { cpus: cpus()[0]?.model, cores: cpus().length, memGb: Math.round(totalmem() / 1073741824), node: process.version }, passages, finalDbKb: dbSize(), modelInference: 'not measured: no local model installed', results };
  mkdirSync(join(ROOT, 'bench', 'results'), { recursive: true });
  const out = join(ROOT, 'bench', 'results', `bench-${report.at.replace(/[:.]/g, '-')}.json`);
  writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(`\nFinal database size ${report.finalDbKb} KB · written ${out.replace(ROOT, '')}`);
} finally {
  clearInterval(sampler);
  await ctx.jobs.stop();
  ctx.db.close();
  rmSync(dir, { recursive: true, force: true });
}
