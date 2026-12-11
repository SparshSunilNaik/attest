import { useEffect, useMemo, useState } from 'react';
import { openImport } from '../lib/workflow.ts';
import { api } from '../lib/api.ts';
import { go, useResource } from '../lib/hooks.ts';
import { REVIEW, SUPPORT, fmtBytes, fmtDate, fmtDateTime } from '../lib/format.ts';
import type { Project, ReviewState, SupportState, Workspace } from '../lib/types.ts';
import { Empty, Pager, Spinner, StateGlyph, useAction } from '../components/ui.tsx';

type Purpose = 'client' | 'evidence' | 'internal';
interface Citation { questionId: string; ref: string | null; ord: number; documentName: string; location: string; quote: string; removed: boolean }
interface MetaIssue { field: string; value: string; level: 'certain' | 'likely'; questionId: string | null; ref: string | null }
const PURPOSES: { id: Purpose; label: string }[] = [{ id: 'client', label: 'Client submission' }, { id: 'evidence', label: 'Evidence package' }, { id: 'internal', label: 'Internal review' }];
const KINDS_FOR: Record<Purpose, string[]> = { client: ['xlsx_writeback', 'docx', 'xlsx', 'csv', 'json'], evidence: ['docx', 'xlsx', 'json'], internal: ['xlsx', 'docx', 'csv', 'json', 'xlsx_writeback'] };
const PURPOSE_LABEL: Record<string, string> = { client: 'client submission', evidence: 'evidence package', internal: 'INTERNAL', approved_only: 'approved only (before rc.3)', draft: 'DRAFT (before rc.3)' };
interface PreviewRow { questionId: string; ref: string | null; section: string | null; question: string; included: boolean; excludedReason: string | null; answer: string; state: ReviewState; sources: number; approvedBy: string | null; approvedAt: string | null; revno: number | null }
interface Preflight {
  purpose: Purpose; purposeText: string; total: number; included: number; counts: Partial<Record<ReviewState, number>>;
  excluded: { questionId: string; ref: string | null; question: string; reason: string | null }[];
  unresolved: { questionId: string; ref: string | null; question: string; supportState: SupportState | null; state: ReviewState }[];
  blockers: { questionId: string; ref: string | null; question: string; blockers: string[] }[];
  preview: PreviewRow[]; meta: { client: string; project: string }; citations: Citation[]; metadataIssues: MetaIssue[];
  writeBack: { available: boolean; mappedQuestions: number; note: string };
}
interface ExportRec { id: string; kind: string; policy: string; fileName: string; size: number; sha256: string; createdAt: string; summary: { included: number; total: number; written?: number; skipped?: { sheet: string; cell: string; reason: string }[]; reduced?: { sheet: string; cell: string; kept: string; reason: string }[]; fidelity?: { ok: boolean; checks: { name: string; ok: boolean; detail: string }[] }; originalUnchanged?: boolean } }

const KINDS: { kind: string; label: string; hint: Record<Purpose, string> }[] = [
  { kind: 'xlsx_writeback', label: 'Completed copy of the client’s workbook', hint: { client: 'Approved answers in the original answer cells of a copy. Everything else is preserved and checked; a copy that fails the check is not created.', evidence: '', internal: 'Every current answer in a copy, each marked DRAFT unless approved.' } },
  { kind: 'docx', label: 'Response document (DOCX)', hint: { client: 'Questions and approved answers by section.', evidence: 'Questions and approved answers, with the citations you selected.', internal: 'Every current answer with its status, evidence appendix and approvals.' } },
  { kind: 'xlsx', label: 'Response workbook (XLSX)', hint: { client: 'One row per question: ID, section, question, answer.', evidence: 'Answers, plus a sheet of the citations you selected.', internal: 'Answers with review status, evidence appendix and exclusions.' } },
  { kind: 'csv', label: 'Answers (CSV)', hint: { client: 'One row per question, in order. Formula-safe.', evidence: '', internal: 'One row per question with review columns. Formula-safe.' } },
  { kind: 'json', label: 'Structured record (JSON)', hint: { client: 'Questions and approved answers.', evidence: 'Answers and the citations you selected.', internal: 'The full record: revisions, evidence and decisions.' } },
];

const ORDER: ReviewState[] = ['approved', 'needs_review', 'draft', 'revision_requested', 'needs_evidence', 'unanswered'];
const BAR: Record<ReviewState, string> = { approved: 'var(--color-signal)', needs_review: 'var(--color-review)', draft: '#6f8e9a', revision_requested: 'var(--color-bad)', needs_evidence: '#b9604f', unanswered: 'var(--color-desk-4)' };
type Panel = 'check' | 'export' | 'history';

