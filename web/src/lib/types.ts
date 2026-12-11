export type Authority = 'approved_policy' | 'approved_spec' | 'approved_response' | 'unreviewed' | 'superseded';
export type SupportState = 'supported' | 'partial' | 'conflicting' | 'insufficient';
export type ReviewState = 'unanswered' | 'draft' | 'needs_evidence' | 'needs_review' | 'approved' | 'revision_requested';
export type QType = 'yes_no' | 'short_text' | 'long_text' | 'multiple_choice' | 'numeric' | 'date' | 'attachment';
export type YesNo = 'yes' | 'no' | 'partial' | 'needs_confirmation' | null;

export interface Loc { page?: number; pageEnd?: number; sheet?: string; row?: number; cells?: string; cell?: string; commentCell?: string; table?: number; tableRow?: number; col?: number; paragraph?: number; line?: number; column?: string; headingPath?: string[] }

export interface Workspace { id: string; name: string; description: string; products: string[]; tiers: string[]; regions: string[]; reviewerName: string; isSample: boolean; createdAt: string; updatedAt: string; lastActivity: { at: string; action: string } | null; processing: number; unreviewed: number; counts: { sources: number; projects: number; questions: number; approved: number; library: number } }

export interface Doc {
  id: string; name: string; role: string; authority: Authority; scope: string | null; effectiveDate: string | null; reviewDate: string | null; expired: boolean; notes: string;
  currentRevisionId: string | null; revno: number | null; format: string | null; size: number | null; sha256: string | null; importedAt: string | null; parseStatus: string | null;
  warnings: string[]; stats: Record<string, unknown>; error: string | null; passages: number; createdAt: string; updatedAt: string;
  preview?: { heading: string | null; text: string };
}
export interface DocDetail extends Doc { revisions: { id: string; revno: number; originalName: string; format: string; size: number; sha256: string; importedAt: string; parseStatus: string; parser: string | null; warnings: string[]; error: string | null }[]; dependentAnswers: number }

export interface Segment { ord: number; kind: string; text: string; heading: string | null; loc: Loc }
export interface SegmentPage { revision: { id: string; revno: number; documentId: string; format: string; parseStatus: string; originalName: string }; total: number; offset: number; segments: Segment[] }

export interface Hit {
  passageId: number; documentId: string; documentName: string; revisionId: string; revno: number; authority: Authority; scope: string | null; effectiveDate: string | null; reviewDate: string | null;
  importedAt: string; expired: boolean; ageDays: number | null; heading: string | null; loc: Loc; text: string; matchedTerms: string[]; termCoverage: number;
  lexical: { rank: number; score: number } | null; semantic: { rank: number; similarity: number } | null; fused: number;
}
export interface Disagreement { kind: 'conflict' | 'potential' | 'scope_difference' | 'superseded'; topic: string; summary: string; sides: { passageId: number; documentName: string; authority: string; current: boolean; value: string; scope: string; effectiveDate: string | null; sentence: string }[] }
export interface QuestionPart { label: string; predicates: string[]; status: 'supported' | 'unresolved' | 'other_scope'; passageIds: number[] }
export interface SearchResult { query: string; hits: Hit[]; disagreements?: Disagreement[]; diagnostics: { terms: string[]; expanded: string[]; fts: string | null; lexicalCandidates: number; semantic: { used: boolean; reason: string; candidates: number; model: string | null }; excludedByScope: number; excludedSuperseded: number; excludedByFilter?: number; fusion: string; ms: number } }
export interface Qualification { relevance: number; authority: 'strong' | 'weak'; applicability: 'applies' | 'universal' | 'other_scope' | 'unstated' | 'not_assessed'; current: boolean; specific: boolean; statements: { text: string; predicate: string; value: string | null; scope: string; polarity: string; modality: string }[] }
export interface Candidate extends Hit { strength: 'strong' | 'weak' | 'context'; flags: string[]; keyCoverage: number; qualification: Qualification }
export interface Conflict { topic: string; object: string | null; severity: 'conflict' | 'caution'; kind: string; summary: string; sides: { passageId: number; documentName: string; authority: string; value: string; sentence: string; scope: string; effectiveDate: string | null }[] }
export interface ScopeDifference { topic: string; summary: string; sides: { passageId: number; documentName: string; value: string; scope: string }[] }
export interface Assessment { state: SupportState; reasons: string[]; parts?: QuestionPart[]; requests?: string[]; categories: { id: string; label: string }[]; scope: { asked: string; products: string[]; tiers: string[]; regions: string[] }; predicates: string[]; candidates: Candidate[]; conflicts: Conflict[]; scopeDifferences: ScopeDifference[]; diagnostics: SearchResult['diagnostics'] & { excludedByFilter?: number } }

