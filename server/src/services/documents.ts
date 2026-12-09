import type { Ctx } from '../context.ts';
import { j, pj } from '../db/index.ts';
import { audit } from '../audit.ts';
import { buildPassages } from '../ingest/passages.ts';
import { discoverTiers } from '../answer/propositions.ts';
import { parseIsolated } from '../ingest/parse.ts';
import { sanitizeFileName, sniffFormat } from '../ingest/sniff.ts';
import { ParseError, type ParsedDoc, type SourceLoc } from '../ingest/types.ts';
import { AppError, badRequest, notFound } from '../util/errors.ts';
import { newId, nowIso, sha256 } from '../util/ids.ts';
import type { JobContext } from '../jobs/runner.ts';

export const AUTHORITIES = ['approved_policy', 'approved_spec', 'approved_response', 'unreviewed', 'superseded'] as const;
export type Authority = (typeof AUTHORITIES)[number];

export interface DocumentRow {
  id: string;
  workspace_id: string;
  role: 'knowledge' | 'questionnaire';
  name: string;
  authority: Authority;
  scope: string | null;
  effective_date: string | null;
  review_date: string | null;
  notes: string;
  current_revision_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface RevisionRow {
  id: string;
  document_id: string;
  workspace_id: string;
  revno: number;
  original_name: string;
  format: string;
  size: number;
  sha256: string;
  blob_path: string;
  imported_at: string;
  parse_status: 'pending' | 'parsing' | 'parsed' | 'failed' | 'cancelled' | 'superseded';
  parser: string | null;
  warnings: string;
  stats: string;
  error: string | null;
}

/** Hook run inside the ingest job after a questionnaire revision has been parsed and indexed. */
export type ParsedHook = (ctx: Ctx, doc: DocumentRow, rev: RevisionRow, parsed: ParsedDoc) => void;
const parsedHooks: ParsedHook[] = [];
export const onDocumentParsed = (h: ParsedHook) => { parsedHooks.push(h); };

/** Hook used by the review module to invalidate answers when evidence changes. */
export type EvidenceChangeHook = (ctx: Ctx, workspaceId: string, documentId: string, reason: string) => void;
const changeHooks: EvidenceChangeHook[] = [];
export const onEvidenceChanged = (h: EvidenceChangeHook) => { changeHooks.push(h); };
const evidenceChanged = (ctx: Ctx, ws: string, docId: string, reason: string) => { for (const h of changeHooks) h(ctx, ws, docId, reason); };

export interface ImportInput {
  workspaceId: string;
  role: 'knowledge' | 'questionnaire';
  fileName: string;
  bytes: Uint8Array;
  authority?: Authority;
  scope?: string | null;
  effectiveDate?: string | null;
  reviewDate?: string | null;
  replaceDocumentId?: string;
}

export function requireWorkspace(ctx: Ctx, workspaceId: string) {
  const ws = ctx.db.get<{ id: string; name: string; reviewer_name: string; products: string }>('SELECT id, name, reviewer_name, products FROM workspaces WHERE id = ?', workspaceId);
  if (!ws) throw notFound('Workspace');
  return ws;
}

export function getDocument(ctx: Ctx, workspaceId: string, documentId: string): DocumentRow {
  const d = ctx.db.get<DocumentRow>('SELECT * FROM documents WHERE id = ? AND workspace_id = ?', documentId, workspaceId);
  if (!d) throw notFound('Document');
  return d;
}

export function importDocument(ctx: Ctx, input: ImportInput) {
  requireWorkspace(ctx, input.workspaceId);
  if (input.bytes.byteLength > ctx.config.maxUploadBytes) {
    throw new AppError(413, 'too_large', `The file is larger than the ${Math.round(ctx.config.maxUploadBytes / 1048576)} MB limit.`);
  }
  const name = sanitizeFileName(input.fileName);
  let format;
  try {
    format = sniffFormat(name, input.bytes);
  } catch (err) {
    if (err instanceof ParseError) throw new AppError(415, err.code, err.message);
    throw err;
  }
  const hash = sha256(input.bytes);
  const db = ctx.db;

  let existing: DocumentRow | undefined;
  if (input.replaceDocumentId) {
    existing = getDocument(ctx, input.workspaceId, input.replaceDocumentId);
    if (existing.role !== input.role) throw badRequest('A replacement must have the same role as the original document.');
    const latest = db.get<RevisionRow>('SELECT * FROM document_revisions WHERE document_id = ? ORDER BY revno DESC LIMIT 1', existing.id);
    if (latest && latest.sha256 === hash && latest.parse_status !== 'failed') {
      return { document: existing, revision: latest, jobId: null, deduplicated: true };
    }
  } else {
    // Safe de-duplication: identical bytes already imported (and not deleted) in this workspace for the same role.
    const dup = db.get<DocumentRow & { rev_id: string }>(
      `SELECT d.*, r.id AS rev_id FROM document_revisions r JOIN documents d ON d.id = r.document_id
       WHERE r.workspace_id = ? AND r.sha256 = ? AND d.role = ? AND r.parse_status IN ('pending','parsing','parsed')
       ORDER BY r.revno DESC LIMIT 1`, input.workspaceId, hash, input.role);
    if (dup) {
      const rev = db.get<RevisionRow>('SELECT * FROM document_revisions WHERE id = ?', dup.rev_id)!;
      return { document: getDocument(ctx, input.workspaceId, dup.id), revision: rev, jobId: null, deduplicated: true };
    }
  }

  const blobPath = ctx.blobs.put(input.workspaceId, hash, input.bytes);
  const now = nowIso();
  const result = db.tx(() => {
    let docId = existing?.id;
    if (!docId) {
      docId = newId('doc');
      db.run(
        `INSERT INTO documents (id, workspace_id, role, name, authority, scope, effective_date, review_date, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        docId, input.workspaceId, input.role, name.replace(/\.[^.]+$/, ''), input.authority ?? 'unreviewed', input.scope ?? null,
        input.effectiveDate ?? null, input.reviewDate ?? null, now, now,
      );
    } else {
      db.run('UPDATE documents SET updated_at = ? WHERE id = ?', now, docId);
    }
    const revno = (db.get<{ n: number | null }>('SELECT MAX(revno) AS n FROM document_revisions WHERE document_id = ?', docId)?.n ?? 0) + 1;
    const revId = newId('rev');
    db.run(
      `INSERT INTO document_revisions (id, document_id, workspace_id, revno, original_name, format, size, sha256, blob_path, imported_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      revId, docId, input.workspaceId, revno, name, format, input.bytes.byteLength, hash, blobPath, now,
    );
    audit(db, { workspaceId: input.workspaceId, action: existing ? 'document.replaced' : 'document.imported', entityType: 'document', entityId: docId, detail: { revision: revno, format, size: input.bytes.byteLength, sha256: hash } });
    return { docId, revId };
  });
  const jobId = ctx.jobs.enqueue('ingest', { revisionId: result.revId }, input.workspaceId);
  return {
    document: getDocument(ctx, input.workspaceId, result.docId),
    revision: db.get<RevisionRow>('SELECT * FROM document_revisions WHERE id = ?', result.revId)!,
    jobId,
    deduplicated: false,
  };
}

/** Background ingest: parse in an isolated worker, then commit atomically if the result is still wanted. */
export async function ingestJob(ctx: Ctx, job: JobContext) {
  const revisionId = String(job.payload.revisionId);
  const db = ctx.db;
  const rev = db.get<RevisionRow>('SELECT * FROM document_revisions WHERE id = ?', revisionId);
  if (!rev || !['pending', 'parsing'].includes(rev.parse_status)) return; // deleted, superseded or already done (idempotent)
  db.run("UPDATE document_revisions SET parse_status = 'parsing' WHERE id = ?", revisionId);
  job.progress(0.1, 'Parsing');

  let parsed: ParsedDoc;
  try {
    const bytes = ctx.blobs.read(rev.blob_path);
    if (sha256(bytes) !== rev.sha256) throw new ParseError('integrity', 'The managed copy no longer matches its recorded hash.');
    parsed = await parseIsolated(new Uint8Array(bytes), rev.format as ParsedDoc['format'], { timeoutMs: ctx.config.parseTimeoutMs, memoryMb: ctx.config.parseMemoryMb, signal: job.signal });
  } catch (err) {
    const e = err instanceof ParseError ? err : new ParseError('parser_error', 'The document could not be parsed.');
    const status = e.code === 'cancelled' ? 'cancelled' : 'failed';
    db.run('UPDATE document_revisions SET parse_status = ?, error = ? WHERE id = ? AND parse_status = ?', status, e.message, revisionId, 'parsing');
    if (status === 'cancelled') return;
    throw e;
  }
  // A file with no extractable text is NOT a successful import: nothing could be indexed, so it must never look
  // like usable evidence. The revision is marked failed with a specific explanation (the original stays viewable),
  // and an older readable revision of the same document is left in place.
  if (!parsed.segments.length) {
    const scanned = !!parsed.stats.ocrNeeded;
    const message = scanned
      ? 'This PDF has no text layer; it looks scanned or image-only. Attest does not run OCR, so nothing was indexed and it cannot be used as evidence. Import a text-based PDF exported from the original document, or a copy you have run text recognition on.'
      : 'No text could be extracted from this file, so nothing was indexed and it cannot be used as evidence.';
    db.run("UPDATE document_revisions SET parse_status = 'failed', parser = ?, warnings = ?, stats = ?, error = ? WHERE id = ? AND parse_status = 'parsing'",
      parsed.parser, j(parsed.warnings), j({ ...parsed.stats, segments: 0, noText: true, ocrNeeded: scanned }), message, revisionId);
    audit(db, { workspaceId: rev.workspace_id, actor: 'system', action: 'document.no_text', entityType: 'document', entityId: rev.document_id, detail: { revision: rev.revno, scanned } });
    job.progress(1, scanned ? 'No text layer (scanned PDF)' : 'No extractable text');
    return;
  }
  job.progress(0.7, 'Indexing');

  const committed = db.tx(() => {
    // Stale-result guards: the revision must still exist and be parsing; the document must still exist;
    // no NEWER revision of the same document may already be parsed.
    const now = db.get<RevisionRow>('SELECT * FROM document_revisions WHERE id = ?', revisionId);
    if (!now || now.parse_status !== 'parsing') return null;
    const doc = db.get<DocumentRow>('SELECT * FROM documents WHERE id = ?', now.document_id);
    if (!doc) return null;
    const newer = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM document_revisions WHERE document_id = ? AND revno > ? AND parse_status = 'parsed'", doc.id, now.revno);
    if (newer && newer.n > 0) {
      db.run("UPDATE document_revisions SET parse_status = 'superseded' WHERE id = ?", revisionId);
      return null;
    }
    if (job.signal.aborted) return null;

    const segIds: number[] = [];
    parsed.segments.forEach((s, ord) => {
      const r = db.run('INSERT INTO segments (revision_id, ord, kind, text, heading, loc) VALUES (?, ?, ?, ?, ?, ?)', revisionId, ord, s.kind, s.text, s.heading, j(s.loc));
      segIds.push(Number(r.lastInsertRowid));
    });
    const index = doc.role === 'knowledge';
    for (const p of buildPassages(parsed.segments)) {
      const r = db.run(
        'INSERT INTO passages (workspace_id, document_id, revision_id, seg_start, seg_end, heading, loc, char_len, indexed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        doc.workspace_id, doc.id, revisionId, p.segStart, p.segEnd, p.heading, j(p.loc), p.body.length, index ? 1 : 0,
      );
      if (index) db.run('INSERT INTO passages_fts (rowid, body, heading) VALUES (?, ?, ?)', Number(r.lastInsertRowid), p.body, (p.loc.headingPath ?? []).join(' › '));
    }
    // Older revisions leave the search index but keep their segments for audit and citation history.
    const older = db.all<{ id: string }>("SELECT id FROM document_revisions WHERE document_id = ? AND id != ? AND revno < ? AND parse_status IN ('parsed','pending','parsing')", doc.id, revisionId, now.revno);
    for (const o of older) deindexRevision(ctx, o.id);
    db.run("UPDATE document_revisions SET parse_status = 'superseded' WHERE document_id = ? AND revno < ? AND parse_status IN ('parsed','pending','parsing')", doc.id, now.revno);
    db.run(
      "UPDATE document_revisions SET parse_status = 'parsed', parser = ?, warnings = ?, stats = ?, error = NULL WHERE id = ?",
      parsed.parser, j(parsed.warnings), j({ ...parsed.stats, segments: parsed.segments.length, scopeTerms: discoverTiers(parsed.segments.map((sg) => sg.text).join('\n')).slice(0, 60) }), revisionId,
    );
    const hadPrevious = doc.current_revision_id && doc.current_revision_id !== revisionId;
    db.run('UPDATE documents SET current_revision_id = ?, updated_at = ? WHERE id = ?', revisionId, nowIso(), doc.id);
    const fresh = getDocument(ctx, doc.workspace_id, doc.id);
    const freshRev = db.get<RevisionRow>('SELECT * FROM document_revisions WHERE id = ?', revisionId)!;
    if (doc.role === 'questionnaire') job.progress(0.85, 'Extracting questions');
    for (const h of parsedHooks) h(ctx, fresh, freshRev, parsed);
    if (hadPrevious && doc.role === 'knowledge') evidenceChanged(ctx, doc.workspace_id, doc.id, `Source "${doc.name}" was replaced by revision ${now.revno}.`);
    audit(db, { workspaceId: doc.workspace_id, actor: 'system', action: 'document.parsed', entityType: 'document', entityId: doc.id, detail: { revision: now.revno, segments: parsed.segments.length, warnings: parsed.warnings.length } });
    return fresh;
  });
  if (committed && committed.role === 'knowledge') {
    // Keep a LOCAL semantic index current automatically. A REMOTE index is never extended silently: new text
    // would leave the computer at import time, so the index is marked stale until a person updates it.
    const idx = db.get<{ provider: string; model: string }>('SELECT provider, model FROM embedding_indexes WHERE workspace_id = ?', committed.workspace_id);
    if (idx?.provider === 'ollama' && ctx.ollama.embeddingModel() === idx.model) ctx.jobs.enqueue('embed', { revisionId, provider: 'ollama', model: idx.model }, committed.workspace_id);
    else if (idx?.provider === 'openrouter') db.run("UPDATE embedding_indexes SET status = 'stale', updated_at = ? WHERE workspace_id = ?", nowIso(), committed.workspace_id);
  }
}

export function deindexRevision(ctx: Ctx, revisionId: string) {
  const ids = ctx.db.all<{ id: number }>('SELECT id FROM passages WHERE revision_id = ? AND indexed = 1', revisionId);
  for (const { id } of ids) ctx.db.run('DELETE FROM passages_fts WHERE rowid = ?', id);
  ctx.db.run('UPDATE passages SET indexed = 0 WHERE revision_id = ?', revisionId);
  ctx.db.run('DELETE FROM passage_vectors WHERE passage_id IN (SELECT id FROM passages WHERE revision_id = ?)', revisionId);
}

export function updateDocument(ctx: Ctx, workspaceId: string, documentId: string, patch: Partial<Pick<DocumentRow, 'name' | 'authority' | 'scope' | 'effective_date' | 'review_date' | 'notes'>>) {
  const doc = getDocument(ctx, workspaceId, documentId);
  if (patch.authority && !AUTHORITIES.includes(patch.authority)) throw badRequest('Unknown authority.');
  const next = { ...doc, ...patch };
  ctx.db.tx(() => {
    ctx.db.run(
      'UPDATE documents SET name = ?, authority = ?, scope = ?, effective_date = ?, review_date = ?, notes = ?, updated_at = ? WHERE id = ?',
      next.name.slice(0, 200), next.authority, next.scope || null, next.effective_date || null, next.review_date || null, next.notes.slice(0, 2000), nowIso(), doc.id,
    );
    audit(ctx.db, { workspaceId, action: 'document.updated', entityType: 'document', entityId: doc.id, detail: { fields: Object.keys(patch), authority: patch.authority ? { from: doc.authority, to: patch.authority } : undefined } });
    const evidenceRelevant = (patch.authority && patch.authority !== doc.authority) || (patch.scope !== undefined && (patch.scope || null) !== doc.scope) || (patch.review_date !== undefined && (patch.review_date || null) !== doc.review_date);
    if (evidenceRelevant && doc.role === 'knowledge') {
      const what = patch.authority && patch.authority !== doc.authority ? `authority changed from ${label(doc.authority)} to ${label(patch.authority)}` : 'scope or review date changed';
      evidenceChanged(ctx, workspaceId, doc.id, `Source "${doc.name}" ${what}.`);
    }
  });
  return getDocument(ctx, workspaceId, documentId);
}

export const label = (a: Authority) => ({ approved_policy: 'approved policy', approved_spec: 'approved specification', approved_response: 'previously approved response', unreviewed: 'unreviewed', superseded: 'superseded' })[a];

export function deleteDocument(ctx: Ctx, workspaceId: string, documentId: string) {
  const doc = getDocument(ctx, workspaceId, documentId);
  const revs = ctx.db.all<RevisionRow>('SELECT * FROM document_revisions WHERE document_id = ?', doc.id);
  ctx.db.tx(() => {
    for (const r of revs) deindexRevision(ctx, r.id);
    // Evidence snapshots on answers survive (quote + location) but are marked as removed.
    ctx.db.run('UPDATE evidence_links SET source_removed = 1, passage_id = NULL WHERE document_id = ?', doc.id);
    ctx.db.run('UPDATE library_evidence SET passage_id = NULL WHERE document_id = ?', doc.id);
    if (doc.role === 'knowledge') evidenceChanged(ctx, workspaceId, doc.id, `Source "${doc.name}" was deleted.`);
    const active = ctx.db.all<{ id: string; payload: string }>("SELECT id, payload FROM jobs WHERE workspace_id = ? AND status IN ('queued','running')", workspaceId);
    for (const jb of active) if (revs.some((r) => pj<{ revisionId?: string }>(jb.payload, {}).revisionId === r.id)) ctx.jobs.cancel(jb.id);
    ctx.db.run('DELETE FROM documents WHERE id = ?', doc.id);
    audit(ctx.db, { workspaceId, action: 'document.deleted', entityType: 'document', entityId: doc.id, detail: { revisions: revs.length } });
  });
  for (const r of revs) {
    const stillUsed = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM document_revisions WHERE blob_path = ?', r.blob_path);
    if (!stillUsed?.n) ctx.blobs.remove(r.blob_path);
  }
  return { deleted: true };
}

export function listDocuments(ctx: Ctx, workspaceId: string, role: 'knowledge' | 'questionnaire') {
  requireWorkspace(ctx, workspaceId);
  const rows = ctx.db.all<DocumentRow & { revno: number | null; format: string | null; size: number | null; sha256: string | null; imported_at: string | null; parse_status: string | null; warnings: string | null; stats: string | null; error: string | null; passages: number }>(
    `SELECT d.*, r.revno, r.format, r.size, r.sha256, r.imported_at, r.parse_status, r.warnings, r.stats, r.error,
            (SELECT COUNT(*) FROM passages p WHERE p.revision_id = d.current_revision_id AND p.indexed = 1) AS passages
     FROM documents d
     LEFT JOIN document_revisions r ON r.id = COALESCE(
        (SELECT id FROM document_revisions x WHERE x.document_id = d.id AND x.parse_status IN ('pending','parsing','failed','cancelled') AND x.revno > COALESCE((SELECT revno FROM document_revisions c WHERE c.id = d.current_revision_id), 0) ORDER BY revno DESC LIMIT 1),
        d.current_revision_id)
     WHERE d.workspace_id = ? AND d.role = ? ORDER BY d.name COLLATE NOCASE`, workspaceId, role);
  return rows.map((r) => {
    // Real extracted text for the collection view (never generated): first heading and opening lines.
    const segs = r.current_revision_id ? ctx.db.all<{ kind: string; text: string }>('SELECT kind, text FROM segments WHERE revision_id = ? ORDER BY ord LIMIT 8', r.current_revision_id) : [];
    const heading = segs.find((x) => x.kind === 'heading')?.text ?? null;
    const lines = segs.filter((x) => x.kind !== 'heading').map((x) => x.text).join(' ').slice(0, 260);
    return { ...presentDocument(ctx, r), preview: { heading, text: lines } };
  });
}

export function presentDocument(ctx: Ctx, r: DocumentRow & { revno?: number | null; format?: string | null; size?: number | null; sha256?: string | null; imported_at?: string | null; parse_status?: string | null; warnings?: string | null; stats?: string | null; error?: string | null; passages?: number }) {
  const today = ctx.today();
  return {
    id: r.id,
    name: r.name,
    role: r.role,
    authority: r.authority,
    scope: r.scope,
    effectiveDate: r.effective_date,
    reviewDate: r.review_date,
    expired: !!(r.review_date && r.review_date < today),
    notes: r.notes,
    currentRevisionId: r.current_revision_id,
    revno: r.revno ?? null,
    format: r.format ?? null,
    size: r.size ?? null,
    sha256: r.sha256 ?? null,
    importedAt: r.imported_at ?? null,
    parseStatus: r.parse_status ?? null,
    warnings: pj<string[]>(r.warnings, []),
    stats: pj<Record<string, unknown>>(r.stats, {}),
    error: r.error ?? null,
    passages: r.passages ?? 0,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function documentDetail(ctx: Ctx, workspaceId: string, documentId: string) {
  const doc = getDocument(ctx, workspaceId, documentId);
  const list = listDocuments(ctx, workspaceId, doc.role).find((d) => d.id === doc.id)!;
  const revisions = ctx.db.all<RevisionRow>('SELECT * FROM document_revisions WHERE document_id = ? ORDER BY revno DESC', doc.id).map((r) => ({
    id: r.id, revno: r.revno, originalName: r.original_name, format: r.format, size: r.size, sha256: r.sha256, importedAt: r.imported_at,
    parseStatus: r.parse_status, parser: r.parser, warnings: pj<string[]>(r.warnings, []), stats: pj(r.stats, {}), error: r.error,
  }));
  const dependents = ctx.db.get<{ n: number }>(
    `SELECT COUNT(DISTINCT q.id) AS n FROM evidence_links e JOIN answer_revisions a ON a.id = e.answer_revision_id
     JOIN questions q ON q.current_answer_id = a.id WHERE e.document_id = ?`, doc.id)?.n ?? 0;
  return { ...list, revisions, dependentAnswers: dependents };
}

/** Paginated segment view of one revision, for the source preview. */
export function revisionSegments(ctx: Ctx, workspaceId: string, revisionId: string, opts: { offset: number; limit: number; around?: number }) {
  const rev = ctx.db.get<RevisionRow>('SELECT * FROM document_revisions WHERE id = ? AND workspace_id = ?', revisionId, workspaceId);
  if (!rev) throw notFound('Revision');
  const total = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM segments WHERE revision_id = ?', revisionId)?.n ?? 0;
  let offset = Math.max(0, opts.offset);
  if (opts.around !== undefined) offset = Math.max(0, Math.min(total - opts.limit, opts.around - Math.floor(opts.limit / 3)));
  const rows = ctx.db.all<{ id: number; ord: number; kind: string; text: string; heading: string | null; loc: string }>(
    'SELECT id, ord, kind, text, heading, loc FROM segments WHERE revision_id = ? ORDER BY ord LIMIT ? OFFSET ?', revisionId, opts.limit, offset);
  return {
    revision: { id: rev.id, revno: rev.revno, documentId: rev.document_id, format: rev.format, parseStatus: rev.parse_status, originalName: rev.original_name },
    total,
    offset,
    segments: rows.map((s) => ({ ord: s.ord, kind: s.kind, text: s.text, heading: s.heading, loc: pj<SourceLoc>(s.loc, {}) })),
  };
}

/** Text of a passage, reconstructed from its segments (text is stored once, in segments). */
export function passageText(ctx: Ctx, passage: { revision_id: string; seg_start: number; seg_end: number }): string {
  return ctx.db
    .all<{ text: string }>('SELECT text FROM segments WHERE revision_id = ? AND ord BETWEEN ? AND ? ORDER BY ord', passage.revision_id, passage.seg_start, passage.seg_end)
    .map((s) => s.text)
    .join('\n');
}

/** Segment-level comparison of two revisions of the same document (extracted text, not visual layout). */
export function compareRevisions(ctx: Ctx, workspaceId: string, a: string, b: string) {
  const ra = ctx.db.get<RevisionRow>('SELECT * FROM document_revisions WHERE id = ? AND workspace_id = ?', a, workspaceId);
  const rb = ctx.db.get<RevisionRow>('SELECT * FROM document_revisions WHERE id = ? AND workspace_id = ?', b, workspaceId);
  if (!ra || !rb || ra.document_id !== rb.document_id) throw notFound('Revision');
  const seg = (id: string) => ctx.db.all<{ text: string; loc: string }>('SELECT text, loc FROM segments WHERE revision_id = ? ORDER BY ord LIMIT 3000', id).map((x) => x.text);
  const A = seg(a), B = seg(b);
  const n = A.length, m = B.length;
  if (n * m > 4_000_000) return { truncated: true, ops: [] as { op: string; text: string }[], from: ra.revno, to: rb.revno };
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let k = m - 1; k >= 0; k--) dp[i]![k] = A[i] === B[k] ? dp[i + 1]![k + 1]! + 1 : Math.max(dp[i + 1]![k]!, dp[i]![k + 1]!);
  const ops: { op: 'same' | 'add' | 'del'; text: string }[] = [];
  let i = 0, k = 0;
  while (i < n && k < m) {
    if (A[i] === B[k]) { ops.push({ op: 'same', text: A[i]! }); i++; k++; }
    else if (dp[i + 1]![k]! >= dp[i]![k + 1]!) ops.push({ op: 'del', text: A[i++]! });
    else ops.push({ op: 'add', text: B[k++]! });
  }
  while (i < n) ops.push({ op: 'del', text: A[i++]! });
  while (k < m) ops.push({ op: 'add', text: B[k++]! });
  return { truncated: false, from: ra.revno, to: rb.revno, ops, changed: ops.filter((o) => o.op !== 'same').length };
}
