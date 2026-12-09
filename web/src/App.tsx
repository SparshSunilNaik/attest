import { lazy, Suspense, useEffect, useState } from 'react';
import { go, useResource, useRoute } from './lib/hooks.ts';
import type { AiStatus, Project, Workspace } from './lib/types.ts';
import { Spinner, ToastHost } from './components/ui.tsx';
import { Home } from './pages/Home.tsx';
import { Mark } from './components/Mark.tsx';

const Knowledge = lazy(() => import('./pages/Knowledge.tsx').then((m) => ({ default: m.Knowledge })));
const Intake = lazy(() => import('./pages/Intake.tsx').then((m) => ({ default: m.Intake })));
const Studio = lazy(() => import('./pages/Studio.tsx').then((m) => ({ default: m.Studio })));
const Delivery = lazy(() => import('./pages/Delivery.tsx').then((m) => ({ default: m.Delivery })));
const Settings = lazy(() => import('./pages/Settings.tsx').then((m) => ({ default: m.Settings })));

const AREAS = [
  { id: 'knowledge', label: 'Knowledge' },
  { id: 'intake', label: 'Intake' },
  { id: 'studio', label: 'Response Studio' },
  { id: 'delivery', label: 'Delivery' },
] as const;

/** Always-visible statement of where AI processing can happen. */
function PrivacyPill({ wsId }: { wsId: string | null }) {
  const { data } = useResource<AiStatus>('/ai/status', { poll: 60000 });
  const connected = data?.mode === 'connected';
  const label = !data ? 'Checking…' : connected ? `Connected · ${data.openrouter.model ?? 'no model'}` : data.provider === 'ollama' ? 'Private · local model' : 'Private mode';
  return (
    <button className="flex items-center gap-2 rounded-full border px-3 py-1 text-[12.5px] transition-colors hover:bg-desk-3" style={{ borderColor: connected ? 'var(--color-review)' : 'var(--color-line-2)', color: connected ? 'var(--color-review)' : 'var(--color-ink-2)' }}
      onClick={() => go({ area: 'settings', ws: wsId })} title={connected ? 'Connected mode: selected questions and evidence can be sent to OpenRouter when you choose to.' : 'Private mode: no document content leaves this computer.'}>
      <span className="h-2 w-2 rounded-full" style={{ background: connected ? 'var(--color-review)' : 'var(--color-ok)' }} aria-hidden="true" />
      {label}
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

  return (
    <ToastHost>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-[8px] focus:bg-desk-3 focus:p-2">Skip to workspace</a>
      <div className="app-shell desk-bg">
        <header className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-line bg-[#0c161a]/90 px-4" style={{ minHeight: 52 }}>
          <a href="#/" className="flex items-center gap-2 py-3 text-[17px] font-bold tracking-[.01em] text-ink" aria-label="Attest — workspaces"><Mark /> Attest</a>
          <nav className="flex flex-wrap gap-x-5" aria-label="Primary">
            <button onClick={() => go({ area: 'home', ws: route.ws })} aria-current={route.area === 'home' ? 'page' : undefined}
              className={`py-[15px] text-[14px] font-medium transition-colors ${route.area === 'home' ? 'text-ink shadow-[inset_0_-2px_var(--color-signal)]' : 'text-ink-2 hover:text-ink'}`}>Workspaces</button>
            {route.ws && AREAS.map((a) => (
              <button key={a.id} onClick={() => navTo(a.id)} aria-current={route.area === a.id ? 'page' : undefined}
                className={`py-[15px] text-[14px] font-medium transition-colors ${route.area === a.id ? 'text-ink shadow-[inset_0_-2px_var(--color-signal)]' : 'text-ink-2 hover:text-ink'}`}>{a.label}</button>
            ))}
          </nav>
          {route.ws && workspaces && (
            <label className="flex items-center gap-2 text-[12.5px] text-ink-3">
              <span className="sr-only">Company workspace</span>
              <select className="max-w-[min(260px,55vw)] truncate rounded-[8px] border border-line-2 bg-desk px-2 py-1 text-[13px] text-ink" value={route.ws} onChange={(e) => go({ ws: e.target.value, area: 'knowledge', project: null, question: null, doc: null })}>
                {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </label>
          )}
          <div className="ml-auto flex items-center gap-2 py-1.5">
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
      </div>
    </ToastHost>
  );
}
