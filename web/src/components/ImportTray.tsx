import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.ts';
import { go } from '../lib/hooks.ts';
import { AUTHORITY, fmtBytes } from '../lib/format.ts';
import type { Project, Workspace } from '../lib/types.ts';
import { suggest, suggestAll, type Destination } from '../lib/workflow.ts';
import { Dialog, useAction } from './ui.tsx';

/**
 * One import for everything (Session 04): knowledge sources and client questionnaires in a single list, each file
 * with its own destination. Knowledge files default to Unreviewed: suggestions from file names are shown, never
 * applied until the user chooses "Use suggestions" or picks a type, and every row stays visible before importing.
 * Nothing is sent anywhere; files are copied into the local data folder.
 */
const DESTS: Destination[] = ['approved_policy', 'approved_spec', 'approved_response', 'unreviewed', 'superseded', 'questionnaire'];
const DEST_LABEL = (d: Destination) => (d === 'questionnaire' ? 'Client questionnaire' : AUTHORITY[d].label);
const ACCEPT = '.pdf,.docx,.xlsx,.csv,.txt,.md';


interface Row { file: File; dest: Destination; suggestion: ReturnType<typeof suggest>; result?: { ok: boolean; text: string }; picked?: boolean }

/** Opened from any screen: "Import" buttons, or files dropped anywhere in a workspace (see App). */
export function ImportTray({ ws, files, open, onClose, prefer }: { ws: Workspace; files: File[]; open: boolean; onClose: () => void; prefer?: 'questionnaire' | 'knowledge' }) {
  const { busy, run } = useAction();
  const [rows, setRows] = useState<Row[]>([]);
  const [done, setDone] = useState<{ projects: Project[]; knowledge: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    setDone(null);
    const sugg = suggestAll(files.map((f) => f.name));
    setRows(files.map((file, i) => {
      const s = sugg[i] ?? null;
      // Questionnaires are unambiguous to route; knowledge stays Unreviewed until the user decides.
      const dest: Destination = prefer === 'questionnaire' || s?.dest === 'questionnaire' ? 'questionnaire' : 'unreviewed';
      return { file, dest, suggestion: s };
    }));
  }, [open, files, prefer]);
  const add = (list: FileList | null) => setRows((r) => {
    const all = [...r.map((x) => x.file), ...(list ?? [])];
    const sugg = suggestAll(all.map((f) => f.name));
    return all.map((file, i) => r[i] ? { ...r[i]!, suggestion: r[i]!.result ? r[i]!.suggestion : sugg[i] ?? null } : { file, dest: (prefer === 'questionnaire' || suggest(file.name)?.dest === 'questionnaire' ? 'questionnaire' : 'unreviewed') as Destination, suggestion: sugg[i] ?? null });
  });
  const pending = useMemo(() => rows.filter((r) => !r.result), [rows]);
  const hasSuggestions = pending.some((r) => r.suggestion && r.suggestion.dest !== r.dest);
  const set = (i: number, dest: Destination) => setRows((r) => r.map((x, k) => (k === i ? { ...x, dest } : x)));
  const picked = pending.filter((r) => r.picked).length;
  const setPicked = (dest: Destination) => setRows((r) => r.map((x) => (x.picked && !x.result ? { ...x, dest, picked: false } : x)));

  const submit = () => run('import', async () => {
    const projects: Project[] = [];
    let knowledge = 0;
    const next = [...rows];
    for (let i = 0; i < next.length; i++) {
      const r = next[i]!;
      if (r.result) continue;
      try {
        if (r.dest === 'questionnaire') {
          const name = r.file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase()).slice(0, 120);
          const p = await api.post<Project>(`/workspaces/${ws.id}/projects`, { name });
          await api.upload(`/workspaces/${ws.id}/projects/${p.id}/questionnaire`, r.file);
          projects.push(p);
          next[i] = { ...r, result: { ok: true, text: `Questionnaire “${name}” created; extracting questions…` } };
        } else {
          const res = await api.upload<{ deduplicated: boolean }>(`/workspaces/${ws.id}/documents`, r.file, { authority: r.dest });
          knowledge++;
          next[i] = { ...r, result: { ok: true, text: res.deduplicated ? 'Already in the vault (identical file); kept the existing copy' : `Imported as ${DEST_LABEL(r.dest)}; indexing…` } };
        }
      } catch (e) { next[i] = { ...r, result: { ok: false, text: (e as Error).message } }; }
      setRows([...next]);
    }
    setDone({ projects, knowledge });
  });

  const failed = rows.filter((r) => r.result && !r.result.ok);
  const unreviewedCount = rows.filter((r) => r.result?.ok && r.dest === 'unreviewed').length;
  return (
    <Dialog open={open} onClose={onClose} title="Import files" wide
      footer={done ? (
        <>
          {done.projects[0] && <button className="btn btn-primary" onClick={() => { onClose(); go({ ws: ws.id, area: 'intake', project: done.projects[0]!.id }); }}>Check the questions</button>}
          {!done.projects[0] && <button className="btn btn-primary" onClick={() => { onClose(); go({ ws: ws.id, area: 'knowledge' }); }}>Go to the knowledge vault</button>}
          <button className="btn btn-quiet" onClick={onClose}>Close</button>
        </>
      ) : (
        <>
          <button className="btn btn-primary" disabled={!pending.length || busy === 'import'} aria-busy={busy === 'import'} onClick={() => void submit()}>{busy === 'import' ? 'Importing…' : `Import ${pending.length} file${pending.length === 1 ? '' : 's'}`}</button>
          <button className="btn btn-quiet" onClick={onClose}>Cancel</button>
        </>
      )}>
      <div className="flex flex-col gap-3">
        <p className="text-[13px] text-ink-2">Choose what each file is. <b className="font-semibold text-ink">Only approved policies and specifications can prove an answer</b>; everything else stays visible as context. Files are copied into this computer’s Attest folder and never sent anywhere.</p>
        {rows.length === 0 ? (
          <label className="flex min-h-[140px] cursor-pointer flex-col items-center justify-center rounded-[12px] border-2 border-dashed border-line-2 bg-desk p-4 text-center text-[13px] text-ink-2 hover:border-signal">
            <input type="file" multiple className="sr-only" accept={ACCEPT} onChange={(e) => add(e.target.files)} />
            <span className="doc text-[17px] text-ink">Choose files, or drop them here</span>
            Policies, specifications, past answers and the client’s questionnaire: PDF, DOCX, XLSX, CSV, TXT or Markdown.
          </label>
        ) : (
          <>
            {hasSuggestions && !done && (
              <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-line-2 px-3 py-2 text-[12.5px]">
                <span className="text-ink-2">Attest can suggest a type from each file name. Check the list after applying.</span>
                <button className="btn btn-sm" onClick={() => setRows((r) => r.map((x) => (x.result || !x.suggestion ? x : { ...x, dest: x.suggestion.dest })))}>Use suggestions</button>
              </div>
            )}
            {!done && (
              <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-2">
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={pending.length > 0 && picked === pending.length} onChange={(e) => setRows((r) => r.map((x) => (x.result ? x : { ...x, picked: e.target.checked })))} /> Select all</label>
                {picked > 0 && (
                  <label className="flex items-center gap-1.5">Set {picked} selected to
                    <select className="field py-1 text-[12.5px]" value="" onChange={(e) => { if (e.target.value) setPicked(e.target.value as Destination); }}>
                      <option value="">Choose…</option>
                      {DESTS.map((d) => <option key={d} value={d}>{DEST_LABEL(d)}</option>)}
                    </select>
                  </label>
                )}
              </div>
            )}
            <ul className="pane max-h-[46vh] divide-y divide-line rounded-[10px] border border-line" aria-label="Files to import">
              {rows.map((r, i) => (
                <li key={`${r.file.name}-${i}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2">
                  <input type="checkbox" aria-label={`Select ${r.file.name}`} disabled={!!r.result} checked={!!r.picked} onChange={(e) => setRows((x) => x.map((y, k) => (k === i ? { ...y, picked: e.target.checked } : y)))} />
                  <span className="min-w-0">
                    <span className="block truncate text-[13.5px] text-ink" title={r.file.name}>{r.file.name}</span>
                    <span className="block text-[11.5px] text-ink-3">{fmtBytes(r.file.size)}{r.suggestion && !r.result ? ` · ${r.suggestion.why}${r.suggestion.dest === r.dest ? '' : ` (suggested: ${DEST_LABEL(r.suggestion.dest)})`}` : ''}</span>
                    {r.result && <span className={`block text-[12px] ${r.result.ok ? 'text-ok' : 'text-bad'}`} role={r.result.ok ? undefined : 'alert'}>{r.result.text}</span>}
                  </span>
                  {r.result ? null : (
                    <span className="flex items-center gap-1.5">
                      <label className="sr-only" htmlFor={`dest-${i}`}>What is {r.file.name}?</label>
                      <select id={`dest-${i}`} className="field py-1 text-[12.5px]" value={r.dest} onChange={(e) => set(i, e.target.value as Destination)}>
                        <optgroup label="Knowledge">{DESTS.filter((d) => d !== 'questionnaire').map((d) => <option key={d} value={d}>{DEST_LABEL(d)}</option>)}</optgroup>
                        <option value="questionnaire">Client questionnaire</option>
                      </select>
                      <button className="btn btn-quiet btn-sm px-2" aria-label={`Remove ${r.file.name} from the list`} onClick={() => setRows((x) => x.filter((_, k) => k !== i))}>✕</button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {!done && <label className="self-start text-[12.5px] text-signal underline-offset-2 hover:underline cursor-pointer"><input type="file" multiple className="sr-only" accept={ACCEPT} onChange={(e) => add(e.target.files)} />Add more files</label>}
            {done && (
              <div className="rounded-[10px] bg-desk-3 px-3 py-2 text-[12.5px] text-ink-2" role="status">
                {done.knowledge > 0 && <p>{done.knowledge} knowledge file{done.knowledge === 1 ? '' : 's'} imported.{unreviewedCount ? ` ${unreviewedCount} ${unreviewedCount === 1 ? 'is' : 'are'} Unreviewed: they cannot prove an answer until you change the type (open the file in the vault).` : ''}</p>}
                {done.projects.length > 0 && <p>{done.projects.length} questionnaire{done.projects.length === 1 ? '' : 's'} created. Next: check the extracted questions, then answer them.</p>}
                {failed.length > 0 && <p className="text-bad">{failed.length} file{failed.length === 1 ? '' : 's'} could not be imported; the reason is shown on each.</p>}
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
