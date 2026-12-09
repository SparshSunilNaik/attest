import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api.ts';
import { go, useResource } from '../lib/hooks.ts';
import { ORIGIN, QTYPE, REVIEW, SUPPORT, YESNO, age, fmtDateTime, fmtLoc } from '../lib/format.ts';
import type { AnswerView, Assessment, Candidate, Evidence, LibraryEntry, ModelStatus, Project, Question, ReviewState, Revision, Workspace, YesNo } from '../lib/types.ts';
import { AuthorityTag, Dialog, Empty, ErrorNote, Pager, ReviewBadge, Seal, Spinner, StateGlyph, SupportBadge, useAction } from '../components/ui.tsx';
import { SourcePreview } from '../components/SourcePreview.tsx';

const PER = 14;
type Filter = 'all' | 'todo' | 'needs_evidence' | 'needs_review' | 'approved';
const FILTERS: { id: Filter; label: string; test: (s: ReviewState) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'todo', label: 'To answer', test: (s) => s === 'unanswered' || s === 'draft' || s === 'revision_requested' },
  { id: 'needs_evidence', label: 'Needs evidence', test: (s) => s === 'needs_evidence' },
  { id: 'needs_review', label: 'Ready for review', test: (s) => s === 'needs_review' },
  { id: 'approved', label: 'Approved', test: (s) => s === 'approved' },
];

const typing = (e: KeyboardEvent) => { const t = e.target as HTMLElement; return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName); };

export function Studio({ ws, projects, projectId, questionId }: { ws: Workspace; projects: Project[] | null; projectId: string | null; questionId: string | null }) {
  const project = projects?.find((p) => p.id === projectId) ?? null;
  const { data: questions } = useResource<Question[]>(project ? `/workspaces/${ws.id}/projects/${project.id}/questions` : null);
  const [filter, setFilter] = useState<Filter>('all');
  const list = useMemo(() => (questions ?? []).filter((q) => FILTERS.find((f) => f.id === filter)!.test(q.reviewState)), [questions, filter]);
  const current = questions?.find((q) => q.id === questionId) ?? list[0] ?? null;
  const idx = current ? list.findIndex((q) => q.id === current.id) : -1;
  const open = useCallback((q: Question | undefined) => { if (q && project) go({ area: 'studio', ws: ws.id, project: project.id, question: q.id }); }, [project, ws.id]);
  const step = useCallback((d: number) => open(list[Math.max(0, Math.min(list.length - 1, (idx < 0 ? 0 : idx) + d))]), [list, idx, open]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.altKey && e.key === 'ArrowDown') || (!typing(e) && !e.metaKey && !e.ctrlKey && e.key === 'j')) { e.preventDefault(); step(1); }
      if ((e.altKey && e.key === 'ArrowUp') || (!typing(e) && !e.metaKey && !e.ctrlKey && e.key === 'k')) { e.preventDefault(); step(-1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step]);

  if (!projects) return <div className="p-6"><Spinner /></div>;
  if (!project) return <div className="p-3"><section className="sheet h-full"><Empty title="No questionnaire yet">Create a project and import a questionnaire in Intake first.<br /><button className="btn mt-3" onClick={() => go({ area: 'intake', ws: ws.id })}>Go to Intake</button></Empty></section></div>;

  return (
    <div className="stack-on-narrow grid h-full grid-cols-[268px_minmax(0,1fr)_minmax(360px,410px)] gap-3 p-3">
      <QuestionRail ws={ws} project={project} projects={projects} questions={questions} list={list} current={current} filter={filter} setFilter={setFilter} open={open} />
      {current ? <CaseFile key={current.id} ws={ws} project={project} q={current} index={(questions ?? []).indexOf(current)} total={questions?.length ?? 0} onStep={step} /> : (
        <section className="sheet col-span-2"><Empty title={questions?.length ? 'Nothing matches this filter' : 'No questions in this project'}>{questions?.length ? 'Choose another filter on the left.' : 'Import a questionnaire in Intake, or add questions by hand.'}</Empty></section>
      )}
    </div>
  );
}

