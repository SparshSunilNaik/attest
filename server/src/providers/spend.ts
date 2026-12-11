import type { Db } from '../db/index.ts';
import type { ModelInfo, Usage } from './types.ts';

export interface CostEstimate { usd: number | null; basis: string; promptTokens: number; maxCompletionTokens: number }

/** ≈4 characters per token for English prose. An estimate only; the provider's count is authoritative. */
export const approxTokens = (chars: number) => Math.ceil(chars / 4);

export function estimateCost(model: ModelInfo | null, promptChars: number, maxCompletionTokens: number): CostEstimate {
  const promptTokens = approxTokens(promptChars);
  if (!model || model.pricePromptPerM === null || model.priceCompletionPerM === null) {
    return { usd: null, basis: 'Pricing for this model is unknown (no catalogue entry). The cost cannot be estimated.', promptTokens, maxCompletionTokens };
  }
  const usd = (promptTokens * model.pricePromptPerM + maxCompletionTokens * model.priceCompletionPerM) / 1e6;
  return { usd: Math.round(usd * 1e6) / 1e6, basis: `Upper estimate: ~${promptTokens} prompt tokens × $${model.pricePromptPerM}/M + up to ${maxCompletionTokens} output tokens × $${model.priceCompletionPerM}/M (catalogue prices; the provider's bill is authoritative).`, promptTokens, maxCompletionTokens };
}

export function recordUsage(db: Db, e: { workspaceId: string | null; provider: string; model: string; purpose: string; status: 'ok' | 'error' | 'refused'; requestChars: number; usage?: Usage | null; estimateUsd?: number | null; errorCode?: string | null; ms?: number | null; generationId?: string | null; providerName?: string | null; responseModel?: string | null; attempt?: number }) {
  const reported = e.usage?.costReported ?? false;
  db.run(
    'INSERT INTO provider_usage (workspace_id, provider, model, purpose, status, request_chars, prompt_tokens, completion_tokens, cost_usd, cost_estimated, error_code, ms, at, generation_id, provider_name, response_model, attempt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    e.workspaceId, e.provider, e.model, e.purpose, e.status, e.requestChars, e.usage?.promptTokens ?? null, e.usage?.completionTokens ?? null,
    reported ? e.usage!.costUsd : e.status === 'ok' ? e.estimateUsd ?? null : 0, reported ? 0 : 1, e.errorCode ?? null, e.ms ?? null, new Date().toISOString(),
    e.generationId ?? null, e.providerName ?? null, e.responseModel ?? null, e.attempt ?? 1,
  );
}

export function usageSummary(db: Db, since: string) {
  const session = db.get<{ n: number; usd: number | null; unknown: number }>("SELECT COUNT(*) AS n, SUM(cost_usd) AS usd, SUM(CASE WHEN status = 'ok' AND cost_usd IS NULL THEN 1 ELSE 0 END) AS unknown FROM provider_usage WHERE at >= ? AND provider = 'openrouter' AND status = 'ok' AND purpose != 'model list'", since)!;
  const today = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM provider_usage WHERE at >= ? AND provider = 'openrouter' AND status != 'refused' AND purpose != 'model list'", new Date().toISOString().slice(0, 10))!;
  const recent = db.all<{ at: string; model: string; purpose: string; status: string; prompt_tokens: number | null; completion_tokens: number | null; cost_usd: number | null; cost_estimated: number; error_code: string | null; ms: number | null; provider_name: string | null; response_model: string | null; attempt: number }>("SELECT at, model, purpose, status, prompt_tokens, completion_tokens, cost_usd, cost_estimated, error_code, ms, provider_name, response_model, attempt FROM provider_usage WHERE provider = 'openrouter' ORDER BY id DESC LIMIT 20");
  const reported = db.get<{ n: number; usd: number | null }>("SELECT COUNT(*) AS n, SUM(cost_usd) AS usd FROM provider_usage WHERE provider = 'openrouter' AND status = 'ok' AND cost_estimated = 0 AND purpose != 'model list'")!;
  return { sessionRequests: session.n, sessionUsd: Math.round((session.usd ?? 0) * 1e6) / 1e6, sessionUnknownCost: session.unknown, todayRequests: today.n, recent, reportedAllTime: { requests: reported.n, usd: Math.round((reported.usd ?? 0) * 1e6) / 1e6 } };
}