export interface Project { id: string; name: string; client: string; productScope: string | null; tierScope: string | null; regionScope: string | null; dueDate: string | null; questionnaire: { documentId: string; name: string; format: string | null; revno: number | null; revisionId: string | null; originalName: string | null; parseStatus: string | null } | null; extraction: { questions?: number; warnings?: string[]; skipped?: { text: string; loc: Loc; reason: string }[]; sections?: string[]; explicit?: number; inferred?: number; method?: string; applied?: boolean }; counts: Partial<Record<ReviewState, number>> & { total: number }; createdAt: string; updatedAt: string }

/** Why a revision can never be approved as it stands (server-enforced). */
export type ApprovalBarrier = 'not_an_answer' | 'yes_no_undecided' | 'contains_team_note' | 'contains_placeholder';

export interface Question {
  id: string; projectId: string; ord: number; ref: string | null; section: string | null; text: string; originalText: string | null; type: QType; options: string[]; required: boolean | null;
  explanationRequired: boolean; conditionalOn: string | null; scope: { product?: string | null; tier?: string | null; region?: string | null };
  answerLoc: Loc | null; sourceLoc: Loc | null; notes: string; origin: string; extraction: { method?: string; confidence?: 'explicit' | 'inferred'; reasons?: string[]; typeConfidence?: 'explicit' | 'inferred' | 'ambiguous'; typeAlternatives?: QType[] }; status: string;
  currentAnswerId: string | null; reviewState: ReviewState; staleReason: string | null; updatedAt: string;
  /** Summary of the current answer (list endpoint only). */
  answer?: { supportState: SupportState; blockers: number; confirmationOnly: boolean; scopeQuestion: boolean; barrier?: ApprovalBarrier | null } | null;
}

export interface PropView { predicate: string; subject: string | null; value: string | null; comparator: string; polarity: string; modality: string; condition: string | null; scope: string; scopeExplicit: boolean }
export interface EvidenceCheck { ord: number; predicate: string; statement: string; scope: string; fit: 'applies' | 'universal' | 'other_scope' | 'unstated' | 'narrower'; value: boolean | null; polarity: boolean; modality: boolean; cert: boolean | null; inexact: boolean; passes: boolean }
export interface Claim { index: number; sentence: string; citations: number[]; label: 'supported' | 'weak' | 'unsupported' | 'invalid_citation' | 'abstention'; reasonCode: string; reasons: string[]; categories: string[]; method: 'structured' | 'lexical' | 'none'; props: PropView[]; checks: EvidenceCheck[]; supportedBy: number[]; limitations: string[] }
export interface Warning { code: string; severity: 'blocker' | 'caution' | 'info'; message: string; claim?: number }
export interface Evidence { ord: number; passageId: number | null; documentId: string | null; revisionId: string | null; documentName: string; loc: Loc; quote: string; role: 'cited' | 'conflict' | 'context'; removed: boolean; authority: string; expired: boolean; scope: string | null }
export interface Decision { id: string; decision: 'approved' | 'revision_requested'; reviewer: string; note: string; acknowledged: string[]; at: string; revokedAt: string | null; revokedReason: string | null; hashMatches: boolean }
export interface Revision { barrier?: ApprovalBarrier | null; possibleNotes?: string[]; evidenceCurrent?: boolean; id: string; revno: number; parentRevisionId: string | null; text: string; textHash: string; yesNo: YesNo; origin: 'manual' | 'model' | 'extractive' | 'library'; model: string | null; modelMs: number | null; supportState: SupportState; verification: { supportState: SupportState; claims: Claim[]; warnings: Warning[]; summary: string; method: string; conflicts?: { summary: string; severity: string }[] }; needsConfirmation: string[]; createdBy: string; createdAt: string; evidence: Evidence[]; decisions: Decision[]; claimLinks: { claim: number; evidenceOrd: number; decision: 'confirmed' | 'rejected'; note: string; reviewer: string; at: string }[] }
export interface AnswerView { question: Question; current: Revision | null; approved: boolean; history: { id: string; revno: number; origin: string; model: string | null; supportState: SupportState; createdAt: string; createdBy: string; textPreview: string; yesNo: YesNo }[] }
export interface LibraryEntry { id: string; questionText: string; variants: string[]; answerText: string; yesNo: YesNo; scope: string | null; sourceRevisionId: string | null; approvedAt: string; approvedBy: string; status: string; staleReason: string | null; evidence: { passageId: number | null; documentId: string | null; documentName: string; loc: Loc; quote: string; current: boolean }[] }

