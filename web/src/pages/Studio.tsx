import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, invalidate } from '../lib/api.ts';
import { bucketOf, statementSummary, type Filter } from '../lib/queue.ts';
import { verdictView, type TileState } from '../lib/verdict.ts';
import { go, useResource } from '../lib/hooks.ts';
import { useMedia } from '../lib/media.ts';
import { ORIGIN, QTYPE, REVIEW, SUPPORT, YESNO, age, fmtDateTime, fmtLoc } from '../lib/format.ts';
import type { AiStatus, AnswerView, ApprovalBarrier, Assessment, Candidate, Claim, Evidence, EvidenceCheck, LibraryEntry, ModelStatus, OutboundPreview, Project, Question, ReviewState, Revision, Workspace, YesNo } from '../lib/types.ts';
import { AuthorityTag, Dialog, Empty, ErrorNote, KBD, Pager, ReviewBadge, Seal, Sheet, Spinner, StateGlyph, SupportBadge, useAction, useToast } from '../components/ui.tsx';
import { Preparation } from '../components/Preparation.tsx';
import { PaperReader } from '../components/PaperReader.tsx';
import { Thread } from '../components/Thread.tsx';

const PER = 14;
/** Review queue: every question falls in exactly one bucket, computed from its real review and verification state. */
const FILTERS: { id: Filter; label: string; hint: string }[] = [
  { id: 'all', label: 'All', hint: 'Every question in order' },
  { id: 'ready', label: 'Ready to review', hint: 'Answered, every statement backed by current evidence' },
  { id: 'clarify', label: 'Needs clarification', hint: 'Yes/No not chosen, partly backed, scope unclear, or changes requested' },
  { id: 'missing', label: 'Missing evidence', hint: 'No current, approved source answers it yet, or the draft is still a note to your team' },
  { id: 'conflict', label: 'Conflicting sources', hint: 'Approved sources disagree' },
  { id: 'not_started', label: 'Not started', hint: 'No answer yet' },
  { id: 'approved', label: 'Approved', hint: 'A person approved the current wording' },
];
const BUCKET_TICK: Record<Exclude<Filter, 'all'>, string> = { approved: 'var(--color-signal)', ready: 'var(--color-ok)', clarify: 'var(--color-review)', missing: 'var(--color-bad)', conflict: 'var(--color-bad)', not_started: 'var(--color-desk-4)' };
const TICK: Record<ReviewState, string> = { approved: 'var(--color-signal)', needs_review: 'var(--color-review)', draft: '#6f8e9a', revision_requested: 'var(--color-bad)', needs_evidence: 'var(--color-bad)', unanswered: 'var(--color-desk-4)' };

const localGet = (k: string) => { try { return localStorage.getItem(`attest.${k}`); } catch { return null; } };
const localSet = (k: string, v: string) => { try { localStorage.setItem(`attest.${k}`, v); } catch { /* storage unavailable: the editor still works */ } };
const localDel = (k: string) => { try { localStorage.removeItem(`attest.${k}`); } catch { /* ignore */ } };
const sessionGet = (k: string) => { try { return sessionStorage.getItem(`attest.${k}`); } catch { return null; } };
const sessionSet = (k: string, v: string) => { try { sessionStorage.setItem(`attest.${k}`, v); } catch { /* storage unavailable */ } };
const typing = (e: KeyboardEvent) => { const t = e.target as HTMLElement; return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName); };

export function Studio({ ws, projects, projectId, questionId }: { ws: Workspace; projects: Project[] | null; projectId: string | null; questionId: string | null }) {
  const project = projects?.find((p) => p.id === projectId) ?? projects?.[0] ?? null;
  const { data: questions } = useResource<Question[]>(project ? `/workspaces/${ws.id}/projects/${project.id}/questions` : null);
  const [filter, setFilter] = useState<Filter>(() => (sessionGet(`studio.filter.${projectId}`) as Filter) || 'all');
  const [find, setFind] = useState('');
  const [section, setSection] = useState('');
  useEffect(() => { sessionSet(`studio.filter.${projectId}`, filter); }, [filter, projectId]);
  const [railOpen, setRailOpen] = useState(false);
  const desk = useMedia('(min-width: 1024px) and (min-height: 600px)');
  const tablet = useMedia('(min-width: 768px) and (min-height: 600px)');
  const list = useMemo(() => {
    const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (questions ?? []).filter((q) => (filter === 'all' || bucketOf(q) === filter)
      && (!section || q.section === section)
      && (!words.length || words.every((w) => `${q.ref ?? ''} ${q.text}`.toLowerCase().includes(w))));
  }, [questions, filter, find, section]);
  const current = questions?.find((q) => q.id === questionId) ?? list[0] ?? null;
  const idx = current ? list.findIndex((q) => q.id === current.id) : -1;
  const open = useCallback((q: Question | undefined) => { if (q && project) { go({ area: 'studio', ws: ws.id, project: project.id, question: q.id }); setRailOpen(false); } }, [project, ws.id]);
  const step = useCallback((d: number) => open(list[Math.max(0, Math.min(list.length - 1, (idx < 0 ? 0 : idx) + d))]), [list, idx, open]);
  /** The next question after the current one (in questionnaire order, wrapping) that is not approved. */
  const nextUnresolved = useCallback(() => {
    const all = questions ?? [];
    const from = current ? all.findIndex((x) => x.id === current.id) : -1;
    for (let i = 1; i <= all.length; i++) { const q = all[(from + i) % all.length]!; if (bucketOf(q) !== 'approved') return open(q); }
  }, [questions, current, open]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.altKey && e.key === 'ArrowDown') || (!typing(e) && !e.metaKey && !e.ctrlKey && e.key === 'j')) { e.preventDefault(); step(1); }
      if ((e.altKey && e.key === 'ArrowUp') || (!typing(e) && !e.metaKey && !e.ctrlKey && e.key === 'k')) { e.preventDefault(); step(-1); }
      if (!typing(e) && !e.metaKey && !e.ctrlKey && !e.altKey && e.key === 'n' && !document.querySelector('[role="dialog"]')) { e.preventDefault(); nextUnresolved(); }
      if (!typing(e) && !e.metaKey && !e.ctrlKey && e.key === '/' && !document.querySelector('[role="dialog"]')) { e.preventDefault(); document.getElementById('q-find')?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, nextUnresolved]);

  if (!projects) return <div className="p-6"><Spinner /></div>;
  if (!project) return <Preparation ws={ws} title="Nothing to answer yet" lead="Answers start from a client questionnaire. Import one: Attest extracts the questions, finds the passages that answer them and drafts nothing it cannot cite." sources={ws.counts.sources} questionnaires={0} />;

  const rail = <QuestionRail ws={ws} project={project} projects={projects} questions={questions} list={list} current={current} filter={filter} setFilter={setFilter} open={open} find={find} setFind={setFind} section={section} setSection={setSection} onNextUnresolved={nextUnresolved} />;
  return (
    <div className={`stack-on-narrow grid h-full grid-rows-[minmax(0,1fr)] gap-3 p-3 ${desk ? 'grid-cols-[248px_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]'}`}>
      {desk ? rail : tablet ? <Sheet open={railOpen} onClose={() => setRailOpen(false)} side="left" title="Questions">{rail}</Sheet> : <div className="order-last">{rail}</div>}
      {current ? <CaseDesk key={current.id} ws={ws} project={project} q={current} index={(questions ?? []).indexOf(current)} total={questions?.length ?? 0} onStep={step} onNextUnresolved={nextUnresolved} desk={desk} onOpenRail={!desk && tablet ? () => setRailOpen(true) : undefined} />
        : <section className="desk-panel"><Empty title={questions?.length ? (filter === 'all' && !find && !section ? 'No questions here' : 'Nothing matches') : 'No questions in this questionnaire'} action={questions?.length ? <button className="btn" onClick={() => { setFilter('all'); setFind(''); setSection(''); }}>Show all questions</button> : undefined}>{questions?.length ? 'No question matches this view.' : 'Import a questionnaire, or add questions by hand in Questionnaire.'}</Empty></section>}
    </div>
  );
}

/**
 * An Unreviewed source can be classified where it turns up as evidence, instead of leaving the question.
 * Explicit choice only; the consequence is stated; Undo restores Unreviewed.
 */
function ReviewSource({ wsId, documentId, name }: { wsId: string; documentId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState<'approved_policy' | 'approved_spec' | 'approved_response' | 'superseded'>('approved_policy');
  const { busy, run } = useAction();
  const toast = useToast();
  if (!open) return <button className="mt-1.5 text-[12px] font-semibold text-[#2f5d4f] underline-offset-2 hover:underline" onClick={() => setOpen(true)}>Review this source…</button>;
  const mark = (authority: string) => api.patch(`/workspaces/${wsId}/documents/${documentId}`, { authority });
  return (
    <div className="mt-1.5 rounded-[8px] border border-paper-line p-2 text-[12px] text-paper-ink" role="group" aria-label={`Review ${name}`}>
      <p>Unreviewed sources never prove an answer. If “{name}” is a current, approved document, say what it is:</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <label className="sr-only" htmlFor={`rs-${documentId}`}>What is {name}?</label>
        <select id={`rs-${documentId}`} className="rounded-[6px] border border-paper-line bg-paper px-1.5 py-0.5" value={to} onChange={(e) => setTo(e.target.value as typeof to)}>
          <option value="approved_policy">Approved policy</option><option value="approved_spec">Approved specification</option><option value="approved_response">Past approved answer (context, not proof)</option><option value="superseded">Superseded</option>
        </select>
        <button className="rounded-[7px] border border-paper-line px-2 py-0.5 hover:bg-paper-2" disabled={busy === 'rs'} onClick={() => void run('rs', async () => { await mark(to); setOpen(false); toast(`“${name}” is now ${to.replace('approved_', 'approved ').replace('_', ' ')}. Evidence re-checked.`, { action: { label: 'Undo', run: () => void mark('unreviewed') } }); })}>Save</button>
        <button className="px-1 text-paper-ink-2 hover:underline" onClick={() => setOpen(false)}>Not now</button>
      </div>
    </div>
  );
}

/** "Waiting on …" is kept in the question's notes as one line, so it survives restarts and shows in the queue. */
const WAIT_RE = /^Waiting on: (.+?) \(asked (\d{4}-\d{2}-\d{2})\)$/m;
export const waitingOn = (notes: string) => { const m = WAIT_RE.exec(notes ?? ''); return m ? { who: m[1]!, since: m[2]! } : null; };
function WaitingOn({ ws, q }: { ws: Workspace; q: Question }) {
  const cur = waitingOn(q.notes);
  const [who, setWho] = useState('');
  const { busy, run } = useAction();
  const save = (line: string | null) => run('wait', () => api.patch(`/workspaces/${ws.id}/questions/${q.id}`, { notes: [q.notes.replace(WAIT_RE, '').trim(), line].filter(Boolean).join('\n') }), line ? 'Recorded. The question shows who you are waiting on.' : 'Cleared.');
  if (cur) return <p className="mt-1.5 text-[12px] text-ink-2">Waiting on <b className="font-semibold text-ink">{cur.who}</b> since {cur.since}. <button className="text-signal underline-offset-2 hover:underline" disabled={busy === 'wait'} onClick={() => void save(null)}>Received / clear</button></p>;
  return (
    <form className="mt-1.5 flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); if (who.trim()) void save(`Waiting on: ${who.trim().slice(0, 80)} (asked ${new Date().toISOString().slice(0, 10)})`); }}>
      <label className="sr-only" htmlFor="wait-who">Who did you ask?</label>
      <input id="wait-who" className="field py-1 text-[12px]" placeholder="Asked whom? e.g. Security lead" value={who} onChange={(e) => setWho(e.target.value)} />
      <button className="btn btn-sm" disabled={!who.trim() || busy === 'wait'}>Record</button>
    </form>
  );
}

/**
 * Resolve a conflict where it is seen: mark one source as out of date (superseded) after an inline confirmation that
 * states the consequences, with Undo. Never automatic and never inferred from dates or rank.
 */
function OutdatedSource({ wsId, documentId, name }: { wsId: string; documentId: string | null; name: string }) {
  const [asking, setAsking] = useState(false);
  const { busy, run } = useAction();
  const toast = useToast();
  if (!documentId) return null;
  if (!asking) return <button className="mt-1 text-[12px] text-ink-2 underline-offset-2 hover:text-ink hover:underline" onClick={() => setAsking(true)}>This source is out of date…</button>;
  const mark = (authority: string) => api.patch(`/workspaces/${wsId}/documents/${documentId}`, { authority });
  return (
    <div className="mt-1 rounded-[8px] border border-line-2 bg-desk-2 p-2 text-[12px]" role="group" aria-label={`Mark ${name} as superseded`}>
      <p className="text-ink">Mark “{name}” as superseded? It stops counting as evidence in every answer, and approvals that cite it are withdrawn for re-review. You can undo this.</p>
      <div className="mt-1.5 flex gap-1.5">
        <button className="btn btn-sm" disabled={busy === 'sup'} onClick={() => void run('sup', async () => {
          const before = (await api.get<{ authority: string }>(`/workspaces/${wsId}/documents/${documentId}`)).authority;
          await mark('superseded');
          setAsking(false);
          toast(`“${name}” is now superseded. Evidence re-checked.`, { action: { label: 'Undo', run: () => void mark(before) } });
        })}>Mark superseded</button>
        <button className="btn btn-quiet btn-sm" onClick={() => setAsking(false)}>Keep it</button>
      </div>
    </div>
  );
}


const BARRIER_SHORT: Record<ApprovalBarrier, string> = {
  not_an_answer: 'Only asks for confirmation, so it cannot be approved.',
  yes_no_undecided: 'Choose Yes, No or Partial before approving.',
  contains_team_note: 'Contains a note for your team (“Confirmation needed …”), so it cannot be approved.',
  contains_placeholder: 'Contains placeholder text (TBD, TODO or [insert …]), so it cannot be approved.',
};
const BARRIER_HELP: Record<ApprovalBarrier, string> = {
  not_an_answer: 'This revision only asks for confirmation; it is a note to your team. Write the answer first.',
  yes_no_undecided: 'The Yes/No choice is still “needs confirmation”. Choose Yes, No or Partial first: the client sees that choice.',
  contains_team_note: 'The text still contains a note for your team. It would be sent to the client: edit it out first.',
  contains_placeholder: 'The text contains placeholder text. Replace it first.',
};

/** True while the element is narrower than `px` (labels shorten; nothing wraps). */
function useNarrow<T extends HTMLElement>(px: number): [(el: T | null) => void, boolean] {
  const [narrow, setNarrow] = useState(false);
  const obs = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    obs.current?.disconnect();
    if (!el) return;
    obs.current = new ResizeObserver(([e]) => setNarrow((e?.contentRect.width ?? px) < px));
    obs.current.observe(el);
  }, [px]);
  return [ref, narrow];
}

