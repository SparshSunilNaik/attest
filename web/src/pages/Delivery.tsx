import { useMemo, useState } from 'react';
import { openImport } from '../lib/workflow.ts';
import { api } from '../lib/api.ts';
import { go, useResource } from '../lib/hooks.ts';
import { REVIEW, SUPPORT, fmtBytes, fmtDate, fmtDateTime } from '../lib/format.ts';
import type { Project, ReviewState, SupportState, Workspace } from '../lib/types.ts';
import { Empty, Pager, Spinner, StateGlyph, useAction } from '../components/ui.tsx';

type Policy = 'approved_only' | 'draft';
interface PreviewRow { questionId: string; ref: string | null; section: string | null; question: string; included: boolean; excludedReason: string | null; answer: string; state: ReviewState; sources: number; approvedBy: string | null; approvedAt: string | null; revno: number | null }
interface Preflight {
  policy: Policy; policyText: string; total: number; included: number; counts: Partial<Record<ReviewState, number>>;
  excluded: { questionId: string; ref: string | null; question: string; reason: string | null }[];
  unresolved: { questionId: string; ref: string | null; question: string; supportState: SupportState | null; state: ReviewState }[];
  blockers: { questionId: string; ref: string | null; question: string; blockers: string[] }[];
  preview: PreviewRow[]; meta: { client: string; project: string };
  writeBack: { available: boolean; mappedQuestions: number; note: string };
}
interface ExportRec { id: string; kind: string; policy: Policy; fileName: string; size: number; sha256: string; createdAt: string; summary: { included: number; total: number; written?: number; skipped?: { sheet: string; cell: string; reason: string }[]; fidelity?: { ok: boolean; checks: { name: string; ok: boolean; detail: string }[] }; originalUnchanged?: boolean } }

const KINDS = [
  { kind: 'xlsx_writeback', label: 'Completed copy of the client’s workbook', hint: 'Answers go into the original answer cells of a copy. Everything else is preserved and checked.' },
  { kind: 'docx', label: 'Response document (DOCX)', hint: 'Answers by section, with an evidence appendix.' },
  { kind: 'xlsx', label: 'Response workbook (XLSX)', hint: 'Answers, evidence appendix and exclusions sheets.' },
  { kind: 'csv', label: 'Answers (CSV)', hint: 'One row per question, in order. Formula-safe.' },
  { kind: 'json', label: 'Structured record (JSON)', hint: 'Approved answers only; with “Everything, marked DRAFT”, the full record of revisions, evidence and decisions.' },
] as const;

const ORDER: ReviewState[] = ['approved', 'needs_review', 'draft', 'revision_requested', 'needs_evidence', 'unanswered'];
const BAR: Record<ReviewState, string> = { approved: 'var(--color-signal)', needs_review: 'var(--color-review)', draft: '#6f8e9a', revision_requested: 'var(--color-bad)', needs_evidence: '#b9604f', unanswered: 'var(--color-desk-4)' };
type Panel = 'check' | 'export' | 'history';

