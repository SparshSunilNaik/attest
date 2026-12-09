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
    if (o.allowPaid !== undefined) { s.openrouter.allowPaid = !!o.allowPaid; recordConsent(ctx.db, 'paid_inference', s.openrouter.allowPaid); }
    for (const k of ['denyDataCollection', 'zeroDataRetention', 'redactSecrets', 'sendDocumentNames'] as const) if (o[k] !== undefined) s.openrouter[k] = !!o[k];
    if (o.keyStorage !== undefined) s.openrouter.keyStorage = o.keyStorage === 'keychain' ? 'keychain' : 'session';
  }
  if (patch.mode === 'connected') {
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
  audit(ctx.db, { workspaceId: null, action: 'ai.settings_changed', entityType: 'settings', detail: { mode: s.mode, provider: s.provider, model: s.openrouter.model, allowPaid: s.openrouter.allowPaid } });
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
  if (pricing !== 'free' && !o.allowPaid) blockers.push(pricing === 'unknown' ? 'The cost of this model cannot be determined, and paid inference is not allowed. Allow paid inference in Settings, or select a model whose catalogue price is free.' : 'This model is paid, and paid inference is not allowed in Settings.');
  if (model && model.structuredOutputs === false) blockers.push('The catalogue says this model does not support structured outputs.');
  const spent = usageSummary(ctx.db, ctx.ai.startedAt);
  if (estimate.usd !== null && spent.sessionUsd + estimate.usd > o.sessionBudgetUsd) blockers.push(`This request (≈$${estimate.usd}) would exceed the session budget of $${o.sessionBudgetUsd} (already ≈$${spent.sessionUsd}).`);
  if (spent.todayRequests >= o.dailyRequestLimit) blockers.push(`The daily request limit (${o.dailyRequestLimit}) has been reached.`);
  return { provider: 'openrouter', model: o.model, purpose: 'Draft an answer to one questionnaire question from the listed evidence', messages, passages, findings, chars, approxTokens: approxTokens(chars), estimate, pricing, hash: payloadHash({ model: o.model, messages, maxTokens: o.maxOutputTokens }), blockers, candidates };
}

export function previewView(plan: OutboundPlan) {
  return {
    provider: plan.provider, model: plan.model, purpose: plan.purpose, chars: plan.chars, approxTokens: plan.approxTokens, estimate: plan.estimate, pricing: plan.pricing,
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
}

export async function sendChat(ctx: Ctx, workspaceId: string, plan: OutboundPlan, schema: object, signal?: AbortSignal) {
  const s = getAiSettings(ctx.db);
  const key = await ctx.ai.credentials.resolve(s.openrouter.keyStorage === 'keychain');
  if (!key) throw new AppError(409, 'no_key', 'No OpenRouter API key is configured.');
  const model = catalogEntry(ctx, s.openrouter.model);
  const maxPrice = model && model.pricePromptPerM !== null && model.priceCompletionPerM !== null && !model.free ? { prompt: model.pricePromptPerM, completion: model.priceCompletionPerM } : null;
  try {
    const res = await ctx.ai.openrouter.chat(key.key, { model: plan.model, messages: plan.messages, schema, schemaName: 'attest_answer', maxTokens: s.openrouter.maxOutputTokens, timeoutMs: s.openrouter.timeoutMs, ...(signal ? { signal } : {}) }, { denyDataCollection: s.openrouter.denyDataCollection, zeroDataRetention: s.openrouter.zeroDataRetention }, maxPrice, s.openrouter.retries);
    recordUsage(ctx.db, { workspaceId, provider: 'openrouter', model: plan.model, purpose: 'draft', status: 'ok', requestChars: plan.chars, usage: res.usage, estimateUsd: plan.estimate.usd, ms: res.ms });
    return res;
  } catch (e) {
    recordUsage(ctx.db, { workspaceId, provider: 'openrouter', model: plan.model, purpose: 'draft', status: 'error', requestChars: plan.chars, errorCode: (e as ProviderError).code ?? 'unknown' });
    const err = toAppError(e);
    throw new AppError(err.status, err.code, await ctx.ai.credentials.scrub(err.message, s.openrouter.keyStorage === 'keychain'), err.details);
  }
}

export function questionScopeText(ctx: Ctx, workspaceId: string, questionId: string): string {
  const q = getQuestion(ctx, workspaceId, questionId);
  const p = getProject(ctx, workspaceId, q.project_id);
  const sc = pj<{ product?: string | null; tier?: string | null; region?: string | null }>(q.scope, {});
  return [sc.product ?? p.product_scope, sc.tier ?? p.tier_scope, sc.region ?? p.region_scope].filter(Boolean).join(', ');
}