export function Delivery({ ws, projects, projectId }: { ws: Workspace; projects: Project[] | null; projectId: string | null }) {
  const project = projects?.find((p) => p.id === projectId) ?? projects?.[0] ?? null;
  const [purpose, setPurpose] = useState<Purpose>('client');
  const [selected, setSelected] = useState<string[]>([]); // "questionId#ord", chosen explicitly for an evidence package
  const [ackMeta, setAckMeta] = useState(false);
  const { data: pre } = useResource<Preflight>(project ? `/workspaces/${ws.id}/projects/${project.id}/delivery?purpose=${purpose}` : null);
  // An acknowledgement covers the issues it was given for: it resets when they or the questionnaire change.
  const issueKey = JSON.stringify(pre?.metadataIssues ?? []);
  useEffect(() => { setAckMeta(false); setSelected([]); }, [project?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setAckMeta(false); }, [issueKey]);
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
                <legend className="text-[12.5px] font-semibold text-ink-2">Who is this export for?</legend>
                <div className="mt-1.5 grid grid-cols-3 gap-1">
                  {PURPOSES.map((p) => (
                    <label key={p.id} className={`flex cursor-pointer items-start gap-1.5 rounded-[10px] border px-2 py-1.5 text-[12px] leading-snug ${purpose === p.id ? 'border-signal bg-desk-3 text-ink' : 'border-line text-ink-2'}`}>
                      <input type="radio" name="purpose" className="mt-0.5" checked={purpose === p.id} onChange={() => { setPurpose(p.id); setAckMeta(false); }} />
                      <span>{p.label}</span>
                    </label>
                  ))}
                </div>
                <p className="mt-1.5 text-[11.5px] text-ink-3">{purpose === 'client' ? 'Recommended. ' : ''}{pre.purposeText}</p>
              </fieldset>
            </>
          )}
        </div>
        {pre && <MetadataNotice ws={ws} project={project} issues={pre.metadataIssues} ack={ackMeta} setAck={setAckMeta} />}
        {pre && <Recommended ws={ws} project={project} pre={pre} purpose={purpose} selected={selected} ackMeta={ackMeta} onMore={() => setPanel('export')} />}
        <div className="flex gap-1 border-b border-line px-3 pt-2" role="tablist" aria-label="Export details">
          {([['check', purpose === 'evidence' ? `Select evidence (${selected.length})` : `Check${pre ? ` (${pre.excluded.length + pre.blockers.length + pre.unresolved.filter((u) => !pre.excluded.some((e) => e.questionId === u.questionId)).length})` : ''}`], ['export', 'All formats'], ['history', `History${exports ? ` (${exports.length})` : ''}`]] as const).map(([t, l]) => (
            <button key={t} role="tab" aria-selected={panel === t} onClick={() => setPanel(t)} className={`px-2.5 pb-2 text-[13px] ${panel === t ? 'font-semibold text-ink shadow-[inset_0_-2px_var(--color-signal)]' : 'text-ink-3 hover:text-ink-2'}`}>{l}</button>
          ))}
        </div>
        <div className="min-h-0 flex-1">
          {!pre ? <div className="p-4"><Spinner /></div>
            : panel === 'check' ? (purpose === 'evidence' ? <EvidencePicker pre={pre} selected={selected} setSelected={setSelected} /> : <Checks ws={ws} project={project} pre={pre} />)
            : panel === 'export' ? <Formats ws={ws} project={project} pre={pre} purpose={purpose} selected={selected} ackMeta={ackMeta} onDone={() => setPanel('history')} />
            : <History ws={ws} exports={exports} />}
        </div>
      </aside>
      <PackagePreview ws={ws} project={project} pre={pre} purpose={purpose} selected={selected} />
    </div>
  );
}