export function Delivery({ ws, projects, projectId }: { ws: Workspace; projects: Project[] | null; projectId: string | null }) {
  const project = projects?.find((p) => p.id === projectId) ?? projects?.[0] ?? null;
  const [policy, setPolicy] = useState<Policy>('approved_only');
  const { data: pre } = useResource<Preflight>(project ? `/workspaces/${ws.id}/projects/${project.id}/delivery?policy=${policy}` : null);
  const { data: exports } = useResource<ExportRec[]>(project ? `/workspaces/${ws.id}/projects/${project.id}/exports` : null);
  const [panel, setPanel] = useState<Panel>('check');

  if (!projects) return <div className="p-6"><Spinner /></div>;
  if (!project) return <Empty title="Nothing to export yet" action={<button className="btn btn-primary" onClick={() => openImport([], 'questionnaire')}>Import a questionnaire</button>}>Import the client’s questionnaire, answer it, and approve the answers; the completed file is exported from here.</Empty>;
  const approved = pre?.counts.approved ?? 0;

  return (
    <div className="stack-on-narrow grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-3 p-3 md:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[360px_minmax(0,1fr)]">
      <aside className="desk-panel flex min-h-0 flex-col" aria-label="Readiness">
        <div className="border-b border-line p-4">
          <label className="sr-only" htmlFor="del-proj">Questionnaire</label>
          <select id="del-proj" className="field doc py-1.5 text-[15px]" value={project.id} onChange={(e) => go({ area: 'delivery', ws: ws.id, project: e.target.value })}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {pre && (
            <>
              <p className="doc mt-4 text-[24px] leading-tight text-ink"><span className="tnum">{approved}</span> of <span className="tnum">{pre.total}</span> answers approved</p>
              <div className="mt-2.5 flex h-[8px] overflow-hidden rounded-full bg-desk-4" role="img" aria-label={ORDER.map((s) => `${pre.counts[s] ?? 0} ${REVIEW[s].label}`).join(', ')}>
                {ORDER.map((s) => (pre.counts[s] && s !== "draft" && s !== "unanswered" ? <span key={s} style={{ width: `${(100 * pre.counts[s]!) / pre.total}%`, background: BAR[s] }} /> : null))}
              </div>
              <ul className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[12px] text-ink-2">
                {ORDER.map((s) => <li key={s} className="flex items-center justify-between gap-2"><span className="flex items-center gap-1.5"><StateGlyph state={s} size={8} />{REVIEW[s].label}</span><span className="tnum">{pre.counts[s] ?? 0}</span></li>)}
              </ul>
              <fieldset className="mt-4">
                <legend className="text-[12.5px] font-semibold text-ink-2">What goes into the package</legend>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  {(['approved_only', 'draft'] as const).map((p) => (
                    <label key={p} className={`flex cursor-pointer items-start gap-2 rounded-[10px] border px-2.5 py-2 text-[12.5px] ${policy === p ? 'border-signal bg-desk-3 text-ink' : 'border-line text-ink-2'}`}>
                      <input type="radio" name="policy" className="mt-0.5" checked={policy === p} onChange={() => setPolicy(p)} />
                      <span>{p === 'approved_only' ? 'Approved answers only' : 'Everything, marked DRAFT'}</span>
                    </label>
                  ))}
                </div>
                <p className="mt-1.5 text-[11.5px] text-ink-3">{pre.policyText}</p>
              </fieldset>
            </>
          )}
        </div>
        {pre && <Recommended ws={ws} project={project} pre={pre} policy={policy} onMore={() => setPanel('export')} />}
        <div className="flex gap-1 border-b border-line px-3 pt-2" role="tablist" aria-label="Export details">
          {([['check', `Check${pre ? ` (${pre.excluded.length + pre.blockers.length + pre.unresolved.filter((u) => !pre.excluded.some((e) => e.questionId === u.questionId)).length})` : ''}`], ['export', 'All formats'], ['history', `History${exports ? ` (${exports.length})` : ''}`]] as const).map(([t, l]) => (
            <button key={t} role="tab" aria-selected={panel === t} onClick={() => setPanel(t)} className={`px-2.5 pb-2 text-[13px] ${panel === t ? 'font-semibold text-ink shadow-[inset_0_-2px_var(--color-signal)]' : 'text-ink-3 hover:text-ink-2'}`}>{l}</button>
          ))}
        </div>
        <div className="min-h-0 flex-1">
          {!pre ? <div className="p-4"><Spinner /></div>
            : panel === 'check' ? <Checks ws={ws} project={project} pre={pre} />
            : panel === 'export' ? <Formats ws={ws} project={project} pre={pre} policy={policy} onDone={() => setPanel('history')} />
            : <History ws={ws} exports={exports} />}
        </div>
      </aside>
      <PackagePreview ws={ws} project={project} pre={pre} policy={policy} />
    </div>
  );
}

