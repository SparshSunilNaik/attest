import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * The signature claim-to-evidence thread. It connects the selected claim in the answer to the highlighted
 * passage on the paper bench. It is drawn ONLY for a real evidence link (an unsupported statement is marked
 * "no source" inline in the answer instead). Purely visual (aria-hidden): the claim inspector states the same link
 * in text.
 */
export function Thread({ container, from, to, tone, unsupported, version }: {
  container: RefObject<HTMLElement | null>;
  from: string | null;
  to: string | null;
  tone: string;
  unsupported: boolean;
  version: unknown;
}) {
  const [geom, setGeom] = useState<{ d: string; len: number; x1: number; y1: number; x2: number; y2: number; offscreen: boolean } | null>(null);
  const raf = useRef(0);
  useLayoutEffect(() => {
    const measure = () => {
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(() => {
        const root = container.current;
        const a = from ? document.getElementById(from) : null;
        if (!root || !a) { setGeom(null); return; }
        const r = root.getBoundingClientRect();
        const ar = a.getBoundingClientRect();
        const rects = a.getClientRects();
        // Anchor where the claim reaches the END of a line with nothing after it, so the lead crosses only empty
        // space. A wrapped claim always has such a point (every fragment but the last ends at a wrap); its last
        // fragment qualifies when the next statement starts on a later line. Otherwise drop below the answer.
        const all = [...rects].filter((x) => x.width > 2);
        const lastRect = all[all.length - 1] ?? ar;
        const nextEl = a.nextElementSibling?.id?.startsWith('claim-') ? a.nextElementSibling : a.nextElementSibling?.nextElementSibling;
        const nextTop = nextEl?.getClientRects()[0]?.top;
        const lastEndsLine = nextTop === undefined || Math.abs(nextTop - lastRect.top) > 4;
        const anchor = lastEndsLine ? lastRect : all.length > 1 ? all[all.length - 2]! : null;
        const para = a.parentElement?.getBoundingClientRect();
        const x1 = (anchor ?? lastRect).right - r.left + 3;
        const y1 = anchor ? anchor.top - r.top + anchor.height * 0.62 : lastRect.bottom - r.top + 2;
        const below = anchor ? y1 : (para ? para.bottom - r.top + 10 : y1 + 10);
        if (unsupported || !to) {
          const paneRight = (a.closest('.pane')?.getBoundingClientRect().right ?? r.right) - r.left - 8;
          const room = paneRight - x1 - 66; // 66 px for the end circle and the "no source" label
          if (room >= 24) { const len = Math.min(56, room); setGeom({ d: `M${x1} ${y1} h ${len}`, len, x1, y1, x2: x1 + len, y2: y1, offscreen: false }); }
          else { const x = Math.max(12, Math.min(x1, paneRight - 70)); setGeom({ d: `M${x} ${y1} v 16`, len: 16, x1: x, y1, x2: x, y2: y1 + 16, offscreen: false }); }
          return;
        }
        const b = root.querySelector<HTMLElement>(to);
        if (!b) { setGeom(null); return; }
        const br = b.getBoundingClientRect();
        const pane = b.closest('.pane')?.getBoundingClientRect() ?? r;
        const visible = br.bottom > pane.top + 4 && br.top < pane.bottom - 4;
        const x2 = br.left - r.left - 6;
        const y2 = visible ? Math.min(Math.max(br.top - r.top + Math.min(br.height, 60) / 2, pane.top - r.top + 8), pane.bottom - r.top - 8) : (br.top < pane.top ? pane.top - r.top + 10 : pane.bottom - r.top - 10);
        // Route through the gutter between the answer and the bench so the thread never crosses answer text
        // vertically: a short lead runs along the claim's own line, then the curve happens in the gutter.
        const bench = b.closest('aside')?.getBoundingClientRect();
        const gx = bench ? bench.left - r.left - 7 : (x1 + x2) / 2;
        const lead = Math.max(x1, gx - 36);
        const d = `M${x1} ${y1} L ${x1} ${below} L ${lead} ${below} C ${gx + 4} ${below}, ${gx - 4} ${y2}, ${x2} ${y2}`;
        setGeom({ d, len: (below - y1) + (lead - x1) + Math.hypot(x2 - lead, y2 - below) * 1.2, x1, y1, x2, y2, offscreen: !visible });
      });
    };
    measure();
    const root = container.current;
    const ro = new ResizeObserver(measure);
    if (root) ro.observe(root);
    window.addEventListener('resize', measure);
    root?.addEventListener('scroll', measure, true);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); root?.removeEventListener('scroll', measure, true); cancelAnimationFrame(raf.current); };
  }, [container, from, to, unsupported, version]);
  // Re-measure shortly after the bench finishes loading or scrolling the passage into view.
  useEffect(() => {
    const t = setTimeout(() => window.dispatchEvent(new Event('resize')), 350);
    return () => clearTimeout(t);
  }, [from, to, version]);
  if (!geom) return null;
  return (
    <svg className="pointer-events-none absolute inset-0 z-20 h-full w-full overflow-visible" aria-hidden="true">
      <defs>
        <filter id="thread-glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.4" /></filter>
      </defs>
      {unsupported ? (
        <g>
          <path d={geom.d} stroke="var(--color-bad)" strokeWidth="1.6" strokeDasharray="4 4" fill="none" />
          <circle cx={geom.x2} cy={geom.y2} r="5" fill="none" stroke="var(--color-bad)" strokeWidth="1.4" strokeDasharray="2 2" />
          <text x={geom.x2 + 10} y={geom.y2 + 4} fontSize="11" fill="var(--color-bad)" fontFamily="var(--font-sans)">no source</text>
        </g>
      ) : (
        <g key={`${geom.x2}-${String(version)}`} style={{ ['--len' as string]: geom.len }}>
          <path d={geom.d} stroke={tone} strokeOpacity=".35" strokeWidth="6" fill="none" filter="url(#thread-glow)" />
          <path className="thread-draw" d={geom.d} stroke={tone} strokeWidth="1.8" fill="none" strokeDasharray={geom.offscreen ? '5 5' : undefined} />
          <circle cx={geom.x1} cy={geom.y1} r="3.5" fill={tone} />
          <circle cx={geom.x2} cy={geom.y2} r="4" fill={tone} />
        </g>
      )}
    </svg>
  );
}
