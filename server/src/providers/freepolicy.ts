import type { Ctx } from '../context.ts';
import { j, pj } from '../db/index.ts';
import { audit } from '../audit.ts';
import { AppError } from '../util/errors.ts';
import { ProviderError } from './types.ts';

/**
 * Strict free-only enforcement.
 *
 * A model is eligible only when the exact model id is published with every price at exactly zero, AND every
 * provider endpoint currently serving that id is also priced at zero. A ":free" suffix alone is not accepted,
 * unknown or variable prices ("-1", missing prompt/completion, unparseable values, non-empty overrides) are
 * rejected, and the check is repeated whenever the cached result is older than FREE_CHECK_TTL_MS.
 *
 * Every remote inference path (single drafts, batches, retries, connection tests, embeddings, restart recovery)
 * goes through assertFreeEligible() immediately before sending. Requests also carry max_price 0,
 * allow_fallbacks false and no `models` fallback list. After a response, a reported cost above zero stops all
 * remote requests until a person reviews it (tripHalt).
 *
 * These are application-side checks. They cannot guarantee how OpenRouter bills an account; a provider-side
 * key credit limit is the stronger control (see docs/OPENROUTER-INTEGRATION.md).
 */

export const FREE_CHECK_TTL_MS = 15 * 60 * 1000;

/** Pricing fields that are numbers but not prices. */
const NON_PRICE = new Set(['discount']);

export function zeroPricing(pricing: unknown): { zero: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!pricing || typeof pricing !== 'object' || Array.isArray(pricing)) return { zero: false, reasons: ['no published pricing'] };
  const p = pricing as Record<string, unknown>;
  for (const required of ['prompt', 'completion']) if (!(required in p)) reasons.push(`no published ${required} price`);
  for (const [k, v] of Object.entries(p)) {
    if (NON_PRICE.has(k)) continue;
    if (v === null || v === undefined || v === '') { reasons.push(`${k} price is not published`); continue; }
    if (typeof v === 'object') {
      if (Object.keys(v as object).length) reasons.push(`${k} has conditional pricing that cannot be verified as free`);
      continue;
    }
    const n = Number(v);
    if (!Number.isFinite(n)) reasons.push(`${k} price "${String(v).slice(0, 20)}" is not a number`);
    else if (n < 0) reasons.push(`${k} price is variable (${String(v).slice(0, 12)})`);
    else if (n > 0) reasons.push(`${k} costs ${String(v).slice(0, 20)} USD per unit`);
  }
  return { zero: reasons.length === 0, reasons };
}

export interface FreeCheck {
  model: string;
  kind: 'chat' | 'embedding';
  eligible: boolean;
  reasons: string[];
  endpoints: { provider: string; free: boolean }[];
  /**
   * Whether a free endpoint can satisfy the zero-data-retention setting, from OpenRouter's public ZDR list.
   * null = not checked or the list was unavailable (routing still enforces the setting).
   */
  privacy: { zdrRequired: boolean; zdrEndpoints: { provider: string; safetyRetention: boolean | null }[] | null; compatible: boolean | null };
  checkedAt: string;
}

type CheckMap = Record<string, FreeCheck>;
const KEY = 'openrouter.freecheck';

