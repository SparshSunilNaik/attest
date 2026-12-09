import type { Authority, Loc, QType, ReviewState, SupportState, YesNo } from './types.ts';

export const AUTHORITY: Record<Authority, { label: string; hint: string }> = {
  approved_policy: { label: 'Approved policy', hint: 'A current, approved company policy. Can stand as evidence.' },
  approved_spec: { label: 'Approved specification', hint: 'An approved technical or product document. Can stand as evidence.' },
  approved_response: { label: 'Past approved answer', hint: 'A previously approved questionnaire response. Not proof that it is still true.' },
  unreviewed: { label: 'Unreviewed', hint: 'Not approved as a source. Treat as a lead, not as proof.' },
  superseded: { label: 'Superseded', hint: 'Replaced by a newer document. Excluded from evidence.' },
};

export const SUPPORT: Record<SupportState, { label: string; short: string; color: string; bg: string; hint: string }> = {
  supported: { label: 'Supported by evidence', short: 'Supported', color: 'var(--color-sup)', bg: 'var(--color-sup-bg)', hint: 'Current, approved sources back every statement.' },
  partial: { label: 'Partly supported', short: 'Partial', color: 'var(--color-part)', bg: 'var(--color-part-bg)', hint: 'Some statements need confirmation.' },
  conflicting: { label: 'Sources conflict', short: 'Conflict', color: 'var(--color-conf)', bg: 'var(--color-conf-bg)', hint: 'Credible sources disagree. Resolve before answering.' },
  insufficient: { label: 'Not enough evidence', short: 'No evidence', color: 'var(--color-ins)', bg: 'var(--color-ins-bg)', hint: 'Nothing current answers this. Confirmation is needed.' },
};

export const REVIEW: Record<ReviewState, { label: string; color: string }> = {
  unanswered: { label: 'Unanswered', color: 'var(--color-ink-3)' },
  draft: { label: 'Draft — not reviewed', color: 'var(--color-ink-2)' },
  needs_evidence: { label: 'Needs evidence', color: 'var(--color-conf)' },
  needs_review: { label: 'Ready for review', color: 'var(--color-part)' },
  approved: { label: 'Approved', color: 'var(--color-stamp)' },
  revision_requested: { label: 'Changes requested', color: 'var(--color-conf)' },
};

export const QTYPE: Record<QType, string> = { yes_no: 'Yes / No', short_text: 'Short answer', long_text: 'Long answer', multiple_choice: 'Multiple choice', numeric: 'Number', date: 'Date', attachment: 'Attachment' };

export const ACTION_LABEL: Record<string, string> = {
  'document.imported': 'imported a source', 'document.replaced': 'replaced a source', 'document.parsed': 'indexed a source', 'document.deleted': 'deleted a source', 'document.updated': 'updated source details',
  'project.created': 'created a questionnaire', 'questions.extracted': 'extracted questions', 'answer.revision_saved': 'saved an answer revision', 'answer.approved': 'approved an answer', 'answer.revision_requested': 'requested changes',
  'answer.submitted': 'marked an answer ready', 'export.created': 'exported responses', 'library.saved': 'saved to the library', 'library.reused': 'reused a library answer', 'evidence.changed': 'sent answers back for review',
  'workspace.created': 'created the workspace', 'workspace.updated': 'updated the workspace', 'claim_link.confirmed': 'confirmed an evidence link', 'claim_link.rejected': 'rejected an evidence link',
  'document.no_text': 'imported a file with no readable text', 'batch.created': 'started a batch of drafts', 'batch.paused': 'paused a batch', 'batch.resumed': 'resumed a batch',
  'batch.cancelled': 'cancelled a batch', 'batch.completed': 'finished a batch of drafts', 'embeddings.build_started': 'started a semantic index', 'embeddings.deleted': 'deleted the semantic index',
  'project.deleted': 'deleted a questionnaire', 'library.retired': 'retired a library answer', 'workspace.deleted': 'deleted a workspace',
  'ai.settings_changed': 'changed AI settings', 'ai.key_set': 'saved an API key', 'ai.key_removed': 'removed the API key',
};
export const relTime = (iso: string | null | undefined) => {
  if (!iso) return '';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (s < 60) return rtf.format(-Math.round(s), 'second');
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  return rtf.format(-Math.round(s / 86400), 'day');
};
export const YESNO: Record<Exclude<YesNo, null>, string> = { yes: 'Yes', no: 'No', partial: 'Partially', needs_confirmation: 'Needs confirmation' };
export const ORIGIN: Record<string, string> = { manual: 'written by a person', model: 'drafted by the local model', extractive: 'quoted from evidence (no AI)', library: 'reused from the answer library' };

export function fmtLoc(l: Loc | null | undefined): string {
  if (!l) return 'location not recorded';
  const p: string[] = [];
  if (l.sheet) p.push(`${l.sheet}`);
  if (l.cell) p.push(l.cell); else if (l.cells) p.push(l.cells); else if (l.row && !l.sheet) p.push(`row ${l.row}`); else if (l.row) p.push(`row ${l.row}`);
  if (l.page) p.push(`p. ${l.page}${l.pageEnd && l.pageEnd !== l.page ? `–${l.pageEnd}` : ''}${l.column ? ` (${l.column} column)` : ''}`);
  if (l.table !== undefined) p.push(`table ${l.table + 1}${l.tableRow !== undefined ? `, row ${l.tableRow + 1}` : ''}`);
  if (l.line) p.push(`line ${l.line}`);
  if (l.headingPath?.length && !l.sheet) p.push(`§ ${l.headingPath[l.headingPath.length - 1]}`);
  return p.join(' · ') || 'start of document';
}

export const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const fmtDateTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const fmtBytes = (n: number | null | undefined) => (n == null ? '—' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const age = (days: number | null) => (days == null ? '' : days < 45 ? `${days} days old` : days < 700 ? `${Math.round(days / 30)} months old` : `${(days / 365).toFixed(1)} years old`);
