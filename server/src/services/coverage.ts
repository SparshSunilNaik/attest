import type { Ctx } from '../context.ts';
import { extractPropositions } from '../answer/propositions.ts';
import { workspaceLexicon } from '../answer/scope.ts';
import { ownerFor } from '../answer/assess.ts';
import { passageText } from './documents.ts';
import { requireWorkspace } from './documents.ts';

/**
 * Topic coverage of the knowledge vault (Session 03): for topics that security questionnaires routinely ask about,
 * does at least one current, approved source make a structured statement? Computed from the workspace's own
 * passages; nothing is estimated or invented. Used by the preparation views before a questionnaire arrives.
 */
export const COVERAGE_TOPICS: { id: string; label: string; predicates: string[] }[] = [
  { id: 'encryption', label: 'Encryption at rest and in transit', predicates: ['encryption_at_rest', 'encryption_in_transit'] },
  { id: 'access', label: 'Access control and MFA', predicates: ['mfa', 'sso', 'access_review', 'password_length'] },
  { id: 'retention', label: 'Data retention and deletion', predicates: ['retention', 'deletion', 'log_retention'] },
  { id: 'backup', label: 'Backups and recovery objectives', predicates: ['backup_frequency', 'backup_retention', 'rpo', 'rto'] },
  { id: 'incident', label: 'Incident and breach notification', predicates: ['breach_notification'] },
  { id: 'assurance', label: 'Certifications and audits', predicates: ['cert:soc2', 'cert:iso27001', 'cert:iso', 'pentest'] },
  { id: 'residency', label: 'Data location and residency', predicates: ['residency'] },
  { id: 'service', label: 'Availability and support', predicates: ['uptime', 'support_response', 'support_hours'] },
];

const cache = new Map<string, { key: string; value: ReturnType<typeof compute> }>();

export function vaultCoverage(ctx: Ctx, workspaceId: string) {
  requireWorkspace(ctx, workspaceId);
  const key = ctx.db.all<{ id: string; authority: string; review_date: string | null; current_revision_id: string | null }>("SELECT id, authority, review_date, current_revision_id FROM documents WHERE workspace_id = ? AND role = 'knowledge' ORDER BY id", workspaceId)
    .map((d) => `${d.id}:${d.current_revision_id}:${d.authority}:${d.review_date}`).join('|') + `@${ctx.today()}`;
  const hit = cache.get(workspaceId);
  if (hit && hit.key === key) return hit.value;
  const value = compute(ctx, workspaceId);
  cache.set(workspaceId, { key, value });
  return value;
}

function compute(ctx: Ctx, workspaceId: string) {
  const today = ctx.today();
  const docs = ctx.db.all<{ id: string; name: string; authority: string; review_date: string | null; current_revision_id: string | null }>("SELECT id, name, authority, review_date, current_revision_id FROM documents WHERE workspace_id = ? AND role = 'knowledge'", workspaceId);
  const current = docs.filter((d) => (d.authority === 'approved_policy' || d.authority === 'approved_spec') && !(d.review_date && d.review_date < today) && d.current_revision_id);
  const lex = workspaceLexicon(ctx, workspaceId);
  const found = new Map<string, { documentName: string; passageId: number }>();
  let scanned = 0;
  for (const d of current) {
    const passages = ctx.db.all<{ id: number; revision_id: string; seg_start: number; seg_end: number }>('SELECT id, revision_id, seg_start, seg_end FROM passages WHERE revision_id = ? AND indexed = 1 ORDER BY id LIMIT 4000', d.current_revision_id);
    for (const p of passages) {
      if (scanned++ > 20_000) break;
      for (const pr of extractPropositions(passageText(ctx, p), { lex })) if (!found.has(pr.predicate)) found.set(pr.predicate, { documentName: d.name, passageId: p.id });
    }
  }
  const topics = COVERAGE_TOPICS.map((t) => {
    const hits = t.predicates.filter((p) => found.has(p));
    const first = hits.length ? found.get(hits[0]!)! : null;
    return { id: t.id, label: t.label, status: hits.length ? 'evidenced' as const : 'missing' as const, statements: hits.length, of: t.predicates.length, example: first, owner: ownerFor(t.predicates[0]!) };
  });
  return {
    sources: { total: docs.length, currentApproved: current.length, expired: docs.filter((d) => d.review_date && d.review_date < today).length, unreviewed: docs.filter((d) => d.authority === 'unreviewed').length },
    topics,
  };
}
