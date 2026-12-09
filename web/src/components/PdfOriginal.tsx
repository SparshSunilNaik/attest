import { useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Spinner } from './ui.tsx';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * The ORIGINAL PDF, rendered locally with the bundled pdf.js (no external viewer, no scripting, fonts drawn as
 * paths so no font loading is needed). Distinct from the extracted text that Attest indexes.
 */
export default function PdfOriginal({ wsId, revisionId, initialPage = 1 }: { wsId: string; revisionId: string; initialPage?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(initialPage);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let task: pdfjs.PDFDocumentLoadingTask | null = null;
    (async () => {
      try {
        const res = await fetch(`/api/workspaces/${wsId}/revisions/${revisionId}/original`, { credentials: 'same-origin' });
        if (!res.ok) throw new Error('The original file could not be loaded.');
        const data = new Uint8Array(await res.arrayBuffer());
        task = pdfjs.getDocument({ data, disableFontFace: true, enableXfa: false, isOffscreenCanvasSupported: false, stopAtErrors: false });
        const d = await task.promise;
        if (!cancelled) { setDoc(d); setPage((p) => Math.min(Math.max(1, p), d.numPages)); }
      } catch (e) { if (!cancelled) setError((e as Error).message || 'The PDF could not be rendered.'); }
    })();
    return () => { cancelled = true; void task?.destroy(); };
  }, [wsId, revisionId]);
  useEffect(() => {
    if (!doc || !canvas.current) return;
    let cancelled = false;
    let render: pdfjs.RenderTask | null = null;
    (async () => {
      const p = await doc.getPage(page);
      if (cancelled || !canvas.current) return;
      const width = Math.min(860, canvas.current.parentElement?.clientWidth ?? 760) - 8;
      const base = p.getViewport({ scale: 1 });
      const scale = (width / base.width) * (window.devicePixelRatio || 1);
      const vp = p.getViewport({ scale });
      const c = canvas.current;
      c.width = vp.width; c.height = vp.height;
      c.style.width = `${vp.width / (window.devicePixelRatio || 1)}px`;
      render = p.render({ canvas: c, viewport: vp });
      await render.promise.catch(() => undefined);
    })();
    return () => { cancelled = true; render?.cancel(); };
  }, [doc, page]);
  if (error) return <p role="alert" className="p-4 text-[13px] text-bad">{error}</p>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2 text-[12.5px] text-ink-2">
        <span>Original PDF (rendered locally)</span>
        <span className="ml-auto flex items-center gap-1">
          <button className="btn btn-quiet btn-sm" disabled={!doc || page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page">‹</button>
          <span className="tnum">{doc ? `Page ${page} of ${doc.numPages}` : '…'}</span>
          <button className="btn btn-quiet btn-sm" disabled={!doc || page >= (doc?.numPages ?? 1)} onClick={() => setPage(page + 1)} aria-label="Next page">›</button>
        </span>
      </div>
      <div className="pane flex flex-1 justify-center p-4" tabIndex={0} aria-label={`Original PDF page ${page}`}>
        {!doc && <Spinner label="Rendering the original…" />}
        <canvas ref={canvas} className="paper h-fit" role="img" aria-label={`Page ${page} of the original PDF`} />
      </div>
    </div>
  );
}
