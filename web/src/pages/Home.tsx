import { useState } from 'react';
import { api } from '../lib/api.ts';
import { go, useResource } from '../lib/hooks.ts';
import { ACTION_LABEL, REVIEW, relTime } from '../lib/format.ts';
import type { Activity, Project, ReviewState, Workspace } from '../lib/types.ts';
import { Pager, Spinner, StateGlyph, useAction } from '../components/ui.tsx';
import { Mark } from '../components/Mark.tsx';
import { lastPlace, openImport } from '../lib/workflow.ts';

const AREA_LABEL: Record<string, string> = { knowledge: 'Knowledge', intake: 'Questionnaire', studio: 'Answers', delivery: 'Export' };
const list0 = (w: Workspace[] | null | undefined) => w ?? [];

/** Choose or drop files to start: creates a workspace and opens the import list. */
function StartWithFiles({ onFiles, busy, big = false }: { onFiles: (f: File[]) => void; busy: boolean; big?: boolean }) {
  const [over, setOver] = useState(false);
  return (
    <label className={`flex cursor-pointer flex-col items-center justify-center rounded-[12px] border-2 border-dashed text-center transition-colors ${over ? 'border-signal bg-desk-3' : 'border-line-2 hover:border-signal'} ${big ? 'min-h-[150px] w-full max-w-[520px] p-6' : 'p-3'}`}
      onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files]); }}>
      <input type="file" multiple className="sr-only" accept=".pdf,.docx,.xlsx,.csv,.txt,.md" onChange={(e) => { if (e.target.files?.length) onFiles([...e.target.files]); }} disabled={busy} />
      <span className={`${big ? 'doc text-[19px]' : 'text-[13.5px] font-semibold'} text-ink`}>{busy ? 'Creating the workspace…' : 'Start with your files'}</span>
      <span className="mt-0.5 text-[12px] text-ink-3">Drop policies and the questionnaire here, or choose them</span>
    </label>
  );
}

const ORDER: ReviewState[] = ['approved', 'needs_review', 'draft', 'revision_requested', 'needs_evidence', 'unanswered'];
/** Collapse consecutive identical actions ("indexed a source ×8"). */
function groupActivity(list: Activity[]) {
  const out: (Activity & { n: number })[] = [];
  for (const a of list) {
    const last = out[out.length - 1];
    if (last && last.action === a.action && last.workspaceId === a.workspaceId) last.n++;
    else out.push({ ...a, n: 1 });
  }
  return out;
}

const SPINE: Record<ReviewState, string> = { approved: 'var(--color-signal)', needs_review: 'var(--color-review)', draft: '#5b7480', revision_requested: 'var(--color-bad)', needs_evidence: '#b9604f', unanswered: 'var(--color-desk-4)' };

/** A questionnaire as a spine of its real review states (proportional, from counts). */
function ProjectSpine({ p, onOpen }: { p: Project; onOpen: () => void }) {
  const total = p.counts.total || 0;
  const approved = p.counts.approved ?? 0;
  return (
    <button className="group grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 rounded-[10px] px-3 py-2 text-left transition-colors hover:bg-desk-3" onClick={onOpen}>
      <span className="truncate text-[13.5px] text-ink">{p.name}{p.client ? <span className="text-ink-3"> · {p.client}</span> : null}</span>
      <span className="text-right text-[12px] text-ink-2">{total ? `${approved} of ${total} approved` : p.questionnaire ? 'Reading questionnaire…' : 'No questionnaire yet'}</span>
      <span className="col-span-2 flex h-[6px] overflow-hidden rounded-full bg-desk-4" role="img" aria-label={ORDER.map((s) => `${p.counts[s] ?? 0} ${REVIEW[s].label}`).join(', ')}>
        {total > 0 && ORDER.map((s) => (p.counts[s] ? <span key={s} style={{ width: `${(100 * p.counts[s]!) / total}%`, background: SPINE[s] }} /> : null))}
      </span>
    </button>
  );
}

