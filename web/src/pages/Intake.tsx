import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { go, useResource } from '../lib/hooks.ts';
import { QTYPE, fmtDate, fmtLoc } from '../lib/format.ts';
import type { Project, QType, Question, Workspace } from '../lib/types.ts';
import { Dialog, Empty, ErrorNote, Pager, Spinner, useAction } from '../components/ui.tsx';

const PER = 18;

export function Intake({ ws, projects, projectId }: { ws: Workspace; projects: Project[] | null; projectId: string | null }) {
  const project = projects?.find((p) => p.id === projectId) ?? null;
  return (
    <div className="stack-on-narrow grid h-full grid-cols-[270px_minmax(0,1fr)_360px] gap-3 p-3">
      <ProjectList ws={ws} projects={projects} selected={project?.id ?? null} />
      {project ? <ProjectQuestions ws={ws} project={project} /> : (
        <section className="sheet col-span-2"><Empty title="Create a questionnaire project">A project holds one client questionnaire: its extracted questions, your answers and the exports. Start one on the left.</Empty></section>
      )}
    </div>
  );
}

function ProjectList({ ws, projects, selected }: { ws: Workspace; projects: Project[] | null; selected: string | null }) {
  const { busy, run } = useAction();
  const [f, setF] = useState({ name: '', client: '', productScope: '', dueDate: '' });
  return (
    <aside className="sheet flex min-h-0 flex-col" aria-label="Questionnaire projects">
      <h1 className="border-b border-rule px-4 py-3 text-[14px] font-semibold">Questionnaires</h1>
      <ul className="pane flex-1">
        {projects?.map((p) => (
          <li key={p.id}>
            <button onClick={() => go({ area: 'intake', ws: ws.id, project: p.id })} aria-current={selected === p.id ? 'true' : undefined}
              className={`w-full border-b border-rule-2 px-4 py-2.5 text-left ${selected === p.id ? 'bg-stamp-2 shadow-[inset_3px_0_var(--color-stamp)]' : 'hover:bg-sheet-2'}`}>
              <span className="doc block text-[15px] leading-snug">{p.name}</span>
              <span className="text-[11.5px] text-ink-2">{p.client || 'No client set'} · {p.counts.total} questions{p.dueDate ? ` · due ${fmtDate(p.dueDate)}` : ''}</span>
            </button>
          </li>
        ))}
      </ul>
      <form className="flex flex-col gap-2 border-t border-rule p-4" onSubmit={(e) => {
        e.preventDefault();
        void run('create', async () => {
          const p = await api.post<Project>(`/workspaces/${ws.id}/projects`, { name: f.name, client: f.client, productScope: f.productScope || null, dueDate: f.dueDate || null });
          setF({ name: '', client: '', productScope: '', dueDate: '' });
          go({ area: 'intake', ws: ws.id, project: p.id });
        });
      }}>
        <h2 className="text-[13px] font-semibold">New questionnaire project</h2>
        <input className="field" placeholder="Project name" aria-label="Project name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className="field" placeholder="Client (optional)" aria-label="Client" value={f.client} onChange={(e) => setF({ ...f, client: e.target.value })} />
        <select className="field" aria-label="Product in scope" value={f.productScope} onChange={(e) => setF({ ...f, productScope: e.target.value })}>
          <option value="">All products / not product-specific</option>
          {ws.products.map((p) => <option key={p}>{p}</option>)}
        </select>
        <label className="label">Due date<input type="date" className="field mt-1" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></label>
        <button className="btn btn-primary self-start" disabled={!f.name.trim() || busy === 'create'}>Create project</button>
      </form>
    </aside>
  );
}