function readChecks(ctx: Ctx): CheckMap { return pj<CheckMap>(ctx.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', KEY)?.value, {}); }
function writeChecks(ctx: Ctx, m: CheckMap) { ctx.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', KEY, j(m)); }

export function cachedFreeCheck(ctx: Ctx, model: string | null, kind: FreeCheck['kind'] = 'chat'): (FreeCheck & { fresh: boolean }) | null {
  if (!model) return null;
  const c = readChecks(ctx)[`${kind}:${model}`];
  if (!c) return null;
  return { ...c, fresh: Date.now() - Date.parse(c.checkedAt) < FREE_CHECK_TTL_MS };
}

export function clearFreeChecks(ctx: Ctx) { writeChecks(ctx, {}); }

/** Fetch current pricing for the exact model and decide. Network: metadata only, never prompts or the key. */
export async function checkFreeModel(ctx: Ctx, model: string, kind: FreeCheck['kind'], timeoutMs: number, signal?: AbortSignal, zdrRequired = false): Promise<FreeCheck> {
  const reasons: string[] = [];
  let endpoints: FreeCheck['endpoints'] = [];
  let privacy: FreeCheck['privacy'] = { zdrRequired, zdrEndpoints: null, compatible: null };
  try {
    if (kind === 'chat') {
      const eps = await ctx.ai.openrouter.modelEndpoints(model, timeoutMs, signal);
      endpoints = eps.map((e) => ({ provider: e.provider, free: zeroPricing(e.pricing).zero }));
      if (!eps.length) reasons.push('OpenRouter lists no provider endpoint for this exact model id right now');
      for (const e of eps) {
        const z = zeroPricing(e.pricing);
        if (!z.zero) reasons.push(`endpoint "${e.provider}": ${z.reasons.join('; ')}`);
      }
    } else {
      const models = await ctx.ai.openrouter.listEmbeddingModels(timeoutMs, signal);
      const m = models.find((x) => x.id === model);
      if (!m) reasons.push('the embedding catalogue does not list this exact model id');
      else {
        const z = zeroPricing(m.pricing);
        if (!z.zero) reasons.push(...z.reasons);
        // The per-provider endpoints must be free too.
        const eps = await ctx.ai.openrouter.modelEndpoints(model, timeoutMs, signal).catch(() => null);
        if (!eps || !eps.length) reasons.push('OpenRouter lists no provider endpoint for this embedding model right now');
        else {
          endpoints = eps.map((e) => ({ provider: e.provider, free: zeroPricing(e.pricing).zero }));
          for (const e of eps) { const ze = zeroPricing(e.pricing); if (!ze.zero) reasons.push(`endpoint "${e.provider}": ${ze.reasons.join('; ')}`); }
        }
      }
    }
  } catch (e) {
    const code = e instanceof ProviderError ? e.code : 'unknown';
    throw new AppError(502, 'free_check_failed', `Attest could not confirm that "${model}" is free right now (${code}), so nothing was sent.`);
  }
  if (zdrRequired && reasons.length === 0) {
    try {
      const zdr = (await ctx.ai.openrouter.zdrEndpoints(timeoutMs, signal)).filter((z) => z.model === model);
      privacy = { zdrRequired, zdrEndpoints: zdr.map((z) => ({ provider: z.provider, safetyRetention: z.safetyRetention })), compatible: zdr.length > 0 };
    } catch { /* the public list is a convenience; request routing still enforces zdr */ }
  }
  const check: FreeCheck = { model, kind, eligible: reasons.length === 0, reasons: reasons.slice(0, 12), endpoints: endpoints.slice(0, 40), privacy, checkedAt: new Date().toISOString() };
  const all = readChecks(ctx);
  all[`${kind}:${model}`] = check;
  writeChecks(ctx, all);
  return check;
}

/** Fail closed unless the exact model is verified free within the TTL (re-checked here if stale). */
export async function assertFreeEligible(ctx: Ctx, model: string, kind: FreeCheck['kind'], timeoutMs: number, signal?: AbortSignal, zdrRequired = false): Promise<FreeCheck> {
  assertNotHalted(ctx);
  if (/^openrouter\//.test(model) || model.startsWith('~')) throw new AppError(409, 'not_free', 'Router aliases can switch models silently and are not allowed in free-only mode. Choose an exact model id.');
  const cached = cachedFreeCheck(ctx, model, kind);
  const check = cached?.fresh && (cached.privacy?.zdrRequired ?? false) === zdrRequired ? cached : await checkFreeModel(ctx, model, kind, timeoutMs, signal, zdrRequired);
  if (check.eligible && check.privacy?.compatible === false) throw new AppError(409, 'no_provider', `"${model}" is free, but none of its free endpoints is listed as zero data retention, which your privacy settings require. Nothing was sent, and Attest does not relax privacy settings to make a request work. Choose another model, or draft without AI.`);
  if (!check.eligible) throw new AppError(409, 'not_free', `Free-only mode: "${model}" cannot be confirmed as free (${check.reasons.slice(0, 3).join('; ')}). Nothing was sent. Choose a model whose every price is zero.`);
  return check;
}

/** Request-level price ceiling for free-only mode (USD per million tokens / per request / per image). */
export const FREE_MAX_PRICE = { prompt: 0, completion: 0, request: 0, image: 0 } as const;

/* ------------------------------------------------------------------ circuit breaker */

export interface Halt { reason: string; at: string; model: string | null }

export function currentHalt(ctx: Ctx): Halt | null {
  return pj<Halt | null>(ctx.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'openrouter.halt'")?.value, null);
}

export function assertNotHalted(ctx: Ctx) {
  const h = currentHalt(ctx);
  if (h) throw new AppError(409, 'halted', `Remote requests are stopped: ${h.reason} Review it in Settings before sending anything else.`);
}

/** Stop every remote request and return to Private mode. Only a person can clear it. */
export function tripHalt(ctx: Ctx, reason: string, model: string | null) {
  const h: Halt = { reason: reason.slice(0, 300), at: new Date().toISOString(), model };
  ctx.db.run("INSERT INTO settings (key, value) VALUES ('openrouter.halt', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", j(h));
  const raw = ctx.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'ai.settings'")?.value;
  if (raw) {
    const s = pj<Record<string, unknown>>(raw, {});
    s.mode = 'private';
    ctx.db.run("UPDATE settings SET value = ? WHERE key = 'ai.settings'", j(s));
  }
  audit(ctx.db, { workspaceId: null, action: 'ai.halted', entityType: 'settings', detail: { reason: h.reason, model } });
  return h;
}

export function clearHalt(ctx: Ctx) {
  const h = currentHalt(ctx);
  ctx.db.run("DELETE FROM settings WHERE key = 'openrouter.halt'");
  if (h) audit(ctx.db, { workspaceId: null, action: 'ai.halt_cleared', entityType: 'settings', detail: { reason: h.reason } });
}

/** Inspect a completed response. A reported charge, or a different model family, trips the breaker. */
export function inspectResponse(ctx: Ctx, requested: string, res: { model: string; usage: { costUsd: number | null; costReported: boolean } }, freeOnly: boolean): { anomaly: string | null } {
  if (freeOnly && res.usage.costReported && (res.usage.costUsd ?? 0) > 0) {
    tripHalt(ctx, `OpenRouter reported a cost of $${res.usage.costUsd} for a request that should have been free.`, requested);
    return { anomaly: 'charged' };
  }
  const base = (m: string) => m.replace(/:free$/, '').toLowerCase();
  const author = (m: string) => m.split('/')[0]!.toLowerCase();
  if (res.model && base(res.model) !== base(requested)) {
    if (author(res.model) !== author(requested)) {
      tripHalt(ctx, `OpenRouter answered with a different model ("${res.model.slice(0, 80)}") than the one selected.`, requested);
      return { anomaly: 'different_model' };
    }
    return { anomaly: 'model_variant' };
  }
  return { anomaly: null };
}
