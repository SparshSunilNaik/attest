import { Fragment, lazy, Suspense, useEffect, useState } from 'react';
import { go, useResource, useRoute } from './lib/hooks.ts';
import type { AiStatus, Project, Workspace } from './lib/types.ts';
import { Dialog, KBD, Spinner, ToastHost } from './components/ui.tsx';
import { Home } from './pages/Home.tsx';
import { Mark } from './components/Mark.tsx';
import { ImportTray } from './components/ImportTray.tsx';
import { openImport, rememberPlace } from './lib/workflow.ts';

const Knowledge = lazy(() => import('./pages/Knowledge.tsx').then((m) => ({ default: m.Knowledge })));
const Intake = lazy(() => import('./pages/Intake.tsx').then((m) => ({ default: m.Intake })));
const Studio = lazy(() => import('./pages/Studio.tsx').then((m) => ({ default: m.Studio })));
const Delivery = lazy(() => import('./pages/Delivery.tsx').then((m) => ({ default: m.Delivery })));
const Settings = lazy(() => import('./pages/Settings.tsx').then((m) => ({ default: m.Settings })));

const SHORTCUTS: [string, string][] = [
  ['/', 'Search: questions in Answers, documents in Knowledge'],
  ['n', 'Next unresolved question'],
  ['j k', 'Next or previous question'],
  ['e', 'Edit the answer'],
  ['⌘S', 'Save the answer as a new revision'],
  ['Esc', 'Close the editor (when nothing changed) or a dialog'],
  ['[ ]', 'Previous or next statement and its proof'],
  ['?', 'Show or hide this list'],
];

// The workflow in the user's words: what the company knows → what the client asks → the answers → what is sent.
const AREAS = [
  { id: 'knowledge', label: 'Knowledge' },
  { id: 'intake', label: 'Questionnaire' },
  { id: 'studio', label: 'Answers' },
  { id: 'delivery', label: 'Export' },
] as const;


/** Always-visible statement of where AI processing can happen. */
function PrivacyPill({ wsId }: { wsId: string | null }) {
  const { data } = useResource<AiStatus>('/ai/status', { poll: 60000 });
  const connected = data?.mode === 'connected';
  const label = !data ? 'Checking…' : connected ? (data.ready.ok ? `Connected · ${data.openrouter.model}` : `Connected mode, not ready (${data.key.configured ? (data.openrouter.model ? 'see settings' : 'no model') : 'no key'})`) : data.provider === 'ollama' ? 'Private · local model' : 'Private mode';
  return (
    <button aria-label={`${label}. Open AI and privacy settings`} className="flex items-center gap-2 rounded-full border px-3 py-1 text-[12.5px] transition-colors hover:bg-desk-3" style={{ borderColor: connected ? 'var(--color-review)' : 'var(--color-line-2)', color: connected ? 'var(--color-review)' : 'var(--color-ink-2)' }}
      onClick={() => go({ area: 'settings', ws: wsId })} title={connected ? 'Connected mode: selected questions and evidence can be sent to OpenRouter when you choose to.' : 'Private mode: no document content leaves this computer.'}>
      <span className="h-2 w-2 rounded-full" style={{ background: connected ? 'var(--color-review)' : 'var(--color-ok)' }} aria-hidden="true" />
      <span className="hidden max-w-[34ch] truncate xl:inline" aria-hidden="true">{label}</span><span className="xl:hidden" aria-hidden="true">{connected ? 'Connected' : 'Private'}</span>
    </button>
  );
}

