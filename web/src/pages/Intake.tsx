import { useEffect, useMemo, useRef, useState } from 'react';
import { openImport } from '../lib/workflow.ts';
import { api } from '../lib/api.ts';
import { go, useResource } from '../lib/hooks.ts';
import { useMedia } from '../lib/media.ts';
import { QTYPE, fmtDate, fmtLoc } from '../lib/format.ts';
import type { Job, Project, QType, Question, Workspace } from '../lib/types.ts';
import { Dialog, Empty, ErrorNote, Pager, Sheet, Spinner, useAction } from '../components/ui.tsx';

const PER = 18;
type Check = 'all' | 'inferred' | 'multi' | 'type' | 'edited';
const CHECKS: { id: Check; label: string; test: (q: Question) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'inferred', label: 'Inferred', test: (q) => q.extraction.confidence === 'inferred' },
  { id: 'multi', label: 'May be two questions', test: (q) => !!q.extraction.reasons?.some((r) => /more than one question/.test(r)) },
  { id: 'type', label: 'Type unclear', test: (q) => q.extraction.typeConfidence === 'ambiguous' },
  { id: 'edited', label: 'Corrected', test: (q) => q.origin !== 'extracted' || (!!q.originalText && q.originalText !== q.text) },
];
const TYPE_TONE: Record<QType, string> = { yes_no: '#7fa3b0', short_text: '#b3c2c7', long_text: '#5d7882', multiple_choice: '#a397c9', numeric: '#b6a790', date: '#8db0a6', attachment: '#b9959a' };

export function Intake({ ws, projects, projectId }: { ws: Workspace; projects: Project[] | null; projectId: string | null }) {
  const project = projects?.find((p) => p.id === projectId) ?? null;
  return (
    <div className="stack-on-narrow grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-3 p-3 lg:grid-cols-[260px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
      <ProjectList ws={ws} projects={projects} selected={project?.id ?? null} />
      {project ? <ProjectQuestions key={project.id} ws={ws} project={project} /> : (
        <section className="desk-panel"><Empty title={projects?.length ? 'Choose a questionnaire' : 'Import the client’s questionnaire'} action={<button className="btn btn-primary" onClick={() => openImport([], 'questionnaire')}>Import questionnaire</button>}>XLSX, DOCX, PDF or CSV. Attest creates the questionnaire from the file, finds the questions and keeps each one’s location; the file itself is never modified. You can also drop it anywhere.</Empty></section>
      )}
    </div>
  );
}

