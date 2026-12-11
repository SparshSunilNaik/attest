import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { go, useLocalPref, useResource } from '../lib/hooks.ts';
import { AUTHORITY, age, fmtBytes, fmtDate, fmtDateTime, fmtLoc } from '../lib/format.ts';
import type { Authority, Disagreement, Doc, DocDetail, SearchResult, Workspace } from '../lib/types.ts';
import { AuthorityTag, Dialog, Empty, ErrorNote, Spinner, useAction } from '../components/ui.tsx';
import { PaperReader } from '../components/PaperReader.tsx';
import { Preparation, PreparationSteps, TopicCoverage, useCoverage } from '../components/Preparation.tsx';

function SparseCoverage({ ws, onSearch }: { ws: Workspace; onSearch: (q: string) => void }) {
  const { data } = useCoverage(ws);
  return data ? <TopicCoverage coverage={data} onSearch={onSearch} /> : null;
}

const PdfOriginal = lazy(() => import('../components/PdfOriginal.tsx'));
const AUTHS = Object.keys(AUTHORITY) as Authority[];
const GROUP_TITLE: Record<Authority, string> = { approved_policy: 'Approved policies', approved_spec: 'Approved specifications', approved_response: 'Past approved answers', unreviewed: 'Unreviewed material', superseded: 'Superseded' };