function QuestionRail({ ws, project, projects, questions, list, current, filter, setFilter, open }: { ws: Workspace; project: Project; projects: Project[]; questions: Question[] | null; list: Question[]; current: Question | null; filter: Filter; setFilter: (f: Filter) => void; open: (q: Question) => void }) {
  const [page, setPage] = useState(0);
  const pos = current ? list.findIndex((q) => q.id === current.id) : -1;
  useEffect(() => { if (pos >= 0) setPage(Math.floor(pos / PER)); }, [pos]);
  const counts = useMemo(() => { const c: Record<string, number> = {}; for (const q of questions ?? []) c[q.reviewState] = (c[q.reviewState] ?? 0) + 1; return c; }, [questions]);
  return (
    <aside className="sheet flex min-h-0 flex-col" aria-label="Questions">
      <div className="border-b border-rule px-3 py-3">
        <label className="sr-only" htmlFor="proj">Questionnaire</label>
        <select id="proj" className="field doc text-[15px]" value={project.id} onChange={(e) => go({ area: 'studio', ws: ws.id, project: e.target.value, question: null })}>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {/* Progress ledger: one tick per question, in questionnaire order. Shape and colour show review state. */}
        <div className="mt-3 flex flex-wrap gap-[3px]" role="list" aria-label="All questions by review state">
          {(questions ?? []).map((q) => (
            <button key={q.id} role="listitem" onClick={() => open(q)} title={`${q.ref ?? ''} ${REVIEW[q.reviewState].label}`} aria-label={`${q.ref ?? 'Question'}: ${REVIEW[q.reviewState].label}`}
              className={`h-[14px] w-[9px] rounded-[1px] ${current?.id === q.id ? 'outline outline-2 outline-offset-1 outline-ink' : ''}`}
              style={{ background: q.reviewState === 'approved' ? 'var(--color-stamp)' : q.reviewState === 'needs_evidence' || q.reviewState === 'revision_requested' ? 'var(--color-conf)' : q.reviewState === 'needs_review' ? 'var(--color-part)' : q.reviewState === 'draft' ? '#b9c4bd' : '#e1e6e2' }} />
          ))}
        </div>
        <p className="mt-2 text-[12px] text-ink-2">{counts.approved ?? 0} of {questions?.length ?? 0} approved · {(counts.needs_evidence ?? 0) + (counts.revision_requested ?? 0)} blocked · {counts.unanswered ?? 0} unanswered</p>
        <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Filter questions">
          {FILTERS.map((f) => (
            <button key={f.id} aria-pressed={filter === f.id} onClick={() => { setFilter(f.id); setPage(0); }}
              className={`tag border ${filter === f.id ? 'border-stamp bg-stamp-2 text-stamp' : 'border-rule text-ink-2'}`}>{f.label}</button>
          ))}
        </div>
      </div>
      <ol className="pane flex-1">
        {list.slice(page * PER, page * PER + PER).map((q) => (
          <li key={q.id}>
            <button onClick={() => open(q)} aria-current={current?.id === q.id ? 'true' : undefined}
              className={`grid w-full grid-cols-[44px_1fr_12px] gap-1.5 border-b border-rule-2 px-3 py-2 text-left text-[12.5px] leading-snug ${current?.id === q.id ? 'bg-stamp-2 shadow-[inset_3px_0_var(--color-stamp)]' : 'hover:bg-sheet-2'}`}>
              <span className="loc pt-px">{q.ref ?? '—'}</span>
              <span className="line-clamp-2">{q.text}</span>
              <span className="pt-1" title={REVIEW[q.reviewState].label}><StateGlyph state={q.reviewState} /></span>
            </button>
          </li>
        ))}
      </ol>
      <div className="border-t border-rule px-3 py-1.5">
        <Pager page={page} pages={Math.ceil(list.length / PER)} onPage={setPage} label="Question list pages" />
        <p className="text-center text-[11px] text-ink-3">J / K or Alt+↑↓ to move between questions</p>
      </div>
    </aside>
  );
}

/* ------------------------------------------------------------------------------------------ */

