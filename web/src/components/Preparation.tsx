import { api } from '../lib/api.ts';
import { go, useResource } from '../lib/hooks.ts';
import type { Workspace } from '../lib/types.ts';
import { useAction } from './ui.tsx';
import { openImport } from '../lib/workflow.ts';

/**
 * Workspace preparation (Session 03): what to do next, shown where a workspace is still empty or sparse.
 * Every status here comes from the workspace itself; nothing is invented. The illustration uses the product's own
 * objects (a source page, a questionnaire, an answer with citation markers and the approval seal) with no text,
 * so it cannot be mistaken for real content.
 */
export interface Coverage {
  sources: { total: number; currentApproved: number; expired: number; unreviewed: number };
  topics: { id: string; label: string; status: 'evidenced' | 'missing'; statements: number; of: number; example: { documentName: string; passageId: number } | null; owner: string }[];
}

export function useCoverage(ws: Workspace | null) {
  return useResource<Coverage>(ws ? `/workspaces/${ws.id}/coverage` : null);
}

/** Three product objects joined by the evidence thread. Decorative; hidden from assistive technology. */
export function EvidencePath({ compact = false }: { compact?: boolean }) {
  const h = compact ? 120 : 160;
  return (
    <svg viewBox="0 0 520 160" width="100%" height={h} aria-hidden="true" className="block max-w-[560px]" role="presentation">
      <defs>
        <filter id="pp-shadow" x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="0" dy="6" stdDeviation="7" floodColor="#000" floodOpacity=".45" /></filter>
      </defs>
      {/* Source page */}
      <g filter="url(#pp-shadow)"><rect x="14" y="18" width="118" height="128" rx="6" fill="var(--color-paper)" /></g>
      {[38, 50, 62, 74].map((y, i) => <rect key={y} x="28" y={y} width={i === 1 ? 66 : 90} height="5" rx="2.5" fill="#c9ccc4" />)}
      <rect x="26" y="88" width="94" height="16" rx="3" fill="var(--color-signal)" opacity=".28" />
      <rect x="30" y="94" width="80" height="5" rx="2.5" fill="#8a8f86" />
      {[114, 126].map((y) => <rect key={y} x="28" y={y} width="78" height="5" rx="2.5" fill="#c9ccc4" />)}
      {/* Questionnaire */}
      <g filter="url(#pp-shadow)"><rect x="200" y="30" width="120" height="104" rx="6" fill="var(--color-desk-3)" stroke="var(--color-line-2)" /></g>
      {[48, 70, 92, 114].map((y, i) => (
        <g key={y}><rect x="214" y={y - 5} width="10" height="10" rx="2" fill="none" stroke={i === 1 ? 'var(--color-signal)' : 'var(--color-line-2)'} strokeWidth="1.5" /><rect x="232" y={y - 2.5} width={i === 1 ? 70 : 56} height="5" rx="2.5" fill={i === 1 ? 'var(--color-ink-2)' : 'var(--color-line-2)'} /></g>
      ))}
      {/* Answer with citation and seal */}
      <g filter="url(#pp-shadow)"><rect x="384" y="22" width="124" height="120" rx="6" fill="var(--color-paper)" /></g>
      {[44, 56, 68].map((y, i) => <rect key={y} x="398" y={y} width={i === 2 ? 54 : 92} height="5" rx="2.5" fill="#8a8f86" />)}
      <rect x="456" y="64" width="14" height="12" rx="3" fill="var(--color-signal)" opacity=".85" />
      <circle cx="476" cy="112" r="17" fill="none" stroke="var(--color-signal)" strokeWidth="1.5" strokeDasharray="3 3" />
      <circle cx="476" cy="112" r="4" fill="var(--color-signal)" />
      {/* Evidence thread: source passage → question → answer citation */}
      <path className="thread-draw" d="M 120 96 C 165 96, 165 70, 214 70" fill="none" stroke="var(--color-signal)" strokeWidth="1.6" />
      <path className="thread-draw" d="M 302 70 C 350 70, 350 70, 456 70" fill="none" stroke="var(--color-signal)" strokeWidth="1.6" strokeDasharray="4 4" />
    </svg>
  );
}

