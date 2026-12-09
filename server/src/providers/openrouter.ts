import { ProviderError, type ChatResult, type ModelInfo, type StructuredChatRequest, type Usage } from './types.ts';

/** The only base URL the adapter ever talks to. Not configurable: no arbitrary remote URLs (SSRF / key exposure). */
export const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';

/** Minimal fetch-like transport, injectable so tests use a controlled mock and never reach the network. */
export type Transport = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal; redirect: 'error' | 'manual' }) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

export const fetchTransport: Transport = async (url, init) => {
  const res = await fetch(url, init);
  return { status: res.status, headers: res.headers, text: () => res.text() };
};

export interface PrivacyPolicy {
  /** provider.data_collection = 'deny': only providers that do not store or train on prompts. */
  denyDataCollection: boolean;
  /** provider.zdr = true: only zero-data-retention endpoints. */
  zeroDataRetention: boolean;
}

const MAX_REQUEST_BYTES = 256 * 1024;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

function retryAfter(h: string | null): number | null {
  if (!h) return null;
  const n = Number(h);
  if (Number.isFinite(n)) return Math.min(60_000, Math.max(0, n * 1000));
  const d = Date.parse(h);
  return Number.isFinite(d) ? Math.min(60_000, Math.max(0, d - Date.now())) : null;
}

/** Map documented OpenRouter failures to safe, typed errors. Raw provider payloads are never surfaced (they can echo prompts). */
function mapError(status: number, body: string, headers: { get(name: string): string | null }): ProviderError {
  let code = '';
  let msg = '';
  try {
    const j = JSON.parse(body) as { error?: { code?: number | string; message?: string; metadata?: { error_type?: string } } };
    code = String(j.error?.metadata?.error_type ?? j.error?.code ?? '');
    msg = String(j.error?.message ?? '').slice(0, 160).replace(/[\r\n]+/g, ' ');
  } catch { /* non-JSON */ }
  const safe = (m: string) => (msg && !/prompt|content|input/i.test(msg) ? `${m} (${msg})` : m);
  switch (status) {
    case 400: return new ProviderError(/schema|response_format|structured|json/i.test(msg) ? 'unsupported_structured_outputs' : 'provider_error', safe('OpenRouter rejected the request'), { status: 400 });
    case 401: return new ProviderError('invalid_key', 'The OpenRouter API key was rejected. Check or replace the key in Settings.', { status: 401 });
    case 402: return new ProviderError('insufficient_credits', safe('OpenRouter reports insufficient credits or a key limit for this request'), { status: 402, retryAfterMs: /in_flight/.test(code) ? retryAfter(headers.get('retry-after')) : null, retryable: /in_flight/.test(code) });
    case 403: return new ProviderError('forbidden', safe('OpenRouter refused the request (moderation, permissions or a key limit)'), { status: 403 });
    case 404: return new ProviderError('no_provider', 'No provider satisfied the model and privacy requirements (or the model was not found). Attest does not relax privacy settings to retry.', { status: 404 });
    case 408: return new ProviderError('timeout', 'The provider timed out.', { status: 408 });
    case 429: return new ProviderError('rate_limited', 'Rate limited by OpenRouter.', { status: 429, retryAfterMs: retryAfter(headers.get('retry-after')) ?? 5_000, retryable: true });
    case 503: return new ProviderError('no_provider', 'No provider is available for this model under the configured privacy requirements.', { status: 503 });
    default: return new ProviderError('provider_error', `OpenRouter returned HTTP ${status}.`, { status: status >= 500 ? 502 : status });
  }
}

export class OpenRouterAdapter {
  private transport: Transport;
  constructor(transport: Transport = fetchTransport) {
    this.transport = transport;
  }

