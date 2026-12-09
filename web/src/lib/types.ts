export type Authority = 'approved_policy' | 'approved_spec' | 'approved_response' | 'unreviewed' | 'superseded';
export type SupportState = 'supported' | 'partial' | 'conflicting' | 'insufficient';
export type ReviewState = 'unanswered' | 'draft' | 'needs_evidence' | 'needs_review' | 'approved' | 'revision_requested';
export type QType = 'yes_no' | 'short_text' | 'long_text' | 'multiple_choice' | 'numeric' | 'date';
export type YesNo = 'yes' | 'no' | 'partial' | 'needs_confirmation' | null;

export interface Loc { page?: number; pageEnd?: number; sheet?: string; row?: number; cells?: string; cell?: string; commentCell?: string; table?: number; tableRow?: number; col?: number; paragraph?: number; line?: number; column?: string; headingPath?: string[] }

export interface Workspace { id: string; name: string; description: string; products: string[]; reviewerName: string; isSample: boolean; createdAt: string; updatedAt: string; counts: { sources: number; projects: number; questions: number; approved: number; library: number } }

export interface Doc {
  id: string; name: string; role: string; authority: Authority; scope: string | null; effectiveDate: string | null; reviewDate: string | null; expired: boolean; notes: string;
  currentRevisionId: string | null; revno: number | null; format: string | null; size: number | null; sha256: string | null; importedAt: string | null; parseStatus: string | null;
  warnings: string[]; stats: Record<string, unknown>; error: string | null; passages: number; createdAt: string; updatedAt: string;
}
export interface DocDetail extends Doc { revisions: { id: string; revno: number; originalName: string; format: string; size: number; sha256: string; importedAt: string; parseStatus: string; parser: string | null; warnings: string[]; error: string | null }[]; dependentAnswers: number }

export interface Segment { ord: number; kind: string; text: string; heading: string | null; loc: Loc }
export interface SegmentPage { revision: { id: string; revno: number; documentId: string; format: string; parseStatus: string; originalName: string }; total: number; offset: number; segments: Segment[] }

export interface Hit {
  passageId: number; documentId: string; documentName: string; revisionId: string; revno: number; authority: Authority; scope: string | null; effectiveDate: string | null; reviewDate: string | null;
  importedAt: string; expired: boolean; ageDays: number | null; heading: string | null; loc: Loc; text: string; matchedTerms: string[]; termCoverage: number;
  lexical: { rank: number; score: number } | null; semantic: { rank: number; similarity: number } | null; fused: number;
}
export interface SearchResult { query: string; hits: Hit[]; diagnostics: { terms: string[]; expanded: string[]; fts: string | null; lexicalCandidates: number; semantic: { used: boolean; reason: string; candidates: number; model: string | null }; excludedByScope: number; excludedSuperseded: number; fusion: string; ms: number } }
export interface Candidate extends Hit { strength: 'strong' | 'weak' | 'context'; flags: string[]; keyCoverage: number }
export interface Conflict { topic: string; object: string | null; severity: 'conflict' | 'caution'; summary: string; sides: { passageId: number; documentName: string; authority: string; value: string; sentence: string }[] }
export interface Assessment { state: SupportState; reasons: string[]; categories: { id: string; label: string }[]; candidates: Candidate[]; conflicts: Conflict[]; diagnostics: SearchResult['diagnostics'] }

export interface Project { id: string; name: string; client: string; productScope: string | null; dueDate: string | null; questionnaire: { documentId: string; name: string; format: string | null; revno: number | null; revisionId: string | null; originalName: string | null; parseStatus: string | null } | null; extraction: { questions?: number; warnings?: string[]; skipped?: { text: string; loc: Loc; reason: string }[]; sections?: string[]; explicit?: number; inferred?: number; method?: string; applied?: boolean }; counts: Partial<Record<ReviewState, number>> & { total: number }; createdAt: string; updatedAt: string }

export interface Question {
  id: string; projectId: string; ord: number; ref: string | null; section: string | null; text: string; originalText: string | null; type: QType; options: string[]; required: boolean | null;
  answerLoc: Loc | null; sourceLoc: Loc | null; notes: string; origin: string; extraction: { method?: string; confidence?: 'explicit' | 'inferred'; reasons?: string[] }; status: string;
  currentAnswerId: string | null; reviewState: ReviewState; staleReason: string | null; updatedAt: string;
}

export interface Claim { index: number; sentence: string; citations: number[]; label: 'supported' | 'weak' | 'unsupported' | 'invalid_citation' | 'abstention'; reasons: string[]; categories: string[] }
export interface Warning { code: string; severity: 'blocker' | 'caution' | 'info'; message: string; claim?: number }
export interface Evidence { ord: number; passageId: number | null; documentId: string | null; revisionId: string | null; documentName: string; loc: Loc; quote: string; role: 'cited' | 'conflict' | 'context'; removed: boolean; authority: string; expired: boolean; scope: string | null }
export interface Decision { id: string; decision: 'approved' | 'revision_requested'; reviewer: string; note: string; acknowledged: string[]; at: string; revokedAt: string | null; revokedReason: string | null; hashMatches: boolean }
export interface Revision { id: string; revno: number; parentRevisionId: string | null; text: string; textHash: string; yesNo: YesNo; origin: 'manual' | 'model' | 'extractive' | 'library'; model: string | null; modelMs: number | null; supportState: SupportState; verification: { supportState: SupportState; claims: Claim[]; warnings: Warning[]; summary: string; method: string; conflicts?: { summary: string; severity: string }[] }; needsConfirmation: string[]; createdBy: string; createdAt: string; evidence: Evidence[]; decisions: Decision[] }
export interface AnswerView { question: Question; current: Revision | null; approved: boolean; history: { id: string; revno: number; origin: string; model: string | null; supportState: SupportState; createdAt: string; createdBy: string; textPreview: string; yesNo: YesNo }[] }
export interface LibraryEntry { id: string; questionText: string; variants: string[]; answerText: string; yesNo: YesNo; scope: string | null; sourceRevisionId: string | null; approvedAt: string; approvedBy: string; status: string; staleReason: string | null; evidence: { passageId: number | null; documentId: string | null; documentName: string; loc: Loc; quote: string; current: boolean }[] }

export interface ModelStatus { reachable: boolean; version: string | null; models: { name: string; sizeBytes: number | null; family: string | null; parameterSize: string | null; quantization: string | null; remote: boolean; embedding: boolean }[]; chatModel: string | null; chatModelAvailable: boolean; embeddingModel: string | null; embeddingModelAvailable: boolean; semanticEnabled: boolean; error: string | null; url: string }
export interface Job { id: string; kind: string; status: string; progress: number; message: string; error: string | null; createdAt: string; payload: Record<string, unknown> }
