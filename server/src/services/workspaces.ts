import type { Ctx } from '../context.ts';
import { j, pj } from '../db/index.ts';
import { audit } from '../audit.ts';
import { badRequest, notFound } from '../util/errors.ts';
import { newId, nowIso } from '../util/ids.ts';

interface WorkspaceRow { id: string; name: string; description: string; products: string; tiers: string; regions: string; reviewer_name: string; is_sample: number; created_at: string; updated_at: string }

export function presentWorkspace(ctx: Ctx, w: WorkspaceRow) {
  const c = (sql: string) => ctx.db.get<{ n: number }>(sql, w.id)?.n ?? 0;
  return {
    id: w.id, name: w.name, description: w.description, products: pj<string[]>(w.products, []), tiers: pj<string[]>(w.tiers, []), regions: pj<string[]>(w.regions, []), reviewerName: w.reviewer_name, isSample: !!w.is_sample,
    lastActivity: ctx.db.get<{ at: string; action: string }>('SELECT at, action FROM audit_events WHERE workspace_id = ? ORDER BY id DESC LIMIT 1', w.id) ?? null,
    processing: ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM jobs WHERE workspace_id = ? AND status IN ('queued','running')", w.id)?.n ?? 0,
    unreviewed: ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM questions WHERE workspace_id = ? AND status = 'active' AND review_state IN ('draft','needs_review','needs_evidence','revision_requested')", w.id)?.n ?? 0,
    createdAt: w.created_at, updatedAt: w.updated_at,
    counts: {
      sources: c("SELECT COUNT(*) AS n FROM documents WHERE workspace_id = ? AND role = 'knowledge'"),
      projects: c('SELECT COUNT(*) AS n FROM projects WHERE workspace_id = ?'),
      questions: c("SELECT COUNT(*) AS n FROM questions WHERE workspace_id = ? AND status = 'active'"),
      approved: c("SELECT COUNT(*) AS n FROM questions WHERE workspace_id = ? AND status = 'active' AND review_state = 'approved'"),
      library: c("SELECT COUNT(*) AS n FROM library_entries WHERE workspace_id = ? AND status != 'retired'"),
    },
  };
}

export function listWorkspaces(ctx: Ctx) {
  return ctx.db.all<WorkspaceRow>('SELECT * FROM workspaces ORDER BY updated_at DESC').map((w) => presentWorkspace(ctx, w));
}

export function getWorkspace(ctx: Ctx, id: string) {
  const w = ctx.db.get<WorkspaceRow>('SELECT * FROM workspaces WHERE id = ?', id);
  if (!w) throw notFound('Workspace');
  return presentWorkspace(ctx, w);
}

const cleanProducts = (p: unknown): string[] => (Array.isArray(p) ? p.map((x) => String(x).trim().slice(0, 80)).filter(Boolean).slice(0, 20) : []);

export function createWorkspace(ctx: Ctx, input: { name: string; description?: string; products?: string[]; tiers?: string[]; regions?: string[]; reviewerName?: string; isSample?: boolean }) {
  const name = (input.name ?? '').trim().slice(0, 120);
  if (!name) throw badRequest('A company name is required.');
  const id = newId('ws');
  const now = nowIso();
  ctx.db.run('INSERT INTO workspaces (id, name, description, products, tiers, regions, reviewer_name, is_sample, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, name, (input.description ?? '').slice(0, 2000), j(cleanProducts(input.products)), j(cleanProducts(input.tiers)), j(cleanProducts(input.regions)), (input.reviewerName ?? '').trim().slice(0, 80), input.isSample ? 1 : 0, now, now);
  audit(ctx.db, { workspaceId: id, action: 'workspace.created', entityType: 'workspace', entityId: id });
  return getWorkspace(ctx, id);
}

export function updateWorkspace(ctx: Ctx, id: string, patch: { name?: string; description?: string; products?: string[]; tiers?: string[]; regions?: string[]; reviewerName?: string }) {
  const w = ctx.db.get<WorkspaceRow>('SELECT * FROM workspaces WHERE id = ?', id);
  if (!w) throw notFound('Workspace');
  if (patch.name !== undefined && !patch.name.trim()) throw badRequest('A company name is required.');
  ctx.db.run('UPDATE workspaces SET name = ?, description = ?, products = ?, tiers = ?, regions = ?, reviewer_name = ?, updated_at = ? WHERE id = ?',
    (patch.name ?? w.name).trim().slice(0, 120), (patch.description ?? w.description).slice(0, 2000),
    patch.products ? j(cleanProducts(patch.products)) : w.products, patch.tiers ? j(cleanProducts(patch.tiers)) : w.tiers, patch.regions ? j(cleanProducts(patch.regions)) : w.regions,
    (patch.reviewerName ?? w.reviewer_name).trim().slice(0, 80), nowIso(), id);
  audit(ctx.db, { workspaceId: id, action: 'workspace.updated', entityType: 'workspace', entityId: id, detail: { fields: Object.keys(patch) } });
  return getWorkspace(ctx, id);
}

/** Permanently deletes a workspace, its managed file copies and all derived data. */
export function deleteWorkspace(ctx: Ctx, id: string) {
  getWorkspace(ctx, id);
  const passageIds = ctx.db.all<{ id: number }>('SELECT id FROM passages WHERE workspace_id = ? AND indexed = 1', id);
  const libRows = ctx.db.all<{ rowid: number }>('SELECT rowid FROM library_entries WHERE workspace_id = ?', id);
  ctx.db.tx(() => {
    for (const p of passageIds) ctx.db.run('DELETE FROM passages_fts WHERE rowid = ?', p.id);
    for (const l of libRows) ctx.db.run('DELETE FROM library_fts WHERE rowid = ?', l.rowid);
    ctx.db.run("UPDATE jobs SET cancel_requested = 1, status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE status END WHERE workspace_id = ?", id);
    ctx.db.run('DELETE FROM passages WHERE workspace_id = ?', id);
    ctx.db.run('DELETE FROM exports WHERE workspace_id = ?', id);
    ctx.db.run('DELETE FROM workspaces WHERE id = ?', id);
    ctx.db.run('DELETE FROM audit_events WHERE workspace_id = ?', id);
    audit(ctx.db, { workspaceId: null, action: 'workspace.deleted', entityType: 'workspace', entityId: id });
  });
  ctx.blobs.removeWorkspace(id);
  return { deleted: true };
}

export function auditLog(ctx: Ctx, workspaceId: string, limit = 200) {
  getWorkspace(ctx, workspaceId);
  return ctx.db.all<{ id: number; at: string; actor: string; action: string; entity_type: string; entity_id: string | null; detail: string }>(
    'SELECT * FROM audit_events WHERE workspace_id = ? ORDER BY id DESC LIMIT ?', workspaceId, limit)
    .map((e) => ({ id: e.id, at: e.at, actor: e.actor, action: e.action, entityType: e.entity_type, entityId: e.entity_id, detail: pj(e.detail, {}) }));
}

/** Recent actions across workspaces (names and actions only; no document content). */
export function recentActivity(ctx: Ctx, limit: number) {
  return ctx.db.all<{ at: string; action: string; entity_type: string; workspace_id: string; name: string }>(
    `SELECT a.at, a.action, a.entity_type, a.workspace_id, w.name FROM audit_events a JOIN workspaces w ON w.id = a.workspace_id ORDER BY a.id DESC LIMIT ?`, limit)
    .map((a) => ({ at: a.at, action: a.action, entityType: a.entity_type, workspaceId: a.workspace_id, workspace: a.name }));
}