export function App() {
  const route = useRoute();
  const { data: workspaces } = useResource<Workspace[]>('/workspaces');
  const ws = workspaces?.find((w) => w.id === route.ws) ?? null;
  const [poll, setPoll] = useState(0);
  const { data: projects } = useResource<Project[]>(route.ws ? `/workspaces/${route.ws}/projects` : null, { poll });
  const extracting = !!projects?.some((p) => p.questionnaire && ['pending', 'parsing'].includes(p.questionnaire.parseStatus ?? ''));
  useEffect(() => { setPoll(extracting ? 1000 : 0); }, [extracting]);
  const projectId = route.project ?? projects?.[0]?.id ?? null;
  const navTo = (area: (typeof AREAS)[number]['id']) => go({ area, ws: route.ws, project: area === 'knowledge' ? null : projectId, question: null, doc: null });
  useEffect(() => {
    const where = route.area === 'home' ? 'Workspaces' : route.area === 'settings' ? 'Settings' : AREAS.find((a) => a.id === route.area)?.label;
    document.title = [where, ws?.name, 'Attest'].filter(Boolean).join(' · ');
  }, [route.area, ws?.name]);
  // Remember the last working place (ids only) so returning users can resume.
  useEffect(() => {
    if (!route.ws || route.area === 'home' || route.area === 'settings') return;
    rememberPlace({ ws: route.ws, area: route.area, project: route.project ?? projectId, question: route.question });
  }, [route.ws, route.area, route.project, route.question, projectId]);
  // One import tray for the whole app.
  const [tray, setTray] = useState<{ files: File[]; prefer?: 'questionnaire' | 'knowledge' } | null>(null);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const onOpen = (e: Event) => setTray((e as CustomEvent<{ files: File[]; prefer?: 'questionnaire' | 'knowledge' }>).detail);
    window.addEventListener('attest:import', onOpen);
    return () => window.removeEventListener('attest:import', onOpen);
  }, []);
  const [keys, setKeys] = useState(false);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key === '?' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && !el.isContentEditable) { e.preventDefault(); setKeys((v) => !v); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const hasFiles = (e: React.DragEvent) => [...e.dataTransfer.types].includes('Files');

  return (
    <ToastHost>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-[8px] focus:bg-desk-3 focus:p-2">Skip to workspace</a>
      <div className="app-shell desk-bg"
        onDragOver={(e) => { if (ws && hasFiles(e)) { e.preventDefault(); setDragging(true); } }}
        onDragLeave={(e) => { if (e.currentTarget === e.target || !e.relatedTarget) setDragging(false); }}
        onDrop={(e) => { if (!ws || !hasFiles(e)) return; e.preventDefault(); setDragging(false); openImport([...e.dataTransfer.files], route.area === 'intake' ? 'questionnaire' : undefined); }}>
        {dragging && <div className="pointer-events-none fixed inset-0 z-40 grid place-items-center bg-desk/80" aria-hidden="true"><p className="doc rounded-[14px] border-2 border-dashed border-signal px-8 py-6 text-[22px] text-ink">Drop to import into {ws?.name}</p></div>}
        <header className="flex flex-wrap items-center gap-x-3 border-b border-line bg-[#0c161a]/90 px-4 lg:flex-nowrap xl:gap-x-5" style={{ minHeight: 52 }}>
          <a href="#/" className="flex items-center gap-2 py-3 text-[17px] font-bold tracking-[.01em] text-ink" aria-label="Attest — workspaces"><Mark /> Attest</a>
          <nav className="no-scrollbar order-last -mx-4 flex w-[calc(100%+2rem)] gap-x-4 overflow-x-auto px-4 [mask-image:linear-gradient(to_right,black_88%,transparent)] md:[mask-image:none] lg:order-none lg:mx-0 lg:w-auto lg:min-w-0 lg:px-0 xl:gap-x-5" aria-label="Primary">
            <button onClick={() => go({ area: 'home', ws: route.ws })} aria-current={route.area === 'home' ? 'page' : undefined}
              className={`shrink-0 whitespace-nowrap py-[15px] text-[14px] font-medium transition-colors ${route.area === 'home' ? 'text-ink shadow-[inset_0_-2px_var(--color-signal)]' : 'text-ink-2 hover:text-ink'}`}>Workspaces</button>
            {route.ws && AREAS.map((a) => (
              <button key={a.id} onClick={() => navTo(a.id)} aria-current={route.area === a.id ? 'page' : undefined}
                className={`shrink-0 whitespace-nowrap py-[15px] text-[14px] font-medium transition-colors ${route.area === a.id ? 'text-ink shadow-[inset_0_-2px_var(--color-signal)]' : 'text-ink-2 hover:text-ink'}`}>{a.label}</button>
            ))}
          </nav>
          {route.ws && workspaces && (
            <label className="order-last mb-2 flex min-w-0 items-center gap-2 text-[12.5px] text-ink-3 md:order-none md:mb-0">
              <span className="sr-only">Company workspace</span>
              <select className="w-full max-w-[min(260px,80vw)] truncate md:w-auto md:max-w-[170px] xl:max-w-[260px] rounded-[8px] border border-line-2 bg-desk px-2 py-1 text-[13px] text-ink" value={route.ws} onChange={(e) => go({ ws: e.target.value, area: 'knowledge', project: null, question: null, doc: null })}>
                {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </label>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-1.5 py-1.5">
            <PrivacyPill wsId={route.ws} />
            <button className="btn btn-quiet btn-sm" onClick={() => go({ area: 'settings', ws: route.ws })} aria-current={route.area === 'settings' ? 'page' : undefined}>Settings</button>
          </div>
        </header>
        <main id="main" className="workspace" tabIndex={-1}>
          <Suspense fallback={<div className="p-6"><Spinner label="Opening…" /></div>}>
            {route.area === 'home' && <Home workspaces={workspaces} />}
            {route.area === 'settings' && <Settings workspace={ws} />}
            {route.ws && !ws && workspaces && route.area !== 'settings' && route.area !== 'home' && <Home workspaces={workspaces} missing />}
            {ws && route.area === 'knowledge' && <Knowledge ws={ws} docId={route.doc} />}
            {ws && route.area === 'intake' && <Intake ws={ws} projects={projects} projectId={projectId} />}
            {ws && route.area === 'studio' && <Studio ws={ws} projects={projects} projectId={projectId} questionId={route.question} />}
            {ws && route.area === 'delivery' && <Delivery ws={ws} projects={projects} projectId={projectId} />}
          </Suspense>
        </main>
        <Dialog open={keys} onClose={() => setKeys(false)} title="Keyboard shortcuts">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
            {SHORTCUTS.map(([k, d]) => <Fragment key={d}><dt className="text-right">{k.split(' ').map((x) => <KBD key={x}>{x}</KBD>)}</dt><dd className="text-ink-2">{d}</dd></Fragment>)}
          </dl>
        </Dialog>
        {ws && <ImportTray ws={ws} files={tray?.files ?? []} prefer={tray?.prefer} open={!!tray} onClose={() => setTray(null)} />}
      </div>
    </ToastHost>
  );
}