/** Approvals record a reviewer's name; ask for it once, where it is needed, instead of at workspace creation. */
function ReviewerName({ ws }: { ws: Workspace }) {
  const [name, setName] = useState('');
  const { busy, run } = useAction();
  return (
    <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); void run('rn', async () => { await api.patch(`/workspaces/${ws.id}`, { reviewerName: name.trim() }); setTimeout(() => document.querySelector<HTMLElement>('[data-approve-primary]')?.focus(), 150); }, 'Saved. Approvals will be recorded in this name.'); }}>
      <label className="sr-only" htmlFor="rev-name">Your name, recorded with each approval</label>
      <input id="rev-name" className="field w-[170px] py-1 text-[13px]" placeholder="Your name, to approve" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
      <button className="btn btn-sm" disabled={!name.trim() || busy === 'rn'}>Save name</button>
    </form>
  );
}

/* ----------------------------------------------------------------- question rail */

function QuestionRail({ ws, project, projects, questions, list, current, filter, setFilter, open, find, setFind, section, setSection, onNextUnresolved }: { ws: Workspace; project: Project; projects: Project[]; questions: Question[] | null; list: Question[]; current: Question | null; filter: Filter; setFilter: (f: Filter) => void; open: (q: Question) => void; find: string; setFind: (v: string) => void; section: string; setSection: (v: string) => void; onNextUnresolved: () => void }) {
  const [page, setPage] = useState(0);
  const pos = current ? list.findIndex((q) => q.id === current.id) : -1;
  useEffect(() => { if (pos >= 0) setPage(Math.floor(pos / PER)); }, [pos]);
  useEffect(() => { setPage(0); }, [find, section]);
  const counts = useMemo(() => { const c: Record<string, number> = {}; for (const q of questions ?? []) { const b = bucketOf(q); c[b] = (c[b] ?? 0) + 1; } return c; }, [questions]);
  const sections = useMemo(() => [...new Set((questions ?? []).map((q) => q.section).filter((x): x is string => !!x))], [questions]);
  const open_ = (questions ?? []).filter((q) => bucketOf(q) !== 'approved').length;
  return (
    <aside className="desk-panel flex h-full min-h-0 flex-col" aria-label="Questions">
      <div className="border-b border-line px-3 pb-2.5 pt-3">
        <label className="sr-only" htmlFor="proj">Questionnaire</label>
        <select id="proj" className="field doc py-1.5 text-[15px]" value={project.id} onChange={(e) => go({ area: 'studio', ws: ws.id, project: e.target.value, question: null })}>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {/* Progress ledger: one tick per question in questionnaire order; colour and the label show its queue. */}
        <div className="mt-2.5 flex flex-wrap gap-[3px]" role="list" aria-label="All questions by review state">
          {(questions ?? []).map((q) => (
            <button key={q.id} role="listitem" tabIndex={-1} onClick={() => open(q)} title={`${q.ref ?? ''} ${FILTERS.find((f) => f.id === bucketOf(q))!.label}`} aria-label={`${q.ref ?? 'Question'}: ${FILTERS.find((f) => f.id === bucketOf(q))!.label}`}
              className={`h-[14px] w-[8px] rounded-[2px] transition-transform hover:scale-y-125 ${current?.id === q.id ? 'outline outline-2 outline-offset-1 outline-ink' : ''}`} style={{ background: BUCKET_TICK[bucketOf(q)] }} />
          ))}
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <p className="tnum text-[12px] text-ink-2">{counts.approved ?? 0} of {questions?.length ?? 0} approved</p>
          <button className="btn btn-sm whitespace-nowrap" onClick={onNextUnresolved} disabled={!open_} title="Next question that is not approved (N)">Next unresolved <KBD>N</KBD></button>
        </div>
        <label className="sr-only" htmlFor="q-filter">Show</label>
        <select id="q-filter" className="field mt-2 py-1.5 text-[13px]" value={filter} onChange={(e) => { setFilter(e.target.value as Filter); setPage(0); }}>
          {FILTERS.map((f) => <option key={f.id} value={f.id}>{f.label} ({f.id === 'all' ? questions?.length ?? 0 : counts[f.id] ?? 0})</option>)}
        </select>
        <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto] gap-1.5">
          <label className="sr-only" htmlFor="q-find">Find a question</label>
          <input id="q-find" className="field py-1.5 text-[13px]" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find  /" autoComplete="off" onKeyDown={(e) => { if (e.key === 'Enter' && list[0]) open(list[0]); if (e.key === 'Escape') { setFind(''); (e.target as HTMLInputElement).blur(); } }} />
          {sections.length > 1 && (
            <><label className="sr-only" htmlFor="q-section">Section</label>
            <select id="q-section" className="field w-[92px] py-1.5 text-[12.5px]" value={section} onChange={(e) => setSection(e.target.value)} title="Section">
              <option value="">Section</option>{sections.map((x) => <option key={x} value={x}>{x}</option>)}
            </select></>
          )}
        </div>
        {(find || section || filter !== 'all') && <p className="mt-1 text-[11.5px] text-ink-3" aria-live="polite">{list.length} shown · <button className="underline" onClick={() => { setFind(''); setSection(''); setFilter('all'); }}>show all</button></p>}
        <BatchStrip ws={ws} project={project} />
      </div>
      <ol className="pane flex-1" aria-label="Question list">
        {list.slice(page * PER, page * PER + PER).map((q) => (
          <li key={q.id}>
            <button onClick={() => open(q)} aria-current={current?.id === q.id ? 'true' : undefined}
              className={`grid w-full grid-cols-[42px_minmax(0,1fr)_12px] gap-1.5 border-b border-line px-3 py-2 text-left text-[12.5px] leading-snug transition-colors ${current?.id === q.id ? 'bg-desk-3 shadow-[inset_3px_0_var(--color-signal)]' : 'text-ink-2 hover:bg-desk-3'}`}>
              <span className="loc pt-px">{q.ref ?? '—'}</span>
              <span className="min-w-0"><span className="line-clamp-2">{q.text}</span>{waitingOn(q.notes) && <span className="block truncate text-[11px] text-review">Waiting on {waitingOn(q.notes)!.who}</span>}</span>
              <span className="pt-1" title={FILTERS.find((f) => f.id === bucketOf(q))!.label}><StateGlyph state={q.reviewState} /></span>
            </button>
          </li>
        ))}
      </ol>
      <div className="border-t border-line px-3 py-1.5">
        <Pager page={page} pages={Math.ceil(list.length / PER)} onPage={setPage} label="Question list pages" />
        <p className="text-center text-[11px] text-ink-3"><KBD>J</KBD> <KBD>K</KBD> move · <KBD>N</KBD> next · <KBD>?</KBD> keys</p>
      </div>
    </aside>
  );
}

/* ----------------------------------------------------------------- batch drafting */

interface BatchPlan { mode: 'extractive' | 'model'; filter: 'unanswered' | 'unapproved'; provider: string | null; model: string | null; questions: number; estimate: { requests: number; chars: number; usd: number | null; unknownCost: number; sensitive: number }; blockers: string[]; confirmHash: string }
interface BatchSummary { id: string; mode: 'extractive' | 'model'; provider: string | null; model: string | null; status: 'queued' | 'running' | 'paused' | 'completed' | 'cancelled' | 'failed'; total: number; counts: Record<string, number>; pauseReason: string | null; message: string; estimate: { requests: number; usd: number | null } }

/** Progress and controls for the questionnaire's current batch, plus the entry point to start one. */
function BatchStrip({ ws, project }: { ws: Workspace; project: Project }) {
  const [poll, setPoll] = useState(0);
  const { data } = useResource<BatchSummary[]>(`/workspaces/${ws.id}/projects/${project.id}/batches`, { poll });
  const { busy, run } = useAction();
  const [open, setOpen] = useState(false);
  const b = data?.[0];
  const live = !!b && (b.status === 'queued' || b.status === 'running');
  useEffect(() => { setPoll(live ? 1000 : 0); }, [live]);
  const act = (verb: 'pause' | 'resume' | 'cancel' | 'retry', ok: string) => run(verb, () => api.post(`/workspaces/${ws.id}/batches/${b!.id}/${verb}`), ok);
  const finished = (b?.counts.done ?? 0) + (b?.counts.skipped ?? 0) + (b?.counts.failed ?? 0) + (b?.counts.cancelled ?? 0);
  const showing = b && (b.status !== 'completed' && b.status !== 'cancelled' || (b.counts.failed ?? 0) > 0);
  // New drafts arrive from the background job: refresh the question list and the open answer as they land.
  const drafted = b?.counts.done ?? 0;
  const seen = useRef(drafted);
  useEffect(() => { if (drafted !== seen.current) { seen.current = drafted; invalidate(); } }, [drafted]);
  return (
    <div className="mt-2.5">
      {showing ? (
        <div className="rounded-[10px] border border-line p-2.5 text-[12px]" role="status" aria-live="polite">
          <div className="flex items-center justify-between gap-2">
            <span className="text-ink">{b.mode === 'model' ? `AI batch (${b.provider === 'openrouter' ? b.model : 'local model'})` : 'Evidence batch'}: {b.status === 'running' || b.status === 'queued' ? 'drafting' : b.status}</span>
            <span className="tnum text-ink-3">{finished}/{b.total}</span>
          </div>
          <div className="mt-1.5 h-[4px] overflow-hidden rounded-full bg-desk-4"><div className="h-full bg-signal transition-[width] duration-300" style={{ width: `${(100 * finished) / Math.max(1, b.total)}%` }} /></div>
          <p className="mt-1 text-ink-3">{b.counts.done ?? 0} drafted · {b.counts.skipped ?? 0} skipped · {b.counts.failed ?? 0} failed</p>
          {b.pauseReason && <p className={`mt-1 ${b.pauseReason === 'Paused by you.' ? 'text-ink-2' : 'text-review'}`}>{b.pauseReason}</p>}
          <div className="mt-1.5 flex flex-wrap gap-1">
            {live && <button className="btn btn-sm" disabled={!!busy} onClick={() => void act('pause', 'Batch paused after the current question.')}>Pause</button>}
            {b.status === 'paused' && <button className="btn btn-sm" disabled={!!busy} onClick={() => void act('resume', 'Batch resumed.')}>Resume</button>}
            {(b.counts.failed ?? 0) > 0 && !live && <button className="btn btn-sm" disabled={!!busy} onClick={() => void act('retry', 'Failed questions queued again.')}>Retry failed</button>}
            {b.status !== 'completed' && b.status !== 'cancelled' && <button className="btn btn-quiet btn-sm" disabled={!!busy} onClick={() => void act('cancel', 'Batch cancelled. Drafts already made are kept.')}>Cancel</button>}
          </div>
        </div>
      ) : (
        <>
          <button className="btn btn-sm w-full" onClick={() => setOpen(true)}>Draft many questions…</button>
          {b && <p className="mt-1 text-[11.5px] text-ink-3">Last batch {b.status === 'cancelled' ? 'cancelled' : 'finished'}: {b.counts.done ?? 0} drafted{b.counts.skipped ? `, ${b.counts.skipped} skipped` : ''}.</p>}
        </>
      )}
      <BatchDialog ws={ws} project={project} open={open} onClose={() => setOpen(false)} />
    </div>
  );
}