function CaseFile({ ws, project, q, index, total, onStep }: { ws: Workspace; project: Project; q: Question; index: number; total: number; onStep: (d: number) => void }) {
  const view = useResource<AnswerView>(`/workspaces/${ws.id}/questions/${q.id}/answer`);
  const assess = useResource<Assessment>(`/workspaces/${ws.id}/questions/${q.id}/evidence`);
  const { data: model } = useResource<ModelStatus>('/model/status');
  const { busy, run } = useAction();
  const v = view.data;
  const cur = v?.current ?? null;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [yesNo, setYesNo] = useState<YesNo>(null);
  const [pinned, setPinned] = useState<number[]>([]);
  const [removed, setRemoved] = useState<number[]>([]);
  const [approveOpen, setApproveOpen] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [sourceFocus, setSourceFocus] = useState<{ revisionId: string; start: number; end: number; title: string } | null>(null);
  const [tab, setTab] = useState<'evidence' | 'library' | 'history'>('evidence');
  const textRef = useRef<HTMLTextAreaElement>(null);

  const modelReady = !!model?.reachable && model.chatModelAvailable;
  const modelWhy = !model ? 'Checking the local model…' : !model.reachable ? 'Ollama is not running on this Mac.' : !model.chatModel ? 'No local model selected in Settings.' : !model.chatModelAvailable ? `Model “${model.chatModel}” is not installed.` : '';

  const startEdit = useCallback(() => {
    setText(cur?.text ?? '');
    setYesNo(cur?.yesNo ?? (q.type === 'yes_no' ? 'needs_confirmation' : null));
    setPinned([]); setRemoved([]);
    setEditing(true);
    setTimeout(() => textRef.current?.focus(), 0);
  }, [cur, q.type]);

  const save = useCallback(() => run('save', async () => {
    await api.post(`/workspaces/${ws.id}/questions/${q.id}/revisions`, { text, yesNo: q.type === 'yes_no' ? yesNo : yesNo ?? null, evidencePassageIds: pinned, removeEvidenceOrds: removed, keepEvidence: true, parentRevisionId: cur?.id ?? null });
    setEditing(false);
  }, 'Saved as a new revision. It needs review before it counts as approved.'), [run, ws.id, q.id, q.type, text, yesNo, pinned, removed, cur]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing && (e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); void save(); }
      if (!editing && !typing(e) && e.key === 'e' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); startEdit(); }
      if (editing && e.key === 'Escape') setEditing(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, save, startEdit]);

  const draft = (mode: 'extractive' | 'model') => run(mode, () => api.post(`/workspaces/${ws.id}/questions/${q.id}/draft`, { mode }), mode === 'model' ? 'Draft saved from the local model. Check every citation before approving.' : 'Draft saved from quoted evidence.');
  const openEvidence = async (passageId: number | null, title: string) => {
    if (!passageId) return;
    try {
      const p = await api.get<{ revisionId: string; segStart: number; segEnd: number }>(`/workspaces/${ws.id}/passages/${passageId}`);
      setSourceFocus({ revisionId: p.revisionId, start: p.segStart, end: p.segEnd, title });
      setTab('evidence');
    } catch { /* passage removed: the stored quote is still shown in the evidence list */ }
  };
  const openCitation = (ord: number) => { const e = cur?.evidence.find((x) => x.ord === ord); if (e) void openEvidence(e.passageId, `[${ord}] ${e.documentName}`); };
  const approval = cur?.decisions.filter((d) => d.decision === 'approved').at(-1);
  const blockers = cur?.verification.warnings.filter((w) => w.severity === 'blocker') ?? [];

  return (
    <>
      <section className="sheet flex min-h-0 flex-col shadow-[0_18px_40px_-30px_rgb(27_40_35/.35)]" aria-label="Case file">
        {/* The client's request */}
        <div className="border-b border-rule px-7 pb-4 pt-5">
          <div className="flex items-center justify-between gap-3 text-[12px] text-ink-2">
            <span>The client asks · <span className="loc text-[12px]">{q.ref ?? 'no ID'}</span>{q.section ? ` · ${q.section}` : ''} · {QTYPE[q.type]}{q.required ? ' · required' : ''}</span>
            <span className="flex items-center gap-1">
              <span>{index + 1} of {total}</span>
              <button className="btn btn-quiet px-1.5 py-0.5" onClick={() => onStep(-1)} aria-label="Previous question">‹</button>
              <button className="btn btn-quiet px-1.5 py-0.5" onClick={() => onStep(1)} aria-label="Next question">›</button>
            </span>
          </div>
          <h2 className="doc mt-1.5 max-w-[64ch] text-[22px] font-medium leading-[1.35]">{q.text}</h2>
          {q.options.length > 0 && <p className="mt-1 text-[12.5px] text-ink-2">Options: {q.options.join(' / ')}</p>}
          {q.staleReason && <p className="mt-2 rounded-[3px] bg-conf-bg px-3 py-1.5 text-[12.5px] text-conf" role="alert">Needs review again: {q.staleReason}</p>}
        </div>

        {/* The proposed answer */}
        <div className="pane flex-1 px-7 py-4" tabIndex={-1}>
          <ErrorNote error={view.error} />
          {!v && <Spinner label="Loading answer" />}
          {v && !cur && !editing && (
            <div className="rounded-[4px] border border-dashed border-rule p-5">
              <p className="doc text-[17px]">No answer yet.</p>
              <p className="mt-1 text-[13px] text-ink-2">Start from the evidence, or write it yourself. Nothing is approved until a person approves an exact revision.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button className="btn btn-primary" disabled={busy === 'extractive'} onClick={() => void draft('extractive')}>{busy === 'extractive' ? 'Drafting…' : 'Draft from evidence (no AI)'}</button>
                <button className="btn" disabled={!modelReady || busy === 'model'} onClick={() => void draft('model')} title={modelWhy}>{busy === 'model' ? `Drafting with ${model?.chatModel}…` : 'Draft with local model'}</button>
                <button className="btn" onClick={startEdit}>Write manually</button>
              </div>
              {!modelReady && <p className="mt-2 text-[12px] text-ink-2">Local AI drafting is unavailable: {modelWhy} Everything else works without it.</p>}
            </div>
          )}
          {editing && (
            <div className="flex flex-col gap-2">
              <label htmlFor="answer-text" className="text-[12px] text-ink-2">Your answer — saving creates a new revision{cur ? ` (after revision ${cur.revno})` : ''}. Cite sources as [1], [2]… using the evidence list.</label>
              {q.type === 'yes_no' && (
                <fieldset className="flex flex-wrap gap-1.5" aria-label="Yes or no">
                  {(['yes', 'no', 'partial', 'needs_confirmation'] as const).map((k) => (
                    <label key={k} className={`tag cursor-pointer border px-3 py-1 text-[12.5px] ${yesNo === k ? 'border-stamp bg-stamp-2 text-stamp' : 'border-rule'}`}>
                      <input type="radio" className="sr-only" name="yn" checked={yesNo === k} onChange={() => setYesNo(k)} />{YESNO[k]}
                    </label>
                  ))}
                </fieldset>
              )}
              <textarea id="answer-text" ref={textRef} className="field doc min-h-[180px] text-[16px] leading-relaxed" value={text} onChange={(e) => setText(e.target.value)} />
              <EvidencePins cur={cur} pinned={pinned} removed={removed} setRemoved={setRemoved} setPinned={setPinned} candidates={assess.data?.candidates ?? []} />
              <div className="flex gap-2">
                <button className="btn btn-primary" disabled={!text.trim() || busy === 'save'} onClick={() => void save()}>Save revision</button>
                <button className="btn" onClick={() => setEditing(false)}>Cancel</button>
                <span className="self-center text-[11.5px] text-ink-3">⌘S to save · Esc to cancel</span>
              </div>
            </div>
          )}
          {cur && !editing && (
            <article aria-label={`Answer revision ${cur.revno}`}>
              <p className="text-[12px] text-ink-2">Your answer · revision {cur.revno} · {ORIGIN[cur.origin]}{cur.model ? ` (${cur.model}${cur.modelMs ? `, ${(cur.modelMs / 1000).toFixed(1)} s` : ''})` : ''} · {fmtDateTime(cur.createdAt)}</p>
              {q.type === 'yes_no' && <p className="mt-2"><span className="tag border border-rule bg-white px-2.5 py-0.5 text-[13px] font-semibold">{cur.yesNo ? YESNO[cur.yesNo] : 'No yes/no selected'}</span></p>}
              <MarkedAnswer rev={cur} onCite={openCitation} />
              <div className="mt-3 flex flex-wrap gap-2">
                <button className="btn" onClick={startEdit}>Edit answer</button>
                <button className="btn btn-quiet" disabled={busy === 'extractive'} onClick={() => void draft('extractive')}>Redraft from evidence</button>
                <button className="btn btn-quiet" disabled={!modelReady || busy === 'model'} title={modelWhy || 'Draft with the local model'} onClick={() => void draft('model')}>{busy === 'model' ? 'Drafting…' : 'Redraft with local model'}</button>
              </div>
              <Checks rev={cur} />
            </article>
          )}
        </div>

        {/* The human decision */}
        <footer className="flex items-center gap-4 border-t border-rule bg-sheet-2 px-7 py-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <div className="mr-2 min-w-[150px]"><ReviewBadge state={v?.question.reviewState ?? q.reviewState} />{cur && <div className="mt-0.5"><SupportBadge state={cur.supportState} short /></div>}</div>
            {cur && !editing && (v?.question.reviewState === 'draft' || v?.question.reviewState === 'revision_requested') && <button className="btn" onClick={() => void run('submit', () => api.post(`/workspaces/${ws.id}/questions/${q.id}/submit`), 'Marked for review.')}>Mark ready for review</button>}
            {cur && !editing && !v?.approved && <button className="btn" onClick={() => setRequestOpen(true)}>Request changes</button>}
            {cur && !editing && !v?.approved && <button className="btn btn-primary" onClick={() => setApproveOpen(true)}>Approve revision {cur.revno}</button>}
            {cur && v?.approved && <SaveToLibrary ws={ws} q={q} />}
            {cur && v?.approved && <button className="btn" onClick={() => onStep(1)}>Next question ›</button>}
          </div>
          <Seal approved={!!v?.approved} revno={cur?.revno} reviewer={approval?.reviewer} at={approval?.at} hash={cur?.textHash} revoked={approval?.revokedAt ? approval.revokedReason : null} />
        </footer>
      </section>

      {/* The company's evidence */}
      <aside className="sheet flex min-h-0 flex-col" aria-label="Evidence">
        <div className="flex gap-4 border-b border-rule px-4 pt-3 text-[13px]" role="tablist">
          {(['evidence', 'library', 'history'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setSourceFocus(null); }} className={`pb-2 ${tab === t ? 'font-semibold text-stamp shadow-[inset_0_-2px_var(--color-stamp)]' : 'text-ink-2'}`}>
              {t === 'evidence' ? 'Evidence' : t === 'library' ? 'Answer library' : `History${v ? ` (${v.history.length})` : ''}`}
            </button>
          ))}
        </div>
        {sourceFocus ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center justify-between border-b border-rule-2 px-4 py-2 text-[12.5px]"><span className="font-medium">{sourceFocus.title}</span><button className="btn btn-quiet px-2 py-0.5" onClick={() => setSourceFocus(null)}>Back to evidence</button></div>
            <div className="min-h-0 flex-1"><SourcePreview wsId={ws.id} revisionId={sourceFocus.revisionId} focus={sourceFocus} /></div>
          </div>
        ) : tab === 'evidence' ? (
          <EvidencePane assess={assess.data} loading={assess.loading} error={assess.error} cur={cur} editing={editing} onOpen={openEvidence} onPin={(id) => setPinned((p) => (p.includes(id) ? p : [...p, id]))} pinned={pinned} />
        ) : tab === 'library' ? (
          <LibraryPane ws={ws} q={q} />
        ) : (
          <HistoryPane ws={ws} view={v} />
        )}
      </aside>

      <ApproveDialog open={approveOpen} onClose={() => setApproveOpen(false)} ws={ws} q={q} rev={cur} blockers={blockers} reviewer={ws.reviewerName} />
      <RequestDialog open={requestOpen} onClose={() => setRequestOpen(false)} ws={ws} q={q} rev={cur} />
    </>
  );
}