  private async send(path: string, key: string | null, body: unknown, timeoutMs: number, signal?: AbortSignal, method = 'POST') {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    if (payload && Buffer.byteLength(payload) > MAX_REQUEST_BYTES) throw new ProviderError('context_too_large', 'The request is larger than the outbound size limit. Reduce the evidence included.', { status: 413 });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutMs);
    const onAbort = () => ctrl.abort(new Error('cancelled'));
    signal?.addEventListener('abort', onAbort);
    const headers: Record<string, string> = { accept: 'application/json' };
    if (payload) headers['content-type'] = 'application/json';
    if (key) headers.authorization = `Bearer ${key}`;
    try {
      // redirect: 'error' — a redirect could carry the Authorization header to another host.
      const res = await this.transport(`${OPENROUTER_BASE}${path}`, { method, headers, ...(payload ? { body: payload } : {}), signal: ctrl.signal, redirect: 'error' });
      if (res.status >= 300 && res.status < 400) throw new ProviderError('redirect_refused', 'OpenRouter responded with a redirect, which Attest refuses to follow.', { status: 502 });
      const text = await res.text();
      if (text.length > MAX_RESPONSE_BYTES) throw new ProviderError('malformed_response', 'The provider response was larger than allowed.', { status: 502 });
      if (res.status !== 200) throw mapError(res.status, text, res.headers);
      return text;
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      if (signal?.aborted) throw new ProviderError('cancelled', 'The request was cancelled. Note: the provider may still bill for a request that had already started.', { status: 499 });
      if (ctrl.signal.aborted) throw new ProviderError('timeout', `No response within ${Math.round(timeoutMs / 1000)} s.`, { status: 504 });
      throw new ProviderError('network', 'Could not reach OpenRouter (network error).', { status: 502, retryable: false });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /**
   * Non-streaming structured chat. Fails closed on: non-200, error inside a 200 body, missing choices,
   * finish_reason other than "stop", refusals, and non-JSON content. Callers validate the JSON again locally.
   */
  async chat(key: string, req: StructuredChatRequest, policy: PrivacyPolicy, maxPriceUsdPerM: { prompt: number; completion: number } | null, retries = 1): Promise<ChatResult> {
    const body = {
      model: req.model,
      messages: req.messages,
      max_tokens: req.maxTokens,
      temperature: 0,
      seed: 7,
      stream: false,
      response_format: { type: 'json_schema', json_schema: { name: req.schemaName, strict: true, schema: req.schema } },
      provider: {
        ...(policy.denyDataCollection ? { data_collection: 'deny' } : {}),
        ...(policy.zeroDataRetention ? { zdr: true } : {}),
        require_parameters: true,
        allow_fallbacks: false,
        ...(maxPriceUsdPerM ? { max_price: { prompt: maxPriceUsdPerM.prompt, completion: maxPriceUsdPerM.completion } } : {}),
      },
      usage: { include: true },
    };
    let attempt = 0;
    for (;;) {
      const t0 = performance.now();
      try {
        const text = await this.send('/chat/completions', key, body, req.timeoutMs, req.signal);
        return parseChat(text, req.model, Math.round(performance.now() - t0));
      } catch (err) {
        const e = err as ProviderError;
        if (!(e instanceof ProviderError) || !e.retryable || attempt >= retries) throw e;
        attempt++;
        await new Promise((r) => setTimeout(r, Math.min(e.retryAfterMs ?? 2_000, 30_000)));
      }
    }
  }

  /** Model catalogue (no key needed per the docs; only called on an explicit user action). */
  async listModels(timeoutMs: number, signal?: AbortSignal): Promise<ModelInfo[]> {
    const text = await this.send('/models?supported_parameters=structured_outputs', null, undefined, timeoutMs, signal, 'GET');
    return parseModels(text);
  }

  /** Embeddings (documented endpoint). Only used with separate consent; never automatic. */
  async embed(key: string, model: string, input: string[], policy: PrivacyPolicy, timeoutMs: number, signal?: AbortSignal): Promise<{ vectors: number[][]; usage: Usage }> {
    const text = await this.send('/embeddings', key, { model, input, provider: { ...(policy.denyDataCollection ? { data_collection: 'deny' } : {}), ...(policy.zeroDataRetention ? { zdr: true } : {}), allow_fallbacks: false } }, timeoutMs, signal);
    let j: { data?: { embedding?: number[]; index?: number }[]; usage?: { prompt_tokens?: number; cost?: number }; error?: unknown };
    try { j = JSON.parse(text); } catch { throw new ProviderError('malformed_response', 'The embedding response was not valid JSON.'); }
    if (j.error || !Array.isArray(j.data) || j.data.length !== input.length) throw new ProviderError('malformed_response', 'The embedding response did not contain one vector per input.');
    const vectors = j.data.slice().sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.embedding ?? []);
    if (vectors.some((v) => !v.length || v.some((x) => typeof x !== 'number'))) throw new ProviderError('malformed_response', 'An embedding vector was empty or invalid.');
    return { vectors, usage: { promptTokens: j.usage?.prompt_tokens ?? null, completionTokens: 0, costUsd: typeof j.usage?.cost === 'number' ? j.usage.cost : null, costReported: typeof j.usage?.cost === 'number' } };
  }
}

