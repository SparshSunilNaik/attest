import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { go, useResource } from '../lib/hooks.ts';
import { AUTHORITY, age, fmtBytes, fmtDate, fmtDateTime, fmtLoc } from '../lib/format.ts';
import type { Authority, Doc, DocDetail, SearchResult, Workspace } from '../lib/types.ts';
import { AuthorityTag, Dialog, Empty, ErrorNote, Pager, Spinner, useAction } from '../components/ui.tsx';
import { SourcePreview } from '../components/SourcePreview.tsx';

const AUTHS = Object.keys(AUTHORITY) as Authority[];
const PER = 12;

export function Knowledge({ ws, docId }: { ws: Workspace; docId: string | null }) {
  const [poll, setPoll] = useState(0);
  const docsRes = useResource<Doc[]>(`/workspaces/${ws.id}/documents`, { poll });
  const docs = docsRes.data;
  const pending = !!docs?.some((d) => d.parseStatus === 'pending' || d.parseStatus === 'parsing');
  useEffect(() => { setPoll(pending ? 1200 : 0); }, [pending]);
  const [filter, setFilter] = useState<Authority | 'all'>('all');
  const [page, setPage] = useState(0);
  const [focus, setFocus] = useState<{ start: number; end: number; revisionId: string } | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const list = useMemo(() => (docs ?? []).filter((d) => filter === 'all' || d.authority === filter), [docs, filter]);
  const selected = docId ?? list[0]?.id ?? null;

  return (
    <div className="stack-on-narrow grid h-full grid-cols-[300px_minmax(0,1fr)_380px] gap-3 p-3">
      <aside className="sheet flex min-h-0 flex-col" aria-label="Knowledge sources">
        <div className="flex items-center justify-between border-b border-rule px-4 py-3">
          <h1 className="text-[14px] font-semibold">Knowledge sources <span className="font-normal text-ink-2">({docs?.length ?? 0})</span></h1>
          <button className="btn btn-primary" onClick={() => setUploadOpen(true)}>Import</button>
        </div>
        <div className="flex flex-wrap gap-1 border-b border-rule-2 px-3 py-2">
          {(['all', ...AUTHS] as const).map((a) => (
            <button key={a} onClick={() => { setFilter(a); setPage(0); }} aria-pressed={filter === a}
              className={`tag border ${filter === a ? 'border-stamp bg-stamp-2 text-stamp' : 'border-rule text-ink-2'}`}>{a === 'all' ? 'All' : AUTHORITY[a].label}</button>
          ))}
        </div>
        <ul className="pane flex-1">
          {!docs && <li className="p-4"><Spinner label="Loading sources" /></li>}
          {docs?.length === 0 && <li><Empty title="No sources yet">Import policies, specifications and past answers. Mark each one’s authority: only approved, current sources count as proof.</Empty></li>}
          {list.slice(page * PER, page * PER + PER).map((d) => (
            <li key={d.id}>
              <button onClick={() => { setFocus(null); go({ area: 'knowledge', ws: ws.id, doc: d.id }); }} aria-current={selected === d.id ? 'true' : undefined}
                className={`w-full border-b border-rule-2 px-4 py-2.5 text-left ${selected === d.id ? 'bg-stamp-2 shadow-[inset_3px_0_var(--color-stamp)]' : 'hover:bg-sheet-2'}`}>
                <span className="doc block text-[15px] leading-snug">{d.name}</span>
                <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-2">
                  <AuthorityTag authority={d.authority} expired={d.expired} />
                  <span className="uppercase">{d.format}</span>
                  {d.parseStatus === 'parsed' ? <span>{d.passages} passages</span> : d.parseStatus === 'failed' ? <span className="text-conf">Import failed</span> : <span className="text-part">Indexing…</span>}
                  {d.warnings.length > 0 && <span className="text-part" title={d.warnings.join('\n')}>{d.warnings.length} note{d.warnings.length > 1 ? 's' : ''}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="border-t border-rule px-3 py-1.5"><Pager page={page} pages={Math.ceil(list.length / PER)} onPage={setPage} label="Source list pages" /></div>
      </aside>
      <section className="sheet flex min-h-0 flex-col" aria-label="Source detail">
        {selected ? <SourceDetail ws={ws} docId={selected} focus={focus} /> : <Empty title="Select a source">Choose a source on the left to inspect its extracted text, provenance and authority.</Empty>}
      </section>
      <EvidenceSearch ws={ws} onOpen={async (pid) => {
        const p = await api.get<{ documentId: string; revisionId: string; segStart: number; segEnd: number }>(`/workspaces/${ws.id}/passages/${pid}`);
        setFocus({ start: p.segStart, end: p.segEnd, revisionId: p.revisionId });
        go({ area: 'knowledge', ws: ws.id, doc: p.documentId });
      }} />
      <UploadDialog ws={ws} open={uploadOpen} onClose={() => setUploadOpen(false)} />
    </div>
  );
}

function SourceDetail({ ws, docId, focus }: { ws: Workspace; docId: string; focus: { start: number; end: number; revisionId: string } | null }) {
  const [poll, setPoll] = useState(0);
  const { data: d, error } = useResource<DocDetail>(`/workspaces/${ws.id}/documents/${docId}`, { poll });
  const indexing = !!d?.revisions[0] && ['pending', 'parsing'].includes(d.revisions[0].parseStatus);
  useEffect(() => { setPoll(indexing ? 1000 : 0); }, [indexing]);
  const { busy, run } = useAction();
  const [edit, setEdit] = useState(false);
  const [tab, setTab] = useState<'text' | 'history'>('text');
  const replaceRef = useRef<HTMLInputElement>(null);
  if (error) return <div className="p-4"><ErrorNote error={error} /></div>;
  if (!d) return <div className="p-4"><Spinner label="Loading source" /></div>;
  const rev = focus && d.revisions.some((r) => r.id === focus.revisionId) ? focus.revisionId : d.currentRevisionId;
  const latest = d.revisions[0];
  return (
    <>
      <header className="border-b border-rule px-5 py-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="doc text-[21px] leading-snug">{d.name}</h2>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-ink-2">
              <AuthorityTag authority={d.authority} expired={d.expired} />
              {d.scope && <span className="tag bg-stamp-2 text-stamp">Applies to {d.scope}</span>}
              <span>Effective {fmtDate(d.effectiveDate)}</span>
              {d.reviewDate && <span>· Review by {fmtDate(d.reviewDate)}</span>}
              <span>· Revision {d.revno} · {d.format?.toUpperCase()} · {fmtBytes(d.size)}</span>
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button className="btn" onClick={() => setEdit(true)}>Edit details</button>
            <button className="btn" onClick={() => replaceRef.current?.click()} disabled={busy === 'replace'}>Replace file</button>
            <input ref={replaceRef} type="file" className="hidden" accept=".pdf,.docx,.xlsx,.csv,.txt,.md" onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void run('replace', () => api.upload(`/workspaces/${ws.id}/documents`, f, { replaceDocumentId: d.id }), 'New revision imported. Answers that cite this source will need review again.');
              e.target.value = '';
            }} />
          </div>
        </div>
        {latest && latest.parseStatus !== 'parsed' && latest.parseStatus !== 'superseded' && (
          <p className={`mt-3 text-[13px] ${latest.parseStatus === 'failed' ? 'text-conf' : 'text-part'}`} role="status">
            {latest.parseStatus === 'failed' ? `Revision ${latest.revno} could not be imported: ${latest.error}` : `Revision ${latest.revno} is being indexed…`}
          </p>
        )}
        {d.warnings.length > 0 && (
          <ul className="mt-3 list-disc space-y-1 rounded-[3px] border border-dashed border-[#d9b46a] bg-[#fbf4e2] py-2 pl-7 pr-3 text-[12.5px] text-[#6d4a0c]">
            {d.warnings.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        )}
        <div className="mt-3 flex gap-4 text-[13px]" role="tablist">
          <button role="tab" aria-selected={tab === 'text'} className={tab === 'text' ? 'font-semibold text-stamp' : 'text-ink-2'} onClick={() => setTab('text')}>Extracted text</button>
          <button role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'font-semibold text-stamp' : 'text-ink-2'} onClick={() => setTab('history')}>Revisions and provenance</button>
        </div>
      </header>
      <div className="min-h-0 flex-1">
        {tab === 'text' && rev && <SourcePreview wsId={ws.id} revisionId={rev} focus={focus && focus.revisionId === rev ? focus : null} />}
        {tab === 'history' && (
          <div className="pane h-full px-5 py-4 text-[13px]">
            <p className="text-ink-2">{d.dependentAnswers} current answer(s) cite this source. Replacing, re-classifying or deleting it sends them back for review.</p>
            <table className="mt-3 w-full text-left text-[12.5px]">
              <thead className="text-ink-2"><tr><th className="py-1 font-medium">Rev.</th><th className="font-medium">File</th><th className="font-medium">Imported</th><th className="font-medium">Status</th><th className="font-medium">SHA-256</th><th /></tr></thead>
              <tbody>
                {d.revisions.map((r) => (
                  <tr key={r.id} className="border-t border-rule-2 align-top">
                    <td className="py-1.5">{r.revno}</td><td>{r.originalName}<div className="text-ink-3">{r.parser}</div></td><td>{fmtDateTime(r.importedAt)}</td>
                    <td>{r.parseStatus}{r.error && <div className="text-conf">{r.error}</div>}</td>
                    <td className="loc" title={r.sha256}>{r.sha256.slice(0, 12)}…</td>
                    <td><a className="text-stamp underline" href={`/api/workspaces/${ws.id}/revisions/${r.id}/original`} download>Original</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="btn btn-danger mt-6" onClick={() => {
              if (confirm(`Delete "${d.name}" and all its revisions? Answers that cite it keep their quotes for audit but go back to review.`)) void run('del', async () => { await api.del(`/workspaces/${ws.id}/documents/${d.id}`); go({ area: 'knowledge', ws: ws.id, doc: null }); }, 'Source deleted.');
            }}>Delete source…</button>
          </div>
        )}
      </div>
      <EditDialog ws={ws} doc={d} open={edit} onClose={() => setEdit(false)} />
    </>
  );
}

function EditDialog({ ws, doc, open, onClose }: { ws: Workspace; doc: Doc; open: boolean; onClose: () => void }) {
  const { busy, run } = useAction();
  const [f, setF] = useState({ name: doc.name, authority: doc.authority, scope: doc.scope ?? '', effectiveDate: doc.effectiveDate ?? '', reviewDate: doc.reviewDate ?? '', notes: doc.notes });
  return (
    <Dialog open={open} onClose={onClose} title="Source details">
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void run('save', async () => { await api.patch(`/workspaces/${ws.id}/documents/${doc.id}`, { ...f, scope: f.scope || null, effectiveDate: f.effectiveDate || null, reviewDate: f.reviewDate || null }); onClose(); }, 'Source details saved.'); }}>
        <label className="label">Name<input className="field mt-1" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <AuthorityPicker value={f.authority} onChange={(authority) => setF({ ...f, authority })} />
        <label className="label">Applies to product (blank = whole company)
          <select className="field mt-1" value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })}><option value="">Whole company</option>{ws.products.map((p) => <option key={p}>{p}</option>)}</select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="label">Effective date<input type="date" className="field mt-1" value={f.effectiveDate} onChange={(e) => setF({ ...f, effectiveDate: e.target.value })} /></label>
          <label className="label">Review or expiry date<input type="date" className="field mt-1" value={f.reviewDate} onChange={(e) => setF({ ...f, reviewDate: e.target.value })} /></label>
        </div>
        <label className="label">Notes<textarea className="field mt-1" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        <p className="text-[12px] text-ink-2">Changing authority, scope or review date sends answers that cite this source back for review.</p>
        <button className="btn btn-primary self-start" disabled={busy === 'save'}>Save details</button>
      </form>
    </Dialog>
  );
}

