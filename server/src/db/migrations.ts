/**
 * Ordered, append-only schema migrations. Never edit a migration that has shipped; add a new one.
 * Text for evidence lives once, in `segments`. `passages` are bounded windows over segments and the
 * FTS5 index is contentless (it stores the index only, not a second copy of the text).
 */
export interface Migration {
  version: number;
  name: string;
  sql: string;
  /** Table rebuilds need foreign-key enforcement off for the duration (SQLite's 12-step ALTER procedure). */
  rebuild?: boolean;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  products TEXT NOT NULL DEFAULT '[]',
  reviewer_name TEXT NOT NULL DEFAULT '',
  is_sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('knowledge','questionnaire')),
  name TEXT NOT NULL,
  authority TEXT NOT NULL DEFAULT 'unreviewed'
    CHECK (authority IN ('approved_policy','approved_spec','approved_response','unreviewed','superseded')),
  scope TEXT,
  effective_date TEXT,
  review_date TEXT,
  notes TEXT NOT NULL DEFAULT '',
  current_revision_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX documents_ws ON documents(workspace_id, role);

CREATE TABLE document_revisions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  revno INTEGER NOT NULL,
  original_name TEXT NOT NULL,
  format TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  blob_path TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  parse_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (parse_status IN ('pending','parsing','parsed','failed','cancelled','superseded')),
  parser TEXT,
  warnings TEXT NOT NULL DEFAULT '[]',
  stats TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  UNIQUE (document_id, revno)
);
CREATE INDEX revisions_hash ON document_revisions(workspace_id, sha256);

