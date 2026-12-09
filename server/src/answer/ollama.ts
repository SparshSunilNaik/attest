import type { Db } from '../db/index.ts';
import { LOOPBACK_HOSTS } from '../config.ts';

export interface OllamaModel {
  name: string;
  sizeBytes: number | null;
  family: string | null;
  parameterSize: string | null;
  quantization: string | null;
  /** Cloud-proxied models send prompts off the machine; Attest never uses them. */
  remote: boolean;
  embedding: boolean;
}

export interface OllamaStatus {
  reachable: boolean;
  version: string | null;
  models: OllamaModel[];
  chatModel: string | null;
  chatModelAvailable: boolean;
  embeddingModel: string | null;
  embeddingModelAvailable: boolean;
  semanticEnabled: boolean;
  error: string | null;
  url: string;
}

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

/** Local Ollama client. Loopback only (no remote inference, no SSRF); one inference at a time. */
export class OllamaClient {
  readonly baseUrl: string;
  private db: Db;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(baseUrl: string, db: Db) {
    const u = new URL(baseUrl);
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (!LOOPBACK_HOSTS.has(host) || !/^https?:$/.test(u.protocol)) {
      throw new Error('The Ollama URL must point to this machine (127.0.0.1, ::1 or localhost). Remote inference is not allowed.');
    }
    this.baseUrl = u.origin;
    this.db = db;
  }

  private setting(key: string): string | null {
    return this.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value ?? null;
  }
  setSetting(key: string, value: string | null) {
    if (value === null) this.db.run('DELETE FROM settings WHERE key = ?', key);
    else this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
  }

  chatModel(): string | null { return this.setting('ollama.chatModel'); }
  embeddingModel(): string | null { return this.setting('semantic.enabled') === '1' ? this.setting('ollama.embedModel') : null; }

  static isRemote(name: string, raw?: Record<string, unknown>): boolean {
    return /(^|[-:])cloud($|[-:])/i.test(name) || !!raw?.remote_host || !!raw?.remote_model;
  }

  private async req(path: string, init: RequestInit & { timeoutMs: number; signal?: AbortSignal }) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), init.timeoutMs);
    const onAbort = () => ctrl.abort();
    init.signal?.addEventListener('abort', onAbort);
    try {
      const res = await fetch(this.baseUrl + path, { ...init, signal: ctrl.signal, redirect: 'error' });
      if (!res.ok) throw new Error(`Ollama returned HTTP ${res.status}`);
      return (await res.json()) as Record<string, unknown>;
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', onAbort);
    }
  }

  async status(): Promise<OllamaStatus> {
    const chatModel = this.chatModel();
    const embeddingModel = this.setting('ollama.embedModel');
    const semanticEnabled = this.setting('semantic.enabled') === '1';
    const base: OllamaStatus = { reachable: false, version: null, models: [], chatModel, chatModelAvailable: false, embeddingModel, embeddingModelAvailable: false, semanticEnabled, error: null, url: this.baseUrl };
    try {
      const v = await this.req('/api/version', { method: 'GET', timeoutMs: 1500 });
      const tags = await this.req('/api/tags', { method: 'GET', timeoutMs: 3000 });
      const models = ((tags.models as Record<string, unknown>[] | undefined) ?? []).map((m) => {
        const d = (m.details as Record<string, unknown> | undefined) ?? {};
        const name = String(m.name ?? m.model ?? '');
        const family = d.family ? String(d.family) : null;
        return {
          name,
          sizeBytes: typeof m.size === 'number' ? m.size : null,
          family,
          parameterSize: d.parameter_size ? String(d.parameter_size) : null,
          quantization: d.quantization_level ? String(d.quantization_level) : null,
          remote: OllamaClient.isRemote(name, m),
          embedding: /embed|bge|minilm|e5|gte|nomic/i.test(name) || /bert/i.test(family ?? ''),
        };
      });
      const usable = (n: string | null) => !!n && models.some((m) => m.name === n && !m.remote);
      return { ...base, reachable: true, version: String(v.version ?? ''), models, chatModelAvailable: usable(chatModel), embeddingModelAvailable: usable(embeddingModel) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ...base, error: /abort/i.test(msg) ? 'Ollama did not respond in time.' : /fetch failed|ECONNREFUSED/i.test(msg) ? 'Ollama is not running on this machine.' : msg };
    }
  }

  /** Serialise inference: never run two model calls at once on the owner's laptop. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  chat(model: string, messages: ChatMessage[], schema: object, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<{ content: string; ms: number }> {
    if (OllamaClient.isRemote(model)) return Promise.reject(new Error('Cloud-proxied models are never used by Attest.'));
    return this.serial(async () => {
      const t0 = performance.now();
      const out = await this.req('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages, stream: false, format: schema, think: false, keep_alive: '5m', options: { temperature: 0, seed: 7, num_ctx: 8192 } }),
        timeoutMs: opts.timeoutMs ?? 240_000,
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      const msg = out.message as { content?: string } | undefined;
      return { content: String(msg?.content ?? ''), ms: Math.round(performance.now() - t0) };
    });
  }

  embed(model: string, input: string[], opts: { signal?: AbortSignal } = {}): Promise<number[][]> {
    if (OllamaClient.isRemote(model)) return Promise.reject(new Error('Cloud-proxied models are never used by Attest.'));
    return this.serial(async () => {
      const out = await this.req('/api/embed', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, input, keep_alive: '5m', truncate: true }),
        timeoutMs: 120_000,
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      const e = out.embeddings as number[][] | undefined;
      if (!Array.isArray(e) || e.length !== input.length) throw new Error('Ollama returned an unexpected embedding response.');
      return e;
    });
  }
}
