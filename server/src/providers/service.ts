import type { Ctx } from '../context.ts';
import { pj, j } from '../db/index.ts';
import { audit } from '../audit.ts';
import { AppError, badRequest } from '../util/errors.ts';
import { getProject, getQuestion } from '../services/projects.ts';
import type { Candidate } from '../answer/assess.ts';
import { CONSENT_TEXT, CONSENT_TEXT_VERSION, EMBEDDINGS_CONSENT_TEXT, consentHistory, getAiSettings, hasConsent, recordConsent, saveAiSettings, type AiSettings, type OpenRouterSettings } from './settings.ts';
import { ProviderError, type ChatMessage, type ModelInfo } from './types.ts';
import { detect, payloadHash, redact, type Finding } from './outbound.ts';
import { approxTokens, estimateCost, recordUsage, usageSummary, type CostEstimate } from './spend.ts';
import { FREE_MAX_PRICE, assertFreeEligible, assertNotHalted, cachedFreeCheck, checkFreeModel, clearHalt, currentHalt, inspectResponse } from './freepolicy.ts';

const MODEL_ID = /^[a-z0-9][a-z0-9._\-]*\/[A-Za-z0-9._:\-]{1,120}$/;

export function validateModelId(id: string): string {
  const m = id.trim();
  if (!MODEL_ID.test(m)) throw badRequest('Enter a model identifier such as "provider/model-name" (as listed by OpenRouter).');
  if (/^openrouter\/(auto|free)/.test(m) || m.startsWith('~')) throw badRequest('Router aliases are not allowed: they can switch to a different (possibly paid) model silently. Choose a specific model.');
  return m;
}