function ProjectQuestions({ ws, project }: { ws: Workspace; project: Project }) {
  const parsing = project.questionnaire?.parseStatus === 'pending' || project.questionnaire?.parseStatus === 'parsing';
  const { data: questions, error } = useResource<Question[]>(`/workspaces/${ws.id}/projects/${project.id}/questions?v=${project.questionnaire?.revisionId ?? ''}-${project.questionnaire?.parseStatus ?? ''}`, { poll: parsing ? 1200 : 0 });
  const { busy, run } = useAction();
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [addOpen, setAddOpen] = useState<{ text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setPage(0); setSel(null); setChecked(new Set()); }, [project.id]);
  const list = questions ?? [];
  const current = list.find((q) => q.id === sel) ?? null;
  const ex = project.extraction;

  const upload = (f: File) => run('upload', () => api.upload(`/workspaces/${ws.id}/projects/${project.id}/questionnaire`, f), 'Questionnaire imported. Extracting questions…');
  const move = (q: Question, dir: -1 | 1) => {
    const i = list.findIndex((x) => x.id === q.id);
    const after = dir === -1 ? (i >= 2 ? list[i - 2]!.id : null) : list[i + 1]?.id;
    if (dir === 1 && !after) return;
    void run('move', () => api.post(`/workspaces/${ws.id}/questions/${q.id}/move`, { afterQuestionId: after }));
  };

  return (
    <>
      <section className="sheet flex min-h-0 flex-col" aria-label="Extracted questions">
        <header className="border-b border-rule px-5 py-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="doc text-[21px]">{project.name}</h2>
              <p className="text-[12px] text-ink-2">{project.client || 'No client'} · {project.productScope ? `Scope: ${project.productScope}` : 'All products'}{project.questionnaire ? ` · ${project.questionnaire.originalName} (revision ${project.questionnaire.revno})` : ''}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              {ws.isSample && !project.questionnaire && <button className="btn" disabled={busy === 'sample'} onClick={() => void run('sample', () => api.post(`/workspaces/${ws.id}/projects/${project.id}/questionnaire/sample`), 'Sample questionnaire imported.')}>Use the sample questionnaire</button>}
              <button className="btn btn-primary" onClick={() => fileRef.current?.click()} disabled={busy === 'upload'}>{project.questionnaire ? 'Replace questionnaire' : 'Import questionnaire'}</button>
              <input ref={fileRef} type="file" className="hidden" accept=".xlsx,.docx,.pdf,.csv,.txt,.md" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
            </div>
          </div>
          {parsing && <p className="mt-2"><Spinner label="Reading the questionnaire and extracting questions" /></p>}
          {project.questionnaire?.parseStatus === 'failed' && <p className="mt-2 text-[13px] text-conf">The questionnaire could not be read. Check the file and import it again.</p>}
          {ex.questions !== undefined && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-ink-2">
              <span><b className="text-ink">{list.length}</b> questions in review</span>
              <span>{ex.explicit ?? 0} found with clear structure, <b className={ex.inferred ? 'text-part' : ''}>{ex.inferred ?? 0} inferred</b> — check those</span>
              {(ex.skipped?.length ?? 0) > 0 && <span>{ex.skipped!.length} items deliberately not treated as questions</span>}
              <span className="flex-1" />
              <button className="btn" onClick={() => setAddOpen({ text: '' })}>Add a missed question</button>
              {checked.size >= 2 && <button className="btn" onClick={() => void run('merge', async () => { await api.post(`/workspaces/${ws.id}/projects/${project.id}/questions/merge`, { questionIds: [...checked] }); setChecked(new Set()); }, 'Questions merged.')}>Merge {checked.size} selected</button>}
              {list.length > 0 && <button className="btn btn-primary" onClick={() => go({ area: 'studio', ws: ws.id, project: project.id, question: list[0]!.id })}>Open Response Studio</button>}
            </div>
          )}
          {ex.warnings && ex.warnings.length > 0 && <ul className="mt-2 list-disc pl-5 text-[12px] text-[#6d4a0c]">{ex.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
        </header>
        <ErrorNote error={error} />
        {!project.questionnaire && list.length === 0 && <Empty title="Import the client’s questionnaire">XLSX, DOCX, PDF, CSV or text. Attest finds the questions and keeps each one’s original location (sheet and cell, table row or page). The imported file is never modified.</Empty>}
        <div className="pane flex-1">
          <table className="w-full text-left text-[13px]">
            <thead className="sticky top-0 bg-sheet text-[12px] text-ink-2 shadow-[0_1px_0_var(--color-rule)]">
              <tr><th className="w-8 py-2 pl-4"><span className="sr-only">Select</span></th><th className="w-16 font-medium">ID</th><th className="font-medium">Question</th><th className="w-28 font-medium">Type</th><th className="w-20 font-medium">Order</th></tr>
            </thead>
            <tbody>
              {list.slice(page * PER, page * PER + PER).map((q) => {
                const inferred = q.extraction.confidence === 'inferred';
                const multi = q.extraction.reasons?.some((r) => /more than one question/.test(r));
                return (
                  <tr key={q.id} className={`border-b border-rule-2 align-top ${sel === q.id ? 'bg-stamp-2' : 'hover:bg-sheet-2'}`}>
                    <td className="py-2 pl-4"><input type="checkbox" aria-label={`Select ${q.ref ?? q.text}`} checked={checked.has(q.id)} onChange={(e) => { const n = new Set(checked); if (e.target.checked) n.add(q.id); else n.delete(q.id); setChecked(n); }} /></td>
                    <td className="loc py-2 text-[12px]">{q.ref ?? '—'}</td>
                    <td className="py-2 pr-3">
                      <button className="text-left" onClick={() => setSel(q.id)}>
                        <span className="doc text-[14.5px] leading-snug">{q.text}</span>
                        <span className="mt-0.5 flex flex-wrap gap-2 text-[11.5px] text-ink-2">
                          {q.section && <span>{q.section}</span>}
                          {inferred && <span className="text-part">Inferred — check</span>}
                          {multi && <span className="text-part">May contain two questions</span>}
                          {q.origin !== 'extracted' && <span>{q.origin === 'manual' ? 'Added by hand' : q.origin === 'split' ? 'Split' : 'Merged'}</span>}
                        </span>
                      </button>
                    </td>
                    <td className="py-2 text-[12px] text-ink-2">{QTYPE[q.type]}</td>
                    <td className="py-2">
                      <button className="btn btn-quiet px-1.5 py-0" aria-label={`Move ${q.ref ?? ''} up`} onClick={() => move(q, -1)}>↑</button>
                      <button className="btn btn-quiet px-1.5 py-0" aria-label={`Move ${q.ref ?? ''} down`} onClick={() => move(q, 1)}>↓</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="border-t border-rule px-4 py-1.5"><Pager page={page} pages={Math.ceil(list.length / PER)} onPage={setPage} label="Question pages" /></div>
      </section>
      <aside className="sheet flex min-h-0 flex-col" aria-label="Question inspector">
        {current ? <QuestionInspector key={current.id} ws={ws} q={current} onClose={() => setSel(null)} /> : <SkippedList ws={ws} project={project} onAdd={(text) => setAddOpen({ text })} />}
      </aside>
      <AddDialog ws={ws} project={project} initial={addOpen} afterId={current?.id ?? null} onClose={() => setAddOpen(null)} />
    </>
  );
}

function QuestionInspector({ ws, q, onClose }: { ws: Workspace; q: Question; onClose: () => void }) {
  const { busy, run } = useAction();
  const [f, setF] = useState({ text: q.text, ref: q.ref ?? '', section: q.section ?? '', type: q.type, options: q.options.join(', '), notes: q.notes, required: q.required });
  const [splitOpen, setSplitOpen] = useState(false);
  const [parts, setParts] = useState<string>(() => q.text.split(/(?<=\?)\s+/).join('\n'));
  return (
    <div className="pane flex h-full flex-col gap-3 p-4">
      <div className="flex items-center justify-between"><h3 className="text-[14px] font-semibold">Question {q.ref ?? ''}</h3><button className="btn btn-quiet" onClick={onClose}>Close</button></div>
      <form className="flex flex-col gap-2.5" onSubmit={(e) => { e.preventDefault(); void run('save', () => api.patch(`/workspaces/${ws.id}/questions/${q.id}`, { text: f.text, ref: f.ref || null, section: f.section || null, type: f.type, options: f.options.split(',').map((o) => o.trim()).filter(Boolean), notes: f.notes, required: f.required }), 'Question saved. The original extracted text is kept.'); }}>
        <label className="label">Question text<textarea className="field doc mt-1 text-[14px]" rows={4} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label className="label">ID<input className="field mt-1" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></label>
          <label className="label">Answer type<select className="field mt-1" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as QType })}>{(Object.keys(QTYPE) as QType[]).map((t) => <option key={t} value={t}>{QTYPE[t]}</option>)}</select></label>
        </div>
        <label className="label">Section<input className="field mt-1" value={f.section} onChange={(e) => setF({ ...f, section: e.target.value })} /></label>
        {f.type === 'multiple_choice' && <label className="label">Options (comma-separated)<input className="field mt-1" value={f.options} onChange={(e) => setF({ ...f, options: e.target.value })} /></label>}
        <label className="label">Required
          <select className="field mt-1" value={f.required === null ? '' : f.required ? 'y' : 'n'} onChange={(e) => setF({ ...f, required: e.target.value === '' ? null : e.target.value === 'y' })}><option value="">Not stated</option><option value="y">Required</option><option value="n">Optional</option></select>
        </label>
        <label className="label">Notes<textarea className="field mt-1" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" disabled={busy === 'save'}>Save</button>
          <button type="button" className="btn" onClick={() => setSplitOpen(true)}>Split…</button>
          <button type="button" className="btn btn-danger" onClick={() => void run('rm', async () => { await api.post(`/workspaces/${ws.id}/questions/${q.id}/remove`); onClose(); }, 'Removed from the questionnaire. It can be restored from the edit history.')}>Not a question</button>
        </div>
      </form>
      <section className="rounded-[3px] bg-sheet-2 p-3 text-[12.5px]">
        <h4 className="font-semibold">Where it came from</h4>
        <p className="mt-1">Source: <span className="loc">{fmtLoc(q.sourceLoc)}</span></p>
        <p>Answer goes to: <span className="loc">{q.answerLoc ? fmtLoc(q.answerLoc) : 'a separate response document'}</span>{q.answerLoc?.commentCell && <> (explanation in <span className="loc">{q.answerLoc.commentCell}</span>)</>}</p>
        <p className="mt-1">Detected by {q.extraction.method ?? 'a person'} — {q.extraction.confidence === 'inferred' ? 'inferred, please check' : 'clear structure'}.</p>
        {q.extraction.reasons && <ul className="mt-1 list-disc pl-4 text-ink-2">{q.extraction.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>}
        {q.originalText && q.originalText !== q.text && <p className="mt-2 text-ink-2">Originally extracted as: <span className="doc italic">“{q.originalText}”</span></p>}
      </section>
      <Dialog open={splitOpen} onClose={() => setSplitOpen(false)} title="Split into separate questions">
        <p className="mb-2 text-[13px] text-ink-2">One question per line. The original stays in the edit history.</p>
        <textarea className="field doc text-[14px]" rows={6} value={parts} onChange={(e) => setParts(e.target.value)} />
        <button className="btn btn-primary mt-3" onClick={() => void run('split', async () => { await api.post(`/workspaces/${ws.id}/questions/${q.id}/split`, { parts: parts.split('\n').map((p) => p.trim()).filter(Boolean) }); setSplitOpen(false); onClose(); }, 'Question split.')}>Split question</button>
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
      <ul className="mt-2 divide-y divide-rule-2">
        {skipped.length === 0 && <li className="py-2 text-ink-2">Nothing was set aside.</li>}
        {skipped.slice(0, 60).map((s, i) => (
          <li key={i} className="py-2">
            <p className="doc leading-snug">{s.text}</p>
            <p className="flex items-center justify-between text-[11.5px] text-ink-2"><span>{s.reason} · <span className="loc">{fmtLoc(s.loc)}</span></span><button className="text-stamp underline" onClick={() => onAdd(s.text)}>Add as question</button></p>
          </li>
        ))}
      </ul>
      {gone.length > 0 && (
        <>
          <h3 className="mt-4 text-[14px] font-semibold">Removed or replaced</h3>
          <ul className="mt-1 divide-y divide-rule-2">
            {gone.map((q) => <li key={q.id} className="flex items-start justify-between gap-2 py-2"><span className="doc text-ink-2 line-through">{q.text}</span><button className="shrink-0 text-stamp underline" onClick={() => void run('restore', () => api.post(`/workspaces/${ws.id}/questions/${q.id}/restore`), 'Restored.')}>Restore</button></li>)}
          </ul>
        </>
      )}
      <h3 className="mt-4 text-[14px] font-semibold">Edit history</h3>
      <ul className="mt-1 space-y-1 text-[12px] text-ink-2">{(edits ?? []).slice(0, 30).map((e) => <li key={e.id}>{new Date(e.at).toLocaleString()} — {e.op}</li>)}{edits?.length === 0 && <li>No corrections yet.</li>}</ul>
    </div>
  );
}

function AddDialog({ ws, project, initial, afterId, onClose }: { ws: Workspace; project: Project; initial: { text: string } | null; afterId: string | null; onClose: () => void }) {
  const { busy, run } = useAction();
  const [text, setText] = useState('');
  const [type, setType] = useState<QType | ''>('');
  useEffect(() => { if (initial) { setText(initial.text); setType(''); } }, [initial]);
  return (
    <Dialog open={!!initial} onClose={onClose} title="Add a question">
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void run('add', async () => { await api.post(`/workspaces/${ws.id}/projects/${project.id}/questions`, { text, afterQuestionId: afterId, ...(type ? { type } : {}) }); onClose(); }, 'Question added.'); }}>
        <label className="label">Question<textarea className="field doc mt-1 text-[14px]" rows={4} required value={text} onChange={(e) => setText(e.target.value)} /></label>
        <label className="label">Answer type<select className="field mt-1" value={type} onChange={(e) => setType(e.target.value as QType)}><option value="">Detect automatically</option>{(Object.keys(QTYPE) as QType[]).map((t) => <option key={t} value={t}>{QTYPE[t]}</option>)}</select></label>
        <p className="text-[12px] text-ink-2">{afterId ? 'It will be placed after the selected question.' : 'It will be added at the end.'}</p>
        <button className="btn btn-primary self-start" disabled={!text.trim() || busy === 'add'}>Add question</button>
      </form>
    </Dialog>
  );
}
