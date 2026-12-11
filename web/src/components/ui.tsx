import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AUTHORITY, REVIEW, SUPPORT, fmtDate } from '../lib/format.ts';
import type { Authority, ReviewState, SupportState } from '../lib/types.ts';
import { ApiError } from '../lib/api.ts';

const STATE_COLOR: Record<string, string> = {
  supported: 'var(--color-ok)', partial: 'var(--color-review)', conflicting: 'var(--color-bad)', insufficient: 'var(--color-none)',
  approved: 'var(--color-signal)', needs_review: 'var(--color-review)', needs_evidence: 'var(--color-bad)', revision_requested: 'var(--color-bad)', draft: 'var(--color-ink-2)', unanswered: 'var(--color-ink-3)',
};

/** Shape + colour (+ the label next to it), so state is never conveyed by colour alone. */
export function StateGlyph({ state, size = 10 }: { state: SupportState | ReviewState | 'weak' | 'unsupported'; size?: number }) {
  const c = STATE_COLOR[state] ?? (state === 'weak' ? 'var(--color-review)' : 'var(--color-bad)');
  const common = { width: size, height: size, viewBox: '0 0 10 10', 'aria-hidden': true, className: 'shrink-0' } as const;
  switch (state) {
    case 'supported': return <svg {...common}><circle cx="5" cy="5" r="4.5" fill={c} /></svg>;
    case 'partial': case 'weak': case 'needs_review': return <svg {...common}><circle cx="5" cy="5" r="4" fill="none" stroke={c} strokeWidth="1.6" /><path d="M5 1a4 4 0 0 1 0 8z" fill={c} /></svg>;
    case 'conflicting': case 'needs_evidence': case 'revision_requested': case 'unsupported': return <svg {...common}><path d="M5 .6 9.6 9H.4z" fill={c} /></svg>;
    case 'insufficient': return <svg {...common}><rect x="1" y="1" width="8" height="8" fill="none" stroke={c} strokeWidth="1.6" /></svg>;
    case 'approved': return <svg {...common}><circle cx="5" cy="5" r="4.6" fill={c} /><path d="M2.8 5.2 4.4 6.7 7.3 3.6" stroke="var(--color-signal-ink)" strokeWidth="1.4" fill="none" /></svg>;
    case 'draft': return <svg {...common}><circle cx="5" cy="5" r="4" fill="none" stroke={c} strokeWidth="1.4" /><circle cx="5" cy="5" r="1.6" fill={c} /></svg>;
    default: return <svg {...common}><circle cx="5" cy="5" r="3.6" fill="none" stroke={c} strokeWidth="1.3" /></svg>;
  }
}

export function SupportBadge({ state, short }: { state: SupportState; short?: boolean }) {
  const s = SUPPORT[state];
  return (
    <span className="tag font-medium" style={{ color: STATE_COLOR[state], background: `color-mix(in srgb, ${STATE_COLOR[state]} 14%, transparent)` }} title={s.hint}>
      <StateGlyph state={state} />{short ? s.short : s.label}
    </span>
  );
}

export function ReviewBadge({ state }: { state: ReviewState }) {
  return <span className="inline-flex items-center gap-1.5 text-[12.5px]" style={{ color: STATE_COLOR[state] }}><StateGlyph state={state} />{REVIEW[state].label}</span>;
}

export function AuthorityTag({ authority, expired, onPaper }: { authority: Authority | string; expired?: boolean; onPaper?: boolean }) {
  const a = AUTHORITY[authority as Authority] ?? { label: authority, hint: '' };
  const strong = authority === 'approved_policy' || authority === 'approved_spec';
  const tone = strong ? 'var(--color-ok)' : authority === 'superseded' ? 'var(--color-none)' : 'var(--color-review)';
  const paperTone = strong ? '#1f6b4e' : authority === 'superseded' ? '#5b6a70' : '#7a5512';
  const c = onPaper ? paperTone : tone;
  return (
    <span className="inline-flex flex-wrap gap-1">
      <span className="tag" title={a.hint} style={{ color: c, background: `color-mix(in srgb, ${c} ${onPaper ? 12 : 16}%, transparent)`, textDecoration: authority === 'superseded' ? 'line-through' : undefined }}>{a.label}</span>
      {expired && <span className="tag" style={{ color: onPaper ? '#9b2f21' : 'var(--color-bad)', background: onPaper ? '#f6dcd8' : 'var(--color-bad-bg)' }} title="Past its review date">Review overdue</span>}
    </span>
  );
}

