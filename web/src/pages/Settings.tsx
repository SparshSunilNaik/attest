import { useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { go, useResource } from '../lib/hooks.ts';
import { fmtBytes, fmtDateTime } from '../lib/format.ts';
import type { ModelStatus, Workspace } from '../lib/types.ts';
import { Spinner, useAction } from '../components/ui.tsx';

export function Settings({ workspace }: { workspace: Workspace | null }) {
  const { data: status, reload } = useResource<ModelStatus>('/model/status');
  const { data: backups } = useResource<{ name: string; size: number; createdAt: string }[]>('/backups');
  const { busy, run } = useAction();
  const [verify, setVerify] = useState<Record<string, { ok: boolean; problems: string[]; files: number; integrity: string }>>({});
  const [reviewer, setReviewer] = useState(workspace?.reviewerName ?? '');
  const [products, setProducts] = useState(workspace?.products.join(', ') ?? '');
  useEffect(() => { setReviewer(workspace?.reviewerName ?? ''); setProducts(workspace?.products.join(', ') ?? ''); }, [workspace]);
  const chatModels = status?.models.filter((m) => !m.remote && !m.embedding) ?? [];
  const embedModels = status?.models.filter((m) => !m.remote && m.embedding) ?? [];
  const setModel = (body: Record<string, unknown>) => run('model', () => api.put('/model/settings', body), 'Model settings saved.');

  return (
    <div className="stack-on-narrow grid h-full grid-cols-3 gap-4 p-4">
      <section className="sheet pane p-5">
        <h1 className="text-[16px] font-semibold">Local model</h1>
        <p className="mt-1 text-[13px] text-ink-2">Attest works fully without AI: import, extraction, evidence search, evidence-quoted drafts, review and export never need a model. An optional model running in Ollama on this Mac can draft answers. Attest never downloads models and never uses cloud models.</p>
        {!status ? <Spinner label="Checking Ollama" /> : (
          <div className="mt-4 flex flex-col gap-3 text-[13px]">
            <p><b>Ollama:</b> {status.reachable ? `running (version ${status.version}) at ${status.url}` : status.error ?? 'not reachable'}</p>
            {status.reachable && !chatModels.length && <p className="rounded-[3px] bg-part-bg p-3 text-part">No local chat models are installed. Install one yourself with Ollama (for example <span className="loc">ollama pull qwen3:8b</span>) if you want AI drafting. Attest will not download it for you.</p>}
            {status.models.some((m) => m.remote) && <p className="text-ink-2">Cloud-proxied models are hidden: they would send your documents off this machine.</p>}
            <label className="label">Drafting model
              <select className="field mt-1" value={status.chatModel ?? ''} onChange={(e) => void setModel({ chatModel: e.target.value || null })} disabled={!chatModels.length && !status.chatModel}>
                <option value="">None — draft without AI</option>
                {status.chatModel && !chatModels.some((m) => m.name === status.chatModel) && <option value={status.chatModel}>{status.chatModel} (not installed)</option>}
                {chatModels.map((m) => <option key={m.name} value={m.name}>{m.name} {m.parameterSize ? `· ${m.parameterSize}` : ''} {m.sizeBytes ? `· ${fmtBytes(m.sizeBytes)}` : ''}</option>)}
              </select>
            </label>
            <label className="label">Embedding model for semantic search (optional)
              <select className="field mt-1" value={status.embeddingModel ?? ''} onChange={(e) => void setModel({ embedModel: e.target.value || null })}>
                <option value="">None</option>
                {embedModels.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={status.semanticEnabled} disabled={!status.embeddingModel} onChange={(e) => void setModel({ semanticEnabled: e.target.checked })} /> Combine keyword and semantic search</label>
            <button className="btn self-start" onClick={() => void reload()}>Check again</button>
          </div>
        )}
      </section>
      <section className="sheet pane p-5">
        <h2 className="text-[16px] font-semibold">Workspace</h2>
        {!workspace ? <p className="mt-2 text-[13px] text-ink-2">Open a company workspace to change its reviewer and products.</p> : (
          <form className="mt-3 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void run('ws', () => api.patch(`/workspaces/${workspace.id}`, { reviewerName: reviewer, products: products.split(',').map((p) => p.trim()).filter(Boolean) }), 'Workspace saved.'); }}>
            <p className="doc text-[17px]">{workspace.name}</p>
            <label className="label">Reviewer name (recorded on approvals)<input className="field mt-1" value={reviewer} onChange={(e) => setReviewer(e.target.value)} /></label>
            <label className="label">Products (comma-separated)<input className="field mt-1" value={products} onChange={(e) => setProducts(e.target.value)} /></label>
            <p className="text-[12px] text-ink-2">Approvals made in Attest are local records by your company. They are not external certification.</p>
            <button className="btn btn-primary self-start" disabled={busy === 'ws'}>Save workspace</button>
            <hr className="my-2 border-rule" />
            <button type="button" className="btn btn-danger self-start" onClick={() => {
              if (confirm(`Permanently delete "${workspace.name}", its sources, questionnaires, answers and managed file copies? This cannot be undone. Make a backup first if unsure.`)) void run('del', async () => { await api.del(`/workspaces/${workspace.id}`); go({ area: 'home', ws: null }); }, 'Workspace deleted.');
            }}>Delete this workspace…</button>
          </form>
        )}
      </section>
      <section className="sheet pane p-5">
        <h2 className="text-[16px] font-semibold">Backups</h2>
        <p className="mt-1 text-[13px] text-ink-2">A backup is one ZIP with a consistent database snapshot, every managed source file and exports, plus SHA-256 checksums. It contains private data: keep it somewhere safe. Restore with <span className="loc">pnpm backup restore &lt;file&gt; &lt;empty folder&gt;</span>.</p>
        <button className="btn btn-primary mt-3" disabled={busy === 'backup'} onClick={() => void run('backup', () => api.post('/backups'), 'Backup created.')}>{busy === 'backup' ? 'Creating backup…' : 'Create backup now'}</button>
        <ul className="mt-4 divide-y divide-rule-2 text-[13px]">
          {backups?.map((b) => (
            <li key={b.name} className="py-2">
              <div className="loc break-all">{b.name}</div>
              <div className="flex items-center justify-between text-[12px] text-ink-2">
                <span>{fmtDateTime(b.createdAt)} · {fmtBytes(b.size)}</span>
                <button className="btn btn-quiet px-2 py-0.5" onClick={() => void run('v' + b.name, async () => { const r = await api.post<{ ok: boolean; problems: string[]; files: number; integrity: string }>('/backups/verify', { name: b.name }); setVerify((v) => ({ ...v, [b.name]: r })); })}>Verify</button>
              </div>
              {verify[b.name] && <p className={`text-[12px] ${verify[b.name]!.ok ? 'text-sup' : 'text-conf'}`}>{verify[b.name]!.ok ? `Verified: ${verify[b.name]!.files} files match their checksums; database integrity ${verify[b.name]!.integrity}.` : verify[b.name]!.problems.join('; ')}</p>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