function catalog(ctx: Ctx): { fetchedAt: string | null; models: ModelInfo[]; mocked?: boolean } {
  return pj(ctx.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'openrouter.catalog'")?.value, { fetchedAt: null, models: [] });
}

export function catalogEntry(ctx: Ctx, id: string | null): ModelInfo | null {
  if (!id) return null;
  return catalog(ctx).models.find((m) => m.id === id) ?? null;
}

export async function aiStatus(ctx: Ctx) {
  const s = getAiSettings(ctx.db);
  const key = await ctx.ai.credentials.status(s.openrouter.keyStorage === 'keychain');
  const cat = catalog(ctx);
  const model = catalogEntry(ctx, s.openrouter.model);
  return {
    mode: s.mode, provider: s.provider, openrouter: s.openrouter, key,
    consent: { connected: hasConsent(ctx.db, 'connected_mode'), embeddings: hasConsent(ctx.db, 'remote_embeddings'), textVersion: CONSENT_TEXT_VERSION, text: CONSENT_TEXT, embeddingsText: EMBEDDINGS_CONSENT_TEXT, history: consentHistory(ctx.db) },
    catalog: { fetchedAt: cat.fetchedAt, count: cat.models.length, selected: model },
    pricing: model ? (model.free ? 'free' : model.pricePromptPerM === null ? 'unknown' : 'paid') : s.openrouter.model ? 'unknown' : null,
    freeCheck: cachedFreeCheck(ctx, s.openrouter.model, 'chat'),
    embedFreeCheck: cachedFreeCheck(ctx, s.openrouter.embedModel, 'embedding'),
    halt: currentHalt(ctx),
    usage: usageSummary(ctx.db, ctx.ai.startedAt),
    ready: readiness(ctx, s, key.configured),
  };
}

function readiness(ctx: Ctx, s: AiSettings, keyConfigured: boolean): { ok: boolean; reason: string | null } {
  if (s.provider !== 'openrouter') return { ok: false, reason: 'OpenRouter is not the selected provider.' };
  if (s.mode !== 'connected') return { ok: false, reason: 'Private mode is on: no external inference is allowed.' };
  if (!hasConsent(ctx.db, 'connected_mode')) return { ok: false, reason: 'Connected mode has not been consented to.' };
  if (!keyConfigured) return { ok: false, reason: 'No OpenRouter API key is configured.' };
  if (!s.openrouter.model) return { ok: false, reason: 'No model is selected.' };
  return { ok: true, reason: null };
}

export interface SettingsPatch {
  mode?: 'private' | 'connected';
  provider?: 'none' | 'ollama' | 'openrouter';
  acceptConsentVersion?: string;
  openrouter?: Partial<OpenRouterSettings>;
}

export async function updateAiSettings(ctx: Ctx, patch: SettingsPatch) {
  const s = getAiSettings(ctx.db);
  if (patch.provider) s.provider = patch.provider;
  if (patch.openrouter) {
    const o = patch.openrouter;
    if (o.model !== undefined) s.openrouter.model = o.model ? validateModelId(o.model) : null;
    if (o.embedModel !== undefined) s.openrouter.embedModel = o.embedModel ? validateModelId(o.embedModel) : null;
    const num = (v: unknown, min: number, max: number, name: string) => { const n = Number(v); if (!Number.isFinite(n) || n < min || n > max) throw badRequest(`${name} must be between ${min} and ${max}.`); return n; };
    if (o.timeoutMs !== undefined) s.openrouter.timeoutMs = num(o.timeoutMs, 5_000, 300_000, 'Timeout');
    if (o.maxOutputTokens !== undefined) s.openrouter.maxOutputTokens = num(o.maxOutputTokens, 64, 8_192, 'Maximum output tokens');
    if (o.contextBudgetChars !== undefined) s.openrouter.contextBudgetChars = num(o.contextBudgetChars, 1_000, 100_000, 'Context budget');
    if (o.maxEvidencePassages !== undefined) s.openrouter.maxEvidencePassages = num(o.maxEvidencePassages, 1, 12, 'Evidence passages');
    if (o.retries !== undefined) s.openrouter.retries = num(o.retries, 0, 3, 'Retries');
    if (o.sessionBudgetUsd !== undefined) s.openrouter.sessionBudgetUsd = num(o.sessionBudgetUsd, 0, 100, 'Session budget');
    if (o.dailyRequestLimit !== undefined) s.openrouter.dailyRequestLimit = num(o.dailyRequestLimit, 1, 10_000, 'Daily request limit');
    if (o.freeOnly !== undefined) {
      if (o.freeOnly) { s.openrouter.freeOnly = true; if (s.openrouter.allowPaid) { s.openrouter.allowPaid = false; recordConsent(ctx.db, 'paid_inference', false, { reason: 'free-only mode turned on' }); } }
      else s.openrouter.freeOnly = false;
    }
    if (o.allowPaid !== undefined) {
      if (o.allowPaid && s.openrouter.freeOnly) throw badRequest('Free-only mode is on, so paid inference cannot be allowed. Turn free-only mode off first.');
      s.openrouter.allowPaid = !!o.allowPaid; recordConsent(ctx.db, 'paid_inference', s.openrouter.allowPaid);
    }
    for (const k of ['denyDataCollection', 'zeroDataRetention', 'redactSecrets', 'sendDocumentNames'] as const) if (o[k] !== undefined) s.openrouter[k] = !!o[k];
    if (o.keyStorage !== undefined) s.openrouter.keyStorage = o.keyStorage === 'keychain' ? 'keychain' : 'session';
  }
  if (patch.mode === 'connected') {
    assertNotHalted(ctx);
    if (s.provider !== 'openrouter') throw badRequest('Select OpenRouter as the provider before enabling Connected mode.');
    if (patch.acceptConsentVersion !== CONSENT_TEXT_VERSION && !hasConsent(ctx.db, 'connected_mode')) throw new AppError(409, 'consent_required', 'Read and accept the Connected-mode disclosure first.', { text: CONSENT_TEXT, version: CONSENT_TEXT_VERSION });
    if (patch.acceptConsentVersion === CONSENT_TEXT_VERSION) recordConsent(ctx.db, 'connected_mode', true);
    s.mode = 'connected';
  } else if (patch.mode === 'private') {
    if (s.mode === 'connected') recordConsent(ctx.db, 'connected_mode', false, { reason: 'switched to private mode' });
    s.mode = 'private';
  }
  // Leaving OpenRouter always returns to Private mode: never keep a remote mode for a local provider.
  if (s.provider !== 'openrouter') s.mode = 'private';
  saveAiSettings(ctx.db, s);
  audit(ctx.db, { workspaceId: null, action: 'ai.settings_changed', entityType: 'settings', detail: { mode: s.mode, provider: s.provider, model: s.openrouter.model, freeOnly: s.openrouter.freeOnly, allowPaid: s.openrouter.allowPaid } });
  return aiStatus(ctx);
}

export async function setApiKey(ctx: Ctx, key: string, storage: 'session' | 'keychain') {
  const s = getAiSettings(ctx.db);
  try {
    if (storage === 'keychain') await ctx.ai.credentials.saveToKeychain(key);
    else ctx.ai.credentials.setSession(key);
  } catch (e) { throw badRequest((e as Error).message); }
  s.openrouter.keyStorage = storage;
  saveAiSettings(ctx.db, s);
  audit(ctx.db, { workspaceId: null, action: 'ai.key_set', entityType: 'settings', detail: { storage } });
  return aiStatus(ctx);
}

export async function removeApiKey(ctx: Ctx) {
  ctx.ai.credentials.clearSession();
  await ctx.ai.credentials.removeFromKeychain().catch(() => undefined);
  const s = getAiSettings(ctx.db);
  s.mode = 'private';
  saveAiSettings(ctx.db, s);
  recordConsent(ctx.db, 'connected_mode', false, { reason: 'key removed' });
  audit(ctx.db, { workspaceId: null, action: 'ai.key_removed', entityType: 'settings' });
  return aiStatus(ctx);
}

/** Explicit user action only, and only in Connected mode (Private mode makes no provider metadata requests). */
export async function refreshCatalog(ctx: Ctx, signal?: AbortSignal) {
  const s = getAiSettings(ctx.db);
  if (s.mode !== 'connected' || s.provider !== 'openrouter') throw new AppError(409, 'private_mode', 'Fetching the model list contacts OpenRouter. Enable Connected mode first.');
  try {
    const models = await ctx.ai.openrouter.listModels(s.openrouter.timeoutMs, signal);
    ctx.db.run("INSERT INTO settings (key, value) VALUES ('openrouter.catalog', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", j({ fetchedAt: new Date().toISOString(), models }));
    recordUsage(ctx.db, { workspaceId: null, provider: 'openrouter', model: '-', purpose: 'model list', status: 'ok', requestChars: 0 });
    return { count: models.length, fetchedAt: new Date().toISOString() };
  } catch (e) {
    throw toAppError(e);
  }
}

export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  if (e instanceof ProviderError) return new AppError(e.status >= 400 && e.status < 600 ? e.status : 502, e.code, e.message);
  return new AppError(502, 'provider_error', 'The provider request failed.');
}