function AuthorityPicker({ value, onChange }: { value: Authority; onChange: (a: Authority) => void }) {
  return (
    <fieldset className="label">
      <legend className="mb-1">Source authority — be explicit; a title is not proof of validity</legend>
      <div className="grid gap-1">
        {AUTHS.map((a) => (
          <label key={a} className={`flex cursor-pointer gap-2 rounded-[3px] border px-2 py-1.5 text-[13px] text-ink ${value === a ? 'border-stamp bg-stamp-2' : 'border-rule'}`}>
            <input type="radio" name="authority" checked={value === a} onChange={() => onChange(a)} />
            <span><b className="font-medium">{AUTHORITY[a].label}</b> <span className="text-ink-2">— {AUTHORITY[a].hint}</span></span>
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
        out.push(`${f.name}: ${r.deduplicated ? 'already imported (identical file) — kept the existing copy' : 'imported, indexing'}`);
      } catch (e) { out.push(`${f.name}: ${(e as Error).message}`); }
    }
    setResults(out);
    setFiles([]);
  });
  return (
    <Dialog open={open} onClose={() => { setResults([]); onClose(); }} title="Import knowledge sources" wide>
      <div className="grid grid-cols-2 gap-6">
        <div className="flex flex-col gap-3">
          <label className="flex min-h-[140px] cursor-pointer flex-col items-center justify-center rounded-[4px] border-2 border-dashed border-rule bg-sheet-2 p-4 text-center text-[13px] text-ink-2">
            <input type="file" multiple className="sr-only" accept=".pdf,.docx,.xlsx,.csv,.txt,.md" onChange={(e) => setFiles([...(e.target.files ?? [])])} />
            <span className="doc text-[16px] text-ink">Choose files</span>
            PDF, DOCX, XLSX, CSV, TXT or Markdown · copies are stored privately on this Mac
          </label>
          <ul className="text-[13px]">{files.map((f) => <li key={f.name}>{f.name} <span className="text-ink-3">{fmtBytes(f.size)}</span></li>)}</ul>
          {results.length > 0 && <ul className="space-y-1 text-[12.5px]">{results.map((r) => <li key={r}>{r}</li>)}</ul>}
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
          <button className="btn btn-primary self-start" disabled={!files.length || busy === 'upload'} onClick={() => void submit()}>{busy === 'upload' ? 'Importing…' : `Import ${files.length || ''} file${files.length === 1 ? '' : 's'}`}</button>
        </div>
      </div>
    </Dialog>
  );
}