function ProjectList({ ws, projects, selected }: { ws: Workspace; projects: Project[] | null; selected: string | null }) {
  const { busy, run } = useAction();
  const [creating, setCreating] = useState(false);
  const [f, setF] = useState({ name: '', client: '', productScope: '', tierScope: '', regionScope: '', dueDate: '' });
  return (
    <aside className="desk-panel flex max-h-[42dvh] min-h-0 flex-col overflow-y-auto lg:max-h-none" aria-label="Questionnaires">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h1 className="text-[14.5px] font-semibold">Questionnaires</h1>
        <button className="btn btn-sm" onClick={() => setCreating(!creating)} aria-expanded={creating}>{creating ? 'Cancel' : 'New'}</button>
      </div>
      {creating && (
        <form className="flex flex-col gap-2 border-b border-line p-4" onSubmit={(e) => {
          e.preventDefault();
          void run('create', async () => {
            const p = await api.post<Project>(`/workspaces/${ws.id}/projects`, { name: f.name, client: f.client, productScope: f.productScope || null, tierScope: f.tierScope || null, regionScope: f.regionScope || null, dueDate: f.dueDate || null });
            setF({ name: '', client: '', productScope: '', tierScope: '', regionScope: '', dueDate: '' });
            setCreating(false);
            go({ area: 'intake', ws: ws.id, project: p.id });
          });
        }}>
          <label className="label">Name<input className="field mt-1" required autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="label">Client<input className="field mt-1" value={f.client} onChange={(e) => setF({ ...f, client: e.target.value })} placeholder="Optional" /></label>
          <label className="label">Product in scope
            <select className="field mt-1" value={f.productScope} onChange={(e) => setF({ ...f, productScope: e.target.value })}><option value="">All products</option>{ws.products.map((p) => <option key={p}>{p}</option>)}</select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="label">Tier<input className="field mt-1" list="tier-opts" value={f.tierScope} onChange={(e) => setF({ ...f, tierScope: e.target.value })} placeholder="Any" /></label>
            <label className="label">Region<input className="field mt-1" list="region-opts" value={f.regionScope} onChange={(e) => setF({ ...f, regionScope: e.target.value })} placeholder="Any" /></label>
            <datalist id="tier-opts">{ws.tiers.map((t) => <option key={t} value={t} />)}</datalist>
            <datalist id="region-opts">{(ws.regions ?? []).map((t) => <option key={t} value={t} />)}</datalist>
          </div>
          <label className="label">Due date<input type="date" className="field mt-1" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></label>
          <button className="btn btn-primary self-start" disabled={!f.name.trim() || busy === 'create'}>Create questionnaire</button>
        </form>
      )}
      <ul className="pane flex-1" aria-label="Questionnaire list">
        {projects?.length === 0 && <li className="p-4 text-[13px] text-ink-3">None yet. Create one to import a client’s file.</li>}
        {projects?.map((p) => {
          const total = p.counts.total || 0;
          const done = p.counts.approved ?? 0;
          return (
            <li key={p.id}>
              <button onClick={() => go({ area: 'intake', ws: ws.id, project: p.id })} aria-current={selected === p.id ? 'true' : undefined}
                className={`w-full border-b border-line px-4 py-2.5 text-left transition-colors ${selected === p.id ? 'bg-desk-3 shadow-[inset_3px_0_var(--color-signal)]' : 'hover:bg-desk-3'}`}>
                <span className="doc block text-[15px] leading-snug text-ink">{p.name}</span>
                <span className="text-[11.5px] text-ink-3">{p.client || 'No client'} · {total} questions{p.dueDate ? ` · due ${fmtDate(p.dueDate)}` : ''}</span>
                {total > 0 && <span className="mt-1.5 block h-[4px] overflow-hidden rounded-full bg-desk-4"><span className="block h-full bg-signal" style={{ width: `${(100 * done) / total}%` }} /></span>}
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

/** A map of the questionnaire: one block per section, each question coloured by answer type; flagged ones are marked. */
function IntakeMap({ list, onPick, current }: { list: Question[]; onPick: (q: Question) => void; current: string | null }) {
  const sections = useMemo(() => {
    const m = new Map<string, Question[]>();
    for (const q of list) m.set(q.section ?? 'No section', [...(m.get(q.section ?? 'No section') ?? []), q]);
    return [...m.entries()];
  }, [list]);
  const types = useMemo(() => { const c = new Map<QType, number>(); for (const q of list) c.set(q.type, (c.get(q.type) ?? 0) + 1); return [...c.entries()]; }, [list]);
  if (!list.length) return null;
  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-3" role="list" aria-label="Questionnaire map by section">
        {sections.map(([name, qs]) => (
          <div key={name} role="listitem" className="min-w-0">
            <p className="max-w-[220px] truncate text-[11px] text-ink-3" title={name}>{name} <span className="tnum">({qs.length})</span></p>
            <div className="mt-1 flex flex-wrap gap-[3px]">
              {qs.map((q) => {
                const flagged = q.extraction.confidence === 'inferred' || q.extraction.typeConfidence === 'ambiguous';
                return <button key={q.id} tabIndex={-1} onClick={() => onPick(q)} title={`${q.ref ?? ''} ${QTYPE[q.type]}${flagged ? ' · check' : ''}`} aria-label={`${q.ref ?? 'Question'}, ${QTYPE[q.type]}${flagged ? ', needs a check' : ''}`}
                  className={`relative h-[16px] w-[11px] rounded-[2px] ${current === q.id ? 'outline outline-2 outline-offset-1 outline-ink' : ''}`} style={{ background: TYPE_TONE[q.type] }}>
                  {flagged && <span className="absolute -right-[2px] -top-[2px] h-[6px] w-[6px] rounded-full border border-desk-2 bg-bad" />}
                </button>;
              })}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-ink-3">
        {types.map(([t, n]) => <span key={t} className="inline-flex items-center gap-1.5"><span className="h-[9px] w-[9px] rounded-[2px]" style={{ background: TYPE_TONE[t] }} />{QTYPE[t]} <span className="tnum">{n}</span></span>)}
        <span className="inline-flex items-center gap-1.5"><span className="h-[6px] w-[6px] rounded-full bg-bad" />needs a check</span>
      </p>
    </div>
  );
}

function ProjectQuestions({ ws, project }: { ws: Workspace; project: Project }) {
  const parsing = project.questionnaire?.parseStatus === 'pending' || project.questionnaire?.parseStatus === 'parsing';
  const { data: questions, error } = useResource<Question[]>(`/workspaces/${ws.id}/projects/${project.id}/questions?v=${project.questionnaire?.revisionId ?? ''}-${project.questionnaire?.parseStatus ?? ''}`, { poll: parsing ? 1200 : 0 });
  const { data: jobs } = useResource<Job[]>(parsing ? `/workspaces/${ws.id}/jobs` : null, { poll: parsing ? 800 : 0 });
  const job = jobs?.find((j) => j.payload.revisionId === project.questionnaire?.revisionId && (j.status === 'running' || j.status === 'queued'));
  const wide = useMedia('(min-width: 1280px) and (min-height: 600px)');
  const tall = useMedia('(min-height: 860px)');
  const phone = useMedia('(max-width: 639px)');
  const [section, setSection] = useState('');
  const { busy, run } = useAction();
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  const [check, setCheck] = useState<Check>('all');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [addOpen, setAddOpen] = useState<{ text: string } | null>(null);
  const [asideOpen, setAsideOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const all = questions ?? [];
  const sections = useMemo(() => [...new Set(all.map((q) => q.section).filter((x): x is string => !!x))], [all]);
  const list = useMemo(() => all.filter(CHECKS.find((c) => c.id === check)!.test).filter((q) => !section || q.section === section), [all, check, section]);
  const current = all.find((q) => q.id === sel) ?? null;
  const ex = project.extraction;
  const pick = (q: Question) => { setSel(q.id); const i = list.findIndex((x) => x.id === q.id); if (i >= 0) setPage(Math.floor(i / PER)); };

  const upload = (f: File) => run('upload', () => api.upload(`/workspaces/${ws.id}/projects/${project.id}/questionnaire`, f), 'Questionnaire imported. Extracting questions…');
  const move = (q: Question, dir: -1 | 1) => {
    const i = all.findIndex((x) => x.id === q.id);
    const after = dir === -1 ? (i >= 2 ? all[i - 2]!.id : null) : all[i + 1]?.id;
    if (dir === 1 && !after) return;
    void run('move', () => api.post(`/workspaces/${ws.id}/questions/${q.id}/move`, { afterQuestionId: after }));
  };
  const inspector = current ? <QuestionInspector key={current.id} ws={ws} project={project} q={current} onClose={() => setSel(null)} inSheet={!wide} /> : <SkippedList ws={ws} project={project} onAdd={(text) => setAddOpen({ text })} />;

  return (
    <div className={`stack-on-narrow grid min-h-0 grid-rows-[minmax(0,1fr)] gap-3 ${wide ? 'grid-cols-[minmax(0,1fr)_360px]' : 'grid-cols-[minmax(0,1fr)]'}`}>
      <section className="desk-panel flex min-h-0 flex-col" aria-label="Extracted questions">
        <header className="border-b border-line px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="doc text-[22px] leading-tight text-ink">{project.name}</h2>
              <p className="mt-0.5 text-[12.5px] text-ink-3">{project.client || 'No client'} · {[project.productScope, project.tierScope, project.regionScope].filter(Boolean).join(', ') || 'Whole company'}{project.questionnaire ? ` · ${project.questionnaire.originalName} (revision ${project.questionnaire.revno})` : ''}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {ws.isSample && !project.questionnaire && <button className="btn btn-sm" disabled={busy === 'sample'} onClick={() => void run('sample', () => api.post(`/workspaces/${ws.id}/projects/${project.id}/questionnaire/sample`), 'Sample questionnaire imported.')}>Use the sample questionnaire</button>}
              <button className={`btn btn-sm ${project.questionnaire ? '' : 'btn-primary'}`} onClick={() => fileRef.current?.click()} disabled={busy === 'upload'}>{project.questionnaire ? 'Replace file…' : 'Import questionnaire'}</button>
              {all.length > 0 && <button className="btn btn-primary btn-sm" onClick={() => go({ area: 'studio', ws: ws.id, project: project.id, question: all[0]!.id })}>Start answering</button>}
              <input ref={fileRef} type="file" className="hidden" accept=".xlsx,.docx,.pdf,.csv,.txt,.md" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
            </div>
          </div>
          {parsing && (
            <div className="mt-3" role="status" aria-live="polite">
              <div className="flex items-center justify-between text-[12.5px] text-ink-2"><span>{job?.message || 'Reading the questionnaire…'}</span><span className="tnum">{job ? `${Math.round(job.progress * 100)}%` : ''}</span></div>
              <div className="mt-1 h-[4px] overflow-hidden rounded-full bg-desk-4"><div className="h-full bg-signal transition-[width] duration-300" style={{ width: `${Math.max(4, (job?.progress ?? 0.05) * 100)}%` }} /></div>
            </div>
          )}
          {project.questionnaire?.parseStatus === 'failed' && <p className="mt-2 text-[13px] text-bad" role="alert">The questionnaire could not be read. Check the file and import it again.</p>}
          {ex.questions !== undefined && !parsing && (
            <p className="mt-2 text-[12.5px] text-ink-2">
              <b className="tnum text-ink">{all.length}</b> questions · {ex.explicit ?? 0} found from clear structure · <b className={ex.inferred ? 'text-review' : ''}>{ex.inferred ?? 0} inferred</b>{(ex.skipped?.length ?? 0) > 0 ? ` · ${ex.skipped!.length} lines set aside as not questions` : ''}
            </p>
          )}
          {ex.warnings && ex.warnings.length > 0 && (
            <details className="mt-1 text-[12px] text-review">
              <summary className="cursor-pointer">{ex.warnings.length} import note{ex.warnings.length > 1 ? 's' : ''} about parts of the file that were not read as questions</summary>
              <ul className="mt-1 list-disc pl-5">{ex.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </details>
          )}
          {all.length > 0 && (tall ? <IntakeMap list={all} onPick={pick} current={sel} /> : (
            <details className="mt-1.5 text-[12px] text-ink-3"><summary className="cursor-pointer">Map of sections and answer types</summary><IntakeMap list={all} onPick={pick} current={sel} /></details>
          ))}
        </header>
        {phone && all.length > 0 && (
          <div className="grid grid-cols-2 gap-2 border-b border-line px-3 py-2.5">
            <label className="text-[11.5px] text-ink-3">Show
              <select className="field mt-0.5 py-1.5 text-[13px]" value={check} onChange={(e) => { setCheck(e.target.value as Check); setPage(0); }}>
                {CHECKS.map((c) => <option key={c.id} value={c.id}>{c.label} ({all.filter(c.test).length})</option>)}
              </select>
            </label>
            <label className="text-[11.5px] text-ink-3">Section
              <select className="field mt-0.5 py-1.5 text-[13px]" value={section} onChange={(e) => { setSection(e.target.value); setPage(0); }}>
                <option value="">All sections</option>
                {sections.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </label>
            <div className="col-span-2 flex flex-wrap gap-2">
              {checked.size >= 2 && <button className="btn btn-sm" onClick={() => void run('merge', async () => { await api.post(`/workspaces/${ws.id}/projects/${project.id}/questions/merge`, { questionIds: [...checked] }); setChecked(new Set()); }, 'Questions merged.')}>Merge {checked.size} selected</button>}
              {project.questionnaire && <button className="btn btn-quiet btn-sm" onClick={() => setAsideOpen(true)}>Left out ({ex.skipped?.length ?? 0})</button>}
              {project.questionnaire && <button className="btn btn-quiet btn-sm" onClick={() => setAddOpen({ text: '' })}>Add a missed question</button>}
            </div>
          </div>
        )}
        <div className={`flex-wrap items-center gap-1.5 border-b border-line px-4 py-2 ${phone && all.length > 0 ? 'hidden' : 'flex'}`}>
          <span className="mr-1 text-[12px] text-ink-3">Check:</span>
          {CHECKS.map((c) => { const n = all.filter(c.test).length; return <button key={c.id} aria-pressed={check === c.id} onClick={() => { setCheck(c.id); setPage(0); }} className={`tag border ${check === c.id ? 'border-signal bg-desk-4 text-ink' : 'border-line-2 text-ink-3'}`}>{c.label} <span className="tnum">{n}</span></button>; })}
          <span className="flex-1" />
          {checked.size >= 2 && <button className="btn btn-sm" onClick={() => void run('merge', async () => { await api.post(`/workspaces/${ws.id}/projects/${project.id}/questions/merge`, { questionIds: [...checked] }); setChecked(new Set()); }, 'Questions merged.')}>Merge {checked.size} selected</button>}
          {project.questionnaire && !wide && <button className="btn btn-quiet btn-sm" onClick={() => setAsideOpen(true)}>Left out ({ex.skipped?.length ?? 0})</button>}
          {project.questionnaire && <button className="btn btn-quiet btn-sm" onClick={() => setAddOpen({ text: '' })}>Add a missed question</button>}
        </div>
        <ErrorNote error={error} />
        {!project.questionnaire && all.length === 0 && <Empty title="Import the client’s questionnaire" action={<button className="btn btn-primary" onClick={() => fileRef.current?.click()}>Choose the file</button>}>XLSX, DOCX, PDF, CSV or text. Attest finds the questions and keeps each one’s location (sheet and cell, table row or page). The imported file is never modified.</Empty>}
        {phone ? (
          <ol className="flex-1 space-y-2 p-3" aria-label="Questions">
            {list.slice(page * PER, page * PER + PER).map((q) => {
              const flags = CHECKS.slice(1, 4).filter((c) => c.test(q));
              return (
                <li key={q.id} className={`rounded-[12px] border p-3 ${sel === q.id ? 'border-signal bg-desk-3' : 'border-line'}`}>
                  <div className="flex items-center gap-2 text-[11.5px]">
                    <input type="checkbox" className="h-5 w-5" aria-label={`Select ${q.ref ?? q.text}`} checked={checked.has(q.id)} onChange={(e) => { const n = new Set(checked); if (e.target.checked) n.add(q.id); else n.delete(q.id); setChecked(n); }} />
                    <span className="loc text-ink-2">{q.ref ?? '—'}</span>
                    <span className="inline-flex items-center gap-1 text-ink-3"><span className="h-[8px] w-[8px] rounded-[2px]" style={{ background: TYPE_TONE[q.type] }} />{QTYPE[q.type]}</span>
                  </div>
                  <p className="doc mt-1.5 text-[15px] leading-snug text-ink">{q.text}</p>
                  {(flags.length > 0 || q.section || q.conditionalOn) && (
                    <p className="mt-1 flex flex-wrap gap-x-2 text-[11.5px] text-ink-3">
                      {q.section && <span>{q.section}</span>}
                      {flags.map((f) => <span key={f.id} className="text-review">{f.label}</span>)}
                      {q.conditionalOn && <span>if {q.conditionalOn}</span>}
                    </p>
                  )}
                  <div className="mt-2 flex items-center gap-1">
                    <button className="btn btn-sm min-h-[40px]" onClick={() => setSel(q.id)}>Correct this question</button>
                    <span className="flex-1" />
                    <button className="btn btn-quiet min-h-[40px] min-w-[40px] px-2" aria-label={`Move ${q.ref ?? ''} up`} onClick={() => move(q, -1)}>↑</button>
                    <button className="btn btn-quiet min-h-[40px] min-w-[40px] px-2" aria-label={`Move ${q.ref ?? ''} down`} onClick={() => move(q, 1)}>↓</button>
                  </div>
                </li>
              );
            })}
            {all.length > 0 && list.length === 0 && <li className="p-3 text-[13px] text-ink-3">Nothing to check here.</li>}
          </ol>
        ) : (
        <div className="pane flex-1">
          <table className="w-full text-left text-[13px]">
            <thead className="sticky top-0 z-10 text-[12px] text-ink-3 [&_th]:bg-desk-2 [&_th]:shadow-[0_1px_0_var(--color-line)]">
              <tr><th className="w-8 py-2 pl-4"><span className="sr-only">Select</span></th><th className="w-14 font-medium">ID</th><th className="font-medium">Question</th><th className="w-32 font-medium">Answer type</th><th className="w-16 font-medium"><span className="sr-only">Order</span></th></tr>
            </thead>
            <tbody>
              {list.slice(page * PER, page * PER + PER).map((q) => {
                const flags = CHECKS.slice(1, 4).filter((c) => c.test(q));
                return (
                  <tr key={q.id} className={`border-b border-line align-top ${sel === q.id ? 'bg-desk-3' : 'hover:bg-desk-3/60'}`}>
                    <td className="py-2.5 pl-4"><input type="checkbox" aria-label={`Select ${q.ref ?? q.text}`} checked={checked.has(q.id)} onChange={(e) => { const n = new Set(checked); if (e.target.checked) n.add(q.id); else n.delete(q.id); setChecked(n); }} /></td>
                    <td className="loc py-2.5">{q.ref ?? '—'}</td>
                    <td className="py-2.5 pr-3">
                      <button className="text-left" onClick={() => setSel(q.id)}>
                        <span className="doc text-[14.5px] leading-snug text-ink">{q.text}</span>
                        <span className="mt-0.5 flex flex-wrap gap-x-2 text-[11.5px] text-ink-3">
                          {q.section && <span>{q.section}</span>}
                          {flags.map((f) => <span key={f.id} className="text-review">{f.label}</span>)}
                          {q.explanationRequired && <span>explanation required</span>}
                          {q.conditionalOn && <span>if {q.conditionalOn}</span>}
                          {q.origin !== 'extracted' && <span>{q.origin === 'manual' ? 'added by hand' : q.origin === 'split' ? 'split' : 'merged'}</span>}
                        </span>
                      </button>
                    </td>
                    <td className="py-2.5"><span className="inline-flex items-center gap-1.5 text-[12px] text-ink-2"><span className="h-[9px] w-[9px] rounded-[2px]" style={{ background: TYPE_TONE[q.type] }} />{QTYPE[q.type]}</span></td>
                    <td className="py-2 whitespace-nowrap">
                      <button className="btn btn-quiet btn-sm px-1.5" aria-label={`Move ${q.ref ?? ''} up`} onClick={() => move(q, -1)}>↑</button>
                      <button className="btn btn-quiet btn-sm px-1.5" aria-label={`Move ${q.ref ?? ''} down`} onClick={() => move(q, 1)}>↓</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {all.length > 0 && list.length === 0 && <p className="p-5 text-[13px] text-ink-3">Nothing to check here.</p>}
        </div>
        )}
        <div className="border-t border-line px-4 py-1.5"><Pager page={page} pages={Math.ceil(list.length / PER)} onPage={setPage} label="Question pages" /></div>
      </section>
      {wide ? <aside className="desk-panel flex min-h-0 flex-col" aria-label="Question inspector">{inspector}</aside>
        : <Sheet open={!!current || asideOpen} onClose={() => { setSel(null); setAsideOpen(false); }} title={current ? `Question ${current.ref ?? ''}` : 'Check what was left out'}>{inspector}</Sheet>}
      <AddDialog ws={ws} project={project} initial={addOpen} afterId={current?.id ?? null} onClose={() => setAddOpen(null)} />
    </div>
  );
}

function QuestionInspector({ ws, project, q, onClose, inSheet = false }: { ws: Workspace; project: Project; q: Question; onClose: () => void; inSheet?: boolean }) {
  const { busy, run } = useAction();
  const init = () => ({ text: q.text, ref: q.ref ?? '', section: q.section ?? '', type: q.type, options: q.options.join(', '), notes: q.notes, required: q.required, explanationRequired: q.explanationRequired, conditionalOn: q.conditionalOn ?? '', product: q.scope.product ?? '', tier: q.scope.tier ?? '', region: q.scope.region ?? '' });
  const [f, setF] = useState(init);
  const [splitOpen, setSplitOpen] = useState(false);
  const [parts, setParts] = useState<string>(() => q.text.split(/(?<=\?)\s+/).join('\n'));
  const alt = q.extraction.typeConfidence === 'ambiguous' ? q.extraction.typeAlternatives ?? [] : [];
  return (
    <div className="pane flex h-full flex-col gap-3 p-4">
      {!inSheet && <div className="flex items-center justify-between"><h3 className="text-[14px] font-semibold">Question {q.ref ?? ''}</h3><button className="btn btn-quiet btn-sm" onClick={onClose}>Close</button></div>}
      <form className="flex flex-col gap-2.5" onSubmit={(e) => {
        e.preventDefault();
        void run('save', () => api.patch(`/workspaces/${ws.id}/questions/${q.id}`, {
          text: f.text, ref: f.ref || null, section: f.section || null, type: f.type, options: f.options.split(',').map((o) => o.trim()).filter(Boolean), notes: f.notes, required: f.required,
          explanationRequired: f.explanationRequired, conditionalOn: f.conditionalOn || null, scope: { product: f.product || null, tier: f.tier || null, region: f.region || null },
        }), 'Question saved. The original extracted text is kept.');
      }}>
        <label className="label">Question text<textarea className="field doc mt-1 text-[14px]" rows={4} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label className="label">ID<input className="field mt-1" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></label>
          <label className="label">Answer type<select className="field mt-1" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as QType })}>{(Object.keys(QTYPE) as QType[]).map((t) => <option key={t} value={t}>{QTYPE[t]}</option>)}</select></label>
        </div>
        {alt.length > 0 && <p className="text-[12px] text-review">The answer type is unclear: it could also be {alt.map((t) => QTYPE[t]).join(' or ')}. Confirm it.</p>}
        <label className="label">Section<input className="field mt-1" value={f.section} onChange={(e) => setF({ ...f, section: e.target.value })} /></label>
        {f.type === 'multiple_choice' && <label className="label">Options (comma-separated)<input className="field mt-1" value={f.options} onChange={(e) => setF({ ...f, options: e.target.value })} /></label>}
        <div className="grid grid-cols-2 gap-2">
          <label className="label">Required
            <select className="field mt-1" value={f.required === null ? '' : f.required ? 'y' : 'n'} onChange={(e) => setF({ ...f, required: e.target.value === '' ? null : e.target.value === 'y' })}><option value="">Not stated</option><option value="y">Required</option><option value="n">Optional</option></select>
          </label>
          <label className="label">Applies only if<input className="field mt-1" value={f.conditionalOn} onChange={(e) => setF({ ...f, conditionalOn: e.target.value })} placeholder="e.g. B.2 is yes" /></label>
        </div>
        <label className="flex items-center gap-2 text-[13px] text-ink-2"><input type="checkbox" checked={f.explanationRequired} onChange={(e) => setF({ ...f, explanationRequired: e.target.checked })} /> The client asks for an explanation, not only a yes or no</label>
        <fieldset className="rounded-[10px] border border-line p-2.5">
          <legend className="px-1 text-[12px] text-ink-3">Scope for this question (empty = questionnaire scope)</legend>
          <div className="grid grid-cols-3 gap-2">
            <label className="label">Product<input className="field mt-1 py-1 text-[13px]" list="q-prod" value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })} placeholder={project.productScope ?? 'Any'} /></label>
            <label className="label">Tier<input className="field mt-1 py-1 text-[13px]" list="q-tier" value={f.tier} onChange={(e) => setF({ ...f, tier: e.target.value })} placeholder={project.tierScope ?? 'Any'} /></label>
            <label className="label">Region<input className="field mt-1 py-1 text-[13px]" list="q-reg" value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} placeholder={project.regionScope ?? 'Any'} /></label>
          </div>
          <datalist id="q-prod">{ws.products.map((x) => <option key={x} value={x} />)}</datalist>
          <datalist id="q-tier">{ws.tiers.map((x) => <option key={x} value={x} />)}</datalist>
          <datalist id="q-reg">{(ws.regions ?? []).map((x) => <option key={x} value={x} />)}</datalist>
        </fieldset>
        <label className="label">Notes<textarea className="field mt-1" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary btn-sm" disabled={busy === 'save'}>Save</button>
          <button type="button" className="btn btn-sm" onClick={() => setSplitOpen(true)}>Split…</button>
          <button type="button" className="btn btn-danger btn-sm" onClick={() => void run('rm', async () => { await api.post(`/workspaces/${ws.id}/questions/${q.id}/remove`); onClose(); }, 'Removed from the questionnaire. You can restore it from the list of removed questions.')}>Not a question</button>
        </div>
      </form>
      <section className="rounded-[12px] border border-line bg-desk p-3 text-[12.5px]">
        <h4 className="font-semibold">Where it came from</h4>
        <p className="mt-1 text-ink-2">Source: <span className="loc">{fmtLoc(q.sourceLoc)}</span></p>
        <p className="text-ink-2">Answer goes to: <span className="loc">{q.answerLoc ? fmtLoc(q.answerLoc) : 'a separate response document'}</span>{q.answerLoc?.commentCell && <> (explanation in <span className="loc">{q.answerLoc.commentCell}</span>)</>}</p>
        <p className="mt-1 text-ink-2">Found by {q.extraction.method ?? 'a person'}: {q.extraction.confidence === 'inferred' ? 'inferred, please check' : 'clear structure'}.</p>
        {q.extraction.reasons && <ul className="mt-1 list-disc pl-4 text-ink-3">{q.extraction.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>}
        {q.originalText && q.originalText !== q.text && <p className="mt-2 text-ink-3">Originally extracted as: <span className="doc italic">“{q.originalText}”</span></p>}
      </section>
      <Dialog open={splitOpen} onClose={() => setSplitOpen(false)} title="Split into separate questions"
        footer={<button className="btn btn-primary" onClick={() => void run('split', async () => { await api.post(`/workspaces/${ws.id}/questions/${q.id}/split`, { parts: parts.split('\n').map((p) => p.trim()).filter(Boolean) }); setSplitOpen(false); onClose(); }, 'Question split.')}>Split question</button>}>
        <p className="mb-2 text-[13px] text-ink-2">One question per line. The original stays in the edit history.</p>
        <textarea className="field doc text-[14px]" rows={6} value={parts} onChange={(e) => setParts(e.target.value)} />
      </Dialog>
    </div>
  );
}

function SkippedList({ ws, project, onAdd }: { ws: Workspace; project: Project; onAdd: (text: string) => void }) {
  const { data: edits } = useResource<{ id: number; questionId: string | null; op: string; before: unknown; after: unknown; at: string }[]>(`/workspaces/${ws.id}/projects/${project.id}/edits`);
  const { data: removed } = useResource<Question[]>(`/workspaces/${ws.id}/projects/${project.id}/questions?removed=1`);
  const { run } = useAction();
  const skipped = project.extraction.skipped ?? [];
  const gone = useMemo(() => (removed ?? []).filter((q) => q.status === 'removed'), [removed]);
  return (
    <div className="pane h-full p-4 text-[13px]">
      <h3 className="text-[14px] font-semibold">Check what was left out</h3>
      <p className="mt-1 text-[12.5px] text-ink-2">Headings and instructions are never turned into questions silently. If one of these is a real question, add it.</p>
      <ul className="mt-2 divide-y divide-line">
        {skipped.length === 0 && <li className="py-2 text-ink-3">Nothing was set aside.</li>}
        {skipped.slice(0, 60).map((s, i) => (
          <li key={i} className="py-2">
            <p className="doc leading-snug text-ink">{s.text}</p>
            <p className="mt-0.5 flex items-center justify-between gap-2 text-[11.5px] text-ink-3"><span>{s.reason} · <span className="loc">{fmtLoc(s.loc)}</span></span><button className="shrink-0 text-signal underline" onClick={() => onAdd(s.text)}>Add as question</button></p>
          </li>
        ))}
      </ul>
      {gone.length > 0 && (
        <>
          <h3 className="mt-4 text-[14px] font-semibold">Removed or replaced</h3>
          <ul className="mt-1 divide-y divide-line">
            {gone.map((q) => <li key={q.id} className="flex items-start justify-between gap-2 py-2"><span className="doc text-ink-3 line-through">{q.text}</span><button className="shrink-0 text-signal underline" onClick={() => void run('restore', () => api.post(`/workspaces/${ws.id}/questions/${q.id}/restore`), 'Restored.')}>Restore</button></li>)}
          </ul>
        </>
      )}
      <h3 className="mt-4 text-[14px] font-semibold">Corrections</h3>
      <ul className="mt-1 space-y-1 text-[12px] text-ink-3">{(edits ?? []).slice(0, 30).map((e) => <li key={e.id}>{new Date(e.at).toLocaleString()}: {e.op}</li>)}{edits?.length === 0 && <li>No corrections yet.</li>}</ul>
    </div>
  );
}

function AddDialog({ ws, project, initial, afterId, onClose }: { ws: Workspace; project: Project; initial: { text: string } | null; afterId: string | null; onClose: () => void }) {
  const { busy, run } = useAction();
  const [text, setText] = useState('');
  const [type, setType] = useState<QType | ''>('');
  useEffect(() => { if (initial) { setText(initial.text); setType(''); } }, [initial]);
  return (
    <Dialog open={!!initial} onClose={onClose} title="Add a question"
      footer={<button className="btn btn-primary" form="add-q" disabled={!text.trim() || busy === 'add'}>Add question</button>}>
      <form id="add-q" className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void run('add', async () => { await api.post(`/workspaces/${ws.id}/projects/${project.id}/questions`, { text, afterQuestionId: afterId, ...(type ? { type } : {}) }); onClose(); }, 'Question added.'); }}>
        <label className="label">Question<textarea className="field doc mt-1 text-[14px]" rows={4} required value={text} onChange={(e) => setText(e.target.value)} /></label>
        <label className="label">Answer type<select className="field mt-1" value={type} onChange={(e) => setType(e.target.value as QType)}><option value="">Detect automatically</option>{(Object.keys(QTYPE) as QType[]).map((t) => <option key={t} value={t}>{QTYPE[t]}</option>)}</select></label>
        <p className="text-[12px] text-ink-3">{afterId ? 'It will be placed after the selected question.' : 'It will be added at the end.'}</p>
      </form>
    </Dialog>
  );
}