/**
 * The approval seal, bound to a revision number and the first characters of the text hash, so a reader sees
 * exactly WHICH text was approved, by whom and when. It is an internal record, not a digital signature.
 */
export function Seal({ approved, revno, reviewer, at, hash, revoked, size = 88 }: { approved: boolean; revno?: number; reviewer?: string; at?: string; hash?: string; revoked?: string | null; size?: number }) {
  const id = useId().replace(/:/g, '');
  if (!approved) {
    return (
      <div className="relative flex shrink-0 -rotate-[8deg] items-center justify-center rounded-full border-2 border-dashed text-center text-[10px] font-semibold leading-tight" style={{ width: size, height: size, borderColor: revoked ? 'var(--color-bad)' : 'var(--color-line-2)', color: revoked ? 'var(--color-bad)' : 'var(--color-ink-3)' }} title={revoked ?? 'This exact revision has not been approved.'}>
        {revoked ? <>Approval<br />revoked</> : <>Not<br />reviewed</>}
      </div>
    );
  }
  const ring = `APPROVED · REVISION ${revno} · ${fmtDate(at).toUpperCase()} · `;
  return (
    <svg className="stamp-in shrink-0" style={{ width: size + 4, height: size + 4 }} viewBox="0 0 100 100" role="img" aria-label={`Approved: revision ${revno} by ${reviewer} on ${fmtDate(at)}`}>
      <defs><path id={id} d="M50 50 m-38 0 a38 38 0 1 1 76 0 a38 38 0 1 1 -76 0" /></defs>
      <circle cx="50" cy="50" r="47" fill="color-mix(in srgb, var(--color-signal) 8%, transparent)" stroke="var(--color-signal)" strokeWidth="2.5" />
      <circle cx="50" cy="50" r="31" fill="none" stroke="var(--color-signal)" strokeWidth="1.2" />
      <text fill="var(--color-signal)" fontSize="8.2" fontWeight="700" letterSpacing="1.1" fontFamily="var(--font-sans)"><textPath href={`#${id}`}>{ring}</textPath></text>
      <path d="M38 50.5 46 58.5 63 41" fill="none" stroke="var(--color-signal)" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
      <text x="50" y="74" textAnchor="middle" fill="var(--color-signal)" fontSize="6.4" fontFamily="var(--font-mono)">{hash?.slice(0, 8)}</text>
      <text x="50" y="33" textAnchor="middle" fill="var(--color-signal)" fontSize="6.8" fontWeight="600" fontFamily="var(--font-sans)">{(reviewer ?? '').slice(0, 18)}</text>
    </svg>
  );
}

export function Pager({ page, pages, onPage, label }: { page: number; pages: number; onPage: (p: number) => void; label: string }) {
  if (pages <= 1) return null;
  return (
    <nav className="flex items-center justify-between gap-2 text-[12.5px] text-ink-2" aria-label={label}>
      <button className="btn btn-quiet btn-sm" onClick={() => onPage(page - 1)} disabled={page <= 0} aria-label={`${label}: previous page`}>‹ Prev</button>
      <span aria-live="polite">Page {page + 1} of {pages}</span>
      <button className="btn btn-quiet btn-sm" onClick={() => onPage(page + 1)} disabled={page >= pages - 1} aria-label={`${label}: next page`}>Next ›</button>
    </nav>
  );
}

