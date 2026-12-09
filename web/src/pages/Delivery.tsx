import { useState } from 'react';
import { api } from '../lib/api.ts';
import { go, useResource } from '../lib/hooks.ts';
import { REVIEW, SUPPORT, fmtBytes, fmtDateTime } from '../lib/format.ts';
import type { Project, ReviewState, SupportState, Workspace } from '../lib/types.ts';
import { Empty, Pager, Spinner, StateGlyph, useAction } from '../components/ui.tsx';

type Policy = 'approved_only' | 'draft';
interface Preflight {
  policy: Policy; policyText: string; total: number; included: number; counts: Partial<Record<ReviewState, number>>;
  excluded: { questionId: string; ref: string | null; question: string; reason: string | null }[];
  unresolved: { questionId: string; ref: string | null; question: string; supportState: SupportState | null; state: ReviewState }[];
  blockers: { questionId: string; ref: string | null; question: string; blockers: string[] }[];
  writeBack: { available: boolean; mappedQuestions: number; note: string };
}
interface ExportRec { id: string; kind: string; policy: Policy; fileName: string; size: number; sha256: string; createdAt: string; summary: { included: number; total: number; written?: number; skipped?: { sheet: string; cell: string; reason: string }[]; fidelity?: { ok: boolean; checks: { name: string; ok: boolean; detail: string }[] }; originalUnchanged?: boolean } }

const KINDS = [
  { kind: 'xlsx_writeback', label: 'Completed copy of the client’s workbook', hint: 'Answers written into the original answer cells of a copy. Everything else is preserved and checked.' },
  { kind: 'docx', label: 'Response document (DOCX)', hint: 'Readable answers by section, with an evidence appendix.' },
  { kind: 'xlsx', label: 'Response workbook (XLSX)', hint: 'Answers, an evidence appendix sheet and an exclusions sheet.' },
  { kind: 'csv', label: 'Answers (CSV)', hint: 'One row per question, in original order. Spreadsheet-formula safe.' },
  { kind: 'json', label: 'Structured backup (JSON)', hint: 'Questions, every revision, evidence and decisions.' },
] as const;

const ORDER: ReviewState[] = ['approved', 'needs_review', 'draft', 'revision_requested', 'needs_evidence', 'unanswered'];
const BAR: Record<ReviewState, string> = { approved: 'var(--color-stamp)', needs_review: 'var(--color-part)', draft: '#b9c4bd', revision_requested: 'var(--color-conf)', needs_evidence: '#d98a85', unanswered: '#e1e6e2' };