function Dossier({ w }: { w: Workspace }) {
  const { data: projects } = useResource<Project[]>(`/workspaces/${w.id}/projects`);
  const next = projects?.slice().sort((a, b) => ((b.counts.needs_review ?? 0) + (b.counts.draft ?? 0) + (b.counts.unanswered ?? 0)) - ((a.counts.needs_review ?? 0) + (a.counts.draft ?? 0) + (a.counts.unanswered ?? 0)))[0];
  const primary = w.counts.sources === 0
    ? { label: 'Add company documents', go: () => go({ ws: w.id, area: 'knowledge' }) }
    : !next ? { label: 'Start a questionnaire', go: () => go({ ws: w.id, area: 'intake' }) }
    : { label: `Continue ${next.name.length > 28 ? next.name.slice(0, 27) + '…' : next.name}`, go: () => go({ ws: w.id, area: 'studio', project: next.id }) };
  return (
    <article className="rise desk-panel flex min-w-0 flex-col gap-3 p-5" aria-label={w.name}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-[12rem] flex-1">
          <h2 className="doc line-clamp-2 break-words text-[22px] leading-tight text-ink">{w.name}</h2>
          <p className="mt-1 flex flex-wrap gap-1.5">
            {w.products.map((p) => <span key={p} className="chip">{p}</span>)}
            {w.tiers.map((t) => <span key={t} className="chip">{t}</span>)}
            {!w.products.length && !w.tiers.length && <span className="text-[12.5px] text-ink-3">No products or tiers listed</span>}
          </p>
        </div>
        <button className="btn max-w-full whitespace-normal border-signal/60 text-left" onClick={primary.go}>{primary.label}</button>
      </header>
      <p className="text-[13px] text-ink-2">
        {w.counts.sources} knowledge source{w.counts.sources === 1 ? '' : 's'} · {w.counts.projects} questionnaire{w.counts.projects === 1 ? '' : 's'} · <b className="font-semibold text-ink">{w.unreviewed}</b> answer{w.unreviewed === 1 ? '' : 's'} waiting for review
        {w.processing > 0 && <span className="ml-2 inline-flex"><Spinner label={`${w.processing} import${w.processing === 1 ? '' : 's'} processing`} /></span>}
      </p>
      <div className="flex flex-col gap-0.5">
        {projects === null ? <Spinner label="Loading questionnaires…" /> : projects.slice(0, 3).map((p) => <ProjectSpine key={p.id} p={p} onOpen={() => go({ ws: w.id, area: 'studio', project: p.id })} />)}
        {projects && projects.length > 3 && <button className="btn btn-quiet btn-sm self-start" onClick={() => go({ ws: w.id, area: 'intake' })}>All {projects.length} questionnaires</button>}
      </div>
      <footer className="mt-auto flex items-center justify-between text-[12px] text-ink-3">
        <span>{w.lastActivity ? `Last: ${ACTION_LABEL[w.lastActivity.action] ?? w.lastActivity.action} ${relTime(w.lastActivity.at)}` : 'No activity yet'}</span>
        <span className="flex gap-1">
          <button className="btn btn-quiet btn-sm" onClick={() => go({ ws: w.id, area: 'knowledge' })}>Knowledge</button>
          <button className="btn btn-quiet btn-sm" onClick={() => go({ ws: w.id, area: 'delivery' })}>Export</button>
        </span>
      </footer>
    </article>
  );
}