export function Knowledge({ ws, docId }: { ws: Workspace; docId: string | null }) {
  const [poll, setPoll] = useState(0);
  const { data: docs } = useResource<Doc[]>(`/workspaces/${ws.id}/documents`, { poll });
  const pending = !!docs?.some((d) => d.parseStatus === 'pending' || d.parseStatus === 'parsing');
  useEffect(() => { setPoll(pending ? 1200 : 0); }, [pending]);
  const [view, setView] = useLocalPref<'shelf' | 'list'>('vault.view', 'shelf');
  const [groupBy, setGroupBy] = useLocalPref<'authority' | 'product'>('vault.group', 'authority');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [search, setSearch] = useState<{ q: string; documentId: string | null } | null>(null);
  const [focus, setFocus] = useState<{ start: number; end: number; revisionId: string } | null>(null);
  const [q, setQ] = useState('');

  const openPassage = async (pid: number) => {
    const p = await api.get<{ documentId: string; revisionId: string; segStart: number; segEnd: number }>(`/workspaces/${ws.id}/passages/${pid}`);
    setFocus({ start: p.segStart, end: p.segEnd, revisionId: p.revisionId });
    go({ area: 'knowledge', ws: ws.id, doc: p.documentId });
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5 lg:px-5">
        {docId ? (
          <button className="btn btn-quiet btn-sm" onClick={() => { setFocus(null); go({ area: 'knowledge', ws: ws.id, doc: null }); }}>‹ Knowledge vault</button>
        ) : (
          <h1 className="text-[15px] font-semibold">Knowledge vault <span className="tnum font-normal text-ink-3">· {docs?.length ?? 0} source{docs?.length === 1 ? "" : "s"}</span></h1>
        )}
        <form role="search" className="flex min-w-[220px] flex-1 items-center gap-2 sm:max-w-[520px]" onSubmit={(e) => { e.preventDefault(); if (q.trim()) setSearch({ q: q.trim(), documentId: null }); }}>
          <label className="sr-only" htmlFor="vault-q">Search evidence</label>
          <input id="vault-q" className="field py-1.5" placeholder="Search what your documents say…" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
          <button className="btn btn-sm">Search</button>
        </form>
        {!docId && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div className="flex rounded-[9px] border border-line-2 p-0.5" role="group" aria-label="View">
              {(['shelf', 'list'] as const).map((v) => <button key={v} className={`rounded-[7px] px-2.5 py-1 text-[12.5px] ${view === v ? 'bg-desk-4 text-ink' : 'text-ink-3'}`} aria-pressed={view === v} onClick={() => setView(v)}>{v === 'shelf' ? 'Shelf' : 'List'}</button>)}
            </div>
            <label className="text-[12.5px] text-ink-3">Group by <select className="ml-1 rounded-[7px] border border-line-2 bg-desk px-2 py-1 text-ink" value={groupBy} onChange={(e) => setGroupBy(e.target.value as 'authority' | 'product')}><option value="authority">Authority</option><option value="product">Product</option></select></label>
            <button className="btn btn-primary btn-sm" onClick={() => setUploadOpen(true)}>Import sources</button>
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1">
        {docId ? <Reader ws={ws} docId={docId} focus={focus} onSearchWithin={(text) => setSearch({ q: text, documentId: docId })} />
          : !docs ? <div className="p-6"><Spinner label="Loading sources…" /></div>
          : docs.length === 0 ? <Preparation ws={ws} title="Build the evidence your answers will cite" lead="Import the company’s policies, specifications and past answers, and mark each one’s authority. Only approved, current sources can stand as proof; the rest stays visible as context." sources={0} questionnaires={ws.counts.projects} onImport={() => setUploadOpen(true)} />
          : view === 'shelf' && docs.length <= 3 ? (
            <div className="stack-on-narrow grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_minmax(300px,360px)]">
              <Shelf ws={ws} docs={docs} groupBy={groupBy} />
              <aside className="pane border-line p-4 md:border-l" aria-label="Next steps">
                <PreparationSteps ws={ws} sources={docs.length} questionnaires={ws.counts.projects} onImport={() => setUploadOpen(true)} />
                <div className="mt-5"><SparseCoverage ws={ws} onSearch={(q) => setSearch({ q, documentId: null })} /></div>
              </aside>
            </div>
          )
          : view === 'shelf' ? <Shelf ws={ws} docs={docs} groupBy={groupBy} />
          : <DocList ws={ws} docs={docs} />}
      </div>
      {search && <SearchInspector ws={ws} initial={search} onClose={() => setSearch(null)} onOpen={(pid) => void openPassage(pid)} />}
      <UploadDialog ws={ws} open={uploadOpen} onClose={() => setUploadOpen(false)} />
    </div>
  );
}

/* ----------------------------------------------------------------- shelf & list */

function groupDocs(docs: Doc[], by: 'authority' | 'product') {
  const map = new Map<string, Doc[]>();
  const order = by === 'authority' ? AUTHS.map((a) => GROUP_TITLE[a]) : [];
  for (const d of docs) {
    const k = by === 'authority' ? GROUP_TITLE[d.authority] : d.scope ?? 'Whole company';
    map.set(k, [...(map.get(k) ?? []), d]);
  }
  return [...map.entries()].sort((a, b) => (order.length ? order.indexOf(a[0]) - order.indexOf(b[0]) : a[0] === 'Whole company' ? -1 : a[0].localeCompare(b[0])));
}

const FORMAT_TONE: Record<string, string> = {}; // neutral on purpose: red or green badges would read as status

function DocSheet({ ws, d }: { ws: Workspace; d: Doc }) {
  const superseded = d.authority === 'superseded';
  return (
    <button onClick={() => go({ area: 'knowledge', ws: ws.id, doc: d.id })} className={`paper group relative flex h-[232px] w-full flex-col overflow-hidden px-4 pb-3 pt-3.5 text-left transition-transform duration-150 hover:-translate-y-0.5 ${superseded ? 'opacity-70' : ''}`} aria-label={`${d.name}, ${AUTHORITY[d.authority].label}`}>
      <span className="flex items-center justify-between">
        <span className="rounded-[4px] px-1.5 font-mono text-[10.5px] font-semibold uppercase text-white" style={{ background: FORMAT_TONE[d.format ?? ''] ?? '#26323a' }}>{d.format}</span>
        <span className="tnum font-mono text-[10.5px] text-paper-ink-2">rev {d.revno ?? '—'}</span>
      </span>
      <span className="doc mt-2 line-clamp-2 text-[15.5px] font-semibold leading-snug text-paper-ink">{d.name}</span>
      {d.parseStatus === 'parsed' ? (
        <span className="mt-1.5 line-clamp-4 text-[12.5px] leading-snug text-paper-ink-2" title="Extracted text">{d.preview?.heading ? <b className="font-semibold">{d.preview.heading} — </b> : null}{d.preview?.text || 'No extractable text.'}</span>
      ) : d.parseStatus === 'failed' && /no text/i.test(d.error ?? '') ? (
        <span className="mt-2 text-[12.5px] leading-snug text-[#7a5512]"><b className="font-semibold">{d.format === 'pdf' ? 'Scanned PDF: no text layer.' : 'No extractable text.'}</b> Nothing was indexed, so it cannot be used as evidence. Open it to see the original and what to do.</span>
      ) : d.parseStatus === 'failed' ? <span className="mt-2 text-[12.5px] text-[#9b2f21]">Import failed: {d.error}</span> : <span className="mt-2"><span className="inline-flex items-center gap-2 text-[12.5px] text-paper-ink-2"><span className="h-3 w-3 animate-spin rounded-full border-2 border-paper-line border-t-[#3fa6c4]" />Indexing…</span></span>}
      <span className="mt-auto flex flex-wrap items-center gap-1.5 pt-2 text-[11px] text-paper-ink-2">
        {d.parseStatus === 'failed' ? <span className="tag bg-[#f8dcd7] font-semibold text-[#7a2418]">▲ Not usable as evidence</span> : <AuthorityTag authority={d.authority} expired={d.expired} onPaper />}
        {d.scope && <span className="tag bg-paper-2 text-paper-ink">{d.scope}</span>}
        <span>{d.effectiveDate ? `eff. ${fmtDate(d.effectiveDate)}` : 'no date'}</span>
        {d.warnings.length > 0 && <span className="text-[#7a5512]">· {d.warnings.length} note{d.warnings.length > 1 ? 's' : ''}</span>}
      </span>
      {superseded && <span className="pointer-events-none absolute right-3 top-14 -rotate-12 rounded-[4px] border-2 border-[#9b2f21]/60 px-2 py-0.5 text-[12px] font-bold text-[#9b2f21]/70">Superseded</span>}
    </button>
  );
}

function Shelf({ ws, docs, groupBy }: { ws: Workspace; docs: Doc[]; groupBy: 'authority' | 'product' }) {
  const groups = useMemo(() => groupDocs(docs, groupBy), [docs, groupBy]);
  return (
    <div className="pane h-full px-4 py-4 lg:px-6" tabIndex={0} aria-label="Sources by group">
      {groups.map(([title, list]) => (
        <section key={title} className="mb-6" aria-label={title}>
          <h2 className="mb-2.5 flex items-baseline gap-2 text-[13.5px] font-semibold text-ink-2">{title} <span className="tnum font-normal text-ink-3">{list.length}</span></h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(186px,1fr))] gap-4">
            {list.map((d) => <DocSheet key={d.id} ws={ws} d={d} />)}
          </div>
        </section>
      ))}
    </div>
  );
}