/* ------------------------------------------------------------- outbound assembly */

export interface OutboundPlan {
  provider: 'openrouter';
  model: string;
  purpose: string;
  messages: ChatMessage[];
  passages: { label: string; passageId: number; meta: string; text: string; redacted: boolean }[];
  findings: Finding[];
  chars: number;
  approxTokens: number;
  estimate: CostEstimate;
  pricing: 'free' | 'paid' | 'unknown';
  freeOnly: boolean;
  freeCheck: { eligible: boolean; checkedAt: string; fresh: boolean; endpoints: number } | null;
  hash: string;
  blockers: string[];
  candidates: Candidate[];
}

/** Assemble exactly what would leave the machine for one question: minimised, redacted, bounded, previewable. */
export function planOutbound(ctx: Ctx, questionText: string, questionType: string, options: string[], scopeText: string, candidates: Candidate[], systemPrompt: string): OutboundPlan {
  const s = getAiSettings(ctx.db);
  const o = s.openrouter;
  if (!o.model) throw new AppError(409, 'not_configured', 'Select an OpenRouter model in Settings first.');
  const budget = o.contextBudgetChars;
  const passages: OutboundPlan['passages'] = [];
  const findings: Finding[] = [];
  let used = questionText.length + systemPrompt.length;
  for (const c of candidates.filter((x) => x.authority !== 'superseded' && x.strength !== 'context').slice(0, o.maxEvidencePassages)) {
    const label = `E${passages.length + 1}`;
    const raw = c.text.slice(0, 1500);
    const f = detect(raw, `evidence ${label}`);
    findings.push(...f);
    const text = o.redactSecrets ? redact(raw, { personal: false }) : raw;
    const meta = [o.sendDocumentNames ? c.documentName : null, c.authority.replace('_', ' '), c.effectiveDate ? `effective ${c.effectiveDate.slice(0, 7)}` : null, c.expired ? 'past review date' : null].filter(Boolean).join('; ');
    if (used + text.length + meta.length + 60 > budget) break;
    used += text.length + meta.length + 60;
    passages.push({ label, passageId: c.passageId, meta, text, redacted: text !== raw });
  }
  findings.push(...detect(questionText, 'question'));
  const evidence = passages.map((p) => `<evidence id="${p.label}" source="${p.meta.replace(/"/g, "'")}">\n${p.text.replace(/<\/?evidence/gi, '‹evidence')}\n</evidence>`).join('\n\n');
  const user = `${scopeText ? `Scope asked about: ${scopeText}\n` : ''}Question type: ${questionType}${options.length ? ` (options: ${options.join(', ')})` : ''}\nQuestion: ${o.redactSecrets ? redact(questionText, { personal: false }) : questionText}\n\nEvidence passages:\n${evidence || '(none found)'}\n\nReturn JSON only.`;
  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }, { role: 'user', content: user }];
  const chars = systemPrompt.length + user.length;
  const model = catalogEntry(ctx, o.model);
  const estimate = estimateCost(model, chars, o.maxOutputTokens);
  const pricing: OutboundPlan['pricing'] = model ? (model.free ? 'free' : model.pricePromptPerM === null ? 'unknown' : 'paid') : 'unknown';
  const blockers: string[] = [];
  const halt = currentHalt(ctx);
  if (halt) blockers.push(`Remote requests are stopped: ${halt.reason}`);
  const fc = cachedFreeCheck(ctx, o.model, 'chat');
  if (o.freeOnly) {
    if (fc && !fc.eligible) blockers.push(`Free-only mode: this model could not be confirmed as free (${fc.reasons.slice(0, 2).join('; ')}).`);
    else if (fc && o.zeroDataRetention && fc.privacy?.compatible === false) blockers.push('None of this model\'s free endpoints is listed as zero data retention, which your privacy settings require.');
    else if (model && !model.free) blockers.push('Free-only mode: the catalogue lists a non-zero or unknown price for this model.');
  } else if (pricing !== 'free' && !o.allowPaid) blockers.push(pricing === 'unknown' ? 'The cost of this model cannot be determined, and paid inference is not allowed. Allow paid inference in Settings, or select a model whose catalogue price is free.' : 'This model is paid, and paid inference is not allowed in Settings.');
  if (model && model.structuredOutputs === false) blockers.push('The catalogue says this model does not support structured outputs.');
  const spent = usageSummary(ctx.db, ctx.ai.startedAt);
  if (estimate.usd !== null && spent.sessionUsd + estimate.usd > o.sessionBudgetUsd) blockers.push(`This request (≈$${estimate.usd}) would exceed the session budget of $${o.sessionBudgetUsd} (already ≈$${spent.sessionUsd}).`);
  if (spent.todayRequests >= o.dailyRequestLimit) blockers.push(`The daily request limit (${o.dailyRequestLimit}) has been reached.`);
  return { provider: 'openrouter', model: o.model, purpose: 'Draft an answer to one questionnaire question from the listed evidence', messages, passages, findings, chars, approxTokens: approxTokens(chars), estimate, pricing, freeOnly: o.freeOnly, freeCheck: fc ? { eligible: fc.eligible, checkedAt: fc.checkedAt, fresh: fc.fresh, endpoints: fc.endpoints.length } : null, hash: payloadHash({ model: o.model, messages, maxTokens: o.maxOutputTokens }), blockers, candidates };
}