export function Home({ workspaces, missing }: { workspaces: Workspace[] | null; missing?: boolean }) {
  const { busy, run } = useAction();
  const [creating, setCreating] = useState(false);
  const [f, setF] = useState({ name: '' });
  const last = lastPlace();
  const lastWs = last ? list0(workspaces).find((w) => w.id === last.ws) : undefined;
  const [page, setPage] = useState(0);
  const { data: activity } = useResource<Activity[]>('/activity?limit=30');
  const { data: system } = useResource<{ dataDir: string; encryption: string; network: string }>('/system');
  const PER = 4;
  const list = workspaces ?? [];

  const create = () => run('create', async () => {
    const w = await api.post<Workspace>('/workspaces', { name: f.name, reviewerName: '' });
    go({ ws: w.id, area: 'knowledge' });
  });
  // Start from files: a workspace is created with a provisional name (rename it any time in Settings).
  const startWithFiles = (files: File[]) => run('start', async () => {
    const taken = new Set(list.map((w) => w.name));
    let name = 'Untitled workspace'; for (let i = 2; taken.has(name); i++) name = `Untitled workspace ${i}`;
    const w = await api.post<Workspace>('/workspaces', { name, reviewerName: '' });
    go({ ws: w.id, area: 'knowledge' });
    openImport(files);
  });
  const sample = () => run('sample', async () => {
    const r = await api.post<{ workspace: Workspace }>('/workspaces/sample');
    go({ ws: r.workspace.id, area: 'knowledge' });
  }, 'Sample company created. Its documents are being indexed.');

  return (
    <div className="stack-on-narrow grid h-full grid-cols-[minmax(0,1fr)_minmax(300px,360px)] grid-rows-[minmax(0,1fr)] gap-4 p-4 lg:gap-5 lg:p-5">
      <section className="flex min-h-0 flex-col gap-4" aria-label="Workspaces">
        <header className="flex flex-wrap items-end justify-between gap-3 px-1">
          <div>
            <h1 className="doc text-[30px] leading-tight text-ink">Every answer. Backed by evidence.</h1>
            <p className="mt-1 max-w-[68ch] text-[14px] text-ink-2">Each company workspace keeps its own documents, questionnaires and approvals on this computer.</p>
            {missing && <p className="mt-2 text-[13px] text-bad">That workspace no longer exists. Choose another one.</p>}
          </div>
          <Pager page={page} pages={Math.ceil(list.length / PER)} onPage={setPage} label="Workspace pages" />
        </header>
        {!workspaces && <Spinner label="Loading workspaces…" />}
        {workspaces?.length === 0 && (
          <div className="desk-panel flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <Mark size={44} />
            <p className="doc text-[24px] text-ink">Answer a security questionnaire from your own documents</p>
            <p className="max-w-[60ch] text-[14px] text-ink-2">Add your company’s policies and the client’s questionnaire. Attest finds the passages that answer each question, drafts only what it can cite, and you approve every answer before it is exported.</p>
            <StartWithFiles busy={busy === 'start'} onFiles={(fs) => void startWithFiles(fs)} big />
            <p className="text-[13px] text-ink-2">or <button className="font-semibold text-signal underline-offset-2 hover:underline" onClick={() => void sample()} disabled={busy === 'sample'}>{busy === 'sample' ? 'creating the sample…' : 'try the fictional sample company'}</button> first.</p>
          </div>
        )}
        {list.length > 0 && (
          <div role="region" className={`pane -mx-1 grid min-h-0 flex-1 grid-cols-1 content-start gap-4 px-1 pb-1 ${list.length > 1 ? 'xl:grid-cols-2' : ''}`} tabIndex={0} aria-label="Workspace list">
            {list.slice(page * PER, page * PER + PER).map((w) => <Dossier key={w.id} w={w} />)}
          </div>
        )}
      </section>
      <aside className="flex min-h-0 flex-col gap-4" aria-label="Start">
        <section className="desk-panel p-5">
          {!creating ? (
            <>
              <h2 className="text-[15px] font-semibold">{lastWs ? 'Pick up where you left off' : list.length ? 'Start' : 'Other ways to start'}</h2>
              <div className="mt-3 flex flex-col gap-2">
                {lastWs && last && (
                  <button className="btn btn-primary justify-start whitespace-normal text-left" onClick={() => go({ ws: last.ws, area: last.area as never, project: last.project, question: last.question })}>
                    Resume: {lastWs.name} · {AREA_LABEL[last.area] ?? 'workspace'}
                  </button>
                )}
                {/* On a first launch the centre already offers files and the sample; do not repeat them here. */}
                {list.length > 0 && <StartWithFiles busy={busy === 'start'} onFiles={(fs) => void startWithFiles(fs)} />}
                {list.length > 0 && <button className="btn justify-start" onClick={() => void sample()} disabled={busy === 'sample'}>{busy === 'sample' ? 'Creating…' : 'Open the sample company'}</button>}
                <button className="btn btn-quiet btn-sm justify-start" onClick={() => setCreating(true)}>New empty workspace</button>
                <p className="text-[12px] text-ink-3">The sample (Velloran Software) is entirely fictional and includes a superseded policy, a real conflict and an old answer with no current proof.</p>
              </div>
            </>
          ) : (
            <form className="flex flex-col gap-2.5" onSubmit={(e) => { e.preventDefault(); void create(); }}>
              <h2 className="text-[15px] font-semibold">New empty workspace</h2>
              <label className="label">Company name<input className="field mt-1" required autoFocus value={f.name} onChange={(e) => setF({ name: e.target.value })} autoComplete="organization" /></label>
              <p className="text-[12px] text-ink-3">Products, plans and regions can be added later in Settings; Attest asks for your name when you first approve an answer.</p>
              <div className="flex gap-2"><button className="btn btn-primary" disabled={!f.name.trim() || busy === 'create'} aria-busy={busy === 'create'}>Create workspace</button><button type="button" className="btn btn-quiet" onClick={() => setCreating(false)}>Cancel</button></div>
            </form>
          )}
        </section>
        <section className="desk-panel flex min-h-0 flex-1 flex-col p-5">
          <h2 className="text-[15px] font-semibold">Recent activity</h2>
          <ol className="pane mt-2 flex-1 space-y-2 text-[13px]" tabIndex={0} aria-label="Recent activity">
            {activity?.length === 0 && <li className="text-ink-3">Nothing yet.</li>}
            {groupActivity(activity ?? []).map((a, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-[5px]">{a.action === 'answer.approved' ? <StateGlyph state="approved" size={8} /> : <span aria-hidden="true" className="inline-block h-[6px] w-[6px] rounded-full bg-ink-3" />}</span>
                <span className="min-w-0"><span className="text-ink">{ACTION_LABEL[a.action] ?? a.action}{a.n > 1 ? ` ×${a.n}` : ''}</span> <span className="text-ink-3">in {a.workspace} · <time className="tnum">{relTime(a.at)}</time></span></span>
              </li>
            ))}
          </ol>
        </section>
        <p className="px-1 text-[12px] leading-relaxed text-ink-3" title={system?.dataDir}>Everything stays on this computer. {system?.encryption ?? ''}</p>
      </aside>
    </div>
  );
}