/** Answer text with each statement marked by how well the linked evidence supports it. */
function MarkedAnswer({ rev, onCite }: { rev: Revision; onCite: (ord: number) => void }) {
  const claims = rev.verification.claims;
  const cls = { supported: 'mark-supported', weak: 'mark-weak', unsupported: 'mark-unsupported', invalid_citation: 'mark-unsupported', abstention: 'mark-abstention' } as const;
  const label = { supported: 'Supported by the cited evidence', weak: 'Weakly supported — check', unsupported: 'Not supported by the evidence', invalid_citation: 'Citation does not resolve', abstention: 'Asks for confirmation' } as const;
  const parts = claims.length ? claims : [{ index: 0, sentence: rev.text, citations: [], label: 'weak' as const, reasons: [], categories: [] }];
  return (
    <div className="doc mt-3 max-w-[68ch] text-[16.5px] leading-[1.7]">
      {parts.map((c) => (
        <Fragment key={c.index}>
          <span className={cls[c.label]} title={`${label[c.label]}${c.reasons.length ? ' — ' + c.reasons.join('; ') : ''}`}>
            {c.sentence.split(/(\[\d{1,2}\])/).map((piece, i) => {
              const m = /^\[(\d{1,2})\]$/.exec(piece);
              return m ? <button key={i} className="mx-px align-super font-sans text-[11px] font-semibold text-stamp hover:underline" onClick={() => onCite(Number(m[1]))} aria-label={`Open source ${m[1]}`}>{m[1]}</button> : <Fragment key={i}>{piece}</Fragment>;
            })}
          </span>{' '}
        </Fragment>
      ))}
    </div>
  );
}