export function previewView(plan: OutboundPlan) {
  return {
    provider: plan.provider, model: plan.model, purpose: plan.purpose, chars: plan.chars, approxTokens: plan.approxTokens, estimate: plan.estimate, pricing: plan.pricing, freeOnly: plan.freeOnly, freeCheck: plan.freeCheck,
    passages: plan.passages.map((p) => ({ label: p.label, meta: p.meta, text: p.text, redacted: p.redacted })),
    findings: plan.findings, sensitive: plan.findings.length > 0, hash: plan.hash, blockers: plan.blockers,
    messages: plan.messages,
    note: 'Secret detection is pattern-based and does not catch everything. Review the text that will be sent.',
  };
}

/** Every precondition for sending, checked again at send time (fail closed). */
export async function guardSend(ctx: Ctx, plan: OutboundPlan, opts: { previewHash?: string; acknowledgeSensitive?: boolean }) {
  const s = getAiSettings(ctx.db);
  const r = readiness(ctx, s, (await ctx.ai.credentials.status(s.openrouter.keyStorage === 'keychain')).configured);
  if (!r.ok) throw new AppError(409, s.mode !== 'connected' ? 'private_mode' : 'not_configured', r.reason!);
  if (!opts.previewHash || opts.previewHash !== plan.hash) throw new AppError(409, 'preview_required', 'Review the outbound request preview before sending. (The request changed since the preview was shown.)');
  if (plan.findings.length && !opts.acknowledgeSensitive) throw new AppError(409, 'sensitive_content', 'The request may contain sensitive material. Review the flagged items and confirm before sending.', { findings: plan.findings });
  if (plan.blockers.length) throw new AppError(409, 'policy_blocked', plan.blockers.join(' '));
  // Live, fail-closed price verification immediately before sending (re-fetched when older than 15 minutes).
  if (s.openrouter.freeOnly) await assertFreeEligible(ctx, plan.model, 'chat', Math.min(s.openrouter.timeoutMs, 20_000), undefined, s.openrouter.zeroDataRetention);
}

