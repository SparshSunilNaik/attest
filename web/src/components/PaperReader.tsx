import { Fragment, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useResource } from '../lib/hooks.ts';
import { fmtLoc } from '../lib/format.ts';
import type { Segment, SegmentPage } from '../lib/types.ts';
import { ErrorNote, Spinner } from './ui.tsx';

const WINDOW = 120;

/** Group consecutive segments into the document's own units: PDF pages, workbook sheets or top-level sections. */
function groupOf(s: Segment): string {
  if (s.loc.page) return `Page ${s.loc.page}`;
  if (s.loc.sheet) return `Sheet · ${s.loc.sheet}`;
  if (s.loc.headingPath?.[0]) return `§ ${s.loc.headingPath[0]}`;
  return 'Document';
}

function highlight(text: string, q: string): (string | ReactElement)[] {
  if (!q || q.length < 2) return [text];
  const out: (string | ReactElement)[] = [];
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  let i = 0;
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, i)) {
    out.push(text.slice(i, at));
    out.push(<mark key={at} data-find="1" className="rounded-[2px] bg-hl text-paper-ink">{text.slice(at, at + q.length)}</mark>);
    i = at + q.length;
  }
  out.push(text.slice(i));
  return out;
}

/**
 * Extracted text shown as paper sheets with real page, sheet or section boundaries. This is the text Attest
 * indexed, not the original visual layout (the original PDF view is separate).
 */
export function PaperReader({ wsId, revisionId, focus, compact }: { wsId: string; revisionId: string; focus?: { start: number; end: number } | null; compact?: boolean }) {
  const [offset, setOffset] = useState<number | null>(null);
  const [find, setFind] = useState('');
  const [hit, setHit] = useState(0);
  const path = `/workspaces/${wsId}/revisions/${revisionId}/segments?limit=${WINDOW}` + (offset !== null ? `&offset=${offset}` : focus ? `&around=${focus.start}` : '&offset=0');
  const { data, error, loading } = useResource<SegmentPage>(path);
  const focusRef = useRef<HTMLElement | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { setOffset(null); }, [revisionId, focus?.start, focus?.end]);
  useEffect(() => { focusRef.current?.scrollIntoView({ block: 'center' }); }, [data]);

  const groups = useMemo(() => {
    const g: { key: string; segs: Segment[] }[] = [];
    for (const s of data?.segments ?? []) {
      const k = groupOf(s);
      if (g.length && g[g.length - 1]!.key === k) g[g.length - 1]!.segs.push(s);
      else g.push({ key: k, segs: [s] });
    }
    return g;
  }, [data]);

  const jumpFind = (dir: 1 | -1) => {
    const marks = scroller.current?.querySelectorAll<HTMLElement>('mark[data-find]') ?? [];
    if (!marks.length) return;
    const n = (hit + dir + marks.length) % marks.length;
    setHit(n);
    marks[n]!.scrollIntoView({ block: 'center' });
  };

  if (error) return <div className="p-4"><ErrorNote error={error} /></div>;
  if (!data) return <div className="p-4"><Spinner label="Opening source…" /></div>;
  const from = data.offset + 1, to = data.offset + data.segments.length;
  const findCount = find.length >= 2 ? (data.segments.map((s) => s.text.toLowerCase().split(find.toLowerCase()).length - 1).reduce((a, b) => a + b, 0)) : 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <label className="flex min-w-0 flex-1 items-center gap-2">
          <span className="sr-only">Find in this document</span>
          <input className="field max-w-[260px] py-1 text-[13px]" placeholder="Find in this document" value={find} onChange={(e) => { setFind(e.target.value); setHit(0); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); jumpFind(e.shiftKey ? -1 : 1); } }} autoComplete="off" />
          {find.length >= 2 && <span className="tnum whitespace-nowrap text-[12px] text-ink-3" aria-live="polite">{findCount} in this part</span>}
          {findCount > 0 && <><button className="btn btn-quiet btn-sm" onClick={() => jumpFind(-1)} aria-label="Previous match">↑</button><button className="btn btn-quiet btn-sm" onClick={() => jumpFind(1)} aria-label="Next match">↓</button></>}
        </label>
        {!compact && groups.length > 1 && (
          <label className="text-[12px] text-ink-3"><span className="sr-only">Go to part</span>
            <select className="rounded-[7px] border border-line-2 bg-desk px-2 py-1 text-[12.5px] text-ink" onChange={(e) => document.getElementById(`grp-${revisionId}-${e.target.value}`)?.scrollIntoView({ block: 'start' })} defaultValue="">
              <option value="" disabled>Go to…</option>
              {groups.map((g, i) => <option key={i} value={i}>{g.key}</option>)}
            </select>
          </label>
        )}
        <span className="tnum ml-auto text-[11.5px] text-ink-3">{data.total ? `Passages ${from}–${to} of ${data.total}` : 'No text'}</span>
      </div>
      <div ref={scroller} className="pane flex-1 px-3 py-4 sm:px-6" tabIndex={0} aria-label="Extracted text of the source" aria-busy={loading}>
        {data.offset > 0 && <button className="btn btn-sm mx-auto mb-3 flex" onClick={() => setOffset(Math.max(0, data.offset - WINDOW))}>Show earlier text</button>}
        {data.total === 0 && <p className="text-[13px] text-ink-2">No text was extracted from this revision. Check the import notes.</p>}
        {groups.map((g, gi) => (
          <section key={gi} id={`grp-${revisionId}-${gi}`} className="paper mx-auto mb-5 max-w-[760px] scroll-mt-4 px-6 pb-6 pt-4 sm:px-10" aria-label={g.key}>
            <header className="mb-3 flex items-center justify-between border-b border-paper-line pb-2 text-[11.5px] text-paper-ink-2"><span className="font-semibold">{g.key}</span><span className="font-mono">extracted text</span></header>
            {g.segs.map((s) => {
              const inFocus = !!focus && s.ord >= focus.start && s.ord <= focus.end;
              const content = highlight(s.text, find);
              return (
                <Fragment key={s.ord}>
                  <div ref={inFocus && s.ord === focus!.start ? (el) => { focusRef.current = el; } : undefined} data-ord={s.ord} data-focus={inFocus ? '1' : undefined}
                    className={`group relative -mx-2 rounded-[3px] px-2 ${inFocus ? 'bg-mark/70 outline outline-2 outline-[#3fa6c4]' : ''}`}
                    title={fmtLoc({ ...s.loc, headingPath: undefined })}>
                    {s.kind === 'heading'
                      ? <h4 className="doc mb-1.5 mt-3 text-[17px] font-semibold text-paper-ink">{content}</h4>
                      : s.kind === 'table_row' || s.kind === 'sheet_row'
                        ? <p className="doc my-1 border-l-2 border-paper-line pl-2.5 text-[14px] leading-relaxed text-paper-ink">{s.text.split(' | ').map((c, i) => <span key={i} className="mr-3 inline-block">{highlight(c, find)}</span>)}</p>
                        : <p className={`doc my-1.5 text-[15px] leading-[1.65] text-paper-ink ${s.kind === 'list_item' ? 'pl-4' : ''}`}>{content}</p>}
                  </div>
                </Fragment>
              );
            })}
          </section>
        ))}
        {to < data.total && <button className="btn btn-sm mx-auto flex" onClick={() => setOffset(data.offset + WINDOW)}>Show later text</button>}
      </div>
    </div>
  );
}
