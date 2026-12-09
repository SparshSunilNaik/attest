import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, ApiError, onInvalidate } from './api.ts';

/** Fetch a resource and refetch whenever any write happens (simple, predictable cache). */
export function useResource<T>(path: string | null, opts: { poll?: number } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) { setData(null); setLoading(false); return; }
    const my = ++seq.current;
    setLoading(true);
    try {
      const d = await api.get<T>(path);
      if (my === seq.current) { setData(d); setError(null); }
    } catch (e) {
      if (my === seq.current) setError(e instanceof ApiError ? e : new ApiError(0, 'error', String(e), null));
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => { setData(null); void load(); }, [load]);
  useEffect(() => onInvalidate(() => void load()), [load]);
  useEffect(() => {
    if (!opts.poll) return;
    const t = setInterval(() => void load(), opts.poll);
    return () => clearInterval(t);
  }, [opts.poll, load]);
  return { data, error, loading, reload: load, setData };
}

/** Hash router: #/w/<ws>/<area>/<project>/<question> */
export interface Route { ws: string | null; area: 'home' | 'knowledge' | 'intake' | 'studio' | 'delivery' | 'settings'; project: string | null; question: string | null; doc: string | null }

function parse(): Route {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'settings') return { ws: parts[1] ?? null, area: 'settings', project: null, question: null, doc: null };
  if (parts[0] !== 'w' || !parts[1]) return { ws: null, area: 'home', project: null, question: null, doc: null };
  const area = (['knowledge', 'intake', 'studio', 'delivery'].includes(parts[2] ?? '') ? parts[2] : 'knowledge') as Route['area'];
  if (area === 'knowledge') return { ws: parts[1], area, project: null, question: null, doc: parts[3] ?? null };
  return { ws: parts[1], area, project: parts[3] ?? null, question: parts[4] ?? null, doc: null };
}
let current = parse();
const subs = new Set<() => void>();
window.addEventListener('hashchange', () => { current = parse(); for (const s of subs) s(); });
export const useRoute = () => useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => current);
export function go(r: Partial<Route>) {
  const n = { ...current, ...r };
  let h = '#/';
  if (n.area === 'settings') h = `#/settings${n.ws ? '/' + n.ws : ''}`;
  else if (n.ws && n.area !== 'home') {
    h = `#/w/${n.ws}/${n.area}`;
    if (n.area === 'knowledge') { if (n.doc) h += `/${n.doc}`; }
    else if (n.project) { h += `/${n.project}`; if (n.question && n.area === 'studio') h += `/${n.question}`; }
  }
  if (location.hash !== h) location.hash = h;
}

export function useLocalPref<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try { const s = localStorage.getItem(`attest.${key}`); return s ? (JSON.parse(s) as T) : initial; } catch { return initial; }
  });
  const set = (x: T) => { setV(x); try { localStorage.setItem(`attest.${key}`, JSON.stringify(x)); } catch { /* private mode */ } };
  return [v, set];
}