/** Native modal dialog: focus moves in, Esc closes, focus returns to the opener. */
export function Dialog({ open, onClose, title, children, wide, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { opener.current = document.activeElement; d.showModal(); }
    if (!open && d.open) { d.close(); (opener.current as HTMLElement | null)?.focus?.(); }
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={open ? title : undefined} className={`m-auto max-h-[90dvh] ${wide ? 'w-[min(1000px,94vw)]' : 'w-[min(580px,94vw)]'} rounded-[16px] border border-line-2 bg-desk-2 p-0 text-ink shadow-[0_40px_80px_-20px_rgb(0_0_0/.8)] backdrop:bg-black/60`}>
      {open && (
        <div className="flex max-h-[90dvh] flex-col">
          <header className="flex items-center justify-between border-b border-line px-5 py-3.5">
            <h2 className="text-[15.5px] font-semibold">{title}</h2>
            <button className="btn btn-quiet btn-sm" onClick={onClose}>Close</button>
          </header>
          <div className="pane px-5 py-4" tabIndex={-1}>{children}</div>
          {footer && <footer className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

/** Edge sheet used by narrow (tablet) layouts for the evidence bench and question list. */
export function Sheet({ open, onClose, title, side = 'right', children }: { open: boolean; onClose: () => void; title: string; side?: 'left' | 'right'; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex" role="dialog" aria-modal="true" aria-label={title}>
      <button className="flex-1 bg-black/55" aria-label="Close panel" onClick={onClose} style={{ order: side === 'left' ? 2 : 0 }} />
      <div className="slide-in flex h-full w-[min(460px,92vw)] flex-col border-line-2 bg-desk-2 shadow-2xl" style={{ borderLeftWidth: side === 'right' ? 1 : 0, borderRightWidth: side === 'left' ? 1 : 0 }}>
        <header className="flex items-center justify-between border-b border-line px-4 py-3"><h2 className="text-[14.5px] font-semibold">{title}</h2><button className="btn btn-quiet btn-sm" onClick={onClose}>Close</button></header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
      </div>
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex h-full min-h-[160px] flex-col items-center justify-center gap-2 p-6 text-center">
      <p className="doc text-[18px] text-ink">{title}</p>
      {children && <div className="max-w-[48ch] text-[13.5px] text-ink-2">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof ApiError ? error.message : String((error as Error)?.message ?? error);
  return <p role="alert" className="rounded-[10px] border border-bad/40 bg-bad-bg px-3 py-2 text-[13px] text-bad">{msg}</p>;
}

export function Spinner({ label = 'Working…' }: { label?: string }) {
  return <span role="status" className="inline-flex items-center gap-2 text-[12.5px] text-ink-2"><span className="h-3 w-3 animate-spin rounded-full border-2 border-line-2 border-t-signal" aria-hidden="true" />{label}</span>;
}

/* ------------------------------ toasts ------------------------------ */
interface Toast { id: number; text: string; tone: 'ok' | 'error'; action?: { label: string; run: () => void } }
type ToastOpts = Toast['tone'] | { tone?: Toast['tone']; action?: Toast['action'] };
const ToastCtx = createContext<(text: string, opts?: ToastOpts) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastHost({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, opts: ToastOpts = 'ok') => {
    const o = typeof opts === 'string' ? { tone: opts } : opts;
    const tone = o.tone ?? 'ok';
    const id = Date.now() + Math.random();
    // The same message is shown once, and a newer confirmation of the same kind ("Approved …", "Saved …") replaces the older one.
    const kind = (x: string) => x.split(/\s/)[0];
    setToasts((t) => [...t.filter((x) => x.text !== text && !(tone === 'ok' && x.tone === 'ok' && !x.action && kind(x.text) === kind(text))).slice(-2), { id, text, tone, ...(o.action ? { action: o.action } : {}) }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 7000 : o.action ? 9000 : 3500);
  }, []);
  // A confirmation belongs to the screen it was shown on: plain toasts are cleared when the user moves on.
  // (Moving between questions within the same area keeps them: "Approved … " must stay visible after "and next".)
  useEffect(() => {
    const area = () => location.hash.split('/').slice(0, 4).join('/');
    let was = area();
    const clear = () => { const now = area(); if (now !== was) setToasts((t) => t.filter((x) => x.tone === 'error' || x.action)); was = now; };
    window.addEventListener('hashchange', clear);
    return () => window.removeEventListener('hashchange', clear);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex max-w-[420px] flex-col items-end gap-2" aria-live="polite" role="status">
        {toasts.map((t) => (
          <div key={t.id} className="rise pointer-events-auto flex items-center gap-3 rounded-[10px] border px-4 py-2.5 text-[13px] shadow-xl" style={{ background: t.tone === 'error' ? 'var(--color-bad-bg)' : 'var(--color-desk-3)', borderColor: t.tone === 'error' ? 'var(--color-bad)' : 'var(--color-line-2)', color: t.tone === 'error' ? 'var(--color-bad)' : 'var(--color-ink)' }}>
            <span>{t.text}</span>
            {t.action && <button className="font-semibold text-signal underline-offset-2 hover:underline" onClick={() => { t.action!.run(); setToasts((all) => all.filter((x) => x.id !== t.id)); }}>{t.action.label}</button>}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Run an async action with busy state and an error toast. Inputs are never cleared on failure. */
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

export function KBD({ children }: { children: ReactNode }) {
  return <kbd className="rounded-[5px] border border-line-2 bg-desk px-1.5 py-px font-mono text-[11px] text-ink-2">{children}</kbd>;
}
