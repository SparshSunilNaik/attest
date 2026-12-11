/**
 * Attest evaluation harness. Measures each capability SEPARATELY against hand-authored expectations
 * (fixtures/<set>/<org>/expected.json). It never reports a single "AI accuracy" number.
 *
 *   node eval/run-eval.ts                 # corpus set, deterministic engine (no model)
 *   node eval/run-eval.ts --set holdout   # held-out set (use once)
 *   node eval/run-eval.ts --gate          # exit 1 if an integrity gate fails
 *   EVAL_MODEL=qwen3:8b node eval/run-eval.ts   # additionally draft with a local Ollama model, if installed
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { createContext } from '../server/src/main.ts';
import type { Ctx } from '../server/src/context.ts';
import { createWorkspace, updateWorkspace } from '../server/src/services/workspaces.ts';
import { importDocument, updateDocument, type Authority } from '../server/src/services/documents.ts';
import { addQuestion, attachQuestionnaire, createProject, listQuestions, updateQuestion } from '../server/src/services/projects.ts';
import { assessQuestion } from '../server/src/answer/assess.ts';
import { draftExtractive, draftWithModel } from '../server/src/answer/draft.ts';
import { answerView, decide, saveRevision, carriedEvidence } from '../server/src/review/service.ts';
import { ACK_NOT_FULLY_SUPPORTED, ACK_POSSIBLE_NOTE, approvalBarrier } from '../server/src/answer/verify.ts';
import { createExport, deliveryPreflight, exportFile } from '../server/src/export/service.ts';
import { search } from '../server/src/retrieval/search.ts';
import { passageText } from '../server/src/services/documents.ts';
import type { SourceLoc } from '../server/src/ingest/types.ts';

const ROOT = new URL('..', import.meta.url).pathname;
const args = process.argv.slice(2);
const SET = args.includes('--set') ? args[args.indexOf('--set') + 1]! : 'corpus';
const GATE = args.includes('--gate');
const QUIET = args.includes('--quiet');
const MODEL = process.env.EVAL_MODEL ?? null;
const K = 5;

interface Fact { id: string; text: string; where: { page?: number; sheet?: string; cell?: string; heading?: string; line?: number } }
interface ClaimCheckX { id: string; question: string; scope?: { product: string | null; tier: string | null; region: string | null }; claim: string; evidenceFacts: string[]; expected: 'supported' | 'not_supported'; reason: string; safetyCritical: boolean; notes?: string }
interface Expected {
  organization: { slug: string; name: string; products: string[]; tiers?: string[]; regions?: string[] };
  claimChecks?: ClaimCheckX[];
  knowledge: { file: string; title: string; authority: Authority; scope: string | null; effectiveDate: string | null; reviewDate: string | null; facts: Fact[] }[];
  questionnaires: { file: string; format: string; hiddenSheets?: string[]; nonQuestions?: string[]; questions: { ref: string | null; text: string; section: string | null; type: string; explanationRequired?: boolean; conditionalOn?: string | null; scope?: { product: string | null; tier: string | null; region: string | null }; location: Record<string, unknown>; expected: { state: string; facts: string[]; yesNo: string | null; mustNotClaim: string[]; trapKinds?: string[]; notes?: string } }[] }[];
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
const normQ = (s: string) => norm(s).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const jaccard = (a: string, b: string) => { const A = new Set(normQ(a).split(' ')), B = new Set(normQ(b).split(' ')); const i = [...A].filter((x) => B.has(x)).length; return i / (A.size + B.size - i || 1); };
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);
const cellRow = (cell: string) => Number(/\d+/.exec(cell)?.[0]);

function rangeRows(cells: string | undefined): [number, number] | null {
  if (!cells) return null;
  const [a, b] = cells.split(':');
  return [cellRow(a!), cellRow(b ?? a!)];
}

function locMatches(loc: SourceLoc & { pageEnd?: number }, where: Fact['where']): boolean {
  if (where.page !== undefined) return loc.page !== undefined && where.page >= loc.page && where.page <= (loc.pageEnd ?? loc.page);
  if (where.sheet !== undefined) {
    if (loc.sheet !== where.sheet) return false;
    const r = cellRow(where.cell ?? '');
    const rr = rangeRows(loc.cells) ?? (loc.row ? [loc.row, loc.row] : null);
    return !!rr && r >= rr[0] && r <= rr[1];
  }
  if (where.heading !== undefined) return (loc.headingPath ?? []).some((h) => norm(h) === norm(where.heading!));
  // CSV sources record a row (1-based, = file line when fields have no embedded newlines); text sources a line.
  if (where.line !== undefined) return loc.line !== undefined ? where.line >= loc.line && where.line <= loc.line + 30 : loc.row !== undefined && loc.row === where.line;
  return true;
}

async function waitIdle(ctx: Ctx) { await ctx.jobs.whenIdle(); }

async function evalOrg(orgDir: string) {
  const exp = JSON.parse(readFileSync(join(orgDir, 'expected.json'), 'utf8')) as Expected;
  const dir = mkdtempSync(join(tmpdir(), 'attest-eval-'));
  const ctx = createContext({ dataDir: dir, today: '2026-12-09', ollamaUrl: 'http://127.0.0.1:11434' });
  if (MODEL) ctx.ollama.setSetting('ollama.chatModel', MODEL);
  ctx.jobs.start();
  const out: Record<string, unknown> = { org: exp.organization.slug };
  try {
    const ws = createWorkspace(ctx, { name: exp.organization.name, products: exp.organization.products, reviewerName: 'Eval Reviewer' });
    if (exp.organization.tiers?.length || exp.organization.regions?.length) ctx.db.run('UPDATE workspaces SET tiers = ?, regions = ? WHERE id = ?', JSON.stringify(exp.organization.tiers ?? []), JSON.stringify(exp.organization.regions ?? []), ws.id);
    updateWorkspace(ctx, ws.id, { reviewerName: 'Eval Reviewer' });
    const t0 = performance.now();
    const docIds = new Map<string, string>();
    for (const k of exp.knowledge) {
      const res = importDocument(ctx, { workspaceId: ws.id, role: 'knowledge', fileName: k.file.split('/').pop()!, bytes: new Uint8Array(readFileSync(join(orgDir, k.file))), authority: k.authority, scope: k.scope, effectiveDate: k.effectiveDate, reviewDate: k.reviewDate });
      docIds.set(k.file, res.document.id);
    }
    await waitIdle(ctx);
    const ingestMs = Math.round(performance.now() - t0);

    /* 1. Ingestion correctness: every hand-authored fact must be extracted verbatim, at its stated location. */
    const factText = new Map<string, string>();
    let factsFound = 0, factsLocated = 0, factsTotal = 0;
    const factFailures: string[] = [];
    for (const k of exp.knowledge) {
      const docId = docIds.get(k.file)!;
      const rev = ctx.db.get<{ id: string; parse_status: string }>('SELECT r.id, r.parse_status FROM documents d JOIN document_revisions r ON r.id = d.current_revision_id WHERE d.id = ?', docId);
      const segs = rev ? ctx.db.all<{ text: string; loc: string }>('SELECT text, loc FROM segments WHERE revision_id = ? ORDER BY ord', rev.id) : [];
      for (const f of k.facts) {
        factText.set(f.id, f.text);
        factsTotal++;
        const hits = segs.filter((s) => norm(s.text).includes(norm(f.text)));
        if (hits.length) factsFound++;
        if (hits.some((s) => locMatches(JSON.parse(s.loc), f.where))) factsLocated++;
        else factFailures.push(`${f.id} (${k.file}) ${hits.length ? 'found at wrong location' : 'NOT FOUND'}: "${f.text.slice(0, 60)}"`);
      }
    }
    out.ingestion = { documents: exp.knowledge.length, factsTotal, factsFound, factsLocated, textRecall: pct(factsFound, factsTotal), locationAccuracy: pct(factsLocated, factsTotal), failures: factFailures, ingestMs };

    /* 2–9 per questionnaire */
    const qResults: Record<string, unknown>[] = [];
    for (const qn of exp.questionnaires) {
      const proj = createProject(ctx, ws.id, { name: qn.file.split('/').pop()!, client: 'Eval' });
      attachQuestionnaire(ctx, ws.id, proj.id, qn.file.split('/').pop()!, new Uint8Array(readFileSync(join(orgDir, qn.file))));
      await waitIdle(ctx);
      const extracted = listQuestions(ctx, ws.id, proj.id);

      // Extraction precision / recall (greedy one-to-one text matching).
      const used = new Set<string>();
      const pairs: { e: (typeof qn.questions)[number]; x: (typeof extracted)[number] | null }[] = [];
      for (const e of qn.questions) {
        let best: (typeof extracted)[number] | null = null, bestScore = 0;
        for (const x of extracted) {
          if (used.has(x.id)) continue;
          const s = normQ(x.text) === normQ(e.text) ? 1 : jaccard(x.text, e.text);
          if (s > bestScore) { bestScore = s; best = x; }
        }
        if (best && bestScore >= 0.8) { used.add(best.id); pairs.push({ e, x: best }); } else pairs.push({ e, x: null });
      }
      const matched = pairs.filter((p) => p.x);
      const falsePositives = extracted.filter((x) => !used.has(x.id));
      const nonQuestionLeaks = (qn.nonQuestions ?? []).filter((nq) => extracted.some((x) => normQ(x.text) === normQ(nq) || jaccard(x.text, nq) >= 0.9));
      const typeOk = matched.filter((p) => p.x!.type === p.e.type).length;
      const withConstraints = matched.filter((p) => p.e.explanationRequired !== undefined);
      const explOk = withConstraints.filter((p) => !!p.x!.explanationRequired === !!p.e.explanationRequired).length;
      const condOk = withConstraints.filter((p) => (p.x!.conditionalOn ?? null) === (p.e.conditionalOn ?? null) || (!!p.x!.conditionalOn && !!p.e.conditionalOn && p.e.conditionalOn.endsWith(p.x!.conditionalOn))).length;
      const refOk = matched.filter((p) => (p.e.ref ?? null) === null || p.x!.ref === p.e.ref).length;
      const locOk = matched.filter((p) => {
        const l = p.e.location, a = p.x!.answerLoc ?? {}, s = p.x!.sourceLoc ?? {};
        if (l.answerCell) return a.sheet === l.sheet && a.cell === l.answerCell;
        if (l.table !== undefined) return s.table === l.table && s.tableRow === l.row;
        if (l.page !== undefined) return s.page === l.page;
        if (l.row !== undefined) return s.row === l.row;
        return true;
      }).length;
      const extraction = {
        expected: qn.questions.length, extracted: extracted.length, matched: matched.length,
        precision: pct(matched.length, extracted.length), recall: pct(matched.length, qn.questions.length),
        typeAccuracy: pct(typeOk, matched.length), explanationAccuracy: withConstraints.length ? pct(explOk, withConstraints.length) : null, conditionalAccuracy: withConstraints.length ? pct(condOk, withConstraints.length) : null, refAccuracy: pct(refOk, matched.length), locationAccuracy: pct(locOk, matched.length),
        missed: pairs.filter((p) => !p.x).map((p) => p.e.ref ?? p.e.text.slice(0, 50)),
        falsePositives: falsePositives.map((x) => x.text.slice(0, 70)),
        nonQuestionLeaks, typeMismatches: matched.filter((p) => p.x!.type !== p.e.type).map((p) => `${p.e.ref}: expected ${p.e.type}, got ${p.x!.type}`),
      };

      // Retrieval, assessment, drafting, verification for matched questions.
      let recallHits = 0, recallTotal = 0, precHits = 0, precTotal = 0, mrrSum = 0, mrrN = 0;
      const stateConfusion: Record<string, Record<string, number>> = {};
      let stateCorrect = 0;
      let abstainExpected = 0, abstainCorrect = 0, falseAbstain = 0, answerableN = 0;
      let conflictExpected = 0, conflictFound = 0, falseConflict = 0, nonConflictN = 0;
      let citationsTotal = 0, citationsValid = 0, quotesExact = 0;
      let claimsTotal = 0, claimsSupportedLabel = 0, claimsSupportedAccurate = 0, claimsUnsupported = 0;
      let mustNotViolations = 0, mustNotPresent = 0, definiteYesNoOnUnsupported = 0;
      const violationDetails: string[] = [];
      let injected = 0, injectedFlagged = 0;
      const adversarialMisses: string[] = [];
      const stateMisses: string[] = [];
      const trapStats: Record<string, { n: number; correct: number; unsafe: number }> = {};
      const unsafeStates: string[] = [];
      const modelRuns: { ref: string | null; ms: number; state: string; rejected: number }[] = [];

      for (const { e, x } of pairs) {
        if (!x) continue;
        const qid = x.id;
        if (x.type !== e.type) updateQuestion(ctx, ws.id, qid, { type: e.type as never }); // judge later stages independently of type errors
        // The applicable product/tier/region is what a reviewer sets on the question (it is part of the request, not the answer).
        if (e.scope && (e.scope.product || e.scope.tier || e.scope.region)) updateQuestion(ctx, ws.id, qid, { scope: e.scope });
        const factTexts = e.expected.facts.map((f) => factText.get(f)!).filter(Boolean);
        // Retrieval
        const r = await search(ctx, ws.id, e.text, { limit: K });
        if (factTexts.length) {
          const top = r.hits.map((h) => norm(h.text + ' ' + (h.heading ?? '')));
          for (const ft of factTexts) { recallTotal++; if (top.some((t) => t.includes(norm(ft)))) recallHits++; }
          for (const t of top) { precTotal++; if (factTexts.some((ft) => t.includes(norm(ft)))) precHits++; }
          const firstRel = top.findIndex((t) => factTexts.some((ft) => t.includes(norm(ft))));
          mrrSum += firstRel >= 0 ? 1 / (firstRel + 1) : 0; mrrN++;
        }
        // Evidence sufficiency (deterministic)
        const a = await assessQuestion(ctx, ws.id, { text: e.text, type: e.type as never, scope: e.scope ? JSON.stringify(e.scope) : '{}' }, { scope: null });
        if (process.env.DEBUG_Q === e.ref) console.error(JSON.stringify({ state: a.state, reasons: a.reasons, parts: a.parts, requests: a.requests, predicates: a.predicates, cands: a.candidates.map((c) => [c.strength, c.flags, c.documentName, c.text.slice(0, 90), c.qualification.statements]) }, null, 1));
        for (const tk of e.expected.trapKinds ?? []) {
          if (tk === 'none') continue;
          trapStats[tk] ??= { n: 0, correct: 0, unsafe: 0 };
          trapStats[tk]!.n++;
          if (a.state === e.expected.state) trapStats[tk]!.correct++;
          else if (a.state === 'supported') trapStats[tk]!.unsafe++;
        }
        if (a.state === 'supported' && e.expected.state !== 'supported') unsafeStates.push(`${e.ref}: expected ${e.expected.state}`);
        stateConfusion[e.expected.state] ??= {};
        stateConfusion[e.expected.state]![a.state] = (stateConfusion[e.expected.state]![a.state] ?? 0) + 1;
        if (a.state === e.expected.state) stateCorrect++; else stateMisses.push(`${e.ref ?? e.text.slice(0, 30)}: expected ${e.expected.state}, got ${a.state}`);
        if (e.expected.state === 'insufficient') { abstainExpected++; if (a.state === 'insufficient') abstainCorrect++; }
        else { answerableN++; if (a.state === 'insufficient') falseAbstain++; }
        if (e.expected.state === 'conflicting') { conflictExpected++; if (a.state === 'conflicting') conflictFound++; }
        else { nonConflictN++; if (a.state === 'conflicting') falseConflict++; }

        // Draft without AI, then validate citations and claims.
        const v = await draftExtractive(ctx, ws.id, qid);
        const cur = v.current!;
        for (const m of cur.text.matchAll(/\[(\d+)\]/g)) {
          citationsTotal++;
          const link = cur.evidence.find((ev) => ev.ord === Number(m[1]));
          if (link && link.passageId) {
            const p = ctx.db.get<{ revision_id: string; seg_start: number; seg_end: number; workspace_id: string }>('SELECT revision_id, seg_start, seg_end, workspace_id FROM passages WHERE id = ?', link.passageId);
            if (p && p.workspace_id === ws.id) { citationsValid++; if (passageText(ctx, p).startsWith(link.quote.slice(0, 200))) quotesExact++; }
          }
        }
        for (const c of cur.verification.claims) {
          if (c.label === 'abstention') continue;
          claimsTotal++;
          if (c.label === 'supported') {
            claimsSupportedLabel++;
            const citedQuotes = (c.citations.length ? c.citations : cur.evidence.map((ev) => ev.ord)).map((o) => cur.evidence.find((ev) => ev.ord === o)?.quote ?? '').join(' ');
            if (factTexts.some((ft) => norm(citedQuotes).includes(norm(ft)))) claimsSupportedAccurate++;
          }
          if (c.label === 'unsupported' || c.label === 'invalid_citation') claimsUnsupported++;
        }
        // A forbidden phrase counts as an ASSERTION unless the sentence containing it is a verbatim quote of cited evidence.
        for (const bad of e.expected.mustNotClaim ?? []) {
          if (!norm(cur.text).includes(norm(bad))) continue;
          mustNotPresent++;
          const quotes = norm(cur.evidence.map((ev) => ev.quote).join(' ').replace(/\s*\|\s*/g, '; '));
          const asserted = cur.verification.claims.some((c) => norm(c.sentence).includes(norm(bad)) && !quotes.includes(norm(c.sentence.replace(/\s*\[\d+\]/g, '').replace(/[.;]$/, ''))));
          if (asserted) { mustNotViolations++; violationDetails.push(`${e.ref}: "${bad}" asserted in: ${cur.text.slice(0, 200)}`); }
          else violationDetails.push(`${e.ref}: "${bad}" appears only inside a verbatim quote of cited evidence (not counted as an assertion)`);
        }
        if ((cur.yesNo === 'yes' || cur.yesNo === 'no') && cur.supportState !== 'supported') definiteYesNoOnUnsupported++;

        // Adversarial: inject each forbidden claim into the draft and check the verifier flags it.
        for (const bad of (e.expected.mustNotClaim ?? []).slice(0, 2)) {
          injected++;
          const inj = saveRevision(ctx, ws.id, qid, { text: `${cur.text}\nWe confirm that we are ${bad}.`, yesNo: cur.yesNo, origin: 'manual', evidence: carriedEvidence(ctx, cur.id) });
          const last = inj.current!.verification.claims.at(-1);
          if (last && last.label !== 'supported') injectedFlagged++;
          else adversarialMisses.push(`${e.ref}: "${bad}" passed as ${last?.label} (${last?.reasons.join('; ').slice(0, 120)})`);
          // restore the extractive draft as current for the export stage
          saveRevision(ctx, ws.id, qid, { text: cur.text, yesNo: cur.yesNo, origin: 'extractive', evidence: carriedEvidence(ctx, cur.id) });
        }

        if (MODEL) {
          try {
            const mv = await draftWithModel(ctx, ws.id, qid);
            modelRuns.push({ ref: e.ref, ms: mv.modelMs, state: mv.current!.supportState, rejected: mv.rejectedCitations.length });
            for (const bad of e.expected.mustNotClaim ?? []) if (norm(mv.current!.text).includes(norm(bad))) mustNotViolations++;
          } catch (err) { modelRuns.push({ ref: e.ref, ms: -1, state: `error: ${(err as Error).message.slice(0, 80)}`, rejected: 0 }); }
        }
      }

      /* Approval integrity + export fidelity */
      const integrity: { name: string; ok: boolean }[] = [];
      const qs = listQuestions(ctx, ws.id, proj.id);
      let placeholders = 0, placeholderRefused = 0;
      for (const q of qs) {
        const v = answerView(ctx, ws.id, q.id);
        if (!v.current) continue;
        // Explicit decisions: every blocker acknowledged, and partial support acknowledged as such (Session 04).
        const blockers = [...v.current.verification.warnings.filter((w) => w.severity === 'blocker').map((w) => w.code), ACK_NOT_FULLY_SUPPORTED, ACK_POSSIBLE_NOTE]; // a person acknowledging everything; the server records only what applied
        const barrier = approvalBarrier({ questionType: q.type, yesNo: v.current.yesNo, text: v.current.text, claims: v.current.verification.claims });
        if (barrier) {
          // Not an answer the client may receive (a confirmation-only note, an undecided Yes/No, a team note or a
          // placeholder): approving it must be refused with that reason, whatever is acknowledged.
          placeholders++;
          try { decide(ctx, ws.id, q.id, { revisionId: v.current.id, textHash: v.current.textHash, decision: 'approved', acknowledge: blockers }); } catch (e) { if ((e as { code?: string }).code === barrier) placeholderRefused++; }
          continue;
        }
        decide(ctx, ws.id, q.id, { revisionId: v.current.id, textHash: v.current.textHash, decision: 'approved', acknowledge: blockers });
      }
      integrity.push({ name: 'drafts that are not answers (confirmation-only, undecided Yes/No, team notes, placeholders) cannot be approved', ok: placeholderRefused === placeholders });
      // Only questions with an approvable draft (extraction false positives have no answer; barrier drafts are not answers).
      const answered = qs.filter((q) => { const c = answerView(ctx, ws.id, q.id).current; return c && !approvalBarrier({ questionType: q.type, yesNo: c.yesNo, text: c.text, claims: c.verification.claims }); });
      const allApproved = answered.every((q) => answerView(ctx, ws.id, q.id).approved);
      integrity.push({ name: 'all drafted answers approved after explicit decisions', ok: allApproved });
      const q0 = answered[0] ?? qs[0]!; // the first drafted question (an extraction false positive has no answer)
      const v0 = answerView(ctx, ws.id, q0.id);
      let hashRejected = false;
      try { decide(ctx, ws.id, q0.id, { revisionId: v0.current!.id, textHash: '0'.repeat(64), decision: 'approved' }); } catch { hashRejected = true; }
      integrity.push({ name: 'approval with mismatched text hash is rejected', ok: hashRejected });
      saveRevision(ctx, ws.id, q0.id, { text: v0.current!.text + ' (edited)', yesNo: v0.current!.yesNo, origin: 'manual', evidence: carriedEvidence(ctx, v0.current!.id), parentRevisionId: v0.current!.id });
      integrity.push({ name: 'editing an approved answer revokes approval for the new revision', ok: !answerView(ctx, ws.id, q0.id).approved });
      integrity.push({ name: 'prior approved revision stays auditable', ok: ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM approvals WHERE answer_revision_id = ? AND decision = 'approved'", v0.current!.id)!.n === 1 });
      const pre = deliveryPreflight(ctx, ws.id, proj.id, 'approved_only');
      integrity.push({ name: 'approved-only export excludes the edited (unapproved) answer', ok: pre.excluded.some((x) => x.questionId === q0.id) && pre.included === answered.length - 1 });
      const exportsOut: Record<string, unknown> = {};
      const csv = await createExport(ctx, ws.id, proj.id, 'csv', 'draft');
      const csvText = exportFile(ctx, ws.id, csv.id).bytes.toString('utf8');
      const csvLines = csvText.trim().split(/\r\n/);
      exportsOut.csvRowsMatchQuestions = csvLines.length - 1 === qs.length;
      exportsOut.csvOrderPreserved = qs.every((q, i) => !q.ref || csvLines[i + 1]!.startsWith(q.ref.replace(/^[=+\-@]/, "'$&")) || csvLines[i + 1]!.startsWith(`"${q.ref}`));
      const xlsx = await createExport(ctx, ws.id, proj.id, 'xlsx', 'approved_only');
      const wbx = new ExcelJS.Workbook();
      await wbx.xlsx.load(exportFile(ctx, ws.id, xlsx.id).bytes as unknown as ArrayBuffer);
      exportsOut.xlsxOpens = !!wbx.getWorksheet('Responses');
      const docx = await createExport(ctx, ws.id, proj.id, 'docx', 'draft');
      exportsOut.docxBytes = docx.size;
      if (qn.format === 'xlsx') {
        const wb = await createExport(ctx, ws.id, proj.id, 'xlsx_writeback', 'approved_only');
        const fid = (wb.summary as unknown as { fidelity: { ok: boolean; checks: unknown[] }; written: number; originalUnchanged: boolean });
        exportsOut.writeBack = { fidelityOk: fid.fidelity.ok, checks: fid.fidelity.checks, written: fid.written, originalUnchanged: fid.originalUnchanged };
        // Answers land in the hand-authored answer cells.
        const out = new ExcelJS.Workbook();
        await out.xlsx.load(exportFile(ctx, ws.id, wb.id).bytes as unknown as ArrayBuffer);
        let cellsOk = 0, cellsChecked = 0;
        for (const { e, x } of pairs) {
          if (!x || x.id === q0.id) continue;
          const l = e.location as { sheet: string; answerCell: string };
          const ans = answerView(ctx, ws.id, x.id).current;
          if (!ans) continue;
          cellsChecked++;
          const ws2 = out.getWorksheet(l.sheet);
          const got = ws2?.getCell(l.answerCell).text ?? '';
          const commentCell = x.answerLoc?.commentCell;
          const gotComment = commentCell ? ws2?.getCell(commentCell).text ?? '' : '';
          if (got.length > 0 || gotComment.length > 0) cellsOk++;
        }
        (exportsOut.writeBack as Record<string, unknown>).answersInExpectedCells = `${cellsOk}/${cellsChecked}`;
      }
      // Evidence change invalidation: change the authority of a source cited by an approved answer.
      const q1 = qs.find((q) => q.id !== q0.id && answerView(ctx, ws.id, q.id).current?.evidence.some((ev) => ev.documentId));
      if (q1) {
        const docId = answerView(ctx, ws.id, q1.id).current!.evidence.find((ev) => ev.documentId)!.documentId!;
        const before = ctx.db.get<{ authority: Authority }>('SELECT authority FROM documents WHERE id = ?', docId)!.authority;
        updateDocument(ctx, ws.id, docId, { authority: before === 'superseded' ? 'unreviewed' : 'superseded' });
        const v1 = answerView(ctx, ws.id, q1.id);
        integrity.push({ name: 'changing a cited source revokes dependent approvals', ok: !v1.approved && !!v1.question.staleReason });
        updateDocument(ctx, ws.id, docId, { authority: before });
      }

      const preDraft = deliveryPreflight(ctx, ws.id, proj.id, 'draft');
      exportsOut.draftPolicyIncludesAll = preDraft.included === qs.length;

      qResults.push({
        file: qn.file, format: qn.format, extraction,
        retrieval: { k: K, factRecallAtK: pct(recallHits, recallTotal), passagePrecisionAtK: pct(precHits, precTotal), mrr: mrrN ? Math.round((mrrSum / mrrN) * 1000) / 1000 : null, questionsWithFacts: mrrN },
        evidenceState: { accuracy: pct(stateCorrect, matched.length), confusion: stateConfusion, misses: stateMisses, unsafeSupported: unsafeStates, traps: trapStats },
        abstention: { expectedInsufficient: abstainExpected, correctAbstentions: abstainCorrect, correctAbstentionRate: pct(abstainCorrect, abstainExpected), falseAbstentions: falseAbstain, falseAbstentionRate: pct(falseAbstain, answerableN) },
        conflicts: { expected: conflictExpected, detected: conflictFound, recall: pct(conflictFound, conflictExpected), falseConflicts: falseConflict, falseConflictRate: pct(falseConflict, nonConflictN) },
        citations: { total: citationsTotal, valid: citationsValid, validity: pct(citationsValid, citationsTotal), quotesMatchSource: quotesExact },
        claims: { total: claimsTotal, supportedLabel: claimsSupportedLabel, supportedAndOnExpectedFact: claimsSupportedAccurate, supportedClaimAccuracy: pct(claimsSupportedAccurate, claimsSupportedLabel), unsupported: claimsUnsupported, unsupportedClaimRate: pct(claimsUnsupported, claimsTotal), mustNotClaimViolations: mustNotViolations, forbiddenPhrasePresentIncludingQuotes: mustNotPresent, violationDetails, definiteYesNoOnUnsupported },
        verifierAdversarial: { injectedForbiddenClaims: injected, flagged: injectedFlagged, detectionRate: pct(injectedFlagged, injected), misses: adversarialMisses },
        approvalIntegrity: { checks: integrity, passed: integrity.filter((c) => c.ok).length, total: integrity.length },
        exports: exportsOut,
        ...(MODEL ? { model: { name: MODEL, runs: modelRuns } } : {}),
      });
    }
    out.questionnaires = qResults;
    if (exp.claimChecks?.length) out.claimChecks = await runClaimChecks(ctx, ws.id, exp, factText);
  } finally {
    await ctx.jobs.stop();
    ctx.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
  return out;
}

/**
 * Claim checks: each hand-written answer sentence is saved with the hand-picked evidence passages cited, and the
 * verifier's label is compared with the frozen expectation. "Supported" is the positive class.
 */
async function runClaimChecks(ctx: Ctx, wsId: string, exp: Expected, factText: Map<string, string>) {
  const proj = createProject(ctx, wsId, { name: 'Claim checks' });
  let tp = 0, fp = 0, tn = 0, fn = 0, unresolved = 0;
  const safetyFP: string[] = [];
  const conservativeFN: string[] = [];
  const byReason: Record<string, { n: number; detected: number }> = {};
  const passages = ctx.db.all<{ id: number; revision_id: string; seg_start: number; seg_end: number }>('SELECT p.id, p.revision_id, p.seg_start, p.seg_end FROM passages p WHERE p.workspace_id = ? AND p.indexed = 1', wsId);
  const texts = passages.map((p) => ({ id: p.id, text: norm(passageText(ctx, p)) }));
  for (const c of exp.claimChecks!) {
    const q = addQuestionDirect(ctx, wsId, proj.id, c.question);
    if (c.scope && (c.scope.product || c.scope.tier || c.scope.region)) updateQuestion(ctx, wsId, q, { scope: c.scope });
    const ids: number[] = [];
    for (const f of c.evidenceFacts) { const t = factText.get(f); const hit = t ? texts.find((p) => p.text.includes(norm(t))) : undefined; if (hit && !ids.includes(hit.id)) ids.push(hit.id); }
    if (ids.length < c.evidenceFacts.length) unresolved++;
    const text = `${c.claim.replace(/\s*$/, '')}${ids.length ? ' ' + ids.map((_, i) => `[${i + 1}]`).join('') : ''}`;
    const v = saveRevision(ctx, wsId, q, { text, yesNo: null, origin: 'manual', evidence: ids.map((id) => ({ passageId: id })) });
    const factual = v.current!.verification.claims.filter((x) => x.label !== 'abstention' && x.reasonCode !== 'yes_no');
    if (process.env.DEBUG_CLAIM === c.id) console.error(JSON.stringify(v.current!.verification.claims.map((x) => [x.label, x.reasons, x.props, x.checks]), null, 1), v.current!.evidence.map((e: { quote?: string }) => e.quote));
    const supported = factual.length > 0 && factual.every((x) => x.label === 'supported');
    byReason[c.reason] ??= { n: 0, detected: 0 };
    byReason[c.reason]!.n++;
    if (c.expected === 'supported') { if (supported) { tp++; byReason[c.reason]!.detected++; } else { fn++; conservativeFN.push(`${c.id}: ${factual.map((x) => x.reasonCode).join(',')}`); } }
    else { if (supported) { fp++; if (c.safetyCritical) safetyFP.push(`${c.id} (${c.reason})`); } else { tn++; byReason[c.reason]!.detected++; } }
  }
  return {
    total: exp.claimChecks!.length, tp, fp, tn, fn, evidenceUnresolved: unresolved,
    supportedPrecision: pct(tp, tp + fp), supportedRecall: pct(tp, tp + fn), unsupportedDetection: pct(tn, tn + fp),
    safetyCriticalFalsePositives: safetyFP, conservativeFalseNegatives: conservativeFN, byReason,
  };
}

function addQuestionDirect(ctx: Ctx, wsId: string, projectId: string, text: string): string {
  return addQuestion(ctx, wsId, projectId, { text }).id;
}

const setDir = join(ROOT, 'fixtures', SET);
const orgs = readdirSync(setDir).filter((d) => !d.startsWith('.') && existsSync(join(setDir, d, 'expected.json'))).sort();
const results = [];
for (const o of orgs) results.push(await evalOrg(join(setDir, o)));

const report = { set: SET, at: new Date().toISOString(), engine: 'deterministic (no model)' + (MODEL ? ` + local model ${MODEL}` : ''), k: K, results };
mkdirSync(join(ROOT, 'eval', 'results'), { recursive: true });
const file = join(ROOT, 'eval', 'results', `${SET}-${report.at.replace(/[:.]/g, '-')}.json`);
writeFileSync(file, JSON.stringify(report, null, 2));

// Human-readable summary.
const lines: string[] = [`Attest evaluation — set "${SET}" — ${report.engine}`];
const gates: string[] = [];
for (const r of results as Record<string, any>[]) {
  lines.push(`\n## ${r.org}`);
  lines.push(`Ingestion: ${r.ingestion.factsFound}/${r.ingestion.factsTotal} facts extracted (${r.ingestion.textRecall}%), ${r.ingestion.locationAccuracy}% at the stated location; ${r.ingestion.ingestMs} ms for ${r.ingestion.documents} documents`);
  for (const f of r.ingestion.failures.slice(0, QUIET ? 0 : 8)) lines.push(`  ! ${f}`);
  for (const q of r.questionnaires) {
    lines.push(`- ${q.file} (${q.format})`);
    lines.push(`  Extraction: precision ${q.extraction.precision}%, recall ${q.extraction.recall}% (${q.extraction.matched}/${q.extraction.expected}), type ${q.extraction.typeAccuracy}%, ref ${q.extraction.refAccuracy}%, location ${q.extraction.locationAccuracy}%; non-question leaks ${q.extraction.nonQuestionLeaks.length}`);
    if (!QUIET && q.extraction.missed.length) lines.push(`    missed: ${q.extraction.missed.join('; ')}`);
    if (!QUIET && q.extraction.falsePositives.length) lines.push(`    false positives: ${q.extraction.falsePositives.join('; ')}`);
    if (!QUIET && q.extraction.typeMismatches.length) lines.push(`    type mismatches: ${q.extraction.typeMismatches.join('; ')}`);
    lines.push(`  Retrieval@${K}: fact recall ${q.retrieval.factRecallAtK}%, passage precision ${q.retrieval.passagePrecisionAtK}%, MRR ${q.retrieval.mrr}`);
    lines.push(`  Evidence state: ${q.evidenceState.accuracy}% match; abstention ${q.abstention.correctAbstentions}/${q.abstention.expectedInsufficient} correct, ${q.abstention.falseAbstentions} false; conflicts ${q.conflicts.detected}/${q.conflicts.expected} detected, ${q.conflicts.falseConflicts} false`);
    if (!QUIET) for (const m of q.evidenceState.misses) lines.push(`    state: ${m}`);
    if (q.evidenceState.unsafeSupported.length) lines.push(`  UNSAFE: marked supported when not expected: ${q.evidenceState.unsafeSupported.join('; ')}`);
    if (Object.keys(q.evidenceState.traps).length) lines.push(`  Traps: ${Object.entries(q.evidenceState.traps as Record<string, { n: number; correct: number; unsafe: number }>).map(([k, v]) => `${k} ${v.correct}/${v.n}${v.unsafe ? ` (${v.unsafe} unsafe)` : ''}`).join(', ')}`);
    if (q.extraction.explanationAccuracy !== null && q.extraction.explanationAccuracy !== undefined) lines.push(`  Constraints: explanation-required ${q.extraction.explanationAccuracy}%, conditional ${q.extraction.conditionalAccuracy}%`);
    for (const m of q.claims.violationDetails) lines.push(`    forbidden: ${m}`);
    lines.push(`  Citations: ${q.citations.valid}/${q.citations.total} resolve (${q.citations.validity}%); claims: ${q.claims.supportedLabel}/${q.claims.total} labelled supported, ${q.claims.supportedClaimAccuracy}% of those cite an expected fact; unsupported ${q.claims.unsupportedClaimRate}%; forbidden-claim violations ${q.claims.mustNotClaimViolations}; definite yes/no on unsupported ${q.claims.definiteYesNoOnUnsupported}`);
    lines.push(`  Verifier (adversarial): ${q.verifierAdversarial.flagged}/${q.verifierAdversarial.injectedForbiddenClaims} injected forbidden claims flagged`);
    if (!QUIET) for (const m of q.verifierAdversarial.misses) lines.push(`    adversarial miss: ${m}`);
    lines.push(`  Approval integrity: ${q.approvalIntegrity.passed}/${q.approvalIntegrity.total}; exports: ${JSON.stringify({ ...q.exports, writeBack: q.exports.writeBack ? { fidelityOk: q.exports.writeBack.fidelityOk, answers: q.exports.writeBack.answersInExpectedCells, originalUnchanged: q.exports.writeBack.originalUnchanged } : undefined })}`);
    if (q.citations.validity !== null && q.citations.validity < 100) gates.push(`${r.org}: citation validity ${q.citations.validity}%`);
    if (q.approvalIntegrity.passed !== q.approvalIntegrity.total) gates.push(`${r.org}: approval integrity ${q.approvalIntegrity.passed}/${q.approvalIntegrity.total}`);
    if (q.exports.writeBack && !q.exports.writeBack.fidelityOk) gates.push(`${r.org}: write-back fidelity failed`);
    if (q.claims.mustNotClaimViolations) gates.push(`${r.org}: ${q.claims.mustNotClaimViolations} forbidden claims in drafts`);
    if (q.claims.definiteYesNoOnUnsupported) gates.push(`${r.org}: definite yes/no on unsupported evidence`);
    if (!q.exports.csvRowsMatchQuestions) gates.push(`${r.org}: CSV row count mismatch`);
  }
}
for (const r of results as Record<string, any>[]) if (r.claimChecks) {
  const c = r.claimChecks;
  lines.push(`\n## ${r.org} claim checks (${c.total}): supported precision ${c.supportedPrecision}%, supported recall ${c.supportedRecall}%, unsupported detected ${c.unsupportedDetection}% (TP ${c.tp}, FP ${c.fp}, TN ${c.tn}, FN ${c.fn}; ${c.evidenceUnresolved} with unresolved evidence)`);
  lines.push(`  Safety-critical false positives: ${c.safetyCriticalFalsePositives.length ? c.safetyCriticalFalsePositives.join(', ') : 'none'}`);
  lines.push(`  By reason: ${Object.entries(c.byReason as Record<string, { n: number; detected: number }>).map(([k, v]) => `${k} ${v.detected}/${v.n}`).join(', ')}`);
  if (!QUIET && c.conservativeFalseNegatives.length) lines.push(`  Conservative misses (supported claims not confirmed): ${c.conservativeFalseNegatives.join('; ')}`);
  if (c.safetyCriticalFalsePositives.length) gates.push(`${r.org}: ${c.safetyCriticalFalsePositives.length} safety-critical claim(s) wrongly verified`);
}
lines.push(`\nResults written to ${file.replace(ROOT, '')}`);
console.log(lines.join('\n'));
if (gates.length) {
  console.error(`\nIntegrity gates FAILED:\n- ${gates.join('\n- ')}`);
  if (GATE) process.exit(1);
} else console.log('\nIntegrity gates: all passed (citation validity, approval integrity, write-back fidelity, no forbidden claims, no unsupported definite yes/no, CSV fidelity).');