/** The one export most users want, without opening a tab: the client's own file when possible. */
function Recommended({ ws, project, pre, policy, onMore }: { ws: Workspace; project: Project; pre: Preflight; policy: Policy; onMore: () => void }) {
  const { busy, run } = useAction();
  const [done, setDone] = useState<string | null>(null);
  const kind = pre.writeBack.available ? 'xlsx_writeback' : 'docx';
  const label = kind === 'xlsx_writeback' ? 'Download the completed workbook' : 'Download the response document';
  if (/^Untitled workspace\b/.test(ws.name)) return <CompanyName ws={ws} />;
  return (
    <div className="border-b border-line px-4 py-3">
      <button className="btn btn-primary w-full" disabled={busy === 'rec'} aria-busy={busy === 'rec'} onClick={() => void run('rec', async () => {
        const r = await api.post<ExportRec>(`/workspaces/${ws.id}/projects/${project.id}/exports`, { kind, policy });
        const a = document.createElement('a'); a.href = `/api/workspaces/${ws.id}/exports/${r.id}/download`; a.download = r.fileName; document.body.appendChild(a); a.click(); a.remove();
        setDone(r.fileName);
      }, policy === 'draft' ? 'Exported, marked DRAFT throughout.' : 'Exported approved answers only.')}>{label}{policy === 'draft' ? ' (DRAFT)' : ''}</button>
      <p className="mt-1.5 text-[11.5px] text-ink-3">{kind === 'xlsx_writeback' ? 'Your answers in the client’s own file, in the original answer cells.' : 'The questionnaire was not a workbook, so the answers go into a response document.'} {pre.included} of {pre.total} questions carry an answer.</p>
      {done && <p className="mt-1 text-[12px] text-ok" role="status">Saved {done} to your downloads. <button className="underline" onClick={onMore}>Other formats</button></p>}
    </div>
  );
}

/** The response names the company: a provisional workspace name is replaced before anything is exported. */
function CompanyName({ ws }: { ws: Workspace }) {
  const [name, setName] = useState('');
  const { busy, run } = useAction();
  return (
    <form className="border-b border-line px-4 py-3" onSubmit={(e) => { e.preventDefault(); void run('cn', () => api.patch(`/workspaces/${ws.id}`, { name: name.trim() }), 'Company name saved.'); }}>
      <label className="label" htmlFor="company-name">Company name, as the client should see it</label>
      <p className="text-[11.5px] text-ink-3">The response is headed with it; this workspace is still called “{ws.name}”.</p>
      <div className="mt-1.5 flex gap-1.5"><input id="company-name" className="field py-1.5" value={name} onChange={(e) => setName(e.target.value)} autoComplete="organization" required /><button className="btn btn-sm" disabled={!name.trim() || busy === 'cn'}>Save</button></div>
    </form>
  );
}

