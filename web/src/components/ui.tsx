import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AUTHORITY, REVIEW, SUPPORT, fmtDate } from '../lib/format.ts';
import type { Authority, ReviewState, SupportState } from '../lib/types.ts';
import { ApiError } from '../lib/api.ts';

export function SupportBadge({ state, short }: { state: SupportState; short?: boolean }) {
  const s = SUPPORT[state];
  return (
    <span className="tag font-medium" style={{ color: s.color, background: s.bg }} title={s.hint}>
      <StateGlyph state={state} />
      {short ? s.short : s.label}
    </span>
  );
}

/** Shape + colour, so state is never conveyed by colour alone. */
export function StateGlyph({ state, size = 9 }: { state: SupportState | ReviewState; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 10 10', 'aria-hidden': true } as const;
  switch (state) {
    case 'supported': return <svg {...common}><circle cx="5" cy="5" r="4.5" fill="var(--color-sup)" /></svg>;
    case 'partial': return <svg {...common}><circle cx="5" cy="5" r="4" fill="none" stroke="var(--color-part)" strokeWidth="1.6" /><path d="M5 1a4 4 0 0 1 0 8z" fill="var(--color-part)" /></svg>;
    case 'conflicting': case 'needs_evidence': case 'revision_requested': return <svg {...common}><path d="M5 .6 9.6 9H.4z" fill="var(--color-conf)" /></svg>;
    case 'insufficient': return <svg {...common}><rect x="1" y="1" width="8" height="8" fill="none" stroke="var(--color-ins)" strokeWidth="1.6" /></svg>;
    case 'approved': return <svg {...common}><circle cx="5" cy="5" r="4.4" fill="var(--color-stamp)" /><path d="M2.8 5.2 4.4 6.7 7.3 3.6" stroke="#fff" strokeWidth="1.3" fill="none" /></svg>;
    case 'needs_review': return <svg {...common}><circle cx="5" cy="5" r="4" fill="none" stroke="var(--color-part)" strokeWidth="1.6" /></svg>;
    case 'draft': return <svg {...common}><circle cx="5" cy="5" r="4" fill="none" stroke="var(--color-ink-2)" strokeWidth="1.4" strokeDasharray="2 1.4" /></svg>;
    default: return <svg {...common}><circle cx="5" cy="5" r="3.6" fill="none" stroke="var(--color-ink-3)" strokeWidth="1.2" /></svg>;
  }
}

export function ReviewBadge({ state }: { state: ReviewState }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px]" style={{ color: REVIEW[state].color }}>
      <StateGlyph state={state} />
      {REVIEW[state].label}
    </span>
  );
}

export function AuthorityTag({ authority, expired }: { authority: Authority | string; expired?: boolean }) {
  const a = AUTHORITY[authority as Authority] ?? { label: authority, hint: '' };
  const strong = authority === 'approved_policy' || authority === 'approved_spec';
  return (
    <span className="inline-flex gap-1">
      <span className="tag" title={a.hint} style={strong ? { background: 'var(--color-sup-bg)', color: 'var(--color-sup)' } : authority === 'superseded' ? { background: '#eee', color: '#555', textDecoration: 'line-through' } : { background: 'var(--color-part-bg)', color: 'var(--color-part)' }}>
        {a.label}
      </span>
      {expired && <span className="tag" style={{ background: 'var(--color-conf-bg)', color: 'var(--color-conf)' }} title="Past its review date">Review overdue</span>}
    </span>
  );
}

/**
 * The approval seal: the one bold element. It is bound to a revision number and the first characters of the
 * text hash, so a reader can see exactly WHICH text was approved, by whom and when. Empty and dashed until then.
 */