function DocList({ ws, docs }: { ws: Workspace; docs: Doc[] }) {
  return (
    <div className="pane h-full px-4 py-3 lg:px-5" tabIndex={0} aria-label="Sources">
      <table className="w-full text-left text-[13px]">
        <thead className="sticky top-0 bg-desk text-[12px] text-ink-3"><tr><th className="py-2 font-medium">Source</th><th className="font-medium">Authority</th><th className="font-medium">Applies to</th><th className="font-medium">Effective</th><th className="font-medium">Review by</th><th className="font-medium">Rev.</th><th className="font-medium">Passages</th></tr></thead>
        <tbody>
          {docs.map((d) => (
            <tr key={d.id} className="border-t border-line hover:bg-desk-2">
              <td className="py-2 pr-3"><button className="doc text-left text-[14.5px] text-ink hover:underline" onClick={() => go({ area: 'knowledge', ws: ws.id, doc: d.id })}>{d.name}</button> <span className="font-mono text-[10.5px] uppercase text-ink-3">{d.format}</span></td>
              <td><AuthorityTag authority={d.authority} expired={d.expired} /></td>
              <td className="text-ink-2">{d.scope ?? 'Whole company'}</td>
              <td className="text-ink-2">{fmtDate(d.effectiveDate)}</td>
              <td className={d.expired ? 'text-bad' : 'text-ink-2'}>{fmtDate(d.reviewDate)}</td>
              <td className="text-ink-2">{d.revno}</td>
              <td className="text-ink-2">{d.parseStatus === 'parsed' ? d.passages : d.parseStatus === 'failed' ? <span className="text-bad">failed</span> : 'indexing…'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ----------------------------------------------------------------- reader */

function Reader({ ws, docId, focus, onSearchWithin }: { ws: Workspace; docId: string; focus: { start: number; end: number; revisionId: string } | null; onSearchWithin: (q: string) => void }) {
  const [poll, setPoll] = useState(0);
  const { data: d, error } = useResource<DocDetail>(`/workspaces/${ws.id}/documents/${docId}`, { poll });
  const indexing = !!d?.revisions[0] && ['pending', 'parsing'].includes(d.revisions[0].parseStatus);
  useEffect(() => { setPoll(indexing ? 1000 : 0); }, [indexing]);
  const { busy, run } = useAction();
  const [mode, setMode] = useState<'text' | 'original'>('text');
  const [edit, setEdit] = useState(false);
  const [compare, setCompare] = useState<[string, string] | null>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  if (error) return <div className="p-4"><ErrorNote error={error} /></div>;
  if (!d) return <div className="p-6"><Spinner label="Opening source…" /></div>;
  const rev = focus && d.revisions.some((r) => r.id === focus.revisionId) ? focus.revisionId : d.currentRevisionId;
  const latest = d.revisions[0];
  // A revision with no extractable text (for example a scanned PDF) is shown as such, never as indexed evidence.
  const noText = !!latest && latest.parseStatus === 'failed' && /no text/i.test(latest.error ?? '');
  const original = rev ?? latest?.id ?? null;
  const view = noText && !rev && d.format === 'pdf' ? 'original' : mode;
  return (
    <div className="stack-on-narrow grid h-full grid-cols-[300px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]">
      <aside className="pane border-r border-line px-5 py-4" tabIndex={0} aria-label="Source details">
        <h2 className="doc text-[21px] leading-snug text-ink">{d.name}</h2>
        <div className="mt-2"><AuthorityTag authority={d.authority} expired={d.expired} /></div>
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[13px]">
          <dt className="text-ink-3">Applies to</dt><dd>{d.scope ?? 'Whole company'}</dd>
          <dt className="text-ink-3">Effective</dt><dd>{fmtDate(d.effectiveDate)}</dd>
          <dt className="text-ink-3">Review by</dt><dd className={d.expired ? 'text-bad' : ''}>{fmtDate(d.reviewDate)}{d.expired ? ' (overdue)' : ''}</dd>
          <dt className="text-ink-3">Format</dt><dd className="uppercase">{d.format} · <span className="normal-case">{fmtBytes(d.size)}</span></dd>
          <dt className="text-ink-3">Passages</dt><dd className="tnum">{d.passages}</dd>
          <dt className="text-ink-3">Cited by</dt><dd className="tnum">{d.dependentAnswers} current answer{d.dependentAnswers === 1 ? '' : 's'}</dd>
        </dl>
        {noText && (
          <div className="mt-3 rounded-[10px] border border-review/40 bg-review-bg p-3 text-[12.5px] text-review" role="status">
            <p className="font-semibold">Revision {latest!.revno} has no text Attest can read</p>
            <p className="mt-1">{latest!.error}</p>
            <p className="mt-2 font-semibold">What you can do</p>
            <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
              <li>Export a text-based PDF from the original document (Word, Google Docs, your policy tool) and use Replace file.</li>
              <li>Or run text recognition on the scan yourself, then import the recognised copy.</li>
              {rev && <li>Until then, the previous readable revision stays in use as evidence.</li>}
            </ul>
          </div>
        )}
        {latest && !noText && latest.parseStatus !== 'parsed' && latest.parseStatus !== 'superseded' && (
          <p className={`mt-3 text-[13px] ${latest.parseStatus === 'failed' ? 'text-bad' : 'text-review'}`} role="status">{latest.parseStatus === 'failed' ? `Revision ${latest.revno} could not be imported: ${latest.error}` : `Revision ${latest.revno} is being indexed…`}</p>
        )}
        {(() => {
          const notes = d.warnings.filter((w) => !(noText && /No usable text layer/.test(w)));
          return notes.length > 0 && <ul className="mt-3 space-y-1.5 rounded-[10px] border border-review/35 bg-review-bg p-3 text-[12.5px] text-review">{notes.map((w, i) => <li key={i}>{w}</li>)}</ul>;
        })()}
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn btn-sm" onClick={() => setEdit(true)}>Edit details…</button>
          <button className="btn btn-sm" disabled={busy === 'replace'} onClick={() => replaceRef.current?.click()}>Replace file…</button>
          {original && <a className="btn btn-sm" href={`/api/workspaces/${ws.id}/revisions/${original}/original`} download>Download original</a>}
          <input ref={replaceRef} type="file" className="hidden" accept=".pdf,.docx,.xlsx,.csv,.txt,.md" onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void run('replace', () => api.upload(`/workspaces/${ws.id}/documents`, f, { replaceDocumentId: d.id }), 'New revision imported. Answers that cite this source will need review again.');
            e.target.value = '';
          }} />
        </div>
        <h3 className="mt-6 text-[12.5px] font-semibold text-ink-2">Revisions and provenance</h3>
        <ol className="mt-2 space-y-2 text-[12.5px]">
          {d.revisions.map((r, i) => (
            <li key={r.id} className="rounded-[10px] border border-line p-2.5">
              <div className="flex justify-between"><span className="font-semibold">Revision {r.revno}</span><span className="text-ink-3">{r.parseStatus}</span></div>
              <div className="truncate text-ink-2" title={r.originalName}>{r.originalName}</div>
              <div className="text-ink-3">{fmtDateTime(r.importedAt)} · <span className="font-mono" title={r.sha256}>{r.sha256.slice(0, 10)}…</span></div>
              {i < d.revisions.length - 1 && <button className="btn btn-quiet btn-sm mt-1 px-0" onClick={() => setCompare([d.revisions[i + 1]!.id, r.id])}>Compare with revision {d.revisions[i + 1]!.revno}</button>}
            </li>
          ))}
        </ol>
        <button className="btn btn-danger btn-sm mt-6" onClick={() => {
          if (confirm(`Delete “${d.name}” and all its revisions? Answers that cite it keep their quotes for audit but go back to review.`)) void run('del', async () => { await api.del(`/workspaces/${ws.id}/documents/${d.id}`); go({ area: 'knowledge', ws: ws.id, doc: null }); }, 'Source deleted.');
        }}>Delete source…</button>
      </aside>
      <section className="flex min-h-0 flex-col" aria-label="Document">
        <div className="flex items-center gap-1 border-b border-line px-3 pt-2" role="tablist" aria-label="Document view">
          <button role="tab" aria-selected={view === 'text'} className={`px-3 pb-2 text-[13px] ${view === 'text' ? 'font-semibold text-ink shadow-[inset_0_-2px_var(--color-signal)]' : 'text-ink-3'}`} onClick={() => setMode('text')}>Extracted text</button>
          {d.format === 'pdf' && <button role="tab" aria-selected={view === 'original'} className={`px-3 pb-2 text-[13px] ${view === 'original' ? 'font-semibold text-ink shadow-[inset_0_-2px_var(--color-signal)]' : 'text-ink-3'}`} onClick={() => setMode('original')}>Original PDF</button>}
          <button className="btn btn-quiet btn-sm mb-1.5 ml-auto" onClick={() => onSearchWithin(d.name.split(/\s+/).slice(0, 2).join(' '))}>Search within this source…</button>
        </div>
        <div className="min-h-0 flex-1">
          {view === 'original' && original ? <Suspense fallback={<div className="p-4"><Spinner label="Loading viewer…" /></div>}><PdfOriginal wsId={ws.id} revisionId={original} /></Suspense>
            : rev ? <PaperReader wsId={ws.id} revisionId={rev} focus={focus && focus.revisionId === rev ? focus : null} />
            : noText ? <Empty title="No extracted text">This file has no text layer, so there is nothing to search or cite.{d.format === 'pdf' ? ' The Original PDF tab shows the scan itself.' : ''}</Empty>
            : <Empty title="No text yet">This source has not been indexed yet.</Empty>}
        </div>
      </section>
      <EditDialog ws={ws} doc={d} open={edit} onClose={() => setEdit(false)} />
      {compare && <CompareDialog ws={ws} pair={compare} onClose={() => setCompare(null)} />}
    </div>
  );
}

function CompareDialog({ ws, pair, onClose }: { ws: Workspace; pair: [string, string]; onClose: () => void }) {
  const { data } = useResource<{ truncated: boolean; from: number; to: number; changed: number; ops: { op: 'same' | 'add' | 'del'; text: string }[] }>(`/workspaces/${ws.id}/revisions/${pair[0]}/compare/${pair[1]}`);
  const [onlyChanges, setOnlyChanges] = useState(true);
  return (
    <Dialog open onClose={onClose} title={data ? `Revision ${data.from} → ${data.to} (extracted text)` : 'Comparing revisions'} wide>
      {!data ? <Spinner /> : data.truncated ? <p className="text-[13px] text-ink-2">These revisions are too large to compare passage by passage here.</p> : (
        <>
          <label className="mb-3 flex items-center gap-2 text-[13px] text-ink-2"><input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} /> Show changes only ({data.changed} changed passages)</label>
          <div className="paper px-6 py-4">
            {data.ops.filter((o) => !onlyChanges || o.op !== 'same').map((o, i) => (
              <p key={i} className={`doc my-1 text-[14px] leading-relaxed ${o.op === 'add' ? 'bg-[#d8f0e3] text-[#14482f]' : o.op === 'del' ? 'bg-[#f8dcd7] text-[#7a2418] line-through' : 'text-paper-ink'}`}><span className="sr-only">{o.op === 'add' ? 'Added: ' : o.op === 'del' ? 'Removed: ' : ''}</span>{o.text}</p>
            ))}
            {data.changed === 0 && <p className="text-[13px] text-paper-ink-2">The extracted text is identical.</p>}
          </div>
        </>
      )}
    </Dialog>
  );
}

function EditDialog({ ws, doc, open, onClose }: { ws: Workspace; doc: Doc; open: boolean; onClose: () => void }) {
  const { busy, run } = useAction();
  const [f, setF] = useState({ name: doc.name, authority: doc.authority, scope: doc.scope ?? '', effectiveDate: doc.effectiveDate ?? '', reviewDate: doc.reviewDate ?? '', notes: doc.notes });
  useEffect(() => { setF({ name: doc.name, authority: doc.authority, scope: doc.scope ?? '', effectiveDate: doc.effectiveDate ?? '', reviewDate: doc.reviewDate ?? '', notes: doc.notes }); }, [doc]);
  return (
    <Dialog open={open} onClose={onClose} title="Source details">
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void run('save', async () => { await api.patch(`/workspaces/${ws.id}/documents/${doc.id}`, { ...f, scope: f.scope || null, effectiveDate: f.effectiveDate || null, reviewDate: f.reviewDate || null }); onClose(); }, 'Source details saved.'); }}>
        <label className="label">Name<input className="field mt-1" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <AuthorityPicker value={f.authority} onChange={(authority) => setF({ ...f, authority })} />
        <label className="label">Applies to product
          <select className="field mt-1" value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })}><option value="">Whole company</option>{ws.products.map((p) => <option key={p}>{p}</option>)}</select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="label">Effective date<input type="date" className="field mt-1" value={f.effectiveDate} onChange={(e) => setF({ ...f, effectiveDate: e.target.value })} /></label>
          <label className="label">Review or expiry date<input type="date" className="field mt-1" value={f.reviewDate} onChange={(e) => setF({ ...f, reviewDate: e.target.value })} /></label>
        </div>
        <label className="label">Notes<textarea className="field mt-1" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        <p className="text-[12px] text-ink-3">Changing authority, scope or review date sends answers that cite this source back for review.</p>
        <button className="btn btn-primary self-start" disabled={busy === 'save'} aria-busy={busy === 'save'}>Save details</button>
      </form>
    </Dialog>
  );
}