/** The one export most users want, without opening a tab: the client's own file when possible. */
function Recommended({ ws, project, pre, purpose, selected, ackMeta, onMore }: { ws: Workspace; project: Project; pre: Preflight; purpose: Purpose; selected: string[]; ackMeta: boolean; onMore: () => void }) {
  const { busy, run } = useAction();
  const [done, setDone] = useState<string | null>(null);
  const kind = purpose === 'evidence' ? 'docx' : purpose === 'internal' ? 'xlsx' : pre.writeBack.available ? 'xlsx_writeback' : 'docx';
  const label = purpose === 'evidence' ? 'Download the evidence package (DOCX)' : purpose === 'internal' ? 'Download the internal review package (XLSX)' : kind === 'xlsx_writeback' ? 'Download the completed workbook' : 'Download the response document';
  const blocked = pre.metadataIssues.some((i) => i.level === 'certain') || (pre.metadataIssues.length > 0 && !ackMeta && purpose !== 'internal') || (purpose === 'evidence' && !selected.length);
  if (/^Untitled workspace\b/.test(ws.name)) return <CompanyName ws={ws} />;
  return (
    <div className="border-b border-line px-4 py-3">
      <button className={`btn w-full ${purpose === 'internal' ? '' : 'btn-primary'}`} disabled={busy === 'rec' || blocked} aria-busy={busy === 'rec'} onClick={() => void run('rec', async () => {
        const r = await createAndDownload(ws, project, kind, purpose, selected, ackMeta);
        const skipped = r.summary.skipped?.length ?? 0, reduced = r.summary.reduced?.length ?? 0;
        setDone(`${r.fileName}${skipped ? `. ${skipped} answer${skipped === 1 ? ' was' : 's were'} not written (see History for each cell and why)` : ''}${reduced ? `. ${reduced} drop-down cell${reduced === 1 ? '' : 's'} received only the allowed value (Yes, No…)` : ''}`);
      }, purpose === 'internal' ? 'Internal review package exported. It is marked INTERNAL throughout.' : purpose === 'evidence' ? `Evidence package exported with ${selected.length} selected citation${selected.length === 1 ? '' : 's'}.` : 'Client submission exported: approved answers only.')}>{label}</button>
      <p className="mt-1.5 text-[11.5px] text-ink-3">{purpose === 'evidence' ? (selected.length ? `${selected.length} citation${selected.length === 1 ? '' : 's'} selected; nothing else is added.` : 'Select the citations to include under “Select evidence”.') : purpose === 'internal' ? 'For your team only: drafts, review status, evidence and approvals.' : kind === 'xlsx_writeback' ? 'Your answers in the client’s own file, in the original answer cells.' : 'The questionnaire was not a workbook, so the answers go into a response document.'} {pre.included} of {pre.total} questions carry an approved answer.</p>
      {done && <p className="mt-1 text-[12px] text-ok" role="status">Saved {done}. <button className="underline" onClick={onMore}>Other formats</button></p>}
    </div>
  );
}

async function createAndDownload(ws: Workspace, project: Project, kind: string, purpose: Purpose, selected: string[], ackMeta: boolean) {
  const evidence = purpose === 'evidence' ? selected.map((k) => { const [questionId, ord] = k.split('#'); return { questionId: questionId!, ord: Number(ord) }; }) : undefined;
  const r = await api.post<ExportRec>(`/workspaces/${ws.id}/projects/${project.id}/exports`, { kind, purpose, ...(evidence ? { evidence } : {}), ...(ackMeta ? { acknowledge: ['metadata_possible_note'] } : {}) });
  // Only a file the server created and validated is downloaded; a refused export raises an error instead.
  const a = document.createElement('a'); a.href = `/api/workspaces/${ws.id}/exports/${r.id}/download`; a.download = r.fileName; document.body.appendChild(a); a.click(); a.remove();
  return r;
}

/** Text a person entered that would reach the client and looks like a note or placeholder. */
function MetadataNotice({ ws, project, issues, ack, setAck }: { ws: Workspace; project: Project; issues: MetaIssue[]; ack: boolean; setAck: (v: boolean) => void }) {
  if (!issues.length) return null;
  const certain = issues.filter((i) => i.level === 'certain');
  return (
    <div className={`border-b border-line px-4 py-2.5 text-[12px] ${certain.length ? 'bg-bad-bg' : ''}`} role={certain.length ? 'alert' : 'note'}>
      <p className={`font-semibold ${certain.length ? 'text-bad' : 'text-review'}`}>{certain.length ? 'Fix before exporting to the client' : 'Check before exporting to the client'}</p>
      <ul className="mt-1 space-y-0.5 text-ink-2">
        {issues.slice(0, 4).map((i, k) => (
          <li key={k}>{i.field}{i.ref ? ` (${i.ref})` : ''}: <span className="doc text-ink">“{i.value}”</span>{' '}
            <button className="text-signal underline-offset-2 hover:underline" onClick={() => go(i.questionId ? { area: 'intake', ws: ws.id, project: project.id } : { area: i.field === 'Company name' ? 'settings' : 'intake', ws: ws.id, project: project.id })}>Fix</button></li>
        ))}
      </ul>
      {!certain.length && <label className="mt-1.5 flex gap-2 text-ink"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> These are meant for the client.</label>}
    </div>
  );
}

