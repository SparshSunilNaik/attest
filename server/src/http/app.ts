import { Hono, type Context } from 'hono';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { Ctx } from '../context.ts';
import { AppError, badRequest, notFound } from '../util/errors.ts';
import * as W from '../services/workspaces.ts';
import * as D from '../services/documents.ts';
import * as P from '../services/projects.ts';
import * as R from '../review/service.ts';
import { search } from '../retrieval/search.ts';
import { assessForQuestion, draftExtractive, draftWithModel, previewModelDraft } from '../answer/draft.ts';
import { buildIndex, deleteIndex, embeddingStatus } from '../retrieval/semantic.ts';
import { batchView, cancelBatch, createBatch, listBatches, pauseBatch, planBatch, resumeBatch, retryBatch } from '../answer/batch.ts';
import { findDisagreements } from '../retrieval/disagreements.ts';
import { vaultCoverage } from '../services/coverage.ts';
import { CONNECTION_TEST, aiStatus, connectionTest, keyStatus, recheckFree, refreshCatalog, removeApiKey, resumeAfterHalt, setApiKey, updateAiSettings } from '../providers/service.ts';
import { deliveryPreflight, createExport, exportFile, listExports, EXPORT_KINDS, EXPORT_POLICIES, EXPORT_PURPOSES, purposeFromPolicy, type ExportPurpose } from '../export/service.ts';
import { createBackup, listBackups, verifyBackup } from '../backup/backup.ts';
import { attachSampleQuestionnaire, loadSampleCompany } from '../services/sample.ts';
import { SCHEMA_VERSION } from '../db/migrations.ts';
import { pj } from '../db/index.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

