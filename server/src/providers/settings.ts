import type { Db } from '../db/index.ts';
import { pj, j } from '../db/index.ts';
import type { PrivacyMode, ProviderId } from './types.ts';

export interface OpenRouterSettings {
  model: string | null;
  embedModel: string | null;
  timeoutMs: number;
  maxOutputTokens: number;
  /** Maximum characters of question + evidence sent per request (data minimisation and cost bound). */
  contextBudgetChars: number;
  maxEvidencePassages: number;
  retries: number;
  /**
   * Strict free-only mode (default on). Every request is preceded by a live check that the exact model and all of
   * its provider endpoints are priced at zero; paid inference cannot be allowed while it is on.
   */
  freeOnly: boolean;
  /** Paid inference is refused unless explicitly allowed (and never while freeOnly is on). Unknown pricing counts as paid. */
  allowPaid: boolean;
  /** Application-side estimate cap for this server session, in USD. Not a provider-enforced limit. */
  sessionBudgetUsd: number;
  dailyRequestLimit: number;
  denyDataCollection: boolean;
  zeroDataRetention: boolean;
  keyStorage: 'session' | 'keychain';
  redactSecrets: boolean;
  sendDocumentNames: boolean;
}

export interface AiSettings {
  mode: PrivacyMode;
  provider: ProviderId;
  openrouter: OpenRouterSettings;
}

export const DEFAULT_OPENROUTER: OpenRouterSettings = {
  model: null, embedModel: null, timeoutMs: 60_000, maxOutputTokens: 1024, contextBudgetChars: 12_000, maxEvidencePassages: 6, retries: 1,
  freeOnly: true, allowPaid: false, sessionBudgetUsd: 0, dailyRequestLimit: 50, denyDataCollection: true, zeroDataRetention: true, keyStorage: 'session', redactSecrets: true, sendDocumentNames: false,
};

export const CONSENT_TEXT_VERSION = 'connected-mode-v1';
export const CONSENT_TEXT = 'In Connected mode, the selected question and the evidence passages shown in the request preview are sent to OpenRouter and to the model provider it routes to. Original documents stay on this computer. Downstream providers have their own data-handling policies; Attest requests providers that do not collect data and zero-data-retention endpoints, but cannot verify or guarantee how they handle data. Requests may cost money.';
export const EMBEDDINGS_CONSENT_VERSION = 'remote-embeddings-v1';
export const EMBEDDINGS_CONSENT_TEXT = 'Remote embeddings send the text of every indexed passage in this workspace to OpenRouter in batches, and send each evidence search query while the remote index is in use. This can transmit large parts of your knowledge vault. Embeddings are never created automatically: an index is built only when you start it, and you can delete it at any time.';
const consentVersion = (kind: string) => (kind === 'remote_embeddings' ? EMBEDDINGS_CONSENT_VERSION : CONSENT_TEXT_VERSION);

export function getAiSettings(db: Db): AiSettings {
  const raw = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'ai.settings'")?.value;
  const legacyOllama = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'ollama.chatModel'")?.value ?? null;
  const s = pj<Partial<AiSettings>>(raw, {});
  const openrouter = { ...DEFAULT_OPENROUTER, ...(s.openrouter ?? {}) };
  // Free-only always wins: paid inference cannot be enabled underneath it (fail closed on any stored combination).
  if (openrouter.freeOnly !== false) { openrouter.freeOnly = true; openrouter.allowPaid = false; }
  return {
    mode: s.mode === 'connected' ? 'connected' : 'private',
    provider: s.provider ?? (legacyOllama ? 'ollama' : 'none'),
    openrouter,
  };
}

export function saveAiSettings(db: Db, s: AiSettings) {
  db.run("INSERT INTO settings (key, value) VALUES ('ai.settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", j(s));
}

export function recordConsent(db: Db, kind: 'connected_mode' | 'remote_embeddings' | 'paid_inference', granted: boolean, detail: Record<string, unknown> = {}) {
  db.run('INSERT INTO consents (kind, granted, text_version, detail, at) VALUES (?, ?, ?, ?, ?)', kind, granted ? 1 : 0, consentVersion(kind), j(detail), new Date().toISOString());
}

export function hasConsent(db: Db, kind: 'connected_mode' | 'remote_embeddings' | 'paid_inference'): boolean {
  const r = db.get<{ granted: number; text_version: string }>('SELECT granted, text_version FROM consents WHERE kind = ? ORDER BY id DESC LIMIT 1', kind);
  return !!r && r.granted === 1 && r.text_version === consentVersion(kind);
}

export function consentHistory(db: Db) {
  return db.all<{ kind: string; granted: number; text_version: string; at: string }>('SELECT kind, granted, text_version, at FROM consents ORDER BY id DESC LIMIT 20').map((c) => ({ kind: c.kind, granted: !!c.granted, textVersion: c.text_version, at: c.at }));
}