export function parseChat(text: string, requestedModel: string, ms: number): ChatResult {
  let j: { error?: unknown; model?: string; choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } };
  try { j = JSON.parse(text); } catch { throw new ProviderError('malformed_response', 'OpenRouter returned a response that is not JSON.'); }
  if (j.error) throw new ProviderError('provider_error', 'OpenRouter reported an error inside a successful response.');
  const c = j.choices?.[0];
  if (!c || !c.message) throw new ProviderError('malformed_response', 'The response contained no answer.');
  if (c.message.refusal) throw new ProviderError('refused_by_model', 'The model refused to answer.');
  if (c.finish_reason && c.finish_reason !== 'stop') throw new ProviderError(c.finish_reason === 'length' ? 'truncated' : 'provider_error', c.finish_reason === 'length' ? 'The answer was cut off at the output-token limit.' : `The model stopped unexpectedly (${String(c.finish_reason).slice(0, 30)}).`);
  if (typeof c.message.content !== 'string' || !c.message.content.trim()) throw new ProviderError('malformed_response', 'The answer was empty.');
  const u = j.usage ?? {};
  return {
    content: c.message.content, ms, model: String(j.model ?? requestedModel),
    usage: { promptTokens: u.prompt_tokens ?? null, completionTokens: u.completion_tokens ?? null, costUsd: typeof u.cost === 'number' ? u.cost : null, costReported: typeof u.cost === 'number' },
  };
}

/** OpenRouter prices are USD-per-token strings; Attest stores USD per million tokens. "-1" means variable/unknown. */
export function perMillion(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1e6 * 1e6) / 1e6;
}

export function parseModels(text: string): ModelInfo[] {
  let j: { data?: Record<string, unknown>[] };
  try { j = JSON.parse(text); } catch { throw new ProviderError('malformed_response', 'The model list was not valid JSON.'); }
  if (!Array.isArray(j.data)) throw new ProviderError('malformed_response', 'The model list had an unexpected shape.');
  return j.data.slice(0, 2000).map((m) => {
    const pricing = (m.pricing ?? {}) as Record<string, unknown>;
    const params = Array.isArray(m.supported_parameters) ? (m.supported_parameters as string[]) : null;
    const id = String(m.id ?? '');
    const prompt = perMillion(pricing.prompt);
    const completion = perMillion(pricing.completion);
    return {
      id, name: m.name ? String(m.name).slice(0, 120) : null,
      contextLength: typeof m.context_length === 'number' ? m.context_length : null,
      structuredOutputs: params ? params.includes('structured_outputs') || params.includes('response_format') : null,
      pricePromptPerM: prompt, priceCompletionPerM: completion,
      free: id.endsWith(':free') || (prompt === 0 && completion === 0),
      available: true,
    };
  }).filter((m) => m.id);
}
