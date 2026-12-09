import type { Db } from './db/index.ts';
import { j } from './db/index.ts';
import { nowIso } from './util/ids.ts';

/** Append-only audit trail. Detail must never contain document content, only identifiers and metadata. */
export function audit(db: Db, e: { workspaceId: string | null; actor?: string; action: string; entityType: string; entityId?: string | null; detail?: Record<string, unknown> }) {
  db.run(
    'INSERT INTO audit_events (workspace_id, at, actor, action, entity_type, entity_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?)',
    e.workspaceId, nowIso(), e.actor ?? 'local user', e.action, e.entityType, e.entityId ?? null, j(e.detail ?? {}),
  );
}