/** Next steps for a workspace, each with its real status. */
export function PreparationSteps({ ws, sources, questionnaires, onImport }: { ws: Workspace; sources: number; questionnaires: number; onImport?: () => void }) {
  const steps = [
    { n: 1, title: 'Add the company’s knowledge', done: sources > 0, detail: sources ? `${sources} source${sources === 1 ? '' : 's'} in the vault` : 'Policies, specifications, past answers', action: onImport ? <button className="btn btn-sm" onClick={onImport}>Import files</button> : <button className="btn btn-sm" onClick={() => go({ ws: ws.id, area: 'knowledge' })}>Open the vault</button> },
    { n: 2, title: 'Import the client’s questionnaire', done: questionnaires > 0, detail: questionnaires ? `${questionnaires} questionnaire${questionnaires === 1 ? '' : 's'}` : ws.isSample ? 'The sample includes a fictional client workbook' : 'XLSX, DOCX, PDF or CSV', action: ws.isSample ? <SampleQuestionnaire ws={ws} /> : <button className="btn btn-sm" onClick={() => openImport([], 'questionnaire')}>Import questionnaire</button> },
    { n: 3, title: 'Answer with evidence, then approve', done: false, detail: questionnaires ? 'Ready in Answers' : 'Opens once a questionnaire is imported', action: questionnaires ? <button className="btn btn-sm" onClick={() => go({ ws: ws.id, area: 'studio' })}>Start answering</button> : null },
  ];
  return (
    <ol className="grid gap-2" aria-label="Preparing this workspace">
      {steps.map((s) => (
        <li key={s.n} className={`flex items-center gap-3 rounded-[12px] border px-3 py-2.5 ${s.done ? 'border-line' : 'border-line-2 bg-desk-3'}`}>
          <span aria-hidden="true" className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[12px] font-semibold ${s.done ? 'bg-ok/20 text-ok' : 'border border-line-2 text-ink-2'}`}>{s.done ? '✓' : s.n}</span>
          <span className="min-w-0 flex-1"><span className="block text-[13.5px] text-ink">{s.title}<span className="sr-only">{s.done ? ' (done)' : ''}</span></span><span className="block text-[12px] text-ink-3">{s.detail}</span></span>
          {!s.done && s.action}
        </li>
      ))}
    </ol>
  );
}

/** Which routine questionnaire topics current approved sources already state, computed from this vault. */
export function TopicCoverage({ coverage, onSearch }: { coverage: Coverage; onSearch?: (q: string) => void }) {
  const have = coverage.topics.filter((t) => t.status === 'evidenced').length;
  return (
    <section aria-label="Topic coverage">
      <h3 className="text-[13.5px] font-semibold text-ink">Common questionnaire topics</h3>
      <p className="mt-0.5 text-[12px] text-ink-3">{have} of {coverage.topics.length} have a statement in a current, approved source. Checked from this vault’s own text.</p>
      <ul className="mt-2 space-y-1">
        {coverage.topics.map((t) => (
          <li key={t.id} className="flex items-start gap-2 text-[12.5px]">
            <span aria-hidden="true" className="mt-[5px] inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: t.status === 'evidenced' ? 'var(--color-ok)' : 'transparent', border: t.status === 'evidenced' ? 'none' : '1.5px solid var(--color-ink-3)' }} />
            <span className="min-w-0">
              {t.status === 'evidenced' && onSearch ? <button className="text-left text-ink underline-offset-2 hover:underline" onClick={() => onSearch(t.label)}>{t.label}</button> : <span className={t.status === 'evidenced' ? 'text-ink' : 'text-ink-2'}>{t.label}</span>}
              <span className="sr-only">{t.status === 'evidenced' ? ': evidenced' : ': no approved statement yet'}</span>
              <span className="block text-[11.5px] text-ink-3">{t.status === 'evidenced' ? `e.g. “${t.example?.documentName}”` : `No approved statement yet: ask the ${t.owner}`}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** In the sample company: the fictional client's workbook in one click (a questionnaire is created for it). */
function SampleQuestionnaire({ ws }: { ws: Workspace }) {
  const { busy, run } = useAction();
  return <button className="btn btn-sm btn-primary" disabled={busy === 'sq'} onClick={() => void run('sq', async () => {
    const p = await api.post<{ id: string }>(`/workspaces/${ws.id}/projects`, { name: 'Brackenmoor security review', client: 'Brackenmoor Logistics (fictional)' });
    await api.post(`/workspaces/${ws.id}/projects/${p.id}/questionnaire/sample`);
    go({ ws: ws.id, area: 'intake', project: p.id });
  }, 'Sample questionnaire imported.')}>{busy === 'sq' ? 'Importing…' : 'Use the sample questionnaire'}</button>;
}

/** Entry point to the fictional sample company (a separate workspace; nothing in this one changes). */
export function SampleEntry() {
  const { busy, run } = useAction();
  const open = () => run('sample', async () => {
    const r = await api.post<{ workspace: Workspace }>('/workspaces/sample');
    go({ ws: r.workspace.id, area: 'knowledge' });
  }, 'Sample company created in its own workspace.');
  return (
    <div className="rounded-[12px] border border-dashed border-line-2 px-3 py-2.5 text-[12.5px] text-ink-2">
      Want to see the whole workflow first? <button className="font-semibold text-signal underline-offset-2 hover:underline" onClick={() => void open()} disabled={busy === 'sample'}>{busy === 'sample' ? 'Creating…' : 'Open the fictional sample company'}</button> in a separate workspace.
    </div>
  );
}

/** Full empty-workspace composition. */
export function Preparation({ ws, title, lead, sources, questionnaires, onImport }: { ws: Workspace; title: string; lead: string; sources: number; questionnaires: number; onImport?: () => void }) {
  return (
    <div className="pane h-full">
      <div className="mx-auto grid min-h-full max-w-[980px] content-center gap-8 p-6 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:items-center">
        <div>
          <h2 className="doc text-[28px] leading-tight text-ink">{title}</h2>
          <p className="mt-2 max-w-[52ch] text-[14px] text-ink-2">{lead}</p>
          <div className="mt-5"><EvidencePath /></div>
          <p className="mt-2 max-w-[52ch] text-[12.5px] text-ink-3">Each answer sentence links to the passage that proves it. Anything without a current, approved source is marked before a person approves the exact wording.</p>
        </div>
        <div className="grid gap-3">
          <PreparationSteps ws={ws} sources={sources} questionnaires={questionnaires} {...(onImport ? { onImport } : {})} />
          {!ws.isSample && <SampleEntry />}
        </div>
      </div>
    </div>
  );
}