export function Delivery({ ws, projects, projectId }: { ws: Workspace; projects: Project[] | null; projectId: string | null }) {
  const project = projects?.find((p) => p.id === projectId) ?? null;
  const [policy, setPolicy] = useState<Policy>('approved_only');
  const { data: pre } = useResource<Preflight>(project ? `/workspaces/${ws.id}/projects/${project.id}/delivery?policy=${policy}` : null);
  const { data: exports } = useResource<ExportRec[]>(project ? `/workspaces/${ws.id}/projects/${project.id}/exports` : null);
  const { busy, run } = useAction();
  const [tab, setTab] = useState<'excluded' | 'unresolved' | 'blockers'>('excluded');
  const [page, setPage] = useState(0);

  if (!projects) return <div className="p-6"><Spinner /></div>;
  if (!project) return <div className="p-3"><section className="sheet h-full"><Empty title="Nothing to deliver yet">Create a questionnaire project in Intake first.</Empty></section></div>;
  const rows = pre ? (tab === 'excluded' ? pre.excluded.map((x) => ({ id: x.questionId, ref: x.ref, q: x.question, why: x.reason ?? '' })) : tab === 'unresolved' ? pre.unresolved.map((x) => ({ id: x.questionId, ref: x.ref, q: x.question, why: x.supportState ? SUPPORT[x.supportState].label : REVIEW[x.state].label })) : pre.blockers.map((x) => ({ id: x.questionId, ref: x.ref, q: x.question, why: x.blockers.join(' ') }))) : [];

  return (
    <div className="stack-on-narrow grid h-full grid-cols-[320px_minmax(0,1fr)_400px] gap-3 p-3">
      <aside className="sheet pane p-5" aria-label="Completion">
        <select className="field doc text-[15px]" aria-label="Questionnaire" value={project.id} onChange={(e) => go({ area: 'delivery', ws: ws.id, project: e.target.value })}>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {pre && (
          <>
            <h1 className="doc mt-5 text-[26px] leading-tight">{pre.counts.approved ?? 0} of {pre.total} answers approved</h1>
            <div className="mt-3 flex h-3 overflow-hidden rounded-[2px]" role="img" aria-label={ORDER.map((s) => `${pre.counts[s] ?? 0} ${REVIEW[s].label}`).join(', ')}>
              {ORDER.map((s) => (pre.counts[s] ? <span key={s} style={{ width: `${(100 * pre.counts[s]!) / pre.total}%`, background: BAR[s] }} /> : null))}
            </div>
            <ul className="mt-3 space-y-1 text-[13px]">
              {ORDER.map((s) => <li key={s} className="flex items-center justify-between"><span className="flex items-center gap-2"><StateGlyph state={s} />{REVIEW[s].label}</span><span>{pre.counts[s] ?? 0}</span></li>)}
            </ul>
            <fieldset className="mt-6">
              <legend className="text-[13px] font-semibold">Export policy</legend>
              {(['approved_only', 'draft'] as const).map((p) => (
                <label key={p} className={`mt-2 flex cursor-pointer gap-2 rounded-[3px] border p-2.5 text-[13px] ${policy === p ? 'border-stamp bg-stamp-2' : 'border-rule'}`}>
                  <input type="radio" name="policy" checked={policy === p} onChange={() => { setPolicy(p); setPage(0); }} />
                  <span><b className="font-medium">{p === 'approved_only' ? 'Approved answers only' : 'Draft (everything, marked DRAFT)'}</b></span>
                </label>
              ))}
              <p className="mt-2 text-[12px] text-ink-2">{pre.policyText}</p>
            </fieldset>
          </>
        )}
      </aside>
      <section className="sheet flex min-h-0 flex-col" aria-label="Before you download">
        <header className="border-b border-rule px-5 pt-4">
          <h2 className="text-[15px] font-semibold">Before you download</h2>
          {pre && <p className="mt-1 text-[13px] text-ink-2">{pre.included} of {pre.total} questions will carry an answer under this policy.</p>}
          <div className="mt-3 flex gap-4 text-[13px]" role="tablist">
            {([['excluded', `Left blank (${pre?.excluded.length ?? 0})`], ['unresolved', `Evidence gaps (${pre?.unresolved.length ?? 0})`], ['blockers', `Included with blockers (${pre?.blockers.length ?? 0})`]] as const).map(([t, l]) => (
              <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setPage(0); }} className={`pb-2 ${tab === t ? 'font-semibold text-stamp shadow-[inset_0_-2px_var(--color-stamp)]' : 'text-ink-2'}`}>{l}</button>
            ))}
          </div>
        </header>
        <div className="pane flex-1">
          {!pre && <div className="p-4"><Spinner /></div>}
          {pre && rows.length === 0 && <Empty title="Nothing here">{tab === 'excluded' ? 'Every question will carry an answer.' : tab === 'unresolved' ? 'No answers are missing evidence.' : 'No included answer has unresolved blockers.'}</Empty>}
          <ul>
            {rows.slice(page * 12, page * 12 + 12).map((r) => (
              <li key={r.id} className="border-b border-rule-2 px-5 py-2.5">
                <button className="w-full text-left" onClick={() => go({ area: 'studio', ws: ws.id, project: project.id, question: r.id })}>
                  <span className="loc mr-2">{r.ref ?? '—'}</span><span className="doc text-[14.5px]">{r.q}</span>
                  <span className="mt-0.5 block text-[12px] text-ink-2">{r.why}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="border-t border-rule px-4 py-1.5"><Pager page={page} pages={Math.ceil(rows.length / 12)} onPage={setPage} label="List pages" /></div>
      </section>
      <aside className="sheet flex min-h-0 flex-col" aria-label="Export">
        <div className="border-b border-rule p-4">
          <h2 className="text-[15px] font-semibold">Export {policy === 'draft' ? 'a draft' : 'approved answers'}</h2>
          <ul className="mt-2 space-y-2">
            {KINDS.map((k) => {
              const disabled = k.kind === 'xlsx_writeback' && !pre?.writeBack.available;
              return (
                <li key={k.kind}>
                  <button className="w-full rounded-[3px] border border-rule bg-white p-2.5 text-left hover:border-ink-3 disabled:opacity-50" disabled={disabled || !!busy}
                    onClick={() => void run(k.kind, async () => { const r = await api.post<ExportRec>(`/workspaces/${ws.id}/projects/${project.id}/exports`, { kind: k.kind, policy }); const a = document.createElement('a'); a.href = `/api/workspaces/${ws.id}/exports/${r.id}/download`; a.download = r.fileName; document.body.appendChild(a); a.click(); a.remove(); }, 'Export created.')}>
                    <span className="block text-[13px] font-medium">{busy === k.kind ? 'Preparing…' : k.label}</span>
                    <span className="block text-[12px] text-ink-2">{disabled ? pre?.writeBack.note : k.hint}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="pane flex-1 p-4">
          <h3 className="text-[13px] font-semibold">Recent exports</h3>
          {exports?.length === 0 && <p className="mt-1 text-[12.5px] text-ink-2">None yet.</p>}
          <ul className="mt-2 space-y-2 text-[12.5px]">
            {exports?.map((e) => (
              <li key={e.id} className="rounded-[3px] border border-rule-2 p-2.5">
                <a className="break-all font-medium text-stamp underline" href={`/api/workspaces/${ws.id}/exports/${e.id}/download`} download>{e.fileName}</a>
                <p className="text-ink-2">{fmtDateTime(e.createdAt)} · {fmtBytes(e.size)} · {e.summary.included}/{e.summary.total} answers · {e.policy === 'draft' ? 'DRAFT' : 'approved only'}</p>
                {e.summary.fidelity && (
                  <details className="mt-1">
                    <summary className={`cursor-pointer ${e.summary.fidelity.ok ? 'text-sup' : 'text-conf'}`}>{e.summary.fidelity.ok ? 'Fidelity check passed' : 'Fidelity check FAILED — do not send'} · {e.summary.written} cells written{e.summary.originalUnchanged ? ' · original unchanged' : ''}</summary>
                    <ul className="mt-1 space-y-0.5">{e.summary.fidelity.checks.map((c) => <li key={c.name}>{c.ok ? '✓' : '✗'} {c.name}: {c.detail}</li>)}</ul>
                    {e.summary.skipped && e.summary.skipped.length > 0 && <ul className="mt-1 text-part">{e.summary.skipped.map((s, i) => <li key={i}>Skipped {s.sheet}!{s.cell}: {s.reason}</li>)}</ul>}
                  </details>
                )}
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}