function BatchDialog({ ws, project, open, onClose }: { ws: Workspace; project: Project; open: boolean; onClose: () => void }) {
  const [mode, setMode] = useState<'extractive' | 'model'>('extractive');
  const [filter, setFilter] = useState<'unanswered' | 'unapproved'>('unanswered');
  const [plan, setPlan] = useState<BatchPlan | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [ack, setAck] = useState(false);
  const { busy, run } = useAction();
  useEffect(() => {
    if (!open) return;
    setPlan(null); setErr(null); setAck(false);
    api.post<BatchPlan>(`/workspaces/${ws.id}/projects/${project.id}/batches/plan`, { mode, filter }).then(setPlan, setErr);
  }, [open, mode, filter, ws.id, project.id]);
  const start = () => run('start', async () => {
    try { await api.post(`/workspaces/${ws.id}/projects/${project.id}/batches`, { mode, filter, confirmHash: plan!.confirmHash, acknowledgeSensitive: ack }); onClose(); }
    catch (e) { setErr(e); throw e; }
  }, 'Batch started. Drafts appear as they are made; none is approved automatically.');
  const remote = plan?.mode === 'model' && plan.provider === 'openrouter';
  return (
    <Dialog open={open} onClose={onClose} title="Draft many questions" wide={remote}
      footer={<><button className="btn btn-primary" disabled={!plan || plan.blockers.length > 0 || !plan.questions || (plan.estimate.sensitive > 0 && !ack) || busy === 'start'} aria-busy={busy === 'start'} onClick={() => void start()}>{plan ? `Draft ${plan.questions} question${plan.questions === 1 ? '' : 's'}` : 'Draft'}</button><button className="btn btn-quiet" onClick={onClose}>Cancel</button></>}>
      <div className="grid gap-3 text-[13px] sm:grid-cols-2">
        <fieldset className="grid gap-1.5"><legend className="mb-1 text-[12.5px] text-ink-3">How</legend>
          {([['extractive', 'From evidence (no AI)', 'Quotes current, approved sources. Nothing leaves this computer.'], ['model', 'With AI', 'Uses the provider chosen in Settings.']] as const).map(([v, l, h]) => (
            <label key={v} className={`flex cursor-pointer gap-2 rounded-[10px] border p-2.5 ${mode === v ? 'border-signal bg-desk-3' : 'border-line'}`}><input type="radio" name="bmode" checked={mode === v} onChange={() => setMode(v)} /><span><b className="font-semibold text-ink">{l}</b><span className="block text-[12px] text-ink-3">{h}</span></span></label>
          ))}
        </fieldset>
        <fieldset className="grid gap-1.5"><legend className="mb-1 text-[12.5px] text-ink-3">Which questions</legend>
          {([['unanswered', 'Unanswered only', 'Questions with no answer yet.'], ['unapproved', 'Everything not approved', 'Adds a new draft revision on top of existing drafts. Approved answers are never touched.']] as const).map(([v, l, h]) => (
            <label key={v} className={`flex cursor-pointer gap-2 rounded-[10px] border p-2.5 ${filter === v ? 'border-signal bg-desk-3' : 'border-line'}`}><input type="radio" name="bfilter" checked={filter === v} onChange={() => setFilter(v)} /><span><b className="font-semibold text-ink">{l}</b><span className="block text-[12px] text-ink-3">{h}</span></span></label>
          ))}
        </fieldset>
      </div>
      <div className="mt-4 text-[13px]" aria-live="polite">
        <ErrorNote error={err} />
        {!plan && !err && <Spinner label="Planning…" />}
        {plan && (
          <>
            {plan.questions === 0 && <p className="mb-2 text-review">Nothing to draft with this selection{filter === 'unanswered' ? ': every question already has an answer. Choose “Everything not approved” to add new drafts on top of existing ones.' : ': every question is approved.'}</p>}
            <p className="text-ink"><b className="tnum">{plan.questions}</b> question{plan.questions === 1 ? '' : 's'} will be drafted{plan.mode === 'model' ? ` with ${plan.provider === 'openrouter' ? `OpenRouter (${plan.model})` : plan.provider === 'ollama' ? 'the local model' : 'no provider'}` : ' from evidence'}. Each draft is checked against its evidence and waits for your review.</p>
            {remote && (
              <div className="mt-2 rounded-[12px] border border-review/45 bg-review-bg p-3 text-review">
                <p><b>{plan.estimate.requests} requests</b> to OpenRouter, about {Math.round(plan.estimate.chars / 4).toLocaleString()} tokens of question and evidence text in total. {plan.estimate.usd !== null ? `Estimated cost up to $${plan.estimate.usd.toFixed(4)}.` : 'Cost unknown.'}</p>
                <p className="mt-1 text-[12.5px]">Each request is exactly the one its single-question preview would show. If evidence or settings change before a request is sent, that question is skipped instead. Reaching a limit pauses the batch.</p>
              </div>
            )}
            {plan.blockers.length > 0 && <ul className="mt-2 space-y-1 text-bad">{plan.blockers.map((b, i) => <li key={i}>{b}</li>)}</ul>}
            {plan.estimate.sensitive > 0 && <label className="mt-2 flex gap-2 text-bad"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> {plan.estimate.sensitive} request(s) may contain sensitive data (secrets are redacted where detected). Send them anyway.</label>}
          </>
        )}
      </div>
    </Dialog>
  );
}

/* ----------------------------------------------------------------- the case desk */

type Bench = 'claim' | 'evidence' | 'library' | 'history';
type Source = { revisionId: string; start: number; end: number; title: string };

const CLAIM_CLASS: Record<Claim['label'], string> = { supported: 'claim-supported', weak: 'claim-weak', unsupported: 'claim-unsupported', invalid_citation: 'claim-unsupported', abstention: 'claim-abstention' };
const CLAIM_LABEL: Record<Claim['label'], string> = { supported: 'Supported by the cited evidence', weak: 'Weak support: check it', unsupported: 'Not supported by the evidence', invalid_citation: 'Citation does not resolve', abstention: 'Asks for confirmation' };
const claimTarget = (c: Claim) => c.supportedBy[0] ?? c.checks.find((k) => k.passes)?.ord ?? c.citations[0] ?? null;