function Checks({ ws, project, pre }: { ws: Workspace; project: Project; pre: Preflight }) {
  const [page, setPage] = useState(0);
  const rows = [
    ...pre.blockers.map((x) => ({ id: x.questionId, ref: x.ref, q: x.question, why: `Included with unresolved checks: ${x.blockers.join(' ')}`, tone: 'text-bad' })),
    ...pre.excluded.map((x) => ({ id: x.questionId, ref: x.ref, q: x.question, why: `Left blank: ${x.reason ?? ''}`, tone: 'text-ink-3' })),
    ...pre.unresolved.filter((u) => !pre.excluded.some((e) => e.questionId === u.questionId)).map((x) => ({ id: x.questionId, ref: x.ref, q: x.question, why: `In the file, but not fully backed: ${(x.supportState ? SUPPORT[x.supportState].label : REVIEW[x.state].label).toLowerCase()}`, tone: 'text-bad' })),
  ];
  if (!rows.length) return <Empty title="Ready to send">Every question carries an approved answer with evidence.</Empty>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <p className="px-4 pt-3 text-[12.5px] text-ink-2"><b className="tnum text-ink">{pre.included}</b> of <span className="tnum">{pre.total}</span> questions will carry an answer.{summarise(rows.filter((r) => r.why.startsWith('Left blank')).map((r) => r.why))}{(() => { const n = rows.filter((r) => !r.why.startsWith('Left blank')).length; return n ? ` In the file but not fully backed or with unresolved checks: ${n}.` : ''; })()} Open any item to resolve it.</p>
      <ul className="pane mt-1 flex-1" aria-label="Items to check">
        {rows.slice(page * 8, page * 8 + 8).map((r, i) => (
          <li key={r.id + i}>
            <button className="w-full border-b border-line px-4 py-2 text-left hover:bg-desk-3" onClick={() => go({ area: 'studio', ws: ws.id, project: project.id, question: r.id })}>
              <span className="loc mr-2">{r.ref ?? '—'}</span><span className="doc text-[14px] text-ink">{r.q}</span>
              <span className={`mt-0.5 block text-[11.5px] ${r.tone}`}>{r.why}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="border-t border-line px-3 py-1"><Pager page={page} pages={Math.ceil(rows.length / 8)} onPage={setPage} label="Check list pages" /></div>
    </div>
  );
}

/** "12 not approved, 3 unanswered": exclusions grouped by reason instead of a long undifferentiated list. */
function summarise(reasons: string[]): string {
  const c = new Map<string, number>();
  for (const r of reasons) { const k = r.replace(/^Left blank: /, '').replace(/\s*\(.*\)$/, '').toLowerCase(); c.set(k, (c.get(k) ?? 0) + 1); }
  return c.size ? ` Left out: ${[...c].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => `${n} ${k}`).join(', ')}.` : '';
}

function Formats({ ws, project, pre, policy, onDone }: { ws: Workspace; project: Project; pre: Preflight; policy: Policy; onDone: () => void }) {
  const { busy, run } = useAction();
  if (/^Untitled workspace\b/.test(ws.name)) return <CompanyName ws={ws} />;
  return (
    <ul className="pane h-full space-y-2 p-3" aria-label="Export formats">
      {KINDS.map((k) => {
        const disabled = k.kind === 'xlsx_writeback' && !pre.writeBack.available;
        return (
          <li key={k.kind}>
            <button className="w-full rounded-[12px] border border-line p-3 text-left transition-colors hover:border-ink-3 hover:bg-desk-3 disabled:opacity-50" disabled={disabled || !!busy} aria-busy={busy === k.kind}
              onClick={() => void run(k.kind, async () => {
                const r = await api.post<ExportRec>(`/workspaces/${ws.id}/projects/${project.id}/exports`, { kind: k.kind, policy });
                const a = document.createElement('a'); a.href = `/api/workspaces/${ws.id}/exports/${r.id}/download`; a.download = r.fileName; document.body.appendChild(a); a.click(); a.remove();
                onDone();
              }, policy === 'draft' ? 'Draft export created. It is marked DRAFT throughout.' : 'Export created.')}>
              <span className="block text-[13.5px] font-semibold text-ink">{busy === k.kind ? 'Preparing…' : k.label}</span>
              <span className="block text-[12px] text-ink-3">{disabled ? pre.writeBack.note : k.kind === 'xlsx_writeback' ? `${pre.writeBack.mappedQuestions} answer cells mapped. ${k.hint}` : k.hint}</span>
            </button>
          </li>
        );
      })}
      <li className="px-1 text-[11.5px] text-ink-3">Exports are saved on this computer and listed under History with their fingerprint.</li>
    </ul>
  );
}

function History({ ws, exports }: { ws: Workspace; exports: ExportRec[] | null }) {
  return (
    <div className="pane h-full p-3 text-[12.5px]">
      {exports?.length === 0 && <p className="p-2 text-ink-3">No exports yet.</p>}
      <ul className="space-y-2">
        {exports?.map((e) => (
          <li key={e.id} className="rounded-[12px] border border-line p-3">
            <a className="break-all font-semibold text-signal underline" href={`/api/workspaces/${ws.id}/exports/${e.id}/download`} download>{e.fileName}</a>
            <p className="text-ink-3">{fmtDateTime(e.createdAt)} · {fmtBytes(e.size)} · <span className="tnum">{e.summary.included}/{e.summary.total}</span> answers · {e.policy === 'draft' ? 'DRAFT' : 'approved only'}</p>
            <p className="font-mono text-[10.5px] text-ink-3" title={e.sha256}>sha256 {e.sha256.slice(0, 16)}…</p>
            {e.summary.fidelity && (
              <details className="mt-1">
                <summary className={`cursor-pointer ${e.summary.fidelity.ok ? 'text-ok' : 'text-bad'}`}>{e.summary.fidelity.ok ? 'Fidelity check passed' : 'Fidelity check failed: do not send'} · {e.summary.written} cells written{e.summary.originalUnchanged ? ' · original unchanged' : ''}</summary>
                <ul className="mt-1 space-y-0.5 text-ink-2">{e.summary.fidelity.checks.map((c) => <li key={c.name}>{c.ok ? '✓' : '✕'} {c.name}: {c.detail}</li>)}</ul>
                {e.summary.skipped && e.summary.skipped.length > 0 && <ul className="mt-1 text-review">{e.summary.skipped.map((s, i) => <li key={i}>Skipped {s.sheet}!{s.cell}: {s.reason}</li>)}</ul>}
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A faithful preview of the package: the exact answer text each export would carry, and what is left blank. */
function PackagePreview({ ws, project, pre, policy }: { ws: Workspace; project: Project; pre: Preflight | null; policy: Policy }) {
  const [page, setPage] = useState(0);
  const PER = 10;
  const sections = useMemo(() => {
    const rows = pre?.preview.slice(page * PER, page * PER + PER) ?? [];
    const out: { name: string | null; rows: PreviewRow[] }[] = [];
    for (const r of rows) { const last = out[out.length - 1]; if (last && last.name === r.section) last.rows.push(r); else out.push({ name: r.section, rows: [r] }); }
    return out;
  }, [pre, page]);
  return (
    <section className="desk-panel flex min-h-0 flex-col" aria-label="Package preview">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <h2 className="text-[14px] font-semibold">Package preview</h2>
        <span className="text-[12px] text-ink-3">Exactly what the response document will say. Select a question to work on it.</span>
      </div>
      <div className="pane relative flex-1 px-3 py-5 sm:px-8" tabIndex={0} aria-label="Preview pages">
        {!pre ? <Spinner label="Building the preview…" /> : (
          <article className="paper relative mx-auto max-w-[780px] overflow-hidden px-6 pb-8 pt-6 sm:px-12">
            {policy === 'draft' && <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-[24deg] select-none text-[110px] font-black tracking-[.1em] text-[#9b2f21]/10">DRAFT</span>}
            <header className="border-b border-paper-line pb-3">
              <p className="text-[11.5px] text-paper-ink-2">{ws.name} · response to {pre.meta.client || 'client'}</p>
              <h3 className="doc mt-1 text-[24px] leading-tight text-paper-ink">{pre.meta.project}</h3>
              <p className="mt-1 text-[11.5px] text-paper-ink-2">{policy === 'draft' ? 'DRAFT: not approved. Do not send.' : `Approved answers only · ${pre.included} of ${pre.total} answered`} · prepared {fmtDate(new Date().toISOString())}</p>
            </header>
            {sections.map((s, si) => (
              <div key={si} className="mt-4">
                {s.name && <h4 className="text-[12px] font-semibold text-paper-ink-2">{s.name}</h4>}
                <ol className="mt-1.5 space-y-3">
                  {s.rows.map((r) => (
                    <li key={r.questionId}>
                      <button className="-mx-2 block w-[calc(100%+1rem)] rounded-[4px] px-2 py-1 text-left hover:bg-paper-2" onClick={() => go({ area: 'studio', ws: ws.id, project: project.id, question: r.questionId })}>
                        <p className="text-[13px] font-semibold text-paper-ink"><span className="mr-2 font-mono text-[11px] text-paper-ink-2">{r.ref ?? '—'}</span>{r.question}</p>
                        {r.included ? (
                          <p className="doc mt-1 text-[14.5px] leading-relaxed text-paper-ink">{r.answer || <i className="text-paper-ink-2">(empty answer)</i>}</p>
                        ) : (
                          <p className="mt-1 rounded-[3px] border border-dashed border-paper-line px-2 py-1 text-[12.5px] text-paper-ink-2">Left blank: {r.excludedReason}</p>
                        )}
                        {r.included && (
                          <p className="mt-0.5 text-[11px] text-paper-ink-2">
                            {r.approvedBy ? `Approved by ${r.approvedBy}, revision ${r.revno}` : `${REVIEW[r.state].label}, not approved`}
                            {r.sources > 0 ? ` · ${r.sources} source${r.sources > 1 ? 's' : ''} in the appendix` : ''}
                          </p>
                        )}
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </article>
        )}
      </div>
      {pre && <div className="border-t border-line px-4 py-1.5"><Pager page={page} pages={Math.ceil(pre.preview.length / PER)} onPage={setPage} label="Preview pages" /></div>}
    </section>
  );
}