CREATE TABLE segments (
  id INTEGER PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES document_revisions(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  heading TEXT,
  loc TEXT NOT NULL DEFAULT '{}',
  UNIQUE (revision_id, ord)
);

CREATE TABLE passages (
  id INTEGER PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  revision_id TEXT NOT NULL REFERENCES document_revisions(id) ON DELETE CASCADE,
  seg_start INTEGER NOT NULL,
  seg_end INTEGER NOT NULL,
  heading TEXT,
  loc TEXT NOT NULL DEFAULT '{}',
  char_len INTEGER NOT NULL,
  indexed INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX passages_rev ON passages(revision_id);
CREATE INDEX passages_ws ON passages(workspace_id, indexed);

CREATE VIRTUAL TABLE passages_fts USING fts5(body, heading, tokenize = 'porter unicode61 remove_diacritics 2', content = '', contentless_delete = 1);

CREATE TABLE passage_vectors (
  passage_id INTEGER PRIMARY KEY REFERENCES passages(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  dim INTEGER NOT NULL,
  vec BLOB NOT NULL
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  client TEXT NOT NULL DEFAULT '',
  product_scope TEXT,
  due_date TEXT,
  questionnaire_document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  extraction TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  ord REAL NOT NULL,
  ref TEXT,
  section TEXT,
  text TEXT NOT NULL,
  original_text TEXT,
  type TEXT NOT NULL DEFAULT 'long_text'
    CHECK (type IN ('yes_no','short_text','long_text','multiple_choice','numeric','date')),
  options TEXT NOT NULL DEFAULT '[]',
  required INTEGER,
  answer_loc TEXT,
  source_loc TEXT,
  notes TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT 'extracted' CHECK (origin IN ('extracted','manual','split','merged')),
  extraction TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','removed')),
  current_answer_id TEXT,
  review_state TEXT NOT NULL DEFAULT 'unanswered'
    CHECK (review_state IN ('unanswered','draft','needs_evidence','needs_review','approved','revision_requested')),
  stale_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX questions_project ON questions(project_id, status, ord);

CREATE TABLE question_edits (
  id INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  question_id TEXT,
  op TEXT NOT NULL,
  before TEXT,
  after TEXT,
  at TEXT NOT NULL
);

CREATE TABLE answer_revisions (
  id TEXT PRIMARY KEY,
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  revno INTEGER NOT NULL,
  parent_revision_id TEXT,
  text TEXT NOT NULL,
  text_hash TEXT NOT NULL,
  yes_no TEXT CHECK (yes_no IN ('yes','no','partial','needs_confirmation') OR yes_no IS NULL),
  origin TEXT NOT NULL CHECK (origin IN ('manual','model','extractive','library')),
  model TEXT,
  model_ms INTEGER,
  support_state TEXT NOT NULL CHECK (support_state IN ('supported','partial','conflicting','insufficient')),
  verification TEXT NOT NULL DEFAULT '{}',
  needs_confirmation TEXT NOT NULL DEFAULT '[]',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE (question_id, revno)
);

CREATE TABLE evidence_links (
  id INTEGER PRIMARY KEY,
  answer_revision_id TEXT NOT NULL REFERENCES answer_revisions(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  passage_id INTEGER,
  document_id TEXT,
  revision_id TEXT,
  document_name TEXT NOT NULL,
  loc TEXT NOT NULL DEFAULT '{}',
  quote TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'cited' CHECK (role IN ('cited','conflict','context')),
  source_removed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX evidence_rev ON evidence_links(revision_id);
CREATE INDEX evidence_answer ON evidence_links(answer_revision_id);

CREATE TABLE approvals (
  id TEXT PRIMARY KEY,
  answer_revision_id TEXT NOT NULL REFERENCES answer_revisions(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved','revision_requested')),
  reviewer TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  acknowledged TEXT NOT NULL DEFAULT '[]',
  text_hash TEXT NOT NULL,
  at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_reason TEXT
);
CREATE INDEX approvals_rev ON approvals(answer_revision_id);

CREATE TABLE library_entries (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  question_text TEXT NOT NULL,
  variants TEXT NOT NULL DEFAULT '[]',
  answer_text TEXT NOT NULL,
  yes_no TEXT,
  scope TEXT,
  source_answer_revision_id TEXT,
  approved_at TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','needs_review','retired')),
  stale_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE library_evidence (
  id INTEGER PRIMARY KEY,
  library_entry_id TEXT NOT NULL REFERENCES library_entries(id) ON DELETE CASCADE,
  passage_id INTEGER,
  document_id TEXT,
  revision_id TEXT,
  document_name TEXT NOT NULL,
  loc TEXT NOT NULL DEFAULT '{}',
  quote TEXT NOT NULL
);
CREATE VIRTUAL TABLE library_fts USING fts5(question, tokenize = 'porter unicode61 remove_diacritics 2', content = '', contentless_delete = 1);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','cancelled')),
  progress REAL NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE INDEX jobs_status ON jobs(status, created_at);

CREATE TABLE audit_events (
  id INTEGER PRIMARY KEY,
  workspace_id TEXT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  detail TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_ws ON audit_events(workspace_id, at);

CREATE TABLE exports (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  policy TEXT NOT NULL,
  file_name TEXT NOT NULL,
  path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size INTEGER NOT NULL,
  summary TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`,
  },
  {
    version: 2,
    name: 'scope vocabulary, question answer types and claim corrections',
    rebuild: true,
    sql: `
ALTER TABLE workspaces ADD COLUMN tiers TEXT NOT NULL DEFAULT '[]';
ALTER TABLE workspaces ADD COLUMN regions TEXT NOT NULL DEFAULT '[]';
ALTER TABLE projects ADD COLUMN tier_scope TEXT;
ALTER TABLE projects ADD COLUMN region_scope TEXT;

CREATE TABLE questions_v2 (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  ord REAL NOT NULL,
  ref TEXT,
  section TEXT,
  text TEXT NOT NULL,
  original_text TEXT,
  type TEXT NOT NULL DEFAULT 'long_text'
    CHECK (type IN ('yes_no','short_text','long_text','multiple_choice','numeric','date','attachment')),
  options TEXT NOT NULL DEFAULT '[]',
  required INTEGER,
  explanation_required INTEGER NOT NULL DEFAULT 0,
  conditional_on TEXT,
  scope TEXT NOT NULL DEFAULT '{}',
  answer_loc TEXT,
  source_loc TEXT,
  notes TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT 'extracted' CHECK (origin IN ('extracted','manual','split','merged')),
  extraction TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','removed')),
  current_answer_id TEXT,
  review_state TEXT NOT NULL DEFAULT 'unanswered'
    CHECK (review_state IN ('unanswered','draft','needs_evidence','needs_review','approved','revision_requested')),
  stale_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO questions_v2 (id, project_id, workspace_id, ord, ref, section, text, original_text, type, options, required, answer_loc, source_loc, notes, origin, extraction, status, current_answer_id, review_state, stale_reason, created_at, updated_at)
  SELECT id, project_id, workspace_id, ord, ref, section, text, original_text, type, options, required, answer_loc, source_loc, notes, origin, extraction, status, current_answer_id, review_state, stale_reason, created_at, updated_at FROM questions;
DROP TABLE questions;
ALTER TABLE questions_v2 RENAME TO questions;
CREATE INDEX questions_project ON questions(project_id, status, ord);

CREATE TABLE claim_links (
  id INTEGER PRIMARY KEY,
  answer_revision_id TEXT NOT NULL REFERENCES answer_revisions(id) ON DELETE CASCADE,
  claim_index INTEGER NOT NULL,
  evidence_ord INTEGER NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('confirmed','rejected')),
  note TEXT NOT NULL DEFAULT '',
  reviewer TEXT NOT NULL,
  at TEXT NOT NULL,
  UNIQUE (answer_revision_id, claim_index, evidence_ord)
);
`,
  },
  {
    version: 3,
    name: 'providers: consents, usage ledger, batch drafting and embedding indexes',
    sql: `
CREATE TABLE consents (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('connected_mode','remote_embeddings','paid_inference')),
  granted INTEGER NOT NULL,
  text_version TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  at TEXT NOT NULL
);
CREATE TABLE provider_usage (
  id INTEGER PRIMARY KEY,
  workspace_id TEXT,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  purpose TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok','error','refused')),
  request_chars INTEGER NOT NULL DEFAULT 0,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  cost_usd REAL,
  cost_estimated INTEGER NOT NULL DEFAULT 1,
  error_code TEXT,
  ms INTEGER,
  at TEXT NOT NULL
);
CREATE INDEX provider_usage_at ON provider_usage(at);
CREATE TABLE batches (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('extractive','model')),
  provider TEXT,
  model TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued','running','paused','completed','cancelled','failed')),
  total INTEGER NOT NULL,
  estimate TEXT NOT NULL DEFAULT '{}',
  job_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE batch_items (
  id INTEGER PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL,
  ord INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','running','done','skipped','failed','cancelled')),
  base_answer_id TEXT,
  result_answer_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX batch_items_batch ON batch_items(batch_id, status, ord);
CREATE TABLE embedding_indexes (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  dims INTEGER,
  status TEXT NOT NULL CHECK (status IN ('building','ready','stale')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`,
  },
  {
    version: 4,
    name: 'provider usage: generation id, serving provider, returned model and attempt number',
    sql: `
ALTER TABLE provider_usage ADD COLUMN generation_id TEXT;
ALTER TABLE provider_usage ADD COLUMN provider_name TEXT;
ALTER TABLE provider_usage ADD COLUMN response_model TEXT;
ALTER TABLE provider_usage ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1;
`,
  },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;