function Checks({ rev }: { rev: Revision }) {
  const ver = rev.verification;
  const order = { blocker: 0, caution: 1, info: 2 } as const;
  const warnings = [...ver.warnings].sort((a, b) => order[a.severity] - order[b.severity]);
  return (
    <section className="mt-5 rounded-[3px] border border-rule bg-sheet-2 p-4" aria-label="Checks">
      <div className="flex flex-wrap items-center gap-2">
        <SupportBadge state={rev.supportState} />
        <span className="text-[12.5px] text-ink-2">{ver.summary}</span>
      </div>
      {warnings.length > 0 && (
        <ul className="mt-2 space-y-1.5 text-[13px]">
          {warnings.map((w, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-[3px] shrink-0">{w.severity === 'blocker' ? <StateGlyph state="conflicting" /> : w.severity === 'caution' ? <StateGlyph state="partial" /> : <StateGlyph state="draft" />}</span>
              <span><b className="font-medium">{w.severity === 'blocker' ? 'Blocks approval: ' : w.severity === 'caution' ? 'Check: ' : ''}</b>{w.message}</span>
            </li>
          ))}
        </ul>
      )}
      {rev.needsConfirmation.length > 0 && (
        <div className="mt-3 text-[13px]">
          <p className="font-medium">Needs human confirmation</p>
          <ul className="mt-1 list-disc pl-5 text-ink-2">{rev.needsConfirmation.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </div>
      )}
      <details className="mt-3 text-[12px] text-ink-2">
        <summary className="cursor-pointer">How this was checked</summary>
        <p className="mt-1">{ver.method}. These checks flag risk for you; they do not prove an answer is true. A model’s fluency is never treated as evidence.</p>
        <ul className="mt-1 space-y-1">{ver.claims.map((c) => <li key={c.index}><span className="font-medium">{c.label.replace('_', ' ')}</span>: “{c.sentence.slice(0, 90)}{c.sentence.length > 90 ? '…' : ''}” — {c.reasons.join('; ')}</li>)}</ul>
      </details>
    </section>
  );
}

function EvidencePins({ cur, pinned, removed, setRemoved, setPinned, candidates }: { cur: Revision | null; pinned: number[]; removed: number[]; setRemoved: (r: number[]) => void; setPinned: (p: number[]) => void; candidates: Candidate[] }) {
  const kept = (cur?.evidence ?? []).filter((e) => !removed.includes(e.ord));
  const n0 = cur?.evidence.length ?? 0;
  return (
    <div className="rounded-[3px] border border-rule-2 bg-sheet-2 p-2.5 text-[12.5px]">
      <p className="font-medium">Evidence linked to this revision</p>
      {kept.length === 0 && pinned.length === 0 && <p className="text-ink-2">None yet. Use “Attach” in the evidence pane. Answers without evidence are marked unsupported.</p>}
      <ul className="mt-1 space-y-1">
        {kept.map((e) => <li key={e.ord} className="flex justify-between gap-2"><span>[{e.ord}] {e.documentName} <span className="loc">{fmtLoc(e.loc)}</span></span><button className="text-conf underline" onClick={() => setRemoved([...removed, e.ord])}>Unlink</button></li>)}
        {pinned.map((id, i) => { const c = candidates.find((x) => x.passageId === id); return <li key={id} className="flex justify-between gap-2"><span>[{n0 + i + 1}] {c?.documentName ?? `Passage ${id}`} <span className="loc">{c ? fmtLoc(c.loc) : ''}</span> <span className="text-sup">new</span></span><button className="text-conf underline" onClick={() => setPinned(pinned.filter((p) => p !== id))}>Unlink</button></li>; })}
      </ul>
    </div>
  );
}

const FLAG_TEXT: Record<string, string> = { expired: 'past its review date', historical_answer: 'a past answer, not proof', unreviewed: 'unreviewed source', superseded: 'superseded', product_specific: 'applies to one product only', low_coverage: 'only partly on topic', qualified: 'contains a qualifier (e.g. “planned”, “only for”)' };

function EvidencePane({ assess, loading, error, cur, editing, onOpen, onPin, pinned }: { assess: Assessment | null; loading: boolean; error: unknown; cur: Revision | null; editing: boolean; onOpen: (pid: number | null, title: string) => void; onPin: (pid: number) => void; pinned: number[] }) {
  const [page, setPage] = useState(0);
  const cited = cur?.evidence ?? [];
  const cands = assess?.candidates ?? [];
  return (
    <div className="pane flex-1 p-3">
      <ErrorNote error={error} />
      {cited.length > 0 && (
        <section className="mb-4">
          <h3 className="mb-1.5 px-1 text-[12.5px] font-semibold">Cited in this revision</h3>
          <ol className="space-y-2">{cited.map((e) => <CitedCard key={e.ord} e={e} onOpen={onOpen} />)}</ol>
        </section>
      )}
      <section>
        <div className="mb-1.5 flex items-center justify-between px-1">
          <h3 className="text-[12.5px] font-semibold">What the knowledge vault says</h3>
          {assess && <SupportBadge state={assess.state} short />}
        </div>
        {loading && !assess && <Spinner label="Retrieving evidence" />}
        {assess && (
          <>
            <ul className="mb-2 space-y-1 px-1 text-[12.5px] text-ink-2">{assess.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
            {assess.categories.length > 0 && <p className="mb-2 px-1 text-[12px] text-part">High-risk topic: {assess.categories.map((c) => c.label).join(', ')}. Never state this without approved evidence.</p>}
            {assess.conflicts.map((c, i) => (
              <div key={i} className="mb-2 rounded-[3px] border p-2.5 text-[12.5px]" style={{ borderColor: c.severity === 'conflict' ? '#e0b4b0' : '#e8d3a5', background: c.severity === 'conflict' ? 'var(--color-conf-bg)' : 'var(--color-part-bg)' }}>
                <p className="font-semibold" style={{ color: c.severity === 'conflict' ? 'var(--color-conf)' : 'var(--color-part)' }}>{c.severity === 'conflict' ? 'Sources conflict' : 'Possible inconsistency (weaker source)'}</p>
                {c.sides.map((s, k) => (
                  <button key={k} className="mt-1.5 block w-full rounded-[2px] bg-white/70 p-2 text-left hover:bg-white" onClick={() => onOpen(s.passageId, s.documentName)}>
                    <span className="font-medium">{s.documentName}</span> says <b>{s.value}</b><span className="doc mt-0.5 block text-[13px] text-ink-2">“{s.sentence}”</span>
                  </button>
                ))}
              </div>
            ))}
            {cands.length === 0 && <Empty title="No passages found">Nothing in the vault matches. If the company has this information, import the document that states it.</Empty>}
            <ol className="space-y-2">
              {cands.slice(page * 5, page * 5 + 5).map((c) => (
                <li key={c.passageId} className="rounded-[3px] border border-rule-2 bg-white p-3">
                  <div className="flex items-start justify-between gap-2 text-[12px]">
                    <span className="font-medium">{c.documentName}</span>
                    <span className="shrink-0 text-ink-2">{c.strength === 'strong' ? 'Can support an answer' : c.strength === 'weak' ? 'Related — not proof on its own' : 'Context only'}</span>
                  </div>
                  <p className="doc mt-1.5 line-clamp-6 text-[14px] leading-snug">{c.text}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-2">
                    <AuthorityTag authority={c.authority} expired={c.expired} />
                    <span className="loc">{fmtLoc(c.loc)}</span>
                    {c.ageDays != null && <span>· {age(c.ageDays)}</span>}
                    {c.scope && <span>· {c.scope} only</span>}
                  </div>
                  {c.flags.filter((f) => f !== 'expired' && f !== 'unreviewed').length > 0 && <p className="mt-1 text-[11.5px] text-part">{c.flags.filter((f) => f !== 'expired' && f !== 'unreviewed').map((f) => FLAG_TEXT[f] ?? f).join(' · ')}</p>}
                  <div className="mt-2 flex gap-2">
                    <button className="btn px-2 py-0.5 text-[12px]" onClick={() => onOpen(c.passageId, c.documentName)}>View in source</button>
                    {editing && <button className="btn px-2 py-0.5 text-[12px]" disabled={pinned.includes(c.passageId) || cited.some((e) => e.passageId === c.passageId)} onClick={() => onPin(c.passageId)}>{pinned.includes(c.passageId) ? 'Attached' : 'Attach to answer'}</button>}
                  </div>
                </li>
              ))}
            </ol>
            <div className="mt-2"><Pager page={page} pages={Math.ceil(cands.length / 5)} onPage={setPage} label="Evidence pages" /></div>
            <p className="mt-2 px-1 text-[11px] text-ink-3">{assess.diagnostics.fusion}. Relevance is not sufficiency: a matching passage may still not answer the question.</p>
          </>
        )}
      </section>
    </div>
  );
}

function CitedCard({ e, onOpen }: { e: Evidence; onOpen: (pid: number | null, title: string) => void }) {
  return (
    <li className="rounded-[3px] border border-[#c9d3ef] bg-[#f6f8fe] p-3">
      <div className="flex items-start justify-between gap-2 text-[12px]">
        <span className="font-medium"><span className="text-stamp">[{e.ord}]</span> {e.documentName}</span>
        {e.role === 'conflict' && <span className="text-conf">conflicting source</span>}
      </div>
      <p className="doc mt-1 line-clamp-5 text-[14px] leading-snug">{e.quote}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-2">
        <AuthorityTag authority={e.authority} expired={e.expired} /><span className="loc">{fmtLoc(e.loc)}</span>
        {e.removed && <span className="text-conf">Source since replaced or deleted — quote kept for audit</span>}
      </div>
      {!e.removed && <button className="btn mt-2 px-2 py-0.5 text-[12px]" onClick={() => onOpen(e.passageId, `[${e.ord}] ${e.documentName}`)}>Jump to source</button>}
    </li>
  );
}

function LibraryPane({ ws, q }: { ws: Workspace; q: Question }) {
  const { data } = useResource<LibraryEntry[]>(`/workspaces/${ws.id}/questions/${q.id}/library-suggestions`);
  const { busy, run } = useAction();
  return (
    <div className="pane flex-1 p-3 text-[13px]">
      <p className="mb-2 px-1 text-[12.5px] text-ink-2">Previously approved answers to similar questions. Reusing one creates a new, unapproved revision that is checked against current evidence.</p>
      {data?.length === 0 && <Empty title="No similar approved answers">Approve answers and save them to the library to reuse them in later questionnaires.</Empty>}
      <ol className="space-y-2">
        {data?.map((l) => (
          <li key={l.id} className="rounded-[3px] border border-rule-2 bg-white p-3">
            <p className="text-[12px] text-ink-2">Asked before: <span className="doc italic">“{l.questionText}”</span></p>
            <p className="doc mt-1.5 text-[14px] leading-snug">{l.answerText}</p>
            <p className="mt-1.5 text-[11.5px] text-ink-2">Approved by {l.approvedBy} on {new Date(l.approvedAt).toLocaleDateString()}{l.scope ? ` · ${l.scope}` : ''}</p>
            {l.status === 'needs_review' && <p className="mt-1 text-[12px] text-conf">Needs review: {l.staleReason}</p>}
            <button className="btn mt-2 px-2 py-0.5 text-[12px]" disabled={busy === l.id} onClick={() => void run(l.id, () => api.post(`/workspaces/${ws.id}/library/${l.id}/use`, { questionId: q.id }), 'Library answer added as a new draft revision.')}>Use as a new draft</button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Word-level diff (LCS) for comparing two revisions. */
function diffWords(a: string, b: string): { t: string; k: 'same' | 'add' | 'del' }[] {
  const A = a.split(/(\s+)/), B = b.split(/(\s+)/);
  if (A.length * B.length > 400_000) return [{ t: a, k: 'del' }, { t: b, k: 'add' }];
  const dp = Array.from({ length: A.length + 1 }, () => new Uint16Array(B.length + 1));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) dp[i]![j] = A[i] === B[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: { t: string; k: 'same' | 'add' | 'del' }[] = [];
  let i = 0, j = 0;
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) { out.push({ t: A[i]!, k: 'same' }); i++; j++; }
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) out.push({ t: A[i++]!, k: 'del' });
    else out.push({ t: B[j++]!, k: 'add' });
  }
  while (i < A.length) out.push({ t: A[i++]!, k: 'del' });
  while (j < B.length) out.push({ t: B[j++]!, k: 'add' });
  return out;
}

function HistoryPane({ ws, view }: { ws: Workspace; view: AnswerView | null }) {
  const [pair, setPair] = useState<[string | null, string | null]>([null, null]);
  const a = useResource<Revision>(pair[0] ? `/workspaces/${ws.id}/answers/${pair[0]}` : null);
  const b = useResource<Revision>(pair[1] ? `/workspaces/${ws.id}/answers/${pair[1]}` : null);
  const pick = (id: string) => setPair(([x, y]) => (x === id ? [y, null] : y === id ? [x, null] : !x ? [id, y] : !y ? [x, id] : [y, id]));
  if (!view) return <div className="p-3"><Spinner /></div>;
  return (
    <div className="pane flex-1 p-3 text-[13px]">
      <p className="mb-2 px-1 text-[12.5px] text-ink-2">Every saved revision is kept. Select two to compare.</p>
      <ol className="space-y-1.5">
        {view.history.map((h) => (
          <li key={h.id}>
            <label className={`flex cursor-pointer gap-2 rounded-[3px] border p-2 ${pair.includes(h.id) ? 'border-stamp bg-stamp-2' : 'border-rule-2 bg-white'}`}>
              <input type="checkbox" checked={pair.includes(h.id)} onChange={() => pick(h.id)} aria-label={`Compare revision ${h.revno}`} />
              <span>
                <span className="font-medium">Revision {h.revno}</span> <span className="text-ink-2">· {ORIGIN[h.origin]} · {fmtDateTime(h.createdAt)} · {SUPPORT[h.supportState].short}</span>
                <span className="doc mt-0.5 block text-[13px] text-ink-2">{h.textPreview}{h.textPreview.length >= 160 ? '…' : ''}</span>
              </span>
            </label>
          </li>
        ))}
      </ol>
      {a.data && b.data && (
        <section className="mt-3 rounded-[3px] border border-rule bg-white p-3">
          <h4 className="text-[12.5px] font-semibold">Revision {Math.min(a.data.revno, b.data.revno)} → {Math.max(a.data.revno, b.data.revno)}</h4>
          <p className="doc mt-1.5 text-[14px] leading-relaxed">
            {(a.data.revno < b.data.revno ? diffWords(a.data.text, b.data.text) : diffWords(b.data.text, a.data.text)).map((p, i) =>
              p.k === 'same' ? <span key={i}>{p.t}</span> : p.k === 'add' ? <ins key={i} className="bg-sup-bg no-underline">{p.t}</ins> : <del key={i} className="bg-conf-bg text-conf">{p.t}</del>)}
          </p>
          <p className="mt-2 text-[12px] text-ink-2">Decisions: {[a.data, b.data].map((r) => `rev ${r.revno}: ${r.decisions.length ? r.decisions.map((d) => `${d.decision.replace('_', ' ')} by ${d.reviewer}${d.revokedAt ? ' (revoked)' : ''}`).join(', ') : 'none'}`).join(' · ')}</p>
        </section>
      )}
    </div>
  );
}

function ApproveDialog({ open, onClose, ws, q, rev, blockers, reviewer }: { open: boolean; onClose: () => void; ws: Workspace; q: Question; rev: Revision | null; blockers: { code: string; message: string }[]; reviewer: string }) {
  const { busy, run } = useAction();
  const [ack, setAck] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => { if (open) { setAck([]); setNote(''); setErr(null); } }, [open]);
  if (!rev) return null;
  const codes = [...new Set(blockers.map((b) => b.code))];
  const ready = codes.every((c) => ack.includes(c)) && !!reviewer;
  return (
    <Dialog open={open} onClose={onClose} title={`Approve revision ${rev.revno}`}>
      <p className="text-[13px]">You are approving this exact wording{q.type === 'yes_no' && rev.yesNo ? ` with the answer “${YESNO[rev.yesNo]}”` : ''}. Any later edit creates a new revision that needs its own approval.</p>
      <blockquote className="doc my-3 border-l-2 border-stamp pl-3 text-[14.5px] leading-relaxed">{rev.text}</blockquote>
      {!reviewer && <p className="mb-2 text-[13px] text-conf">Set a reviewer name for this workspace in Settings first. It is recorded on the approval.</p>}
      {codes.length > 0 && (
        <fieldset className="mb-3 rounded-[3px] border border-[#e0b4b0] bg-conf-bg p-3 text-[13px]">
          <legend className="px-1 font-semibold text-conf">Unresolved checks — confirm each one</legend>
          {codes.map((c) => (
            <label key={c} className="mt-1.5 flex gap-2">
              <input type="checkbox" checked={ack.includes(c)} onChange={(e) => setAck(e.target.checked ? [...ack, c] : ack.filter((x) => x !== c))} />
              <span>{blockers.filter((b) => b.code === c).map((b) => b.message).join(' ')} <b>I have checked this and accept it.</b></span>
            </label>
          ))}
        </fieldset>
      )}
      <label className="label">Note (optional)<textarea className="field mt-1" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <ErrorNote error={err} />
      <p className="mt-2 text-[12px] text-ink-2">Recorded as approved by {reviewer || '—'} on this computer. This is your company’s internal approval, not external certification.</p>
      <button className="btn btn-primary mt-3" disabled={!ready || busy === 'approve'} onClick={() => void run('approve', async () => {
        try { await api.post(`/workspaces/${ws.id}/questions/${q.id}/decision`, { revisionId: rev.id, textHash: rev.textHash, decision: 'approved', note, acknowledge: ack }); onClose(); }
        catch (e) { setErr(e); if (!(e instanceof ApiError)) throw e; }
      }, `Revision ${rev.revno} approved.`)}>Approve revision {rev.revno}</button>
    </Dialog>
  );
}

function RequestDialog({ open, onClose, ws, q, rev }: { open: boolean; onClose: () => void; ws: Workspace; q: Question; rev: Revision | null }) {
  const { busy, run } = useAction();
  const [note, setNote] = useState('');
  if (!rev) return null;
  return (
    <Dialog open={open} onClose={onClose} title={`Request changes to revision ${rev.revno}`}>
      <label className="label">What needs to change?<textarea className="field mt-1" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <button className="btn btn-primary mt-3" disabled={busy === 'req'} onClick={() => void run('req', async () => { await api.post(`/workspaces/${ws.id}/questions/${q.id}/decision`, { revisionId: rev.id, textHash: rev.textHash, decision: 'revision_requested', note }); onClose(); }, 'Changes requested.')}>Request changes</button>
    </Dialog>
  );
}

function SaveToLibrary({ ws, q }: { ws: Workspace; q: Question }) {
  const { busy, run } = useAction();
  return <button className="btn" disabled={busy === 'lib'} onClick={() => void run('lib', () => api.post(`/workspaces/${ws.id}/questions/${q.id}/library`, {}), 'Saved to the answer library.')}>Save to answer library</button>;
}