/** Evidence package: the citations of approved answers, none selected until the user chooses. */
function EvidencePicker({ pre, selected, setSelected }: { pre: Preflight; selected: string[]; setSelected: (s: string[]) => void }) {
  const [page, setPage] = useState(0);
  const key = (c: Citation) => `${c.questionId}#${c.ord}`;
  const all = pre.citations;
  if (!all.length) return <Empty title="No citations to choose from">Evidence packages use the citations of approved answers. Approve answers that cite sources first.</Empty>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3 text-[12.5px] text-ink-2">
        <span><b className="tnum text-ink">{selected.length}</b> of {all.length} selected. Only these are exported, quoted as shown.</span>
        <button className="text-signal underline-offset-2 hover:underline" onClick={() => setSelected(all.map(key))}>Select all</button>
        {selected.length > 0 && <button className="text-signal underline-offset-2 hover:underline" onClick={() => setSelected([])}>Clear</button>}
      </div>
      <ul className="pane mt-1 flex-1" aria-label="Citations to include">
        {all.slice(page * 6, page * 6 + 6).map((c) => (
          <li key={key(c)} className="border-b border-line px-4 py-2">
            <label className="flex gap-2 text-[12.5px]">
              <input type="checkbox" className="mt-0.5" checked={selected.includes(key(c))} onChange={(e) => setSelected(e.target.checked ? [...selected, key(c)] : selected.filter((x) => x !== key(c)))} />
              <span className="min-w-0"><span className="loc mr-1">{c.ref ?? '—'}</span> [{c.ord}] <b className="font-semibold text-ink">{c.documentName}</b> <span className="text-ink-3">{c.location}</span>
                <span className="doc mt-0.5 block line-clamp-3 text-[13px] text-ink-2">“{c.quote}”</span></span>
            </label>
          </li>
        ))}
      </ul>
      <div className="border-t border-line px-3 py-1"><Pager page={page} pages={Math.ceil(all.length / 6)} onPage={setPage} label="Citation pages" /></div>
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

function Formats({ ws, project, pre, purpose, selected, ackMeta, onDone }: { ws: Workspace; project: Project; pre: Preflight; purpose: Purpose; selected: string[]; ackMeta: boolean; onDone: () => void }) {
  const { busy, run } = useAction();
  if (/^Untitled workspace\b/.test(ws.name)) return <CompanyName ws={ws} />;
  return (
    <ul className="pane h-full space-y-2 p-3" aria-label="Export formats">
      {KINDS.filter((k) => KINDS_FOR[purpose].includes(k.kind)).map((k) => {
        const disabled = (k.kind === 'xlsx_writeback' && !pre.writeBack.available) || (purpose === 'evidence' && !selected.length) || pre.metadataIssues.some((i) => i.level === 'certain' && purpose !== 'internal') || (purpose !== 'internal' && pre.metadataIssues.length > 0 && !ackMeta);
        return (
          <li key={k.kind}>
            <button className="w-full rounded-[12px] border border-line p-3 text-left transition-colors hover:border-ink-3 hover:bg-desk-3 disabled:opacity-50" disabled={disabled || !!busy} aria-busy={busy === k.kind}
              onClick={() => void run(k.kind, async () => {
                await createAndDownload(ws, project, k.kind, purpose, selected, ackMeta);
                onDone();
              }, purpose === 'internal' ? 'Internal review package created. It is marked INTERNAL throughout.' : 'Export created.')}>
              <span className="block text-[13.5px] font-semibold text-ink">{busy === k.kind ? 'Preparing…' : k.label}</span>
              <span className="block text-[12px] text-ink-3">{k.kind === 'xlsx_writeback' && !pre.writeBack.available ? pre.writeBack.note : k.kind === 'xlsx_writeback' ? `${pre.writeBack.mappedQuestions} answer cells mapped. ${k.hint[purpose]}` : k.hint[purpose]}</span>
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
            <p className="text-ink-3">{fmtDateTime(e.createdAt)} · {fmtBytes(e.size)} · <span className="tnum">{e.summary.included}/{e.summary.total}</span> answers · {PURPOSE_LABEL[e.policy] ?? e.policy}</p>
            <p className="font-mono text-[10.5px] text-ink-3" title={e.sha256}>sha256 {e.sha256.slice(0, 16)}…</p>
            {e.summary.fidelity && (
              <details className="mt-1">
                <summary className={`cursor-pointer ${e.summary.fidelity.ok ? 'text-ok' : 'text-bad'}`}>{e.summary.fidelity.ok ? 'Fidelity check passed' : 'Fidelity check failed: do not send'} · {e.summary.written} cells written{e.summary.originalUnchanged ? ' · original unchanged' : ''}</summary>
                <ul className="mt-1 space-y-0.5 text-ink-2">{e.summary.fidelity.checks.map((c) => <li key={c.name}>{c.ok ? '✓' : '✕'} {c.name}: {c.detail}</li>)}</ul>
                {e.summary.skipped && e.summary.skipped.length > 0 && <ul className="mt-1 text-review">{e.summary.skipped.map((s, i) => <li key={i}>Skipped {s.sheet}!{s.cell}: {s.reason}</li>)}</ul>}
                {e.summary.reduced && e.summary.reduced.length > 0 && <ul className="mt-1 text-review">{e.summary.reduced.map((s, i) => <li key={i}>{s.sheet}!{s.cell}: wrote “{s.kept}”. {s.reason}</li>)}</ul>}
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A faithful preview of the package: the exact answer text each export would carry, and what is left blank. */
function PackagePreview({ ws, project, pre, purpose, selected }: { ws: Workspace; project: Project; pre: Preflight | null; purpose: Purpose; selected: string[] }) {
  const chosen = (qid: string) => pre?.citations.filter((c) => c.questionId === qid && selected.includes(`${c.questionId}#${c.ord}`)) ?? [];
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
        <span className="text-[12px] text-ink-3">Exactly what the {purpose === 'internal' ? 'internal package' : purpose === 'evidence' ? 'evidence package' : 'client submission'} will contain. Select a question to work on it.</span>
      </div>
      <div className="pane relative flex-1 px-3 py-5 sm:px-8" tabIndex={0} aria-label="Preview pages">
        {!pre ? <Spinner label="Building the preview…" /> : (
          <article className="paper relative mx-auto max-w-[780px] overflow-hidden px-6 pb-8 pt-6 sm:px-12">
            {purpose === 'internal' && <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-[24deg] select-none text-[96px] font-black tracking-[.1em] text-[#9b2f21]/10">INTERNAL</span>}
            <header className="border-b border-paper-line pb-3">
              <p className="text-[11.5px] text-paper-ink-2">{ws.name} · response to {pre.meta.client || 'client'}</p>
              <h3 className="doc mt-1 text-[24px] leading-tight text-paper-ink">{pre.meta.project}</h3>
              <p className="mt-1 text-[11.5px] text-paper-ink-2">{purpose === 'internal' ? 'INTERNAL REVIEW PACKAGE: not for the client.' : `${pre.included} of ${pre.total} answered${purpose === 'evidence' ? ` · ${selected.length} supporting citation${selected.length === 1 ? '' : 's'}` : ''}`} · prepared {fmtDate(new Date().toISOString())}</p>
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
                          <p className="doc mt-1 text-[14.5px] leading-relaxed text-paper-ink">{purpose === 'internal' && r.state !== 'approved' ? <b className="text-[#9b2f21]">[DRAFT – not approved] </b> : null}{r.answer || <i className="text-paper-ink-2">(empty answer)</i>}</p>
                        ) : (
                          <p className="mt-1 rounded-[3px] border border-dashed border-paper-line px-2 py-1 text-[12.5px] text-paper-ink-2">{purpose === 'internal' ? `Left blank: ${r.excludedReason}` : 'No response provided.'}</p>
                        )}
                        {r.included && purpose === 'internal' && (
                          <p className="mt-0.5 text-[11px] text-paper-ink-2">
                            {r.approvedBy ? `Approved by ${r.approvedBy}, revision ${r.revno}` : `${REVIEW[r.state].label}, not approved`}
                            {r.sources > 0 ? ` · ${r.sources} source${r.sources > 1 ? 's' : ''} in the appendix` : ''}
                          </p>
                        )}
                        {r.included && purpose === 'evidence' && chosen(r.questionId).map((c) => (
                          <p key={c.ord} className="mt-1 border-l-2 border-paper-line pl-2 text-[11.5px] text-paper-ink-2">[{c.ord}] {c.documentName}, {c.location}: “{c.quote.slice(0, 220)}{c.quote.length > 220 ? '…' : ''}”</p>
                        ))}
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
