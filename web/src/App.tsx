import { useEffect, useState } from 'react';
import { go, useResource, useRoute } from './lib/hooks.ts';
import type { ModelStatus, Project, Workspace } from './lib/types.ts';
import { ToastHost } from './components/ui.tsx';
import { Home } from './pages/Home.tsx';
import { Knowledge } from './pages/Knowledge.tsx';
import { Intake } from './pages/Intake.tsx';
import { Studio } from './pages/Studio.tsx';
import { Delivery } from './pages/Delivery.tsx';
import { Settings } from './pages/Settings.tsx';

const AREAS = [
  { id: 'knowledge', label: 'Knowledge', key: '1' },
  { id: 'intake', label: 'Intake', key: '2' },
  { id: 'studio', label: 'Response Studio', key: '3' },
  { id: 'delivery', label: 'Delivery', key: '4' },
] as const;

function Mark() {
  return (
    <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="13.5" fill="none" stroke="#fff" strokeOpacity=".75" strokeWidth="2" strokeDasharray="3 2" />
      <path d="M10 16.5l4 4 8-9" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ModelChip() {
  const { data } = useResource<ModelStatus>('/model/status', { poll: 30000 });
  const route = useRoute();
  const state = !data ? 'Checking local model…' : !data.reachable ? 'AI off — Ollama not running' : !data.chatModel ? 'AI off — no model selected' : !data.chatModelAvailable ? 'AI off — model not installed' : `Local AI: ${data.chatModel}`;
  const on = !!data?.reachable && data.chatModelAvailable;
  return (
    <button className="flex items-center gap-2 rounded-[3px] px-2 py-1 text-[12px] text-[#c9d4cd] hover:bg-white/10" onClick={() => go({ area: 'settings', ws: route.ws })} title="Local model settings. Attest works without AI.">
      <span className="h-2 w-2 rounded-full" style={{ background: on ? '#7fd3a0' : '#8b958f' }} aria-hidden="true" />
      {state}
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

  return (
    <ToastHost>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-sheet focus:p-2">Skip to workspace</a>
      <div className="app-shell">
        <header className="guilloche flex flex-wrap items-center gap-x-6 gap-y-1 bg-ink px-4 text-[#e6ece7]">
          <a href="#/" className="flex items-center gap-2 py-3 font-serif text-[19px] font-semibold tracking-[.01em] text-white" aria-label="Attest home">
            <Mark /> Attest
          </a>
          {route.ws && (
            <label className="flex items-center gap-2 text-[12px] text-[#a9b7af]">
              <span className="sr-only">Company workspace</span>
              <select className="max-w-[min(300px,70vw)] rounded-[3px] border border-white/20 bg-transparent px-2 py-1 text-[13px] text-white" value={route.ws} onChange={(e) => go({ ws: e.target.value, area: 'knowledge', project: null, question: null, doc: null })}>
                {(workspaces ?? []).map((w) => <option key={w.id} value={w.id} className="text-ink">{w.name}</option>)}
              </select>
            </label>
          )}
          {route.ws && (
            <nav className="flex flex-wrap gap-x-5" aria-label="Workspaces">
              {AREAS.map((a) => (
                <button key={a.id} onClick={() => navTo(a.id)} aria-current={route.area === a.id ? 'page' : undefined}
                  className={`py-3.5 text-[13.5px] ${route.area === a.id ? 'text-white shadow-[inset_0_-2px_#fff]' : 'text-[#a9b7af] hover:text-white'}`}>
                  {a.label}
                </button>
              ))}
            </nav>
          )}
          <div className="ml-auto flex items-center gap-2">
            <ModelChip />
            <button className="rounded-[3px] px-2 py-1 text-[12px] text-[#c9d4cd] hover:bg-white/10" onClick={() => go({ area: 'settings', ws: route.ws })}>Settings</button>
          </div>
        </header>
        <main id="main" className="workspace">
          {route.area === 'home' && <Home workspaces={workspaces} />}
          {route.area === 'settings' && <Settings workspace={ws} />}
          {route.ws && !ws && workspaces && route.area !== 'settings' && <Home workspaces={workspaces} missing />}
          {ws && route.area === 'knowledge' && <Knowledge ws={ws} docId={route.doc} />}
          {ws && route.area === 'intake' && <Intake ws={ws} projects={projects} projectId={projectId} />}
          {ws && route.area === 'studio' && <Studio ws={ws} projects={projects} projectId={projectId} questionId={route.question} />}
          {ws && route.area === 'delivery' && <Delivery ws={ws} projects={projects} projectId={projectId} />}
        </main>
      </div>
    </ToastHost>
  );
}