function AuthorityPicker({ value, onChange }: { value: Authority; onChange: (a: Authority) => void }) {
  return (
    <fieldset className="label">
      <legend className="mb-1">Source authority: be explicit; a title is not proof of validity</legend>
      <div className="grid gap-1.5">
        {AUTHS.map((a) => (
          <label key={a} className={`flex cursor-pointer gap-2 rounded-[10px] border px-2.5 py-2 text-[13px] text-ink ${value === a ? 'border-signal bg-desk-3' : 'border-line'}`}>
            <input type="radio" name="authority" checked={value === a} onChange={() => onChange(a)} />
            <span><b className="font-semibold">{AUTHORITY[a].label}</b> <span className="text-ink-2">— {AUTHORITY[a].hint}</span></span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function UploadDialog({ ws, open, onClose }: { ws: Workspace; open: boolean; onClose: () => void }) {
  const { busy, run } = useAction();
  const [files, setFiles] = useState<File[]>([]);
  const [authority, setAuthority] = useState<Authority>('unreviewed');
  const [scope, setScope] = useState('');
  const [effectiveDate, setEffective] = useState('');
  const [reviewDate, setReview] = useState('');
  const [results, setResults] = useState<string[]>([]);
  const submit = () => run('upload', async () => {
    const out: string[] = [];
    for (const f of files) {
      try {
        const r = await api.upload<{ deduplicated: boolean }>(`/workspaces/${ws.id}/documents`, f, { authority, scope, effectiveDate, reviewDate });
        out.push(`${f.name}: ${r.deduplicated ? 'already imported (identical file); kept the existing copy' : 'imported, indexing…'}`);
      } catch (e) { out.push(`${f.name}: ${(e as Error).message}`); }
    }
    setResults(out);
    setFiles([]);
  });
  return (
    <Dialog open={open} onClose={() => { setResults([]); onClose(); }} title="Import knowledge sources" wide
      footer={<button className="btn btn-primary" disabled={!files.length || busy === 'upload'} aria-busy={busy === 'upload'} onClick={() => void submit()}>{busy === 'upload' ? 'Importing…' : `Import ${files.length || ''} file${files.length === 1 ? '' : 's'}`}</button>}>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="flex flex-col gap-3">
          <label className="flex min-h-[150px] cursor-pointer flex-col items-center justify-center rounded-[12px] border-2 border-dashed border-line-2 bg-desk p-4 text-center text-[13px] text-ink-2 hover:border-signal">
            <input type="file" multiple className="sr-only" accept=".pdf,.docx,.xlsx,.csv,.txt,.md" onChange={(e) => setFiles([...(e.target.files ?? [])])} />
            <span className="doc text-[17px] text-ink">Choose files</span>
            PDF, DOCX, XLSX, CSV, TXT or Markdown. Copies are kept privately on this computer.
          </label>
          <ul className="text-[13px]">{files.map((f) => <li key={f.name}>{f.name} <span className="text-ink-3">{fmtBytes(f.size)}</span></li>)}</ul>
          {results.length > 0 && <ul className="space-y-1 text-[12.5px]" aria-live="polite">{results.map((r) => <li key={r}>{r}</li>)}</ul>}
        </div>
        <div className="flex flex-col gap-3">
          <AuthorityPicker value={authority} onChange={setAuthority} />
          <label className="label">Applies to product
            <select className="field mt-1" value={scope} onChange={(e) => setScope(e.target.value)}><option value="">Whole company</option>{ws.products.map((p) => <option key={p}>{p}</option>)}</select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="label">Effective date<input type="date" className="field mt-1" value={effectiveDate} onChange={(e) => setEffective(e.target.value)} /></label>
            <label className="label">Review or expiry date<input type="date" className="field mt-1" value={reviewDate} onChange={(e) => setReview(e.target.value)} /></label>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/* ----------------------------------------------------------------- contextual search */

const DISAGREE: Record<Disagreement['kind'], { title: string; tone: string; hint: string }> = {
  conflict: { title: 'Conflict', tone: 'var(--color-bad)', hint: 'Two current, approved sources disagree about the same customers. Resolve it before answering.' },
  potential: { title: 'Possible conflict', tone: 'var(--color-review)', hint: 'The sources differ, but scope, authority or a condition makes it unclear. Review both.' },
  scope_difference: { title: 'Scope difference', tone: 'var(--color-ink-3)', hint: 'Different products, tiers or regions: both can be true. Not a conflict.' },
  superseded: { title: 'Superseded', tone: 'var(--color-ink-3)', hint: 'An older, superseded document says something else. Use the current one.' },
};

/** Results that disagree, side by side. Attest never picks a winner by rank. */
function Disagreements({ items, onOpen }: { items: Disagreement[]; onOpen: (pid: number) => void }) {
  return (
    <section className="mb-3 space-y-2" aria-label="Sources that disagree">
      <h3 className="px-1 text-[12.5px] font-semibold text-ink-2">These results disagree</h3>
      {items.map((d, i) => {
        const k = DISAGREE[d.kind];
        return (
          <div key={i} className="rounded-[10px] border p-2.5" style={{ borderColor: k.tone }} data-testid={`disagreement-${d.kind}`}>
            <p className="flex items-baseline gap-2 text-[12.5px]"><span className="font-semibold" style={{ color: k.tone }}>{k.title}</span><span className="text-ink-3">{k.hint}</span></p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {d.sides.map((s) => (
                <button key={s.passageId} className="rounded-[8px] border border-line bg-desk-3 p-2 text-left hover:border-signal/60" onClick={() => onOpen(s.passageId)}>
                  <span className="block text-[15px] font-semibold text-ink tnum">{s.value}</span>
                  <span className="mt-0.5 block text-[11.5px] text-ink-2">{s.scope}</span>
                  <span className="mt-1 block truncate text-[11.5px] text-ink-3" title={s.documentName}>{s.documentName}</span>
                  <span className="block text-[11px] text-ink-3">{AUTHORITY[s.authority as Authority]?.label ?? s.authority}{s.effectiveDate ? ` · from ${s.effectiveDate}` : ''}{s.current ? '' : ' · not current'}</span>
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

function SearchInspector({ ws, initial, onClose, onOpen }: { ws: Workspace; initial: { q: string; documentId: string | null }; onClose: () => void; onOpen: (pid: number) => void }) {
  const [q, setQ] = useState(initial.q);
  const [submitted, setSubmitted] = useState(initial.q);
  const [auth, setAuth] = useState<Authority[]>([]);
  const [product, setProduct] = useState('');
  const [tier, setTier] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [superseded, setSuperseded] = useState(false);
  const [within, setWithin] = useState(initial.documentId);
  const [diag, setDiag] = useState(false);
  useEffect(() => { setQ(initial.q); setSubmitted(initial.q); setWithin(initial.documentId); }, [initial]);
  const params = new URLSearchParams({ q: submitted, limit: '12' });
  if (auth.length) params.set('authority', auth.join(','));
  if (product) params.set('scope', product);
  if (tier) params.set('tier', tier);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (superseded) params.set('superseded', '1');
  if (within) params.set('document', within);
  const { data, loading, error } = useResource<SearchResult>(submitted ? `/workspaces/${ws.id}/search?${params}` : null);
  const filtered = auth.length || product || tier || from || to || within;
  return (
    <aside className="slide-in absolute inset-y-0 right-0 z-30 flex w-[min(480px,100%)] flex-col border-l border-line-2 bg-desk-2 shadow-[-30px_0_60px_-30px_rgb(0_0_0/.8)]" aria-label="Evidence search">
      <div className="border-b border-line p-4">
        <div className="flex items-center justify-between"><h2 className="text-[15px] font-semibold">Search evidence</h2><button className="btn btn-quiet btn-sm" onClick={onClose}>Close</button></div>
        <form className="mt-2 flex gap-2" role="search" onSubmit={(e) => { e.preventDefault(); setSubmitted(q.trim()); }}>
          <label className="sr-only" htmlFor="insp-q">Search query</label>
          <input id="insp-q" className="field" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
          <button className="btn">Search</button>
        </form>
        <div className="mt-2.5 flex flex-wrap gap-1" role="group" aria-label="Authority filter">
          {AUTHS.filter((a) => a !== 'superseded').map((a) => <button key={a} aria-pressed={auth.includes(a)} onClick={() => setAuth(auth.includes(a) ? auth.filter((x) => x !== a) : [...auth, a])} className={`tag border ${auth.includes(a) ? 'border-signal bg-desk-4 text-ink' : 'border-line-2 text-ink-3'}`}>{AUTHORITY[a].label}</button>)}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-[12px]">
          <label className="text-ink-3">Product<select className="field mt-0.5 py-1 text-[12.5px]" value={product} onChange={(e) => setProduct(e.target.value)}><option value="">Any</option>{ws.products.map((p) => <option key={p}>{p}</option>)}</select></label>
          <label className="text-ink-3">Tier or plan<input className="field mt-0.5 py-1 text-[12.5px]" value={tier} onChange={(e) => setTier(e.target.value)} list="tiers-list" placeholder="Any" /><datalist id="tiers-list">{ws.tiers.map((t) => <option key={t} value={t} />)}</datalist></label>
          <label className="text-ink-3">Effective from<input type="date" className="field mt-0.5 py-1 text-[12.5px]" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="text-ink-3">Effective to<input type="date" className="field mt-0.5 py-1 text-[12.5px]" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[12.5px] text-ink-2">
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={superseded} onChange={(e) => setSuperseded(e.target.checked)} /> Include superseded</label>
          {within && <button className="tag border border-signal text-ink" onClick={() => setWithin(null)}>Within one source ✕</button>}
        </div>
      </div>
      <div className="pane flex-1 p-3" tabIndex={0} aria-label="Search results">
        <ErrorNote error={error} />
        {loading && !data && <Spinner label="Searching…" />}
        {data && data.hits.length === 0 && (
          <div className="rounded-[12px] border border-line p-4 text-[13px] text-ink-2">
            <p className="doc text-[16px] text-ink">Nothing matches “{submitted}”.</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {filtered ? <li>Remove a filter: {[auth.length && 'authority', product && 'product', tier && 'tier', (from || to) && 'dates', within && 'single source'].filter(Boolean).join(', ')} {data.diagnostics.excludedByFilter ? `(${data.diagnostics.excludedByFilter} passages were filtered out)` : ''}.</li> : null}
              {!superseded && data.diagnostics.excludedSuperseded > 0 && <li>{data.diagnostics.excludedSuperseded} superseded passage(s) match; include superseded to see them.</li>}
              <li>Use the words your documents would use (for example “retained” rather than “kept”).</li>
              <li>If the company has this information, import the document that states it.</li>
            </ul>
          </div>
        )}
        {data?.disagreements && data.disagreements.length > 0 && <Disagreements items={data.disagreements} onOpen={onOpen} />}
        <ol className="space-y-2.5">
          {data?.hits.map((h, i) => (
            <li key={h.passageId}>
              <button className="paper block w-full p-3.5 text-left transition-transform duration-150 hover:-translate-y-0.5" onClick={() => onOpen(h.passageId)}>
                <span className="flex items-start justify-between gap-2 text-[12px] text-paper-ink-2"><span className="font-semibold text-paper-ink">{i + 1}. {h.documentName}</span><AuthorityTag authority={h.authority} expired={h.expired} onPaper /></span>
                <span className="doc mt-1.5 line-clamp-5 block text-[14px] leading-snug text-paper-ink">{h.text}</span>
                <span className="mt-1.5 block font-mono text-[10.5px] text-paper-ink-2">{fmtLoc(h.loc)}{h.ageDays != null ? ` · ${age(h.ageDays)}` : ''}{h.scope ? ` · ${h.scope} only` : ''}</span>
                {diag && <span className="mt-1 block font-mono text-[10.5px] text-paper-ink-2">BM25 #{h.lexical?.rank ?? '—'} ({h.lexical?.score ?? '—'}){h.semantic ? ` · semantic #${h.semantic.rank}` : ''} · fused {h.fused} · matched {h.matchedTerms.join(', ') || 'none'}</span>}
              </button>
            </li>
          ))}
        </ol>
        <p className="mt-3 px-1 text-[11.5px] text-ink-3">A relevant passage is not automatically proof: check its authority, date, scope and wording.</p>
      </div>
      {data && (
        <div className="border-t border-line px-4 py-2 text-[11.5px] text-ink-3">
          <button className="underline" onClick={() => setDiag(!diag)} aria-expanded={diag}>{diag ? 'Hide' : 'Show'} query diagnostics</button>
          {diag && (
            <div className="loc mt-1 space-y-0.5 break-words">
              <div>terms: {data.diagnostics.terms.join(', ')} · synonyms: {data.diagnostics.expanded.join(', ') || 'none'}</div>
              <div>fts: {data.diagnostics.fts}</div>
              <div>{data.diagnostics.fusion}; {data.diagnostics.semantic.reason}</div>
              <div>{data.diagnostics.lexicalCandidates} candidates · {data.diagnostics.excludedSuperseded} superseded · {data.diagnostics.excludedByFilter ?? 0} filtered · {data.diagnostics.ms} ms</div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