/** Request budget, checked before every attempt (retries included). */
export function assertRequestBudget(ctx: Ctx) {
  assertNotHalted(ctx);
  const s = getAiSettings(ctx.db);
  const spent = usageSummary(ctx.db, ctx.ai.startedAt);
  if (spent.todayRequests >= s.openrouter.dailyRequestLimit) throw new AppError(409, 'budget_exceeded', `The daily request limit (${s.openrouter.dailyRequestLimit}) has been reached. Retries count toward it.`);
}

/** Shared send path for every structured chat request (drafts, connection tests). */
async function structuredChat(ctx: Ctx, workspaceId: string | null, purpose: string, model: string, messages: ChatMessage[], schema: object, schemaName: string, chars: number, estimateUsd: number | null, signal?: AbortSignal) {
  const s = getAiSettings(ctx.db);
  const key = await ctx.ai.credentials.resolve(s.openrouter.keyStorage === 'keychain');
  if (!key) throw new AppError(409, 'no_key', 'No OpenRouter API key is configured.');
  const info = catalogEntry(ctx, model);
  const maxPrice = s.openrouter.freeOnly ? FREE_MAX_PRICE
    : info && info.pricePromptPerM !== null && info.priceCompletionPerM !== null && !info.free ? { prompt: info.pricePromptPerM, completion: info.priceCompletionPerM } : null;
  let attemptNo = 0;
  try {
    const res = await ctx.ai.openrouter.chat(key.key, { model, messages, schema, schemaName, maxTokens: s.openrouter.maxOutputTokens, timeoutMs: s.openrouter.timeoutMs, reasoning: info?.reasoning ? { effort: 'low', exclude: true } : null, ...(signal ? { signal } : {}) },
      { denyDataCollection: s.openrouter.denyDataCollection, zeroDataRetention: s.openrouter.zeroDataRetention }, maxPrice, s.openrouter.retries, {
        beforeAttempt: (n) => { attemptNo = n + 1; assertRequestBudget(ctx); },
        onAttemptError: (e, ms) => recordUsage(ctx.db, { workspaceId, provider: 'openrouter', model, purpose, status: 'error', requestChars: chars, errorCode: (e as ProviderError).code ?? 'unknown', ms, attempt: attemptNo }),
      });
    recordUsage(ctx.db, { workspaceId, provider: 'openrouter', model, purpose, status: 'ok', requestChars: chars, usage: res.usage, estimateUsd, ms: res.ms, generationId: res.generationId ?? null, providerName: res.providerName ?? null, responseModel: res.model, attempt: attemptNo });
    const anomaly = inspectResponse(ctx, model, res, s.openrouter.freeOnly).anomaly;
    if (anomaly === 'charged' || anomaly === 'different_model') throw new AppError(409, 'halted', 'The response was not what free-only mode allows (see Settings). It was not saved, and remote requests are stopped.');
    return { ...res, anomaly };
  } catch (e) {
    const err = toAppError(e);
    throw new AppError(err.status, err.code, await ctx.ai.credentials.scrub(err.message, s.openrouter.keyStorage === 'keychain'), err.details);
  }
}

export async function sendChat(ctx: Ctx, workspaceId: string, plan: OutboundPlan, schema: object, signal?: AbortSignal) {
  return structuredChat(ctx, workspaceId, 'draft', plan.model, plan.messages, schema, 'attest_answer', plan.chars, plan.estimate.usd, signal);
}

/* ------------------------------------------------------------- connection test and key status */

/** The exact, fictional text of the connection test. It contains no workspace data and is shown before sending. */
export const CONNECTION_TEST = {
  system: 'You extract facts from the provided text only. Return JSON that matches the schema.',
  user: 'Fictional company Northstar Example retains standard audit logs for seven days. Return the retention period as structured JSON.',
  schema: { type: 'object', properties: { retention_days: { type: 'integer' }, subject: { type: 'string' } }, required: ['retention_days', 'subject'], additionalProperties: false },
};