function CaseDesk({ ws, project, q, index, total, onStep, onNextUnresolved, desk, onOpenRail }: { ws: Workspace; project: Project; q: Question; index: number; total: number; onStep: (d: number) => void; onNextUnresolved: () => void; desk: boolean; onOpenRail?: () => void }) {
  const view = useResource<AnswerView>(`/workspaces/${ws.id}/questions/${q.id}/answer`);
  const assess = useResource<Assessment>(`/workspaces/${ws.id}/questions/${q.id}/evidence`);
  const [footRef, narrow] = useNarrow<HTMLElement>(560);
  const { busy, run } = useAction();
  const v = view.data;
  // Keyboard users keep their place: when the question changes and focus was lost (the button that moved here is
  // gone), focus the new question's heading instead of the top of the page.
  useEffect(() => {
    const a = document.activeElement;
    if (!a || a === document.body) document.getElementById('q-heading')?.focus({ preventScroll: true });
  }, [q.id, v?.current?.id, v?.approved]); // also after the dialog closes or a Yes/No choice saves a new revision
  const cur = v?.current ?? null;
  const claims = cur?.verification.claims ?? [];
  const [sel, setSel] = useState<number | null>(null);
  const [bench, setBench] = useState<Bench>('evidence');
  const [source, setSource] = useState<Source | null>(null);
  const [benchOpen, setBenchOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [yesNo, setYesNo] = useState<YesNo>(null);
  const [pinned, setPinned] = useState<number[]>([]);
  const [removed, setRemoved] = useState<number[]>([]);
  const [dialog, setDialog] = useState<'approve' | 'request' | 'scope' | 'ai' | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const claim = sel !== null ? claims.find((c) => c.index === sel) ?? null : null;

  // Open on the first claim that needs attention so the thread is visible immediately.
  useEffect(() => {
    if (!cur || sel !== null) return;
    const first = claims.find((c) => c.label !== 'supported' && c.label !== 'abstention') ?? claims.find((c) => c.label === 'supported');
    if (first) { setSel(first.index); setBench('claim'); }
  }, [cur?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectClaim = (i: number) => { setSel(i); setBench('claim'); setSource(null); if (!desk) setBenchOpen(true); };
  // Unsaved answer text is kept on this device as you type, so moving to another question, reloading or a crash
  // never loses it. It is not a revision: it is not checked, exported or approvable until saved.
  const draftKey = `draft.${ws.id}.${q.id}`;
  const [restored, setRestored] = useState<string | null>(null);
  const startEdit = useCallback((from?: { text: string; yesNo: YesNo }) => {
    setText(from?.text ?? cur?.text ?? '');
    setYesNo(from?.yesNo ?? cur?.yesNo ?? (q.type === 'yes_no' ? 'needs_confirmation' : null));
    setPinned([]); setRemoved([]);
    setEditing(true); setBench('evidence'); setSel(null);
    setTimeout(() => textRef.current?.focus(), 0);
  }, [cur, q.type]);
  useEffect(() => {
    if (!v || editing) return;
    const d = localGet(draftKey);
    if (!d) return;
    try { const o = JSON.parse(d) as { text: string; yesNo: YesNo; at: string }; if (o.text?.trim()) { startEdit(o); setRestored(o.at); } } catch { localDel(draftKey); }
  }, [!!v, v?.current?.id, draftKey]); // eslint-disable-line react-hooks/exhaustive-deps -- re-run once the view loads, even for unanswered questions
  useEffect(() => {
    if (!editing) return;
    const t = setTimeout(() => { if (text.trim() && text !== (cur?.text ?? '')) localSet(draftKey, JSON.stringify({ text, yesNo, at: new Date().toISOString() })); else localDel(draftKey); }, 300);
    return () => clearTimeout(t);
  }, [editing, text, yesNo, draftKey, cur?.text]);
  const discard = useCallback(() => { localDel(draftKey); setRestored(null); setEditing(false); }, [draftKey]);
  const save = useCallback(() => run('save', async () => {
    await api.post(`/workspaces/${ws.id}/questions/${q.id}/revisions`, { text, yesNo: q.type === 'yes_no' ? yesNo : yesNo ?? null, evidencePassageIds: pinned, removeEvidenceOrds: removed, keepEvidence: true, parentRevisionId: cur?.id ?? null });
    localDel(draftKey); setRestored(null);
    setEditing(false); setSel(null);
  }, cur && v?.approved ? 'Saved as a new revision. The approval stays with the earlier wording; this revision needs its own approval.' : 'Saved as a new revision.'), [run, ws.id, q.id, q.type, text, yesNo, pinned, removed, cur, draftKey, v?.approved]);
  // Approve a fully supported revision directly (the wording is on screen); anything flagged opens the dialog.
  const approveNow = useCallback((next: boolean) => run('approve', async () => {
    if (!cur) return;
    await api.post(`/workspaces/${ws.id}/questions/${q.id}/decision`, { revisionId: cur.id, textHash: cur.textHash, decision: 'approved', note: '' });
    if (next) onNextUnresolved();
  }, `Approved ${q.ref ?? 'this answer'} (revision ${cur?.revno ?? ''}) as ${ws.reviewerName}. Approval is withdrawn if this wording or a cited source changes.`), [run, ws.id, ws.reviewerName, q.id, q.ref, cur, onNextUnresolved]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing && (e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); void save(); }
      if (editing && e.key === 'Escape' && text === (cur?.text ?? '')) setEditing(false);
      if (editing || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'e') { e.preventDefault(); startEdit(); }
      if ((e.key === ']' || e.key === '[') && claims.length) {
        e.preventDefault();
        const at = claims.findIndex((c) => c.index === sel);
        const n = claims[(at + (e.key === ']' ? 1 : -1) + claims.length) % claims.length]!;
        selectClaim(n.index);
        document.getElementById(`claim-${n.index}`)?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // re-bound each render: cheap, and always sees current state

  const draftExtractive = () => run('extractive', async () => { await api.post(`/workspaces/${ws.id}/questions/${q.id}/draft`, { mode: 'extractive' }); setSel(null); }, 'Draft saved from quoted evidence.');
  const openSource = async (passageId: number | null, title: string) => {
    if (!passageId) return;
    try {
      const p = await api.get<{ revisionId: string; segStart: number; segEnd: number }>(`/workspaces/${ws.id}/passages/${passageId}`);
      setSource({ revisionId: p.revisionId, start: p.segStart, end: p.segEnd, title });
      if (!desk) setBenchOpen(true);
    } catch { /* the passage was removed; its stored quote is still shown */ }
  };
  const approval = cur?.decisions.filter((d) => d.decision === 'approved').at(-1);
  const blockers = cur?.verification.warnings.filter((w) => w.severity === 'blocker') ?? [];
  // A revision that only asks for confirmation is a note to the team, not an answer: it cannot be approved.
  // The server says why this exact revision can never be approved as it stands (and refuses it if tried).
  const barrier = cur?.barrier ?? null;
  const reviewState = v?.question.reviewState ?? q.reviewState;
  // Every statement backed by current evidence and nothing to confirm: safe to approve without the dialog.
  // One-click approval only when the whole answer is backed by current evidence and nothing is pending.
  const clean = !!cur && !barrier && cur.supportState === 'supported' && cur.evidenceCurrent !== false && !cur.possibleNotes?.length && blockers.length === 0 && claims.length > 0 && claims.every((c) => c.label === 'supported' || c.reasonCode === 'yes_no');
  const targetOrd = claim ? claimTarget(claim) : null;
  const threadOn = desk && !!claim && bench === 'claim' && !source && !editing && (claim.label === 'supported' || claim.label === 'weak') && targetOrd != null;

  const benchEl = (
    <EvidenceBench ws={ws} q={q} bench={bench} setBench={(b) => { setBench(b); setSource(null); }} source={source} onCloseSource={() => setSource(null)}
      claim={claim} claims={claims} cur={cur} assess={assess} editing={editing} pinned={pinned} onPin={(id) => setPinned((p) => (p.includes(id) ? p : [...p, id]))}
      onSelectClaim={selectClaim} onOpenSource={openSource} view={v} />
  );

  return (
    <div ref={root} className={`stack-on-narrow relative grid min-h-0 grid-rows-[minmax(0,1fr)] gap-3 ${desk ? 'grid-cols-[minmax(0,1fr)_minmax(360px,42%)]' : 'grid-cols-[minmax(0,1fr)]'}`}>
      <section className="desk-panel flex min-h-0 flex-col" aria-label="Question and answer">
        {/* The client's request */}
        <header className="border-b border-line px-6 pb-4 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-3">
            <span className="flex flex-wrap items-center gap-x-2">
              {onOpenRail && <button className="btn btn-sm" onClick={onOpenRail}>Questions</button>}
              <span className="loc">{q.ref ?? 'no ID'}</span>
              {q.section && <span>{q.section}</span>}
              <span title={q.extraction.typeConfidence === 'ambiguous' ? `Could also be: ${(q.extraction.typeAlternatives ?? []).map((t) => QTYPE[t]).join(', ')}` : undefined}>
                {QTYPE[q.type]}{q.extraction.typeConfidence === 'ambiguous' ? ' (type unclear)' : ''}
              </span>
              {q.required && <span>required</span>}
            </span>
            <span className="tnum flex items-center gap-1">
              {index + 1} of {total}
              <button className="btn btn-quiet btn-sm px-1.5" onClick={() => onStep(-1)} aria-label="Previous question">‹</button>
              <button className="btn btn-quiet btn-sm px-1.5" onClick={() => onStep(1)} aria-label="Next question">›</button>
            </span>
          </div>
          <h2 id="q-heading" tabIndex={-1} className="doc mt-1.5 max-w-[66ch] text-[21px] font-medium leading-[1.38] text-ink outline-none">{q.text}</h2>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <ScopeChips ws={ws} project={project} q={q} onEdit={() => setDialog('scope')} />
            {q.explanationRequired && <span className="chip border-review/50 text-review">Explanation required</span>}
            {q.conditionalOn && <span className="chip">Only if {q.conditionalOn} applies</span>}
            {q.options.length > 0 && <span className="chip">Options: {q.options.join(' / ')}</span>}
          </div>
          {q.staleReason && <p className="mt-2 rounded-[8px] bg-bad-bg px-3 py-1.5 text-[12.5px] text-bad" role="alert">Needs review again: {q.staleReason}</p>}
        </header>

        {/* The proposed answer */}
        <div className="pane flex-1 px-6 py-4">
          <ErrorNote error={view.error} />
          {!v && <Spinner label="Loading answer…" />}
          {v && !cur && !editing && (
            <div className="rise rounded-[12px] border border-dashed border-line-2 p-5">
              <p className="doc text-[18px] text-ink">No answer yet.</p>
              <p className="mt-1 max-w-[60ch] text-[13px] text-ink-2">Start from the evidence, or write it yourself. Nothing is approved until a person approves an exact revision.</p>
              <DraftActions busy={busy} onExtractive={() => void draftExtractive()} onAi={() => setDialog('ai')} onManual={() => startEdit()} first noEvidence={assess.data?.state === 'insufficient'} />
              {assess.data?.state === 'insufficient' && <p className="mt-2 text-[12.5px] text-ink-2">The knowledge vault has no current, approved passage for this question. Write the answer from what you know, or ask its owner: the Evidence tab says what to ask for.</p>}
            </div>
          )}
          {editing && (
            <div className="flex flex-col gap-2.5">
              <label htmlFor="answer-text" className="text-[12.5px] text-ink-2">Your answer. Saving creates a new revision{cur ? ` after revision ${cur.revno}` : ''}. Cite sources as [1], [2]… from the evidence bench.</label>
              {q.type === 'yes_no' && <YesNoPicker value={yesNo} onChange={setYesNo} />}
              <textarea id="answer-text" ref={textRef} className="field doc min-h-[200px] text-[16px] leading-relaxed" value={text} onChange={(e) => setText(e.target.value)} />
              <EvidencePins cur={cur} pinned={pinned} removed={removed} setRemoved={setRemoved} setPinned={setPinned} candidates={assess.data?.candidates ?? []} />
              <div className="flex flex-wrap items-center gap-2">
                <button className="btn btn-primary" disabled={!text.trim() || busy === 'save'} aria-busy={busy === 'save'} onClick={() => void save()}>Save revision</button>
                <button className="btn btn-quiet" onClick={discard}>{text !== (cur?.text ?? '') ? 'Discard changes' : 'Close editor'}</button>
                <span className="text-[11.5px] text-ink-3" role="status">{restored ? `Restored your unsaved answer from ${fmtDateTime(restored)}. ` : ''}{text !== (cur?.text ?? '') ? 'Kept on this device as you type; checked and approvable once saved.' : ''} <KBD>⌘S</KBD> save</span>
              </div>
            </div>
          )}
          {cur && !editing && (
            <article aria-label={`Answer revision ${cur.revno}`}>
              <p className="text-[12px] text-ink-3">Revision {cur.revno} · {ORIGIN[cur.origin]}{cur.model ? ` (${cur.model}${cur.modelMs ? `, ${(cur.modelMs / 1000).toFixed(1)} s` : ''})` : ''} · {fmtDateTime(cur.createdAt)}</p>
              {q.type === 'yes_no' && <p className="mt-2"><span className="chip border-ink-3 text-[13px] font-semibold text-ink">{cur.yesNo ? YESNO[cur.yesNo] : 'No yes/no selected'}</span></p>}
              <ClaimText rev={cur} selected={sel} onSelect={selectClaim} />
              <p className="mt-3 text-[12.5px] text-ink-2">
                {claims.length ? <>{statementSummary(claims)} Select a statement to see its proof. <span className="whitespace-nowrap"><KBD>[</KBD> <KBD>]</KBD></span></> : 'This answer has no checkable statements.'}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button className="btn btn-sm" onClick={() => startEdit()}>Edit answer</button>
                <DraftActions busy={busy} onExtractive={() => void draftExtractive()} onAi={() => setDialog('ai')} />
              </div>
              <Warnings rev={cur} />
            </article>
          )}
        </div>

        {/* The human decision */}
        <footer ref={footRef} className="flex items-center gap-3 border-t border-line bg-desk-3/40 px-5 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 whitespace-nowrap"><ReviewBadge state={reviewState} />{cur && <SupportBadge state={cur.supportState} short />}</div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {cur && !editing && !v?.approved && (barrier === 'yes_no_undecided'
                ? <span className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink-2" role="group" aria-label="Choose the Yes or No answer">The client sees Yes, No or Partial:
                    {(['yes', 'no', 'partial'] as const).map((y) => <button key={y} className="btn btn-sm" disabled={busy === 'yn'} onClick={() => void run('yn', () => api.post(`/workspaces/${ws.id}/questions/${q.id}/revisions`, { text: cur.text, yesNo: y, evidencePassageIds: [], removeEvidenceOrds: [], keepEvidence: true, parentRevisionId: cur.id }), `Saved as ${YESNO[y]} (revision ${cur.revno + 1}).`)}>{YESNO[y]}</button>)}</span>
                : barrier
                ? <span className="text-[12px] text-ink-2" role="note">{BARRIER_SHORT[barrier]} <button className="font-semibold text-signal underline-offset-2 hover:underline" onClick={() => startEdit()}>{barrier === 'not_an_answer' ? 'Write the answer' : 'Edit answer'}</button></span>
                : !ws.reviewerName ? <ReviewerName ws={ws} />
                : clean
                  ? <><button data-approve-primary className="btn btn-primary btn-sm" disabled={busy === 'approve'} onClick={() => void approveNow(true)} aria-label={`Approve revision ${cur.revno} and next`} title="Approve this exact wording and go to the next unresolved question">{narrow ? 'Approve and next ›' : `Approve revision ${cur.revno} and next ›`}</button>
                    <button className="btn btn-quiet btn-sm" disabled={busy === 'approve'} onClick={() => void approveNow(false)} aria-label={`Approve revision ${cur.revno} only`}>{narrow ? 'Approve' : 'Approve only'}</button></>
                  : <button data-approve-primary className="btn btn-primary btn-sm" onClick={() => setDialog('approve')} aria-label={`Review and approve revision ${cur.revno}`}>{narrow ? 'Review and approve…' : `Review and approve revision ${cur.revno}…`}</button>)}
              {cur && !editing && !v?.approved && (
                <details className="relative">
                  <summary className="btn btn-quiet btn-sm list-none">More</summary>
                  <div className="absolute bottom-full left-0 z-20 mb-1 grid w-[200px] gap-1 rounded-[10px] border border-line-2 bg-desk-2 p-1.5 shadow-xl">
                    <button className="btn btn-quiet btn-sm justify-start" onClick={() => setDialog('request')}>Request changes…</button>
                    {(reviewState === 'draft' || reviewState === 'revision_requested') && <button className="btn btn-quiet btn-sm justify-start" onClick={() => void run('submit', () => api.post(`/workspaces/${ws.id}/questions/${q.id}/submit`), 'Marked ready for review.')}>Mark ready for review</button>}
                  </div>
                </details>
              )}
              {cur && v?.approved && <SaveToLibrary ws={ws} q={q} />}
              {cur && v?.approved && <button className="btn btn-sm" onClick={onNextUnresolved}>Next unresolved ›</button>}
              {!desk && <button className="btn btn-sm" onClick={() => setBenchOpen(true)}>Evidence</button>}
            </div>
          </div>
          <Seal key={approval?.id ?? 'none'} size={narrow ? 56 : desk ? 72 : 60} approved={!!v?.approved} revno={cur?.revno} reviewer={approval?.reviewer} at={approval?.at} hash={cur?.textHash} revoked={approval?.revokedAt ? approval.revokedReason : null} />
        </footer>
      </section>

      {desk ? benchEl : <Sheet open={benchOpen} onClose={() => setBenchOpen(false)} title="Evidence bench">{benchEl}</Sheet>}

      {threadOn && <Thread container={root} from={`claim-${claim!.index}`} to={targetOrd != null ? `[data-ev="${targetOrd}"]` : null} tone={claim!.label === 'supported' ? 'var(--color-signal)' : 'var(--color-review)'} unsupported={targetOrd == null || claim!.label === 'unsupported' || claim!.label === 'invalid_citation'} version={`${cur?.id}-${sel}`} />}

      <ApproveDialog open={dialog === 'approve'} onClose={() => setDialog(null)} ws={ws} q={q} rev={cur} blockers={blockers} reviewer={ws.reviewerName} />
      <RequestDialog open={dialog === 'request'} onClose={() => setDialog(null)} ws={ws} q={q} rev={cur} />
      <ScopeDialog open={dialog === 'scope'} onClose={() => setDialog(null)} ws={ws} project={project} q={q} />
      <AiDraftDialog open={dialog === 'ai'} onClose={() => setDialog(null)} ws={ws} q={q} onDone={() => setSel(null)} />
    </div>
  );
}

function YesNoPicker({ value, onChange }: { value: YesNo; onChange: (v: YesNo) => void }) {
  return (
    <fieldset className="flex flex-wrap gap-1.5" aria-label="Yes or no">
      {(['yes', 'no', 'partial', 'needs_confirmation'] as const).map((k) => (
        <label key={k} className={`chip cursor-pointer ${value === k ? 'border-signal bg-desk-4 text-ink' : ''}`}>
          <input type="radio" className="sr-only" name="yn" checked={value === k} onChange={() => onChange(k)} />{YESNO[k]}
        </label>
      ))}
    </fieldset>
  );
}

function DraftActions({ busy, onExtractive, onAi, onManual, first, noEvidence = false }: { busy: string | null; onExtractive: () => void; onAi: () => void; onManual?: () => void; first?: boolean; noEvidence?: boolean }) {
  if (first && noEvidence && onManual) return (
    <div className="mt-3 flex flex-wrap gap-2">
      <button className="btn btn-primary" onClick={onManual}>Write it myself</button>
      <button className="btn" onClick={onAi}>Draft with AI…</button>
      <button className="btn btn-quiet" disabled={busy === 'extractive'} onClick={onExtractive}>Draft from evidence anyway</button>
    </div>
  );
  return (
    <div className={`flex flex-wrap gap-2 ${first ? 'mt-3' : ''}`}>
      <button className={`btn ${first ? 'btn-primary' : 'btn-quiet btn-sm'}`} disabled={busy === 'extractive'} aria-busy={busy === 'extractive'} onClick={onExtractive}>{busy === 'extractive' ? 'Drafting…' : first ? 'Draft from evidence (no AI)' : 'Redraft from evidence'}</button>
      <button className={`btn ${first ? '' : 'btn-quiet btn-sm'}`} onClick={onAi}>Draft with AI…</button>
      {onManual && <button className="btn" onClick={onManual}>Write it myself</button>}
    </div>
  );
}

/** The client's scope for this question: inherited from the questionnaire unless the question overrides it. */
function ScopeChips({ ws, project, q, onEdit }: { ws: Workspace; project: Project; q: Question; onEdit: () => void }) {
  const items: [string, string | null | undefined, string | null][] = [
    ['Product', q.scope.product, project.productScope],
    ['Tier', q.scope.tier, project.tierScope],
    ['Region', q.scope.region, project.regionScope],
  ];
  const any = items.some(([, own, inh]) => own || inh) || ws.products.length > 0;
  if (!any) return null;
  return (
    <button className="flex flex-wrap items-center gap-1.5 rounded-[999px] text-left" onClick={onEdit} aria-label="Edit the scope of this question">
      {items.map(([k, own, inh]) => (own || inh) ? <span key={k} className={`chip ${own ? 'border-signal/60' : ''}`} title={own ? 'Set for this question' : 'Inherited from the questionnaire'}>{k}: <b>{own ?? inh}</b></span> : null)}
      {items.every(([, own, inh]) => !own && !inh) && <span className="chip border-dashed">Scope: whole company</span>}
      <span className="text-[11.5px] text-ink-3 underline">edit scope</span>
    </button>
  );
}

/** Answer text with every statement marked by its support. Each statement is selectable and draws the thread. */
function ClaimText({ rev, selected, onSelect }: { rev: Revision; selected: number | null; onSelect: (i: number) => void }) {
  const claims = rev.verification.claims;
  if (!claims.length) return <p className="doc mt-3 max-w-[66ch] whitespace-pre-wrap text-[16.5px] leading-[1.75] text-ink">{rev.text}</p>;
  return (
    <div className="doc mt-3 max-w-[66ch] text-[16.5px] leading-[1.8] text-ink">
      {claims.map((c) => (
        <Fragment key={c.index}>
          <span id={`claim-${c.index}`} role="button" tabIndex={0} aria-pressed={selected === c.index}
            aria-label={`Statement ${c.index + 1}: ${CLAIM_LABEL[c.label]}. ${c.sentence}`}
            className={`claim ${CLAIM_CLASS[c.label]}`} onClick={() => onSelect(c.index)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(c.index); } }}>
            {c.sentence.replace(/ (\[\d{1,2}\])/g, '\u00a0$1').split(/(\[\d{1,2}\])/).map((piece, i, all) => {
              const m = /^\[(\d{1,2})\]$/.exec(piece);
              // Adjacent markers get a comma so "[1][2]" reads as ¹,² rather than ¹².
              const nextIsMark = /^\[\d{1,2}\]$/.test(all[i + 2] ?? '') && all[i + 1] === '';
              return m ? <sup key={i} className="mx-px font-sans text-[10.5px] font-semibold text-signal">{m[1]}{nextIsMark ? ',' : ''}</sup> : <Fragment key={i}>{piece}</Fragment>;
            })}
          </span>
          {/* An unsupported statement has no thread to draw: the gap is marked in the text itself. */}
          {selected === c.index && (c.label === 'unsupported' || c.label === 'invalid_citation') && <span className="ml-1 inline-block rounded-[4px] border border-dashed border-bad px-1.5 align-middle font-sans text-[11px] leading-[1.5] text-bad" data-testid="no-source">no source</span>}{' '}
        </Fragment>
      ))}
    </div>
  );
}

function Warnings({ rev }: { rev: Revision }) {
  const order = { blocker: 0, caution: 1, info: 2 } as const;
  const warnings = [...rev.verification.warnings].filter((w) => w.claim === undefined || w.severity !== 'info').sort((a, b) => order[a.severity] - order[b.severity]);
  if (!warnings.length && !rev.needsConfirmation.length) return null;
  return (
    <section className="mt-4 rounded-[12px] border border-line bg-desk p-3.5" aria-label="Checks">
      <ul className="space-y-1.5 text-[13px]">
        {warnings.map((w, i) => (
          <li key={i} className="flex gap-2">
            <span className="mt-[4px] shrink-0">{w.severity === 'info' ? <span aria-hidden="true" className="inline-block w-[10px] text-center font-sans text-[11px] font-bold leading-[10px] text-ink-3">i</span> : <StateGlyph state={w.severity === 'blocker' ? 'conflicting' : 'partial'} />}</span>
            <span><b className="font-semibold">{w.severity === 'blocker' ? 'Must be confirmed to approve: ' : w.severity === 'caution' ? 'Check: ' : ''}</b>{w.message}</span>
          </li>
        ))}
      </ul>
      {rev.needsConfirmation.length > 0 && (
        <div className="mt-2.5 text-[13px]">
          <p className="font-semibold">Needs human confirmation</p>
          <ul className="mt-1 list-disc pl-5 text-ink-2">{rev.needsConfirmation.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </div>
      )}
      <details className="mt-2 text-[11.5px] text-ink-3"><summary className="cursor-pointer">How this was checked</summary><p className="mt-1">{rev.verification.method.replace(/\.+$/, "")}. These checks flag risk; they do not prove an answer is true.</p></details>
    </section>
  );
}

function EvidencePins({ cur, pinned, removed, setRemoved, setPinned, candidates }: { cur: Revision | null; pinned: number[]; removed: number[]; setRemoved: (r: number[]) => void; setPinned: (p: number[]) => void; candidates: Candidate[] }) {
  const kept = (cur?.evidence ?? []).filter((e) => !removed.includes(e.ord));
  const n0 = cur?.evidence.length ?? 0;
  return (
    <div className="rounded-[12px] border border-line bg-desk p-3 text-[12.5px]">
      <p className="font-semibold">Evidence linked to this revision</p>
      {kept.length === 0 && pinned.length === 0 && <p className="text-ink-2">None yet. Use “Attach” on the evidence bench. Answers without evidence are marked unsupported.</p>}
      <ul className="mt-1 space-y-1">
        {kept.map((e) => <li key={e.ord} className="flex justify-between gap-2"><span>[{e.ord}] {e.documentName} <span className="loc">{fmtLoc(e.loc)}</span></span><button className="text-bad underline" onClick={() => setRemoved([...removed, e.ord])}>Unlink</button></li>)}
        {pinned.map((id, i) => { const c = candidates.find((x) => x.passageId === id); return <li key={id} className="flex justify-between gap-2"><span>[{n0 + i + 1}] {c?.documentName ?? `Passage ${id}`} <span className="loc">{c ? fmtLoc(c.loc) : ''}</span> <span className="text-ok">new</span></span><button className="text-bad underline" onClick={() => setPinned(pinned.filter((p) => p !== id))}>Unlink</button></li>; })}
      </ul>
    </div>
  );
}

/* ----------------------------------------------------------------- evidence bench */

function EvidenceBench(props: {
  ws: Workspace; q: Question; bench: Bench; setBench: (b: Bench) => void; source: Source | null; onCloseSource: () => void;
  claim: Claim | null; claims: Claim[]; cur: Revision | null; assess: { data: Assessment | null; loading: boolean; error: unknown }; editing: boolean; pinned: number[]; onPin: (id: number) => void;
  onSelectClaim: (i: number) => void; onOpenSource: (pid: number | null, title: string) => void; view: AnswerView | null;
}) {
  const { ws, q, bench, setBench, source, claim, cur } = props;
  const tabs: [Bench, string][] = [['claim', 'Claim'], ['evidence', 'Evidence'], ['library', 'Library'], ['history', `History${props.view ? ` (${props.view.history.length})` : ''}`]];
  return (
    <aside className="desk-panel flex h-full min-h-0 flex-col" aria-label="Evidence bench">
      <div className="flex gap-1 border-b border-line px-3 pt-2" role="tablist" aria-label="Bench">
        {tabs.map(([t, label]) => (
          <button key={t} role="tab" aria-selected={bench === t && !source} disabled={t === 'claim' && !cur} onClick={() => setBench(t)}
            className={`px-2.5 pb-2 text-[13px] ${bench === t && !source ? 'font-semibold text-ink shadow-[inset_0_-2px_var(--color-signal)]' : 'text-ink-3 hover:text-ink-2'}`}>{label}</button>
        ))}
      </div>
      {source ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5 text-[12.5px]"><span className="truncate font-semibold">{source.title}</span><button className="btn btn-quiet btn-sm" onClick={props.onCloseSource}>‹ Back</button></div>
          <div className="min-h-0 flex-1"><PaperReader wsId={ws.id} revisionId={source.revisionId} focus={source} compact /></div>
        </div>
      ) : bench === 'claim' ? (
        claim && cur ? <ClaimInspector ws={ws} rev={cur} claim={claim} claims={props.claims} onSelect={props.onSelectClaim} onOpenSource={props.onOpenSource} />
          : <Empty title="Select a statement">Select any statement in the answer to see the evidence that supports it, field by field.</Empty>
      ) : bench === 'evidence' ? (
        <EvidencePane ws={props.ws} question={props.q} wsId={props.ws.id} assess={props.assess} cur={cur} editing={props.editing} onOpen={props.onOpenSource} onPin={props.onPin} pinned={props.pinned} />
      ) : bench === 'library' ? <LibraryPane ws={ws} q={q} /> : <HistoryPane ws={ws} view={props.view} />}
    </aside>
  );
}

const FIT_TEXT: Record<EvidenceCheck['fit'], string> = { applies: 'Applies to the asked scope', universal: 'Applies to everyone', other_scope: 'About a different product, tier or region', unstated: 'Scope not stated in the source', narrower: 'The source states it only for a narrower scope' };

/** One verdict tile in the ladder. */
function Rung({ state, label, detail }: { state: TileState; label: string; detail: string }) {
  // Green only when the overall verdict is supported; a passed check under another verdict is neutral, an unassessed one grey.
  const tone = state === 'unknown' ? 'border-line text-ink-3' : state === 'pass' ? 'border-ok/45 bg-ok-bg text-ok' : state === 'pass_neutral' ? 'border-line-2 text-ink-2' : 'border-bad/45 bg-bad-bg text-bad';
  return (
    <div className={`rounded-[10px] border px-2.5 py-2 ${tone}`}>
      <div className="flex items-center gap-1.5 text-[11.5px] font-semibold"><span aria-hidden="true">{state === 'unknown' ? '–' : state === 'fail' ? '✕' : '✓'}</span>{label}<span className="ml-auto text-[10.5px] font-normal">{state === 'unknown' ? 'not assessed' : state === 'fail' ? 'failed' : 'passed'}</span></div>
      <div className="mt-0.5 text-[11.5px] leading-snug text-ink-2">{detail}</div>
    </div>
  );
}

function ClaimInspector({ ws, rev, claim, claims, onSelect, onOpenSource }: { ws: Workspace; rev: Revision; claim: Claim; claims: Claim[]; onSelect: (i: number) => void; onOpenSource: (pid: number | null, title: string) => void }) {
  const { busy, run } = useAction();
  const pos = claims.findIndex((c) => c.index === claim.index);
  const target = claimTarget(claim);
  const ords = [...new Set([...(target != null ? [target] : []), ...claim.citations, ...claim.checks.map((k) => k.ord)])];
  const evidence = ords.map((o) => rev.evidence.find((e) => e.ord === o)).filter((e): e is Evidence => !!e);
  // A cited passage can hold several statements; show the one that decided the verdict (the passing check, if any).
  const check = claim.checks.find((k) => k.ord === target && k.passes) ?? claim.checks.find((k) => k.ord === target) ?? claim.checks[0] ?? null;
  const link = (ord: number) => rev.claimLinks.filter((l) => l.claim === claim.index && l.evidenceOrd === ord).at(-1);
  const prop = claim.props[0];
  return (
    <div className="pane flex-1 p-4" aria-live="polite">
      <div className="flex items-center justify-between text-[12px] text-ink-3">
        <span className="tnum">Statement {pos + 1} of {claims.length}</span>
        <span className="flex gap-1">
          <button className="btn btn-quiet btn-sm px-1.5" onClick={() => onSelect(claims[(pos - 1 + claims.length) % claims.length]!.index)} aria-label="Previous statement">‹</button>
          <button className="btn btn-quiet btn-sm px-1.5" onClick={() => onSelect(claims[(pos + 1) % claims.length]!.index)} aria-label="Next statement">›</button>
        </span>
      </div>
      <p className={`mt-1 text-[13px] font-semibold ${claim.label === 'supported' ? 'text-ok' : claim.label === 'weak' ? 'text-review' : claim.label === 'abstention' ? 'text-ink-2' : 'text-bad'}`}>{CLAIM_LABEL[claim.label]}</p>
      <blockquote className="doc mt-1.5 border-l-2 border-signal pl-3 text-[15px] leading-relaxed text-ink">{claim.sentence}</blockquote>

      {prop && (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[12px]">
          <dt className="text-ink-3">States</dt><dd className="text-ink-2">{prop.predicate.replace(/_/g, ' ')}{prop.value ? `: ${prop.comparator === 'eq' ? '' : prop.comparator + ' '}${prop.value}` : ''}{prop.polarity === 'negative' ? ' (negated)' : ''}</dd>
          <dt className="text-ink-3">Scope</dt><dd className="text-ink-2">{prop.scopeExplicit || /not stated/i.test(prop.scope) ? prop.scope : `${prop.scope} (not stated)`}</dd>
          {prop.modality !== 'unconditional' && <><dt className="text-ink-3">Condition</dt><dd className="text-ink-2">{prop.modality}{prop.condition ? `: ${prop.condition}` : ''}</dd></>}
        </dl>
      )}

      {check && (() => {
        const vv = verdictView(claim, check);
        const detail: Record<string, string> = {
          scope: check.fit === 'applies' && check.scope === 'scope not stated' ? 'Neither states a scope: treated as the whole company' : FIT_TEXT[check.fit],
          value: check.value === null ? 'No value to compare' : check.value ? (check.inexact ? 'Matches, but the source is approximate' : 'Same value and unit') : 'The source states a different value',
          affirmation: check.polarity ? 'Source says the same, not the opposite' : 'The source negates this',
          commitment: check.modality ? 'Same commitment level' : 'Source is conditional, planned or optional',
          certification: check.cert ? 'Status matches' : 'Certification status differs',
        };
        return (
          <section className="mt-3" aria-label="Verdict ladder">
            <h3 className="mb-1.5 text-[12px] font-semibold text-ink-2">{vv.heading} [{check.ord}]</h3>
            <div className="grid grid-cols-2 gap-1.5">
              {vv.tiles.map((t) => <Rung key={t.key} state={t.state} label={t.label} detail={t.note ?? detail[t.key] ?? ''} />)}
            </div>
            {vv.explanation && <p className="mt-1.5 rounded-[8px] border border-review/40 px-2.5 py-1.5 text-[12px] text-ink" data-testid="verdict-explanation">{vv.explanation}</p>}
          </section>
        );
      })()}
      {NEXT_STEP[claim.reasonCode] && <p className={`mt-3 rounded-[8px] px-2.5 py-2 text-[12.5px] ${claim.label === 'supported' ? 'bg-desk-3 text-ink-2' : 'border border-review/40 text-ink'}`}>{NEXT_STEP[claim.reasonCode]}</p>}

      {claim.reasons.length > 0 && <ul className="mt-3 space-y-1 text-[12.5px] text-ink-2">{claim.reasons.map((r, i) => <li key={i}>• {r}</li>)}</ul>}
      <details className="mt-2 text-[11.5px] text-ink-3"><summary className="cursor-pointer">Technical detail</summary><p className="mt-1 font-mono">{claim.method === 'structured' ? 'field-by-field check' : claim.method === 'lexical' ? 'wording comparison only' : 'not checked'} · {claim.reasonCode}</p>{claim.limitations.length > 0 && <p className="mt-1">Limits: {claim.limitations.join(' ')}</p>}</details>

      <h3 className="mb-2 mt-4 text-[12px] font-semibold text-ink-2">{evidence.length ? 'Cited evidence' : 'No evidence is linked to this statement'}</h3>
      {!evidence.length && <p className="text-[12.5px] text-bad">Without a source this statement cannot be approved as fact. Edit the answer to cite a source, or reword it as needing confirmation.</p>}
      <ol className="space-y-2.5">
        {evidence.map((e) => {
          const l = link(e.ord);
          return (
            <li key={e.ord} data-ev={e.ord} className={`paper p-3.5 ${e.ord === target ? 'ring-2 ring-[#3fa6c4]/70' : ''}`}>
              <div className="flex items-start justify-between gap-2 text-[12px] text-paper-ink-2">
                <span className="font-semibold text-paper-ink">[{e.ord}] {e.documentName}</span>
                <AuthorityTag authority={e.authority} expired={e.expired} onPaper />
              </div>
              <p className="doc mt-1.5 text-[14px] leading-snug text-paper-ink"><mark className="bg-mark/60 text-paper-ink">{e.quote}</mark></p>
              <p className="mt-1.5 font-mono text-[10.5px] text-paper-ink-2">{fmtLoc(e.loc)}{e.scope ? ` · ${e.scope} only` : ''}{e.removed ? ' · source since replaced: quote kept for audit' : ''}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px]">
                {!e.removed && <button className="rounded-[7px] border border-paper-line px-2 py-0.5 text-paper-ink hover:bg-paper-2" onClick={() => onOpenSource(e.passageId, `[${e.ord}] ${e.documentName}`)}>Open in source</button>}
                <button className="rounded-[7px] border border-paper-line px-2 py-0.5 text-paper-ink hover:bg-paper-2 disabled:opacity-50" aria-pressed={l?.decision === 'confirmed'} disabled={!!busy}
                  onClick={() => void run('c' + e.ord, () => api.post(`/workspaces/${ws.id}/answers/${rev.id}/claims/${claim.index}/links`, { evidenceOrd: e.ord, decision: 'confirmed' }), 'Link confirmed and recorded.')}>This proves it</button>
                <button className="rounded-[7px] border border-paper-line px-2 py-0.5 text-paper-ink hover:bg-paper-2 disabled:opacity-50" aria-pressed={l?.decision === 'rejected'} disabled={!!busy}
                  onClick={() => void run('r' + e.ord, () => api.post(`/workspaces/${ws.id}/answers/${rev.id}/claims/${claim.index}/links`, { evidenceOrd: e.ord, decision: 'rejected' }), 'Link rejected and recorded.')}>Doesn’t prove it</button>
                {l && <span className={l.decision === 'confirmed' ? 'text-[#14603f]' : 'text-[#9b2f21]'}>{l.decision === 'confirmed' ? 'Confirmed' : 'Rejected'} by {l.reviewer}</span>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** For each check outcome: what it means and what the reviewer can do, in plain words (codes stay in Technical detail). */
const NEXT_STEP: Record<string, string> = {
  ok: 'Every part Attest could check matches the cited source.',
  near_verbatim: 'This repeats the cited source almost word for word.',
  lexical_only: 'Attest could compare only the wording here, not the meaning. Read the highlighted source to confirm it says this.',
  scope_mismatch: 'The source is about a different product, plan or region. Cite a source for the one asked about, or change the answer.',
  scope_unverified: 'The source does not say whether it applies to the product, plan or region asked about. Confirm that, or cite a source that states it.',
  value_mismatch: 'The figure or unit differs from the source. Use the source’s figure, or cite a source that states yours.',
  value_unverified: 'The source discusses this but gives no figure to compare. Cite a source with the figure, or remove it.',
  negated: 'The source says the opposite. Change the answer to match it.',
  conditional_omitted: 'The source makes this conditional (an add-on, a plan or on request). Include the condition in the answer.',
  certification_unsupported: 'No current, approved source shows this certification as achieved. Remove it, or import the certificate or report as a source.',
  no_matching_statement: 'The cited source does not make this statement. Cite another source, or remove the sentence.',
  no_evidence: 'Nothing is linked to this sentence. Search the knowledge vault and cite a passage, or remove it.',
  weak_source: 'Only an expired, superseded, unreviewed or past-answer source backs this. Find a current, approved source.',
  invalid_citation: 'The citation number does not match a linked source. Fix or remove the citation.',
  qualifier_dropped: 'The source limits this (for example “only”, “planned”, “on request”) and the answer drops that limit. Add it back.',
  category_missing: 'This mentions a topic the source does not. Remove it, or cite a source that covers it.',
  answers_other_scope: 'This sentence is about a different product, plan or region than the question asks about.',
  conflicting_sources: 'Two current, approved sources disagree. Resolve that in the Evidence tab before stating either value.',
  abstention: 'This sentence asks for confirmation. It is a note for your team, not an answer for the client.',
};

const FLAG_TEXT: Record<string, string> = { expired: 'past its review date', historical_answer: 'a past answer, not proof', unreviewed: 'unreviewed source', superseded: 'superseded', product_specific: 'applies to one product only', low_coverage: 'only partly on topic', qualified: 'contains a qualifier (e.g. “planned”, “only for”)', other_scope: 'about a different product, plan or region', scope_unstated: 'scope not stated', conditional: 'conditional (add-on, plan or on request)', no_matching_statement: 'on topic, but does not state the answer', negative: 'states the opposite' };
const APPLY_TEXT: Record<string, string> = { applies: 'applies to this scope', universal: 'applies to everyone', other_scope: 'different scope', unstated: 'scope not stated', narrower: 'narrower scope', not_assessed: '' };

function EvidencePane({ ws, question, wsId, assess, cur, editing, onOpen, onPin, pinned }: { ws: Workspace; question: Question | null; wsId: string; assess: { data: Assessment | null; loading: boolean; error: unknown }; cur: Revision | null; editing: boolean; onOpen: (pid: number | null, title: string) => void; onPin: (pid: number) => void; pinned: number[] }) {
  const [page, setPage] = useState(0);
  const a = assess.data;
  const cands = a?.candidates ?? [];
  const cited = cur?.evidence ?? [];
  return (
    <div className="pane flex-1 p-3">
      <ErrorNote error={assess.error} />
      {assess.loading && !a && <Spinner label="Weighing the evidence…" />}
      {a && (
        <>
          <div className="mb-2 flex items-center justify-between px-1"><h3 className="text-[12.5px] font-semibold text-ink-2">What the knowledge vault says</h3><SupportBadge state={a.state} short /></div>
          <ul className="mb-2 space-y-1 px-1 text-[12.5px] text-ink-2">{a.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
          {(a.scope.products.length > 0 || a.scope.tiers.length > 0 || a.scope.regions.length > 0) && <p className="mb-2 px-1 text-[12px] text-ink-3">Judged for: {a.scope.asked}</p>}
          {a.parts && a.parts.length > 1 && (
            <ul className="mb-2 grid gap-1 px-1" aria-label="Parts of this question">
              {a.parts.map((p) => (
                <li key={p.label} className="flex items-center gap-2 text-[12.5px]">
                  <span aria-hidden="true" className="inline-block h-2 w-2 shrink-0 rounded-full" style={p.status === 'supported' ? { background: 'var(--color-ok)' } : { border: `1.5px solid ${p.status === 'other_scope' ? 'var(--color-review)' : 'var(--color-ink-3)'}` }} />
                  <span className={p.status === 'supported' ? 'text-ink' : 'text-ink-2'}>{p.label}</span>
                  <span className="text-[11.5px] text-ink-3">{p.status === 'supported' ? 'evidenced' : p.status === 'other_scope' ? 'only for another scope' : 'not evidenced'}</span>
                </li>
              ))}
            </ul>
          )}
          {a.requests && a.requests.length > 0 && a.state !== 'supported' && (
            <div className="mb-2 rounded-[10px] border border-dashed border-line-2 px-3 py-2 text-[12.5px]">
              <p className="font-semibold text-ink">What to ask for</p>
              {a.requests.map((r, i) => <p key={i} className="mt-0.5 text-ink-2">{r}</p>)}
              <button className="mt-1 text-[12px] text-signal underline-offset-2 hover:underline" onClick={() => void navigator.clipboard?.writeText(a.requests!.join('\n'))}>Copy request</button>
              {question && <WaitingOn ws={ws} q={question} />}
            </div>
          )}
          {a.categories.length > 0 && <p className="mb-2 px-1 text-[12px] text-review">High-risk topic: {a.categories.map((c) => c.label).join(', ')}. Never state this without approved evidence.</p>}
          {a.conflicts.map((c, i) => (
            <div key={i} className={`mb-2 rounded-[12px] border p-3 text-[12.5px] ${c.severity === 'conflict' ? 'border-bad/45 bg-bad-bg' : 'border-review/45 bg-review-bg'}`}>
              <p className={`font-semibold ${c.severity === 'conflict' ? 'text-bad' : 'text-review'}`}>{c.severity === 'conflict' ? 'Sources conflict' : 'Possible inconsistency (weaker source)'}</p>
              {c.sides.map((s, k) => (
                <div key={k} className="mt-1.5">
                  <button className="paper block w-full p-2.5 text-left" onClick={() => onOpen(s.passageId, s.documentName)}>
                    <span className="text-[12px] font-semibold text-paper-ink">{s.documentName}</span> <span className="text-[12px] text-paper-ink-2">says <b>{s.value}</b>{s.scope && s.scope !== 'scope not stated' ? ` (${s.scope})` : ''}{s.effectiveDate ? ` · from ${s.effectiveDate}` : ''}</span>
                    <span className="doc mt-0.5 block text-[13px] text-paper-ink">“{s.sentence}”</span>
                  </button>
                  {c.severity === 'conflict' && <OutdatedSource wsId={wsId} documentId={a.candidates.find((x) => x.passageId === s.passageId)?.documentId ?? null} name={s.documentName} />}
                </div>
              ))}
              {c.severity === 'conflict' && <p className="mt-2 text-[12px] text-ink-2">Decide which source is current. If one is out of date, mark it here; Attest re-checks the evidence straight away. Otherwise ask its owner (see the request above).</p>}
            </div>
          ))}
          {a.scopeDifferences.map((d, i) => (
            <div key={i} className="mb-2 rounded-[12px] border border-line-2 p-3 text-[12.5px]">
              <p className="font-semibold text-ink">Differs by scope, not a conflict</p>
              <p className="mt-0.5 text-ink-2">{d.summary}</p>
              <ul className="mt-1 space-y-0.5 text-ink-2">{d.sides.map((s, k) => <li key={k}><button className="underline" onClick={() => onOpen(s.passageId, s.documentName)}>{s.scope}</button>: {s.value}</li>)}</ul>
            </div>
          ))}
          {cands.length === 0 && <Empty title="No passages found">Nothing in the vault matches. If the company has this information, import the document that states it.</Empty>}
          <ol className="space-y-2.5">
            {cands.slice(page * 5, page * 5 + 5).map((c) => {
              const flags = c.flags.filter((f) => f !== 'expired' && f !== 'unreviewed');
              const isCited = cited.some((e) => e.passageId === c.passageId);
              return (
                <li key={c.passageId} className="paper p-3.5">
                  <div className="flex items-start justify-between gap-2 text-[12px] text-paper-ink-2">
                    <span className="font-semibold text-paper-ink">{c.documentName}</span>
                    <span className="shrink-0">{c.strength === 'strong' ? 'Can support an answer' : c.strength === 'weak' ? 'Related, not proof alone' : 'Context only'}</span>
                  </div>
                  <p className="doc mt-1.5 line-clamp-6 text-[14px] leading-snug text-paper-ink">{c.text}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-paper-ink-2">
                    <AuthorityTag authority={c.authority} expired={c.expired} onPaper />
                    <span className="font-mono text-[10.5px]">{fmtLoc(c.loc)}</span>
                    {c.ageDays != null && <span>· {age(c.ageDays)}</span>}
                    {APPLY_TEXT[c.qualification?.applicability ?? 'not_assessed'] && <span>· {APPLY_TEXT[c.qualification.applicability]}</span>}
                  </div>
                  {flags.length > 0 && <p className="mt-1 text-[11.5px] text-[#7a5512]">{flags.map((f) => FLAG_TEXT[f] ?? f).join(' · ')}</p>}
                  <div className="mt-2 flex gap-1.5 text-[12px]">
                    <button className="rounded-[7px] border border-paper-line px-2 py-0.5 text-paper-ink hover:bg-paper-2" onClick={() => onOpen(c.passageId, c.documentName)}>Open in source</button>
                    {editing && <button className="rounded-[7px] border border-paper-line px-2 py-0.5 text-paper-ink hover:bg-paper-2 disabled:opacity-50" disabled={pinned.includes(c.passageId) || isCited} onClick={() => onPin(c.passageId)}>{pinned.includes(c.passageId) || isCited ? 'Attached' : 'Attach to answer'}</button>}
                  </div>
                  {c.authority === 'unreviewed' && <ReviewSource wsId={wsId} documentId={c.documentId} name={c.documentName} />}
                </li>
              );
            })}
          </ol>
          <div className="mt-2"><Pager page={page} pages={Math.ceil(cands.length / 5)} onPage={setPage} label="Evidence pages" /></div>
          <p className="mt-2 px-1 text-[11px] text-ink-3">Relevance is not sufficiency: a matching passage may still not answer the question.</p>
        </>
      )}
    </div>
  );
}

function LibraryPane({ ws, q }: { ws: Workspace; q: Question }) {
  const { data } = useResource<LibraryEntry[]>(`/workspaces/${ws.id}/questions/${q.id}/library-suggestions`);
  const { busy, run } = useAction();
  return (
    <div className="pane flex-1 p-3 text-[13px]">
      <p className="mb-2 px-1 text-[12.5px] text-ink-2">Previously approved answers to similar questions. Reusing one creates a new, unapproved revision that is checked against current evidence.</p>
      {data?.length === 0 && <Empty title="No similar approved answers">Approve answers and save them to the library to reuse them later.</Empty>}
      <ol className="space-y-2.5">
        {data?.map((l) => (
          <li key={l.id} className="paper p-3.5">
            <p className="text-[12px] text-paper-ink-2">Asked before: <span className="doc italic">“{l.questionText}”</span></p>
            <p className="doc mt-1.5 text-[14px] leading-snug text-paper-ink">{l.answerText}</p>
            <p className="mt-1.5 text-[11.5px] text-paper-ink-2">Approved by {l.approvedBy} on {new Date(l.approvedAt).toLocaleDateString()}{l.scope ? ` · ${l.scope}` : ''}</p>
            {l.status === 'needs_review' && <p className="mt-1 text-[12px] text-[#9b2f21]">Needs review: {l.staleReason}</p>}
            <button className="mt-2 rounded-[7px] border border-paper-line px-2 py-0.5 text-[12px] text-paper-ink hover:bg-paper-2" disabled={busy === l.id} onClick={() => void run(l.id, () => api.post(`/workspaces/${ws.id}/library/${l.id}/use`, { questionId: q.id }), 'Library answer added as a new draft revision.')}>Use as a new draft</button>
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
            <label className={`flex cursor-pointer gap-2 rounded-[10px] border p-2.5 ${pair.includes(h.id) ? 'border-signal bg-desk-3' : 'border-line'}`}>
              <input type="checkbox" checked={pair.includes(h.id)} onChange={() => pick(h.id)} aria-label={`Compare revision ${h.revno}`} />
              <span>
                <span className="font-semibold">Revision {h.revno}</span> <span className="text-ink-3">· {ORIGIN[h.origin]} · {fmtDateTime(h.createdAt)} · {SUPPORT[h.supportState].short}</span>
                <span className="doc mt-0.5 block text-[13px] text-ink-2">{h.textPreview}{h.textPreview.length >= 160 ? '…' : ''}</span>
              </span>
            </label>
          </li>
        ))}
      </ol>
      {a.data && b.data && (
        <section className="paper mt-3 p-3.5">
          <h4 className="text-[12.5px] font-semibold text-paper-ink">Revision {Math.min(a.data.revno, b.data.revno)} → {Math.max(a.data.revno, b.data.revno)}</h4>
          <p className="doc mt-1.5 text-[14px] leading-relaxed text-paper-ink">
            {(a.data.revno < b.data.revno ? diffWords(a.data.text, b.data.text) : diffWords(b.data.text, a.data.text)).map((p, i) =>
              p.k === 'same' ? <span key={i}>{p.t}</span> : p.k === 'add' ? <ins key={i} className="bg-[#d8f0e3] text-[#14482f] no-underline">{p.t}</ins> : <del key={i} className="bg-[#f8dcd7] text-[#7a2418]">{p.t}</del>)}
          </p>
          <p className="mt-2 text-[12px] text-paper-ink-2">Decisions: {[a.data, b.data].map((r) => `rev ${r.revno}: ${r.decisions.length ? r.decisions.map((d) => `${d.decision.replace('_', ' ')} by ${d.reviewer}${d.revokedAt ? ' (revoked)' : ''}`).join(', ') : 'none'}`).join(' · ')}</p>
        </section>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- dialogs */

function ApproveDialog({ open, onClose, ws, q, rev, blockers, reviewer }: { open: boolean; onClose: () => void; ws: Workspace; q: Question; rev: Revision | null; blockers: { code: string; message: string }[]; reviewer: string }) {
  const { busy, run } = useAction();
  const [ack, setAck] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => { if (open) { setAck([]); setNote(''); setErr(null); } }, [open]);
  if (!rev) return null;
  const codes = [...new Set(blockers.map((b) => b.code))];
  const claims = rev.verification.claims;
  // Each statement that is not backed (unsupported, invalid citation, or weak: needs judgement) is confirmed on its own.
  const unsupportedClaims = claims.filter((c) => c.label === 'unsupported' || c.label === 'invalid_citation' || c.label === 'weak');
  const partial = rev.supportState !== 'supported' || rev.evidenceCurrent === false;
  const notes = rev.possibleNotes ?? [];
  const unsupported = unsupportedClaims.length;
  // Each unsupported statement is confirmed on its own, in addition to the server-enforced blockers.
  const claimKeys = unsupportedClaims.map((c) => `claim:${c.index}`);
  const ready = codes.every((c) => ack.includes(c)) && claimKeys.every((k) => ack.includes(k)) && (!partial || ack.includes('not_fully_supported')) && (!notes.length || ack.includes('possible_note')) && !!reviewer && !rev.barrier;
  return (
    <Dialog open={open} onClose={onClose} title={`Approve revision ${rev.revno}`}
      footer={<><button className="btn btn-primary" disabled={!ready || busy === 'approve'} aria-busy={busy === 'approve'} onClick={() => void run('approve', async () => {
        const confirmed = unsupportedClaims.filter((c) => ack.includes(`claim:${c.index}`)).map((c) => `Confirmed ${c.label === 'weak' ? 'on a weak source' : 'without a source'}: "${c.sentence.slice(0, 160)}"`);
        try { await api.post(`/workspaces/${ws.id}/questions/${q.id}/decision`, { revisionId: rev.id, textHash: rev.textHash, decision: 'approved', note: [note, ...confirmed].filter(Boolean).join('\n').slice(0, 2000), acknowledge: ack.filter((a) => !a.startsWith('claim:')) }); onClose(); }
        catch (e) { setErr(e); if (!(e instanceof ApiError)) throw e; }
      }, `Approved ${q.ref ?? 'this answer'} (revision ${rev.revno}) as ${reviewer}.`)}>Approve revision {rev.revno}</button><button className="btn btn-quiet" onClick={onClose}>Cancel</button></>}>
      <blockquote className="paper doc px-4 py-3 text-[14.5px] leading-relaxed text-paper-ink">{q.type === 'yes_no' && rev.yesNo && !rev.text.toLowerCase().startsWith(YESNO[rev.yesNo].toLowerCase()) ? <b>{YESNO[rev.yesNo]}. </b> : null}{rev.text}</blockquote>
      <p className="mt-2 font-mono text-[11px] text-ink-3">Text fingerprint {rev.textHash.slice(0, 16)}…</p>
      <div className="mt-3 grid gap-3 text-[13px] sm:grid-cols-2">
        <div className="rounded-[12px] border border-ok/35 p-3">
          <p className="font-semibold text-ok">Approval records</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-ink-2">
            <li>that {reviewer || 'the reviewer'} checked this exact wording</li>
            <li>the evidence it cites, as quoted now</li>
            <li>which checks you accepted, and your note</li>
          </ul>
        </div>
        <div className="rounded-[12px] border border-line-2 p-3">
          <p className="font-semibold text-ink">It does not establish</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-ink-2">
            <li>that the sources themselves are true</li>
            <li>external certification or a digital signature</li>
            <li>approval of any later edit: that needs its own</li>
          </ul>
        </div>
      </div>
      <p className="mt-3 text-[13px] text-ink-2">{claims.length ? statementSummary(claims) : 'No checkable statements.'} If a cited source changes, this approval is revoked automatically.</p>
      {!reviewer && <p className="mt-2 text-[13px] text-bad">Set a reviewer name for this workspace in Settings first. It is recorded on the approval.</p>}
      {unsupportedClaims.length > 0 && (
        <fieldset className="mt-3 rounded-[12px] border border-bad/45 p-3 text-[13px]">
          <legend className="px-1 font-semibold text-bad">Statements not backed by current evidence</legend>
          {unsupportedClaims.map((c) => (
            <label key={c.index} className="mt-1.5 flex gap-2">
              <input type="checkbox" checked={ack.includes(`claim:${c.index}`)} onChange={(e) => setAck(e.target.checked ? [...ack, `claim:${c.index}`] : ack.filter((x) => x !== `claim:${c.index}`))} />
              <span><span className="doc text-ink">“{c.sentence}”</span> <b>{c.label === 'weak' ? 'I have judged the weak source and confirm this is true.' : 'I confirm this is true from my own knowledge, without a cited source.'}</b></span>
            </label>
          ))}
        </fieldset>
      )}
      {codes.length > 0 && (
        <fieldset className="mt-3 rounded-[12px] border border-bad/45 p-3 text-[13px]">
          <legend className="px-1 font-semibold text-bad">Unresolved checks: confirm each one</legend>
          {codes.map((c) => (
            <label key={c} className="mt-1.5 flex gap-2">
              <input type="checkbox" checked={ack.includes(c)} onChange={(e) => setAck(e.target.checked ? [...ack, c] : ack.filter((x) => x !== c))} />
              <span>{blockers.filter((b) => b.code === c).map((b) => b.message).join(' ')} <b>I have checked this and accept it.</b></span>
            </label>
          ))}
        </fieldset>
      )}
      {partial && (
        <label className="mt-3 flex gap-2 rounded-[12px] border border-review/45 p-3 text-[13px]">
          <input type="checkbox" checked={ack.includes('not_fully_supported')} onChange={(e) => setAck(e.target.checked ? [...ack, 'not_fully_supported'] : ack.filter((x) => x !== 'not_fully_supported'))} />
          <span>Attest could not back every part of this answer with current, approved evidence. <b>I approve it anyway, on my own judgement.</b></span>
        </label>
      )}
      {notes.length > 0 && (
        <label className="mt-3 flex gap-2 rounded-[12px] border border-review/45 p-3 text-[13px]">
          <input type="checkbox" checked={ack.includes('possible_note')} onChange={(e) => setAck(e.target.checked ? [...ack, 'possible_note'] : ack.filter((x) => x !== 'possible_note'))} />
          <span>This looks like it may contain a placeholder or a note for your team: {notes.map((n, i) => <span key={i} className="doc text-ink">“{n}”{i < notes.length - 1 ? ', ' : ''}</span>)}. <b>I have checked it and it is meant for the client.</b></span>
        </label>
      )}
      {rev.evidenceCurrent === false && <p className="mt-3 text-[13px] text-review">A source this answer cites has since been removed, superseded, unreviewed or passed its review date.</p>}
      {rev.barrier && <p className="mt-3 text-[13px] text-bad" role="alert">{BARRIER_HELP[rev.barrier]}</p>}
      <label className="label mt-3 block">Note (optional)<textarea className="field mt-1" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <ErrorNote error={err} />
    </Dialog>
  );
}

function RequestDialog({ open, onClose, ws, q, rev }: { open: boolean; onClose: () => void; ws: Workspace; q: Question; rev: Revision | null }) {
  const { busy, run } = useAction();
  const [note, setNote] = useState('');
  if (!rev) return null;
  return (
    <Dialog open={open} onClose={onClose} title={`Request changes to revision ${rev.revno}`}
      footer={<button className="btn btn-primary" disabled={busy === 'req'} onClick={() => void run('req', async () => { await api.post(`/workspaces/${ws.id}/questions/${q.id}/decision`, { revisionId: rev.id, textHash: rev.textHash, decision: 'revision_requested', note }); onClose(); }, 'Changes requested.')}>Request changes</button>}>
      <label className="label">What needs to change?<textarea className="field mt-1" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></label>
    </Dialog>
  );
}

function ScopeDialog({ open, onClose, ws, project, q }: { open: boolean; onClose: () => void; ws: Workspace; project: Project; q: Question }) {
  const { busy, run } = useAction();
  const [s, setS] = useState({ product: q.scope.product ?? '', tier: q.scope.tier ?? '', region: q.scope.region ?? '' });
  useEffect(() => { if (open) setS({ product: q.scope.product ?? '', tier: q.scope.tier ?? '', region: q.scope.region ?? '' }); }, [open, q]);
  const field = (k: 'product' | 'tier' | 'region', label: string, inherited: string | null, options: string[]) => (
    <label className="label">{label}
      <input className="field mt-1" value={s[k]} onChange={(e) => setS({ ...s, [k]: e.target.value })} list={`scope-${k}`} placeholder={inherited ? `Inherited: ${inherited}` : 'Whole company'} autoComplete="off" />
      <datalist id={`scope-${k}`}>{options.map((o) => <option key={o} value={o} />)}</datalist>
    </label>
  );
  return (
    <Dialog open={open} onClose={onClose} title="Scope of this question"
      footer={<button className="btn btn-primary" disabled={busy === 'scope'} onClick={() => void run('scope', async () => { await api.patch(`/workspaces/${ws.id}/questions/${q.id}`, { scope: { product: s.product || null, tier: s.tier || null, region: s.region || null } }); onClose(); }, 'Scope saved. Evidence was re-weighed for it.')}>Save scope</button>}>
      <p className="mb-3 text-[13px] text-ink-2">Evidence is judged for the product, tier and region the client asks about. Leave a field empty to inherit the questionnaire’s scope. Changing scope withdraws any approval of this question.</p>
      <div className="grid gap-3">
        {field('product', 'Product', project.productScope, ws.products)}
        {field('tier', 'Tier or plan', project.tierScope, ws.tiers)}
        {field('region', 'Region', project.regionScope, ws.regions ?? [])}
      </div>
    </Dialog>
  );
}

/** AI drafting: local (Ollama) runs directly; OpenRouter always shows exactly what would leave the computer first. */
function AiDraftDialog({ open, onClose, ws, q, onDone }: { open: boolean; onClose: () => void; ws: Workspace; q: Question; onDone: () => void }) {
  const { data: ai } = useResource<AiStatus>(open ? '/ai/status' : null);
  const { data: model } = useResource<ModelStatus>(open && ai?.provider === 'ollama' ? '/model/status' : null);
  const { busy, run } = useAction();
  const [preview, setPreview] = useState<OutboundPreview | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [reviewed, setReviewed] = useState(false);
  const [ackSensitive, setAckSensitive] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  useEffect(() => { if (!open) { setPreview(null); setErr(null); setReviewed(false); setAckSensitive(false); setShowRaw(false); } }, [open]);
  useEffect(() => {
    if (!open || ai?.provider !== 'openrouter' || !ai.ready.ok || preview) return;
    api.post<OutboundPreview>(`/workspaces/${ws.id}/questions/${q.id}/draft/preview`).then(setPreview, setErr);
  }, [open, ai, preview, ws.id, q.id]);
  const send = (extra: Record<string, unknown>) => run('ai', async () => {
    try { await api.post(`/workspaces/${ws.id}/questions/${q.id}/draft`, { mode: 'model', ...extra }); onDone(); onClose(); }
    catch (e) { setErr(e); if (!(e instanceof ApiError)) throw e; }
  }, 'AI draft saved. Check every statement against its evidence before approving.');

  let body: ReactNode = <Spinner label="Checking AI settings…" />;
  let footer: ReactNode = null;
  if (ai?.provider === 'none') {
    body = <p className="text-[13.5px] text-ink-2">No AI provider is selected, so nothing is sent anywhere. Draft from evidence (no AI) or write the answer yourself. To enable AI drafting, choose a local model or OpenRouter in Settings.</p>;
    footer = <button className="btn" onClick={() => { onClose(); go({ area: 'settings' }); }}>Open Settings</button>;
  } else if (ai?.provider === 'ollama') {
    const ok = !!model?.reachable && model.chatModelAvailable;
    body = (
      <div className="text-[13.5px] text-ink-2">
        <p><b className="text-ink">Local model{model?.chatModel ? ` “${model.chatModel}”` : ''}.</b> The question and matching evidence are processed on this computer. Nothing leaves it.</p>
        {model && !ok && <p className="mt-2 text-bad">{!model.reachable ? 'Ollama is not running on this computer.' : !model.chatModel ? 'No local model is selected in Settings.' : `The model “${model.chatModel}” is not installed.`} Attest never downloads models itself.</p>}
      </div>
    );
    footer = <button className="btn btn-primary" disabled={!ok || busy === 'ai'} aria-busy={busy === 'ai'} onClick={() => void send({})}>{busy === 'ai' ? 'Drafting locally…' : 'Draft with local model'}</button>;
  } else if (ai?.provider === 'openrouter') {
    if (!ai.ready.ok) {
      body = <p className="text-[13.5px] text-bad">{ai.ready.reason}</p>;
      footer = <button className="btn" onClick={() => { onClose(); go({ area: 'settings' }); }}>Open Settings</button>;
    } else if (!preview) {
      body = err ? <ErrorNote error={err} /> : <Spinner label="Preparing the outbound preview…" />;
    } else {
      const blocked = preview.blockers.length > 0;
      body = (
        <div className="flex flex-col gap-3 text-[13px]">
          <div className="rounded-[12px] border border-review/45 bg-review-bg p-3 text-review">
            <b>This sends text to OpenRouter ({preview.model}).</b> Below is exactly what would leave this computer. Nothing is sent until you choose Send.
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-ink-2">
            <dt className="text-ink-3">Size</dt><dd className="tnum">{preview.chars.toLocaleString()} characters (about {preview.approxTokens.toLocaleString()} tokens)</dd>
            <dt className="text-ink-3">Cost</dt><dd>{preview.pricing === 'free' ? 'Free model' : preview.estimate.usd != null ? `Up to about $${preview.estimate.usd.toFixed(4)} (${preview.estimate.basis})` : `Unknown: ${preview.estimate.basis}`}</dd>
            <dt className="text-ink-3">Passages</dt><dd className="tnum">{preview.passages.length}{preview.passages.some((p) => p.redacted) ? ', some redacted' : ''}</dd>
          </dl>
          {preview.findings.length > 0 && (
            <div className="rounded-[12px] border border-bad/45 bg-bad-bg p-3">
              <p className="font-semibold text-bad">{preview.findings.every((f) => f.severity === 'instruction') ? `Text addressed to an AI system found (${preview.findings.length})` : `Possible sensitive data or AI-directed instructions found (${preview.findings.length})`}</p>
              {preview.findings.some((f) => f.severity === 'instruction') && <p className="mt-0.5 text-ink-2">A source contains instructions aimed at an AI. Attest tells the model to treat evidence as data, but check the answer for anything the instruction asked for.</p>}
              <ul className="mt-1 space-y-0.5 text-ink-2">{preview.findings.slice(0, 8).map((f, i) => <li key={i}>{f.type.replace(/_/g, ' ')} in {f.where}: <span className="font-mono text-[11.5px]">{f.preview}</span></li>)}</ul>
            </div>
          )}
          {blocked && <ul className="space-y-1 text-bad">{preview.blockers.map((b, i) => <li key={i}>{b}</li>)}</ul>}
          <ol className="space-y-2">
            {preview.passages.map((p, i) => (
              <li key={i} className="paper p-3"><p className="text-[11.5px] font-semibold text-paper-ink-2">{p.label} · {p.meta}{p.redacted ? ' · redacted' : ''}</p><p className="doc mt-1 whitespace-pre-wrap text-[13px] leading-snug text-paper-ink">{p.text}</p></li>
            ))}
          </ol>
          <button className="self-start text-[12px] text-ink-3 underline" onClick={() => setShowRaw(!showRaw)} aria-expanded={showRaw}>{showRaw ? 'Hide' : 'Show'} the full request messages</button>
          {showRaw && <pre className="max-h-[240px] overflow-auto whitespace-pre-wrap rounded-[10px] bg-desk p-3 font-mono text-[11px] text-ink-2">{preview.messages.map((m) => `## ${m.role}\n${m.content}`).join('\n\n')}</pre>}
          <p className="text-[12px] text-ink-3">{preview.note}</p>
          <label className="flex gap-2"><input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} /> I have reviewed what will be sent.</label>
          {preview.sensitive && <label className="flex gap-2 text-bad"><input type="checkbox" checked={ackSensitive} onChange={(e) => setAckSensitive(e.target.checked)} /> Send even though possible sensitive data was found.</label>}
          <ErrorNote error={err} />
        </div>
      );
      footer = <><button className="btn btn-primary" disabled={blocked || !reviewed || (preview.sensitive && !ackSensitive) || busy === 'ai'} aria-busy={busy === 'ai'} onClick={() => void send({ previewHash: preview.hash, acknowledgeSensitive: ackSensitive })}>{busy === 'ai' ? 'Waiting for OpenRouter…' : 'Send and draft'}</button><button className="btn btn-quiet" onClick={onClose}>Cancel</button></>;
    }
  }
  return <Dialog open={open} onClose={onClose} title="Draft with AI" wide={ai?.provider === 'openrouter'} footer={footer}>{body}</Dialog>;
}

function SaveToLibrary({ ws, q }: { ws: Workspace; q: Question }) {
  const { busy, run } = useAction();
  return <button className="btn btn-sm" disabled={busy === 'lib'} onClick={() => void run('lib', () => api.post(`/workspaces/${ws.id}/questions/${q.id}/library`, {}), 'Saved to the answer library.')}>Save to answer library</button>;
}