/** Parse a JSON body with a schema; never echo the body back in errors. */
async function body<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<z.infer<T>> {
  const len = Number(c.req.header('content-length') ?? 0);
  if (len > 2 * 1024 * 1024) throw new AppError(413, 'too_large', 'Request body is too large.');
  let raw: unknown;
  try { raw = await c.req.json(); } catch { throw badRequest('The request body must be JSON.'); }
  const r = schema.safeParse(raw);
  if (!r.success) throw badRequest('The request is invalid.', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return r.data;
}

const optStr = z.string().max(4000).optional();
const nullableStr = z.string().max(200).nullable().optional();

export function createApp(ctx: Ctx) {
  const app = new Hono();
  const port = ctx.config.port;
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, '127.0.0.1:5317', 'localhost:5317', '127.0.0.1:5318', 'localhost:5318']);
  const allowedOrigins = new Set([...allowedHosts].map((h) => `http://${h}`));

  app.use('*', async (c, next) => {
    // DNS-rebinding protection: only loopback Host headers are served.
    const host = c.req.header('host') ?? '';
    if (!allowedHosts.has(host)) {
      return c.json({ error: { code: 'bad_host', message: 'Attest only serves requests addressed to this machine.' } }, 421);
    }
    const method = c.req.method;
    if (c.req.path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      // CSRF: a custom header cannot be sent cross-origin without a CORS preflight, which Attest never grants.
      if (c.req.header('x-attest-request') !== '1') return c.json({ error: { code: 'csrf', message: 'Missing request header.' } }, 403);
      const origin = c.req.header('origin');
      if (origin && !allowedOrigins.has(origin)) return c.json({ error: { code: 'bad_origin', message: 'Cross-origin requests are not allowed.' } }, 403);
    }
    if (method === 'OPTIONS') return c.body(null, 204);
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Frame-Options', 'DENY');
    c.header('Cross-Origin-Opener-Policy', 'same-origin');
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=()');
    if (c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-store');
  });

  app.onError((err, c) => {
    if (err instanceof AppError) return c.json({ error: { code: err.code, message: err.message, details: err.details ?? null } }, err.status as 400);
    // Never log request bodies or document content.
    console.error(`[attest] ${c.req.method} ${c.req.path} failed: ${err instanceof Error ? err.name + ': ' + err.message.slice(0, 200) : 'unknown'}`);
    return c.json({ error: { code: 'internal', message: 'Something went wrong. Nothing was changed if the action did not complete.' } }, 500);
  });

  const api = new Hono();

  api.get('/health', (c) => c.json({ ok: true }));
  api.get('/system', (c) => c.json({
    version: '0.1.0', schemaVersion: SCHEMA_VERSION, dataDir: ctx.config.dataDir, listening: `${ctx.config.host}:${ctx.config.port}`,
    encryption: 'Data is stored unencrypted in a private folder readable only by your macOS user account (permissions 0700/0600). Attest does not add its own encryption; use FileVault to encrypt the disk.',
    network: 'Attest listens on loopback only and makes no outbound connections except to a local Ollama on this machine, if you configure one.',
    maxUploadMb: Math.round(ctx.config.maxUploadBytes / 1048576),
  }));

  /* ------------------------------ Workspaces ------------------------------ */
  const wsBody = z.object({ name: z.string().max(120), description: optStr, products: z.array(z.string().max(80)).max(20).optional(), tiers: z.array(z.string().max(60)).max(20).optional(), regions: z.array(z.string().max(60)).max(20).optional(), reviewerName: z.string().max(80).optional() });
  api.get('/workspaces', (c) => c.json(W.listWorkspaces(ctx)));
  api.post('/workspaces', async (c) => c.json(W.createWorkspace(ctx, await body(c, wsBody)), 201));
  api.post('/workspaces/sample', async (c) => c.json(await loadSampleCompany(ctx), 201));
  api.get('/workspaces/:ws', (c) => c.json(W.getWorkspace(ctx, c.req.param('ws'))));
  api.patch('/workspaces/:ws', async (c) => c.json(W.updateWorkspace(ctx, c.req.param('ws'), await body(c, wsBody.partial()))));
  api.delete('/workspaces/:ws', (c) => c.json(W.deleteWorkspace(ctx, c.req.param('ws'))));
  api.get('/workspaces/:ws/audit', (c) => c.json(W.auditLog(ctx, c.req.param('ws'))));

  /* ------------------------------ Knowledge ------------------------------ */
  const readUpload = async (c: Context) => {
    const len = Number(c.req.header('content-length') ?? 0);
    if (len > ctx.config.maxUploadBytes + 64 * 1024) throw new AppError(413, 'too_large', `The file is larger than the ${Math.round(ctx.config.maxUploadBytes / 1048576)} MB limit.`);
    let form: FormData;
    try { form = await c.req.formData(); } catch { throw badRequest('Upload must be multipart/form-data.'); }
    const file = form.get('file');
    if (!file || typeof file === 'string') throw badRequest('No file was uploaded.');
    if (file.size > ctx.config.maxUploadBytes) throw new AppError(413, 'too_large', 'The file is too large.');
    const field = (k: string) => { const v = form.get(k); return typeof v === 'string' && v.trim() ? v.trim() : null; };
    return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), field };
  };
  const dateOk = (s: string | null) => (s && !/^\d{4}-\d{2}-\d{2}$/.test(s) ? (() => { throw badRequest('Dates must be YYYY-MM-DD.'); })() : s);

  api.get('/workspaces/:ws/documents', (c) => c.json(D.listDocuments(ctx, c.req.param('ws'), c.req.query('role') === 'questionnaire' ? 'questionnaire' : 'knowledge')));
  api.post('/workspaces/:ws/documents', async (c) => {
    const up = await readUpload(c);
    const authority = up.field('authority');
    if (authority && !D.AUTHORITIES.includes(authority as D.Authority)) throw badRequest('Unknown authority.');
    const res = D.importDocument(ctx, {
      workspaceId: c.req.param('ws'), role: 'knowledge', fileName: up.name, bytes: up.bytes,
      ...(authority ? { authority: authority as D.Authority } : {}), scope: up.field('scope'), effectiveDate: dateOk(up.field('effectiveDate')), reviewDate: dateOk(up.field('reviewDate')),
      ...(up.field('replaceDocumentId') ? { replaceDocumentId: up.field('replaceDocumentId')! } : {}),
    });
    return c.json({ documentId: res.document.id, revisionId: res.revision.id, jobId: res.jobId, deduplicated: res.deduplicated }, res.deduplicated ? 200 : 202);
  });
  api.get('/workspaces/:ws/coverage', (c) => c.json(vaultCoverage(ctx, c.req.param('ws'))));
  api.get('/workspaces/:ws/documents/:doc', (c) => c.json(D.documentDetail(ctx, c.req.param('ws'), c.req.param('doc'))));
  api.patch('/workspaces/:ws/documents/:doc', async (c) => {
    const b = await body(c, z.object({ name: z.string().min(1).max(200).optional(), authority: z.enum(D.AUTHORITIES).optional(), scope: nullableStr, effectiveDate: nullableStr, reviewDate: nullableStr, notes: optStr }));
    const patch: Parameters<typeof D.updateDocument>[3] = {};
    if (b.name !== undefined) patch.name = b.name;
    if (b.authority !== undefined) patch.authority = b.authority;
    if (b.scope !== undefined) patch.scope = b.scope;
    if (b.effectiveDate !== undefined) patch.effective_date = dateOk(b.effectiveDate ?? null);
    if (b.reviewDate !== undefined) patch.review_date = dateOk(b.reviewDate ?? null);
    if (b.notes !== undefined) patch.notes = b.notes;
    return c.json(D.updateDocument(ctx, c.req.param('ws'), c.req.param('doc'), patch));
  });
  api.delete('/workspaces/:ws/documents/:doc', (c) => c.json(D.deleteDocument(ctx, c.req.param('ws'), c.req.param('doc'))));
  api.get('/workspaces/:ws/revisions/:rev/segments', (c) => {
    const around = c.req.query('around');
    return c.json(D.revisionSegments(ctx, c.req.param('ws'), c.req.param('rev'), {
      offset: Math.max(0, Number(c.req.query('offset') ?? 0) || 0), limit: Math.min(200, Math.max(1, Number(c.req.query('limit') ?? 40) || 40)),
      ...(around !== undefined ? { around: Number(around) || 0 } : {}),
    }));
  });
  api.get('/workspaces/:ws/revisions/:rev/original', (c) => {
    const rev = ctx.db.get<D.RevisionRow>('SELECT * FROM document_revisions WHERE id = ? AND workspace_id = ?', c.req.param('rev'), c.req.param('ws'));
    if (!rev) throw notFound('Revision');
    const bytes = ctx.blobs.read(rev.blob_path);
    return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': contentDisposition(rev.original_name), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } });
  });
  api.get('/workspaces/:ws/passages/:pid', (c) => {
    const p = ctx.db.get<{ id: number; document_id: string; revision_id: string; seg_start: number; seg_end: number; heading: string | null; loc: string; indexed: number }>(
      'SELECT * FROM passages WHERE id = ? AND workspace_id = ?', Number(c.req.param('pid')), c.req.param('ws'));
    if (!p) throw notFound('Passage');
    return c.json({ id: p.id, documentId: p.document_id, revisionId: p.revision_id, segStart: p.seg_start, segEnd: p.seg_end, heading: p.heading, loc: pj(p.loc, {}), indexed: !!p.indexed, text: D.passageText(ctx, p) });
  });
  api.get('/workspaces/:ws/search', async (c) => {
    const q = (c.req.query('q') ?? '').slice(0, 1000);
    W.getWorkspace(ctx, c.req.param('ws'));
    const date = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
    const result = await search(ctx, c.req.param('ws'), q, {
      limit: Number(c.req.query('limit') ?? 12) || 12, scope: c.req.query('scope') || null, includeSuperseded: c.req.query('superseded') === '1',
      authorities: (c.req.query('authority') ?? '').split(',').filter((a) => D.AUTHORITIES.includes(a as D.Authority)),
      documentId: c.req.query('document') || null, effectiveFrom: date(c.req.query('from')), effectiveTo: date(c.req.query('to')), tier: c.req.query('tier')?.slice(0, 60) || null,
    });
    // Results that disagree are flagged, never resolved by rank.
    return c.json({ ...result, disagreements: findDisagreements(ctx, c.req.param('ws'), result.hits) });
  });
  api.get('/workspaces/:ws/revisions/:a/compare/:b', (c) => c.json(D.compareRevisions(ctx, c.req.param('ws'), c.req.param('a'), c.req.param('b'))));
  api.get('/activity', (c) => c.json(W.recentActivity(ctx, Math.min(40, Number(c.req.query('limit') ?? 12) || 12))));
  api.get('/workspaces/:ws/jobs', (c) => { W.getWorkspace(ctx, c.req.param('ws')); return c.json(ctx.jobs.list(c.req.param('ws')).map(presentJob)); });
  api.post('/workspaces/:ws/jobs/:id/cancel', (c) => {
    const job = ctx.jobs.get(c.req.param('id'));
    if (!job || job.workspace_id !== c.req.param('ws')) throw notFound('Job');
    return c.json({ cancelled: ctx.jobs.cancel(job.id) });
  });

  /* ------------------------------ Projects & intake ------------------------------ */
  const projBody = z.object({ name: z.string().max(200), client: z.string().max(200).optional(), productScope: nullableStr, tierScope: nullableStr, regionScope: nullableStr, dueDate: nullableStr });
  api.get('/workspaces/:ws/projects', (c) => c.json(P.listProjects(ctx, c.req.param('ws'))));
  api.post('/workspaces/:ws/projects', async (c) => c.json(P.createProject(ctx, c.req.param('ws'), await body(c, projBody)), 201));
  api.get('/workspaces/:ws/projects/:p', (c) => c.json(P.presentProject(ctx, P.getProject(ctx, c.req.param('ws'), c.req.param('p')))));
  api.patch('/workspaces/:ws/projects/:p', async (c) => c.json(P.updateProject(ctx, c.req.param('ws'), c.req.param('p'), await body(c, projBody.partial()))));
  api.delete('/workspaces/:ws/projects/:p', (c) => c.json(P.deleteProject(ctx, c.req.param('ws'), c.req.param('p'))));
  api.post('/workspaces/:ws/projects/:p/questionnaire', async (c) => {
    const up = await readUpload(c);
    const res = P.attachQuestionnaire(ctx, c.req.param('ws'), c.req.param('p'), up.name, up.bytes);
    return c.json({ documentId: res.document.id, revisionId: res.revision.id, jobId: res.jobId, deduplicated: res.deduplicated }, 202);
  });
  api.post('/workspaces/:ws/projects/:p/questionnaire/sample', (c) => {
    const w = W.getWorkspace(ctx, c.req.param('ws'));
    if (!w.isSample) throw badRequest('The sample questionnaire is only available in the sample workspace.');
    const res = attachSampleQuestionnaire(ctx, c.req.param('ws'), c.req.param('p'));
    return c.json({ documentId: res.document.id, revisionId: res.revision.id, jobId: res.jobId, deduplicated: res.deduplicated }, 202);
  });
  api.get('/workspaces/:ws/projects/:p/questions', (c) => c.json(P.listQuestions(ctx, c.req.param('ws'), c.req.param('p'), { includeRemoved: c.req.query('removed') === '1' })));
  api.post('/workspaces/:ws/projects/:p/questions', async (c) => {
    const b = await body(c, z.object({ text: z.string().min(1).max(4000), afterQuestionId: z.string().max(40).nullable().optional(), ref: nullableStr, section: nullableStr, type: z.enum(['yes_no', 'short_text', 'long_text', 'multiple_choice', 'numeric', 'date', 'attachment']).optional() }));
    return c.json(P.addQuestion(ctx, c.req.param('ws'), c.req.param('p'), b), 201);
  });
  api.post('/workspaces/:ws/projects/:p/questions/merge', async (c) => {
    const b = await body(c, z.object({ questionIds: z.array(z.string().max(40)).min(2).max(20), text: z.string().max(4000).optional() }));
    return c.json(P.mergeQuestions(ctx, c.req.param('ws'), b.questionIds, b.text));
  });
  api.get('/workspaces/:ws/projects/:p/edits', (c) => c.json(P.questionEdits(ctx, c.req.param('ws'), c.req.param('p'))));
  api.patch('/workspaces/:ws/questions/:q', async (c) => {
    const b = await body(c, z.object({ text: z.string().max(4000).optional(), ref: nullableStr, section: nullableStr, type: z.enum(['yes_no', 'short_text', 'long_text', 'multiple_choice', 'numeric', 'date', 'attachment']).optional(), options: z.array(z.string().max(200)).max(30).optional(), required: z.boolean().nullable().optional(), notes: optStr, explanationRequired: z.boolean().optional(), conditionalOn: nullableStr, scope: z.object({ product: nullableStr, tier: nullableStr, region: nullableStr }).optional() }));
    return c.json(P.updateQuestion(ctx, c.req.param('ws'), c.req.param('q'), b));
  });
  api.post('/workspaces/:ws/questions/:q/remove', (c) => c.json(P.removeQuestion(ctx, c.req.param('ws'), c.req.param('q'))));
  api.post('/workspaces/:ws/questions/:q/restore', (c) => c.json(P.removeQuestion(ctx, c.req.param('ws'), c.req.param('q'), true)));
  api.post('/workspaces/:ws/questions/:q/split', async (c) => c.json(P.splitQuestion(ctx, c.req.param('ws'), c.req.param('q'), (await body(c, z.object({ parts: z.array(z.string().max(4000)).min(2).max(10) }))).parts)));
  api.post('/workspaces/:ws/questions/:q/move', async (c) => c.json(P.moveQuestion(ctx, c.req.param('ws'), c.req.param('q'), (await body(c, z.object({ afterQuestionId: z.string().max(40).nullable() }))).afterQuestionId)));

  /* ------------------------------ Response studio ------------------------------ */
  api.get('/workspaces/:ws/questions/:q/answer', (c) => c.json(R.answerView(ctx, c.req.param('ws'), c.req.param('q'))));
  api.get('/workspaces/:ws/questions/:q/evidence', async (c) => {
    const { assessment } = await assessForQuestion(ctx, c.req.param('ws'), c.req.param('q'));
    return c.json(assessment);
  });
  api.post('/workspaces/:ws/questions/:q/draft', async (c) => {
    const b = await body(c, z.object({ mode: z.enum(['extractive', 'model']), previewHash: z.string().length(64).optional(), acknowledgeSensitive: z.boolean().optional() }));
    if (b.mode === 'model') return c.json(await draftWithModel(ctx, c.req.param('ws'), c.req.param('q'), { signal: c.req.raw.signal, ...(b.previewHash ? { previewHash: b.previewHash } : {}), ...(b.acknowledgeSensitive ? { acknowledgeSensitive: true } : {}) }));
    return c.json(await draftExtractive(ctx, c.req.param('ws'), c.req.param('q')));
  });
  const batchBody = z.object({ mode: z.enum(['extractive', 'model']), filter: z.enum(['unanswered', 'unapproved']) });
  api.post('/workspaces/:ws/projects/:p/batches/plan', async (c) => {
    const b = await body(c, batchBody);
    const { _internal, ...plan } = await planBatch(ctx, c.req.param('ws'), c.req.param('p'), b.mode, b.filter);
    void _internal;
    return c.json(plan);
  });
  api.post('/workspaces/:ws/projects/:p/batches', async (c) => c.json(await createBatch(ctx, c.req.param('ws'), c.req.param('p'), await body(c, batchBody.extend({ confirmHash: z.string().length(64), acknowledgeSensitive: z.boolean().optional() }))), 201));
  api.get('/workspaces/:ws/projects/:p/batches', (c) => c.json(listBatches(ctx, c.req.param('ws'), c.req.param('p'))));
  api.get('/workspaces/:ws/batches/:id', (c) => c.json(batchView(ctx, c.req.param('ws'), c.req.param('id'))));
  api.post('/workspaces/:ws/batches/:id/pause', (c) => c.json(pauseBatch(ctx, c.req.param('ws'), c.req.param('id'))));
  api.post('/workspaces/:ws/batches/:id/resume', (c) => c.json(resumeBatch(ctx, c.req.param('ws'), c.req.param('id'))));
  api.post('/workspaces/:ws/batches/:id/cancel', (c) => c.json(cancelBatch(ctx, c.req.param('ws'), c.req.param('id'))));
  api.post('/workspaces/:ws/batches/:id/retry', (c) => c.json(retryBatch(ctx, c.req.param('ws'), c.req.param('id'))));
  api.post('/workspaces/:ws/questions/:q/draft/preview', async (c) => c.json(await previewModelDraft(ctx, c.req.param('ws'), c.req.param('q'))));
  api.post('/workspaces/:ws/questions/:q/revisions', async (c) => {
    const b = await body(c, z.object({
      text: z.string().max(20000), yesNo: z.enum(['yes', 'no', 'partial', 'needs_confirmation']).nullable().optional(),
      evidencePassageIds: z.array(z.number().int().positive()).max(20).optional(), keepEvidence: z.boolean().optional(),
      removeEvidenceOrds: z.array(z.number().int().positive()).max(20).optional(), parentRevisionId: z.string().max(40).nullable().optional(),
    }));
    const ws = c.req.param('ws');
    const q = P.getQuestion(ctx, ws, c.req.param('q'));
    const carried = b.keepEvidence === false ? [] : R.carriedEvidence(ctx, q.current_answer_id).filter((_, i) => !(b.removeEvidenceOrds ?? []).includes(i + 1));
    const added: R.EvidenceInput[] = (b.evidencePassageIds ?? []).map((id) => ({ passageId: id }));
    return c.json(R.saveRevision(ctx, ws, q.id, { text: b.text, yesNo: b.yesNo ?? null, origin: 'manual', evidence: [...carried, ...added], parentRevisionId: b.parentRevisionId ?? null }));
  });
  api.get('/workspaces/:ws/answers/:id', (c) => c.json(R.revisionDetail(ctx, c.req.param('ws'), c.req.param('id'))));
  api.post('/workspaces/:ws/answers/:id/claims/:idx/links', async (c) => {
    const b = await body(c, z.object({ evidenceOrd: z.number().int().positive(), decision: z.enum(['confirmed', 'rejected']), note: z.string().max(500).optional() }));
    return c.json(R.recordClaimLink(ctx, c.req.param('ws'), c.req.param('id'), Number(c.req.param('idx')), b));
  });
  api.post('/workspaces/:ws/questions/:q/submit', (c) => c.json(R.submitForReview(ctx, c.req.param('ws'), c.req.param('q'))));
  api.post('/workspaces/:ws/questions/:q/decision', async (c) => {
    const b = await body(c, z.object({ revisionId: z.string().max(40), textHash: z.string().length(64), decision: z.enum(['approved', 'revision_requested']), note: z.string().max(2000).optional(), acknowledge: z.array(z.string().max(60)).max(20).optional() }));
    return c.json(R.decide(ctx, c.req.param('ws'), c.req.param('q'), b));
  });
  api.get('/workspaces/:ws/questions/:q/library-suggestions', (c) => {
    const q = P.getQuestion(ctx, c.req.param('ws'), c.req.param('q'));
    return c.json(R.suggestLibrary(ctx, c.req.param('ws'), q.text, 3));
  });
  api.post('/workspaces/:ws/questions/:q/library', async (c) => c.json(R.saveToLibrary(ctx, c.req.param('ws'), c.req.param('q'), await body(c, z.object({ scope: nullableStr, variants: z.array(z.string().max(1000)).max(20).optional() }))), 201));
  api.get('/workspaces/:ws/library', (c) => c.json(R.listLibrary(ctx, c.req.param('ws'), c.req.query('q') ?? undefined)));
  api.post('/workspaces/:ws/library/:id/use', async (c) => c.json(R.useLibraryEntry(ctx, c.req.param('ws'), (await body(c, z.object({ questionId: z.string().max(40) }))).questionId, c.req.param('id'))));
  api.post('/workspaces/:ws/library/:id/retire', (c) => c.json(R.retireLibraryEntry(ctx, c.req.param('ws'), c.req.param('id'))));

  /* ------------------------------ Delivery ------------------------------ */
  api.get('/workspaces/:ws/projects/:p/delivery', (c) => {
    const q = c.req.query('purpose') ?? (c.req.query('policy') === 'draft' ? 'internal' : 'client');
    return c.json(deliveryPreflight(ctx, c.req.param('ws'), c.req.param('p'), (EXPORT_PURPOSES as readonly string[]).includes(q) ? q as ExportPurpose : 'client'));
  });
  api.get('/workspaces/:ws/projects/:p/exports', (c) => c.json(listExports(ctx, c.req.param('ws'), c.req.param('p'))));
  api.post('/workspaces/:ws/projects/:p/exports', async (c) => {
    const b = await body(c, z.object({
      kind: z.enum(EXPORT_KINDS), purpose: z.enum(EXPORT_PURPOSES).optional(), policy: z.enum(EXPORT_POLICIES).optional(),
      evidence: z.array(z.object({ questionId: z.string().max(64), ord: z.number().int().min(1).max(99) })).max(2000).optional(),
      acknowledge: z.array(z.string().max(64)).max(20).optional(),
    }));
    const purpose: ExportPurpose = b.purpose ?? purposeFromPolicy(b.policy ?? 'approved_only');
    return c.json(await createExport(ctx, c.req.param('ws'), c.req.param('p'), b.kind, purpose, { ...(b.evidence ? { evidence: b.evidence } : {}), ...(b.acknowledge ? { acknowledge: b.acknowledge } : {}) }), 201);
  });
  api.get('/workspaces/:ws/exports/:id/download', (c) => {
    const f = exportFile(ctx, c.req.param('ws'), c.req.param('id'));
    return new Response(new Uint8Array(f.bytes), { headers: { 'Content-Type': f.mime, 'Content-Disposition': contentDisposition(f.fileName), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } });
  });

  /* ------------------------------ Model & system ------------------------------ */
  api.get('/model/status', async (c) => c.json(await ctx.ollama.status()));
  api.put('/model/settings', async (c) => {
    const b = await body(c, z.object({ chatModel: z.string().max(200).nullable().optional(), embedModel: z.string().max(200).nullable().optional(), semanticEnabled: z.boolean().optional() }));
    for (const m of [b.chatModel, b.embedModel]) if (m && /(^|[-:])cloud($|[-:])/i.test(m)) throw badRequest('Cloud-proxied models send data off this machine and cannot be used.');
    if (b.chatModel !== undefined) ctx.ollama.setSetting('ollama.chatModel', b.chatModel || null);
    if (b.embedModel !== undefined) ctx.ollama.setSetting('ollama.embedModel', b.embedModel || null);
    if (b.semanticEnabled !== undefined) ctx.ollama.setSetting('semantic.enabled', b.semanticEnabled ? '1' : '0');
    return c.json(await ctx.ollama.status());
  });
  api.post('/workspaces/:ws/reindex-semantic', (c) => { W.getWorkspace(ctx, c.req.param('ws')); return c.json(buildIndex(ctx, c.req.param('ws'), { provider: 'ollama' })); });
  // Semantic index: explicit build, status and deletion. Remote building needs Connected mode and its own consent.
  api.get('/workspaces/:ws/embeddings', (c) => { W.getWorkspace(ctx, c.req.param('ws')); return c.json(embeddingStatus(ctx, c.req.param('ws'))); });
  api.post('/workspaces/:ws/embeddings/build', async (c) => {
    W.getWorkspace(ctx, c.req.param('ws'));
    const b = await body(c, z.object({ provider: z.enum(['ollama', 'openrouter']), acceptConsentVersion: z.string().max(60).optional() }));
    return c.json(buildIndex(ctx, c.req.param('ws'), b));
  });
  api.delete('/workspaces/:ws/embeddings', (c) => { W.getWorkspace(ctx, c.req.param('ws')); return c.json(deleteIndex(ctx, c.req.param('ws'))); });
  /* ------------------------------ AI providers (optional) ------------------------------ */
  api.get('/ai/status', async (c) => c.json(await aiStatus(ctx)));
  api.put('/ai/settings', async (c) => {
    const b = await body(c, z.object({
      mode: z.enum(['private', 'connected']).optional(), provider: z.enum(['none', 'ollama', 'openrouter']).optional(), acceptConsentVersion: z.string().max(40).optional(),
      openrouter: z.object({
        model: z.string().max(200).nullable().optional(), embedModel: z.string().max(200).nullable().optional(), timeoutMs: z.number().optional(), maxOutputTokens: z.number().optional(),
        contextBudgetChars: z.number().optional(), maxEvidencePassages: z.number().optional(), retries: z.number().optional(), freeOnly: z.boolean().optional(), allowPaid: z.boolean().optional(), sessionBudgetUsd: z.number().optional(),
        dailyRequestLimit: z.number().optional(), denyDataCollection: z.boolean().optional(), zeroDataRetention: z.boolean().optional(), keyStorage: z.enum(['session', 'keychain']).optional(),
        redactSecrets: z.boolean().optional(), sendDocumentNames: z.boolean().optional(),
      }).optional(),
    }));
    return c.json(await updateAiSettings(ctx, b));
  });
  // The key is write-only: it is never returned, logged, stored in the database, or included in backups.
  api.post('/ai/key', async (c) => { const b = await body(c, z.object({ key: z.string().min(1).max(300), storage: z.enum(['session', 'keychain']) })); return c.json(await setApiKey(ctx, b.key, b.storage)); });
  api.delete('/ai/key', async (c) => c.json(await removeApiKey(ctx)));
  api.post('/ai/catalog/refresh', async (c) => c.json(await refreshCatalog(ctx, c.req.raw.signal)));
  // Free-only verification, connection test (fixed fictional text), OpenRouter's own key report, and the stop switch.
  api.post('/ai/free-check', async (c) => c.json(await recheckFree(ctx, c.req.raw.signal)));
  api.post('/ai/test', async (c) => c.json(await connectionTest(ctx, c.req.raw.signal)));
  api.get('/ai/test/text', (c) => c.json({ system: CONNECTION_TEST.system, user: CONNECTION_TEST.user }));
  api.post('/ai/key/status', async (c) => c.json(await keyStatus(ctx, c.req.raw.signal)));
  api.post('/ai/halt/clear', async (c) => c.json(await resumeAfterHalt(ctx)));
  api.get('/ai/catalog', (c) => {
    const q = (c.req.query('q') ?? '').toLowerCase().slice(0, 100);
    const cat = pj<{ fetchedAt: string | null; models: { id: string; name: string | null }[] }>(ctx.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'openrouter.catalog'")?.value, { fetchedAt: null, models: [] });
    const models = cat.models.filter((m) => !q || m.id.toLowerCase().includes(q) || (m.name ?? '').toLowerCase().includes(q)).slice(0, 60);
    return c.json({ fetchedAt: cat.fetchedAt, total: cat.models.length, models });
  });

  api.get('/backups', (c) => c.json(listBackups(ctx)));
  api.post('/backups', async (c) => c.json(await createBackup(ctx), 201));
  api.post('/backups/verify', async (c) => c.json(await verifyBackup(ctx, (await body(c, z.object({ name: z.string().max(200) }))).name)));

  app.route('/api', api);
  app.all('/api/*', (c) => c.json({ error: { code: 'not_found', message: 'Unknown endpoint.' } }, 404));

  if (ctx.config.staticDir) {
    const root = resolve(ctx.config.staticDir);
    app.get('*', (c) => {
      const rel = decodeURIComponent(new URL(c.req.url).pathname).replace(/^\/+/, '');
      let file = resolve(root, rel || 'index.html');
      if (!file.startsWith(root + sep) && file !== root) return c.text('Not found', 404);
      if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
      const type = MIME[extname(file)] ?? 'application/octet-stream';
      const headers: Record<string, string> = { 'Content-Type': type, 'Content-Security-Policy': CSP };
      headers['Cache-Control'] = file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache';
      return new Response(readFileSync(file), { headers });
    });
  }
  return app;
}

export function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\;\r\n]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function presentJob(j: ReturnType<Ctx['jobs']['list']>[number]) {
  return { id: j.id, kind: j.kind, status: j.status, progress: j.progress, message: j.message, error: j.error, attempts: j.attempts, createdAt: j.created_at, startedAt: j.started_at, finishedAt: j.finished_at, payload: pj(j.payload, {}) };
}