function EvidenceSearch({ ws, onOpen }: { ws: Workspace; onOpen: (passageId: number) => void }) {
  const [q, setQ] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [diag, setDiag] = useState(false);
  const { data, loading, error } = useResource<SearchResult>(submitted ? `/workspaces/${ws.id}/search?q=${encodeURIComponent(submitted)}&limit=10` : null);
  return (
    <aside className="sheet flex min-h-0 flex-col" aria-label="Evidence search panel">
      <form className="border-b border-rule p-4" onSubmit={(e) => { e.preventDefault(); setSubmitted(q.trim()); }} role="search">
        <label className="text-[14px] font-semibold" htmlFor="ev-q">Search evidence</label>
        <div className="mt-2 flex gap-2">
          <input id="ev-q" className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. encryption at rest" />
          <button className="btn">Search</button>
        </div>
        <p className="mt-1.5 text-[11.5px] text-ink-2">A relevant passage is not automatically proof. Check its authority, date and wording.</p>
      </form>
      <div className="pane flex-1 p-3">
        <ErrorNote error={error} />
        {loading && <Spinner label="Searching" />}
        {!submitted && <Empty title="Find what your documents say">Searches every current source in this workspace. Superseded sources are excluded.</Empty>}
        {data && data.hits.length === 0 && <Empty title="No matching passages">Try different wording, or import the document that answers this.</Empty>}
        <ol className="space-y-2">
          {data?.hits.map((h, i) => (
            <li key={h.passageId}>
              <button className="w-full rounded-[3px] border border-rule-2 bg-white p-3 text-left hover:border-ink-3" onClick={() => onOpen(h.passageId)}>
                <span className="flex items-center justify-between gap-2 text-[12px] text-ink-2"><span className="font-medium text-ink">{i + 1}. {h.documentName}</span><AuthorityTag authority={h.authority} expired={h.expired} /></span>
                <span className="doc mt-1.5 line-clamp-4 block text-[14px] leading-snug">{h.text}</span>
                <span className="loc mt-1.5 block">{fmtLoc(h.loc)}{h.ageDays != null ? ` · ${age(h.ageDays)}` : ''}{h.scope ? ` · ${h.scope} only` : ''}</span>
                {diag && <span className="loc mt-1 block text-ink-3">BM25 rank {h.lexical?.rank ?? '—'} (score {h.lexical?.score ?? '—'}){h.semantic ? ` · semantic rank ${h.semantic.rank} (cos ${h.semantic.similarity})` : ''} · fused {h.fused} · matched: {h.matchedTerms.join(', ') || 'none'}</span>}
              </button>
            </li>
          ))}
        </ol>
      </div>
      {data && (
        <div className="border-t border-rule px-4 py-2 text-[11.5px] text-ink-2">
          <button className="text-stamp underline" onClick={() => setDiag(!diag)} aria-expanded={diag}>{diag ? 'Hide' : 'Show'} query diagnostics</button>
          {diag && (
            <div className="loc mt-1 space-y-0.5 break-words">
              <div>terms: {data.diagnostics.terms.join(', ')}</div>
              <div>synonyms: {data.diagnostics.expanded.join(', ') || 'none'}</div>
              <div>fts: {data.diagnostics.fts}</div>
              <div>{data.diagnostics.fusion}; {data.diagnostics.semantic.reason}</div>
              <div>{data.diagnostics.lexicalCandidates} lexical candidates · {data.diagnostics.excludedSuperseded} superseded excluded · {data.diagnostics.ms} ms</div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