export interface ModelStatus { reachable: boolean; version: string | null; models: { name: string; sizeBytes: number | null; family: string | null; parameterSize: string | null; quantization: string | null; remote: boolean; embedding: boolean }[]; chatModel: string | null; chatModelAvailable: boolean; embeddingModel: string | null; embeddingModelAvailable: boolean; semanticEnabled: boolean; error: string | null; url: string }
export interface Job { id: string; kind: string; status: string; progress: number; message: string; error: string | null; createdAt: string; payload: Record<string, unknown> }

export interface AiModel { id: string; name: string | null; contextLength: number | null; structuredOutputs: boolean | null; pricePromptPerM: number | null; priceCompletionPerM: number | null; free: boolean; available: boolean }
export interface OpenRouterSettings { model: string | null; embedModel: string | null; timeoutMs: number; maxOutputTokens: number; contextBudgetChars: number; maxEvidencePassages: number; retries: number; freeOnly: boolean; allowPaid: boolean; sessionBudgetUsd: number; dailyRequestLimit: number; denyDataCollection: boolean; zeroDataRetention: boolean; keyStorage: 'session' | 'keychain'; redactSecrets: boolean; sendDocumentNames: boolean }
export interface AiStatus {
  mode: 'private' | 'connected'; provider: 'none' | 'ollama' | 'openrouter'; openrouter: OpenRouterSettings;
  key: { configured: boolean; source: 'session' | 'keychain' | 'environment' | null; masked: string | null };
  consent: { connected: boolean; embeddings: boolean; textVersion: string; text: string; embeddingsText: string; history: { kind: string; granted: boolean; textVersion: string; at: string }[] };
  catalog: { fetchedAt: string | null; count: number; selected: AiModel | null }; pricing: 'free' | 'paid' | 'unknown' | null;
  usage: { sessionRequests: number; sessionUsd: number; sessionUnknownCost: number; todayRequests: number; reportedAllTime?: { requests: number; usd: number }; recent: { at: string; model: string; purpose: string; status: string; prompt_tokens: number | null; completion_tokens: number | null; cost_usd: number | null; cost_estimated: number; error_code: string | null; ms: number | null; provider_name?: string | null; response_model?: string | null; attempt?: number }[] };
  ready: { ok: boolean; reason: string | null };
  freeCheck: FreeCheck | null;
  embedFreeCheck: FreeCheck | null;
  halt: { reason: string; at: string; model: string | null } | null;
}
export interface FreeCheck { model: string; kind: 'chat' | 'embedding'; eligible: boolean; reasons: string[]; endpoints: { provider: string; free: boolean }[]; privacy?: { zdrRequired: boolean; zdrEndpoints: { provider: string; safetyRetention: boolean | null }[] | null; compatible: boolean | null }; checkedAt: string; fresh?: boolean }
export interface ConnectionTest { model: string; responseModel: string; provider: string | null; ms: number; attempts: number; schemaValid: boolean; correct: boolean; output: string | null; usage: { promptTokens: number | null; completionTokens: number | null; costUsd: number | null; costReported: boolean }; anomaly: string | null }
export interface KeyReport { limit: number | null; limitRemaining: number | null; usage: number | null; usageDaily: number | null; isFreeTier: boolean | null; freeDaily: { used: number | null; limit: number | null; remaining: number | null }; checkedAt: string }
export interface OutboundPreview { provider: string; model: string; purpose: string; chars: number; approxTokens: number; estimate: { usd: number | null; basis: string }; pricing: 'free' | 'paid' | 'unknown'; freeOnly?: boolean; freeCheck?: { eligible: boolean; checkedAt: string; fresh: boolean; endpoints: number } | null; passages: { label: string; meta: string; text: string; redacted: boolean }[]; findings: { type: string; severity: 'secret' | 'personal' | 'instruction'; where: string; preview: string }[]; sensitive: boolean; hash: string; blockers: string[]; messages: { role: string; content: string }[]; note: string }
export interface Activity { at: string; action: string; entityType: string; workspaceId: string; workspace: string }