export async function connectionTest(ctx: Ctx, signal?: AbortSignal) {
  const s = getAiSettings(ctx.db);
  const r = readiness(ctx, s, (await ctx.ai.credentials.status(s.openrouter.keyStorage === 'keychain')).configured);
  if (!r.ok) throw new AppError(409, s.mode !== 'connected' ? 'private_mode' : 'not_configured', r.reason!);
  const model = s.openrouter.model!;
  const check = s.openrouter.freeOnly ? await assertFreeEligible(ctx, model, 'chat', Math.min(s.openrouter.timeoutMs, 20_000), signal, s.openrouter.zeroDataRetention) : null;
  const messages: ChatMessage[] = [{ role: 'system', content: CONNECTION_TEST.system }, { role: 'user', content: CONNECTION_TEST.user }];
  const res = await structuredChat(ctx, null, 'connection test', model, messages, CONNECTION_TEST.schema, 'attest_connection_test', CONNECTION_TEST.system.length + CONNECTION_TEST.user.length, 0, signal);
  let parsed: unknown = null;
  let schemaValid = false;
  try {
    parsed = JSON.parse(res.content);
    const p = parsed as { retention_days?: unknown; subject?: unknown };
    schemaValid = Number.isInteger(p.retention_days) && typeof p.subject === 'string';
  } catch { /* invalid JSON is reported, not thrown */ }
  const correct = schemaValid && (parsed as { retention_days: number }).retention_days === 7;
  audit(ctx.db, { workspaceId: null, action: 'ai.connection_test', entityType: 'settings', detail: { model, schemaValid, correct } });
  return {
    model, responseModel: res.model, provider: res.providerName ?? null, ms: res.ms, attempts: res.attempts ?? 1, schemaValid, correct,
    output: typeof res.content === 'string' ? res.content.slice(0, 400) : null,
    usage: res.usage, anomaly: res.anomaly, freeCheck: check ? { checkedAt: check.checkedAt, endpoints: check.endpoints } : null,
  };
}

/** OpenRouter's own report of this key's limit, usage and free-model allowance (GET /key). Connected mode only. */
export async function keyStatus(ctx: Ctx, signal?: AbortSignal) {
  const s = getAiSettings(ctx.db);
  if (s.mode !== 'connected' || s.provider !== 'openrouter') throw new AppError(409, 'private_mode', 'Checking the key contacts OpenRouter. Enable Connected mode first.');
  const key = await ctx.ai.credentials.resolve(s.openrouter.keyStorage === 'keychain');
  if (!key) throw new AppError(409, 'no_key', 'No OpenRouter API key is configured.');
  try {
    const info = await ctx.ai.openrouter.keyInfo(key.key, Math.min(s.openrouter.timeoutMs, 20_000), signal);
    return { ...info, checkedAt: new Date().toISOString() };
  } catch (e) {
    const err = toAppError(e);
    throw new AppError(err.status, err.code, await ctx.ai.credentials.scrub(err.message, s.openrouter.keyStorage === 'keychain'));
  }
}

/** Re-check the selected model's prices now (metadata only). */
export async function recheckFree(ctx: Ctx, signal?: AbortSignal) {
  const s = getAiSettings(ctx.db);
  if (s.mode !== 'connected' || s.provider !== 'openrouter') throw new AppError(409, 'private_mode', 'Checking prices contacts OpenRouter. Enable Connected mode first.');
  if (!s.openrouter.model) throw new AppError(409, 'not_configured', 'Select a model first.');
  return checkFreeModel(ctx, s.openrouter.model, 'chat', Math.min(s.openrouter.timeoutMs, 20_000), signal, s.openrouter.zeroDataRetention);
}

export function resumeAfterHalt(ctx: Ctx) { clearHalt(ctx); return aiStatus(ctx); }

export function questionScopeText(ctx: Ctx, workspaceId: string, questionId: string): string {
  const q = getQuestion(ctx, workspaceId, questionId);
  const p = getProject(ctx, workspaceId, q.project_id);
  const sc = pj<{ product?: string | null; tier?: string | null; region?: string | null }>(q.scope, {});
  return [sc.product ?? p.product_scope, sc.tier ?? p.tier_scope, sc.region ?? p.region_scope].filter(Boolean).join(', ');
}
