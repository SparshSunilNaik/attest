import { useEffect, useRef, useState } from 'react';
import { useResource } from '../lib/hooks.ts';
import { fmtLoc } from '../lib/format.ts';
import type { SegmentPage } from '../lib/types.ts';
import { ErrorNote, Pager, Spinner } from './ui.tsx';

const PAGE = 40;

/** Paginated, provenance-labelled view of one document revision. Highlights a cited range and scrolls to it. */
export function SourcePreview({ wsId, revisionId, focus }: { wsId: string; revisionId: string; focus?: { start: number; end: number } | null }) {
  const [offset, setOffset] = useState<number | null>(null);
  const path = `/workspaces/${wsId}/revisions/${revisionId}/segments?limit=${PAGE}` + (offset !== null ? `&offset=${offset}` : focus ? `&around=${focus.start}` : '&offset=0');
  const { data, error, loading } = useResource<SegmentPage>(path);
  const hlRef = useRef<HTMLElement | null>(null);
  useEffect(() => { setOffset(null); }, [revisionId, focus?.start, focus?.end]);
  useEffect(() => { hlRef.current?.scrollIntoView({ block: 'center' }); }, [data]);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <div className="p-4"><Spinner label="Opening source" /></div>;
  const page = Math.floor(data.offset / PAGE);
  const pages = Math.ceil(data.total / PAGE);
  let lastLoc = '';
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="pane flex-1 px-5 py-4" aria-busy={loading} tabIndex={0} aria-label="Extracted text of the source">
        {data.total === 0 && <p className="text-[13px] text-ink-2">No text was extracted from this revision. Check the import warnings.</p>}
        {data.segments.map((s) => {
          const inFocus = !!focus && s.ord >= focus.start && s.ord <= focus.end;
          const loc = fmtLoc({ ...s.loc, headingPath: undefined });
          const showLoc = loc !== lastLoc;
          lastLoc = loc;
          return (
            <div key={s.ord} ref={inFocus && s.ord === focus!.start ? (el) => { hlRef.current = el; } : undefined}
              className={`group relative grid grid-cols-[72px_1fr] gap-3 rounded-[2px] ${inFocus ? 'bg-hl/60 outline outline-1 outline-[#d8c262]' : ''}`}
              data-ord={s.ord}>
              <span className="loc pt-1 text-right">{showLoc ? loc : ''}</span>
              {s.kind === 'heading'
                ? <h4 className="doc mb-1 mt-3 text-[16px] font-semibold">{s.text}</h4>
                : s.kind === 'table_row' || s.kind === 'sheet_row'
                  ? <p className="doc my-0.5 border-l-2 border-rule pl-2 text-[14px] leading-relaxed">{s.text.split(' | ').map((c, i) => <span key={i} className="mr-3 inline-block">{c}</span>)}</p>
                  : <p className={`doc my-1 text-[14.5px] leading-relaxed ${s.kind === 'list_item' ? 'pl-3' : ''}`}>{s.text}</p>}
            </div>
          );
        })}
      </div>
      <div className="border-t border-rule px-4 py-2">
        <Pager page={page} pages={pages} onPage={(p) => setOffset(p * PAGE)} label="Source pages" />
      </div>
    </div>
  );
}
