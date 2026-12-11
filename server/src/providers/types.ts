/** Provider abstraction. Provider-specific behaviour stays inside each adapter. */
export type ProviderId = 'none' | 'ollama' | 'openrouter';
export type PrivacyMode = 'private' | 'connected';

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

export interface StructuredChatRequest {
  model: string;
  messages: ChatMessage[];
  schema: object;
  schemaName: string;
  maxTokens: number;
  timeoutMs: number;
  /** Reasoning models: ask for low effort and keep reasoning text out of the response (it still uses output tokens). */
  reasoning?: { effort: 'low' | 'medium' | 'high'; exclude: boolean } | null;
  signal?: AbortSignal;
}

export interface Usage { promptTokens: number | null; completionTokens: number | null; costUsd: number | null; costReported: boolean }

export interface ChatResult { content: string; ms: number; model: string; usage: Usage; generationId?: string | null; providerName?: string | null; attempts?: number }

export type ProviderErrorCode =
  | 'private_mode' | 'not_configured' | 'no_key' | 'consent_required' | 'paid_not_allowed' | 'budget_exceeded' | 'context_too_large'
  | 'invalid_key' | 'insufficient_credits' | 'forbidden' | 'rate_limited' | 'timeout' | 'no_provider' | 'model_unavailable'
  | 'unsupported_structured_outputs' | 'provider_error' | 'malformed_response' | 'truncated' | 'refused_by_model' | 'network' | 'cancelled' | 'redirect_refused' | 'not_free' | 'free_check_failed' | 'halted';

/** Errors are safe to show: they never contain prompts, keys or raw provider payloads. */
export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly status: number;
  readonly retryAfterMs: number | null;
  readonly retryable: boolean;
  constructor(code: ProviderErrorCode, message: string, opts: { status?: number; retryAfterMs?: number | null; retryable?: boolean } = {}) {
    super(message);
    this.code = code;
    this.status = opts.status ?? 502;
    this.retryAfterMs = opts.retryAfterMs ?? null;
    this.retryable = opts.retryable ?? false;
  }
}

export interface ModelInfo {
  id: string;
  name: string | null;
  contextLength: number | null;
  structuredOutputs: boolean | null;
  /** The model accepts the `reasoning` parameter (it may spend output tokens on hidden reasoning). */
  reasoning?: boolean | null;
  /** USD per million tokens (converted from OpenRouter's per-token strings). null = unknown. */
  /** Raw published pricing object (USD per token strings), kept so eligibility can be re-checked strictly. */
  pricing?: Record<string, unknown> | null;
  pricePromptPerM: number | null;
  priceCompletionPerM: number | null;
  free: boolean;
  available: boolean;
}
