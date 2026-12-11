import { describe, expect, it } from 'vitest';
import { Db, migrate } from '../src/db/index.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';

describe('migration 2 (question table rebuild)', () => {
  it('upgrades a populated version-1 database without losing rows or breaking cascades', () => {
    const db = new Db(':memory:');
    db.raw.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
    db.raw.exec(MIGRATIONS[0]!.sql);
    db.run('INSERT INTO schema_migrations VALUES (1, ?, ?)', 'initial', 'x');
    const t = '2026-01-01T00:00:00Z';
    db.run("INSERT INTO workspaces (id, name, created_at, updated_at) VALUES ('ws_a', 'Fictional Co', ?, ?)", t, t);
    db.run("INSERT INTO projects (id, workspace_id, name, created_at, updated_at) VALUES ('prj_a', 'ws_a', 'P', ?, ?)", t, t);
    db.run("INSERT INTO questions (id, project_id, workspace_id, ord, text, type, created_at, updated_at, review_state) VALUES ('q_a', 'prj_a', 'ws_a', 10, 'Is data encrypted?', 'yes_no', ?, ?, 'draft')", t, t);
    db.run("INSERT INTO answer_revisions (id, question_id, workspace_id, revno, text, text_hash, origin, support_state, created_at) VALUES ('ans_a', 'q_a', 'ws_a', 1, 'Yes.', 'h', 'manual', 'insufficient', ?)", t);
    expect(migrate(db)).toEqual([2, 3, 4]);
    const q = db.get<{ type: string; review_state: string; explanation_required: number; scope: string }>("SELECT * FROM questions WHERE id = 'q_a'")!;
    expect(q).toMatchObject({ type: 'yes_no', review_state: 'draft', explanation_required: 0, scope: '{}' });
    db.run("INSERT INTO questions (id, project_id, workspace_id, ord, text, type, created_at, updated_at) VALUES ('q_b', 'prj_a', 'ws_a', 20, 'Attach your pentest summary', 'attachment', ?, ?)", t, t);
    expect(db.raw.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    db.run("DELETE FROM projects WHERE id = 'prj_a'");
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM answer_revisions')!.n).toBe(0);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM questions')!.n).toBe(0);
  });
});