export function Seal({ approved, revno, reviewer, at, hash, revoked }: { approved: boolean; revno?: number; reviewer?: string; at?: string; hash?: string; revoked?: string | null }) {
  const id = useRef(`seal-${Math.random().toString(36).slice(2)}`).current;
  if (!approved) {
    return (
      <div className="relative flex h-[84px] w-[84px] shrink-0 -rotate-[8deg] items-center justify-center rounded-full border-2 border-dashed text-center text-[10px] font-semibold leading-tight" style={{ borderColor: revoked ? 'var(--color-conf)' : '#9aa6a0', color: revoked ? 'var(--color-conf)' : '#5f6c65' }} title={revoked ?? 'This exact revision has not been approved.'}>
        {revoked ? <>APPROVAL<br />REVOKED</> : <>NOT<br />REVIEWED</>}
      </div>
    );
  }
  const ring = `APPROVED · REVISION ${revno} · ${fmtDate(at).toUpperCase()} · `;
  return (
    <svg className="stamp-in h-[92px] w-[92px] shrink-0" viewBox="0 0 100 100" role="img" aria-label={`Approved: revision ${revno} by ${reviewer} on ${fmtDate(at)}`}>
      <defs><path id={id} d="M50 50 m-38 0 a38 38 0 1 1 76 0 a38 38 0 1 1 -76 0" /></defs>
      <circle cx="50" cy="50" r="47" fill="none" stroke="var(--color-stamp)" strokeWidth="2.5" />
      <circle cx="50" cy="50" r="31" fill="none" stroke="var(--color-stamp)" strokeWidth="1.2" />
      <text fill="var(--color-stamp)" fontSize="8.2" fontWeight="700" letterSpacing="1.1" fontFamily="var(--font-sans)"><textPath href={`#${id}`}>{ring}</textPath></text>
      <path d="M38 50.5 46 58.5 63 41" fill="none" stroke="var(--color-stamp)" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
      <text x="50" y="74" textAnchor="middle" fill="var(--color-stamp)" fontSize="6.4" fontFamily="var(--font-mono)">{hash?.slice(0, 8)}</text>
      <text x="50" y="33" textAnchor="middle" fill="var(--color-stamp)" fontSize="6.8" fontWeight="600" fontFamily="var(--font-sans)">{(reviewer ?? '').slice(0, 18)}</text>
    </svg>
  );
}

export function Pager({ page, pages, onPage, label }: { page: number; pages: number; onPage: (p: number) => void; label: string }) {
  if (pages <= 1) return null;
  return (
    <nav className="flex items-center justify-between gap-2 text-[12px] text-ink-2" aria-label={label}>
      <button className="btn btn-quiet px-2 py-1" onClick={() => onPage(page - 1)} disabled={page <= 0} aria-label="Previous page">‹ Prev</button>
      <span aria-live="polite">Page {page + 1} of {pages}</span>
      <button className="btn btn-quiet px-2 py-1" onClick={() => onPage(page + 1)} disabled={page >= pages - 1} aria-label="Next page">Next ›</button>
    </nav>
  );
}

export function Dialog({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className={`m-auto max-h-[88dvh] ${wide ? 'w-[min(980px,94vw)]' : 'w-[min(560px,94vw)]'} rounded-[6px] border border-rule bg-sheet p-0 text-ink shadow-2xl backdrop:bg-ink/40`}>
      {open && (
        <div className="flex max-h-[88dvh] flex-col">
          <header className="flex items-center justify-between border-b border-rule px-5 py-3">
            <h2 className="text-[15px] font-semibold">{title}</h2>
            <button className="btn btn-quiet" onClick={onClose} aria-label="Close dialog">Close</button>
          </header>
          <div className="pane px-5 py-4">{children}</div>
        </div>
      )}
    </dialog>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex h-full min-h-[160px] flex-col items-center justify-center gap-2 p-6 text-center">
      <p className="doc text-[17px] text-ink">{title}</p>
      {children && <div className="max-w-[46ch] text-[13px] text-ink-2">{children}</div>}
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof ApiError ? error.message : String((error as Error)?.message ?? error);
  return <p role="alert" className="rounded-[3px] border border-[#e0b4b0] bg-conf-bg px-3 py-2 text-[13px] text-conf">{msg}</p>;
}

export function Spinner({ label = 'Working' }: { label?: string }) {
  return <span role="status" className="inline-flex items-center gap-2 text-[12px] text-ink-2"><span className="h-3 w-3 animate-spin rounded-full border-2 border-rule border-t-stamp" />{label}</span>;
}

/* ------------------------------ toasts ------------------------------ */
interface Toast { id: number; text: string; tone: 'ok' | 'error' }
const ToastCtx = createContext<(text: string, tone?: Toast['tone']) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastHost({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex max-w-[380px] flex-col items-end gap-2" aria-live="polite" role="status">
        {toasts.map((t) => (
          <div key={t.id} className="pointer-events-auto rounded-[4px] px-4 py-2 text-[13px] shadow-lg" style={{ background: t.tone === 'error' ? 'var(--color-conf)' : 'var(--color-ink)', color: '#fff' }}>{t.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Run an async action with busy state and error toast. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(async <T,>(key: string, fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    setBusy(key);
    try {
      const r = await fn();
      if (ok) toast(ok);
      return r;
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
      return undefined;
    } finally {
      setBusy(null);
    }
  }, [toast]);
  return { busy, run };
}
