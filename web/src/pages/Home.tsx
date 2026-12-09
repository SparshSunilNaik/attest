import { useState } from 'react';
import { api } from '../lib/api.ts';
import { go, useResource } from '../lib/hooks.ts';
import { fmtDate } from '../lib/format.ts';
import type { Workspace } from '../lib/types.ts';
import { ErrorNote, Spinner, useAction } from '../components/ui.tsx';

export function Home({ workspaces, missing }: { workspaces: Workspace[] | null; missing?: boolean }) {
  const { busy, run } = useAction();
  const [name, setName] = useState('');
  const [products, setProducts] = useState('');
  const [reviewer, setReviewer] = useState('');
  const { data: system } = useResource<{ dataDir: string; encryption: string; network: string }>('/system');

  const create = () => run('create', async () => {
    const w = await api.post<Workspace>('/workspaces', { name, products: products.split(',').map((p) => p.trim()).filter(Boolean), reviewerName: reviewer });
    go({ ws: w.id, area: 'knowledge' });
  });
  const sample = () => run('sample', async () => {
    const r = await api.post<{ workspace: Workspace }>('/workspaces/sample');
    go({ ws: r.workspace.id, area: 'knowledge' });
  }, 'Sample company created. Its documents are being indexed.');

  return (
    <div className="stack-on-narrow grid h-full grid-cols-[minmax(0,1fr)_380px] gap-4 p-4">
      <section className="sheet pane flex flex-col">
        <div className="border-b border-rule px-8 pb-5 pt-8">
          <h1 className="doc max-w-[30ch] text-[30px] leading-tight">Every answer. Backed by evidence.</h1>
          <p className="mt-2 max-w-[64ch] text-[14px] text-ink-2">
            Answer RFPs and security questionnaires from your own documents. Attest shows what supports each answer, what is uncertain, and whether a person approved that exact wording. Everything stays on this computer.
          </p>
          {missing && <p className="mt-3 text-[13px] text-conf">That workspace no longer exists. Choose another one below.</p>}
        </div>
        <div className="px-8 py-5">
          <h2 className="mb-3 text-[13px] font-semibold text-ink-2">Company workspaces</h2>
          {!workspaces && <Spinner label="Loading" />}
          {workspaces?.length === 0 && <p className="text-[13px] text-ink-2">No workspaces yet. Create one, or open the fictional sample company to see the full workflow.</p>}
          <ul className="divide-y divide-rule-2 border-y border-rule-2">
            {workspaces?.map((w) => (
              <li key={w.id}>
                <button className="grid w-full grid-cols-[1fr_auto] items-center gap-4 px-2 py-3 text-left hover:bg-sheet-2" onClick={() => go({ ws: w.id, area: 'knowledge' })}>
                  <span>
                    <span className="doc block text-[17px]">{w.name}</span>
                    <span className="text-[12px] text-ink-2">{w.products.length ? w.products.join(', ') : 'No products listed'} · updated {fmtDate(w.updatedAt)}</span>
                  </span>
                  <span className="text-right text-[12px] text-ink-2">
                    {w.counts.sources} sources · {w.counts.projects} questionnaires<br />{w.counts.approved} of {w.counts.questions} answers approved
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <aside className="flex flex-col gap-4">
        <section className="sheet p-5">
          <h2 className="mb-3 text-[15px] font-semibold">New company workspace</h2>
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void create(); }}>
            <label className="label">Company name<input className="field mt-1" required value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="label">Products (comma-separated, optional)<input className="field mt-1" value={products} onChange={(e) => setProducts(e.target.value)} placeholder="e.g. Core platform, Mobile app" /></label>
            <label className="label">Your name as reviewer<input className="field mt-1" value={reviewer} onChange={(e) => setReviewer(e.target.value)} placeholder="Recorded on every approval" /></label>
            <button className="btn btn-primary self-start" disabled={!name.trim() || busy === 'create'}>Create workspace</button>
          </form>
        </section>
        <section className="sheet p-5">
          <h2 className="text-[15px] font-semibold">Try it with a sample company</h2>
          <p className="mt-1 text-[13px] text-ink-2">Velloran Software is entirely fictional. Its documents include a superseded policy, a genuine conflict and an old answer with no current proof.</p>
          <button className="btn mt-3" onClick={() => void sample()} disabled={busy === 'sample'}>{busy === 'sample' ? 'Creating…' : 'Open the sample company'}</button>
        </section>
        <section className="p-1 text-[12px] leading-relaxed text-ink-2">
          <p><b className="text-ink">Where your data lives.</b> {system ? <>Private folder <span className="loc break-all">{system.dataDir}</span>. {system.encryption}</> : '…'}</p>
          <p className="mt-2">{system?.network}</p>
        </section>
        <ErrorNote error={null} />
      </aside>
    </div>
  );
}
