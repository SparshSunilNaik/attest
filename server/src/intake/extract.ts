import type { CellInfo, ParsedDoc, SegmentDraft, SourceLoc } from '../ingest/types.ts';
import { colLetter } from '../ingest/parsers/xlsx.ts';

export type QuestionType = 'yes_no' | 'short_text' | 'long_text' | 'multiple_choice' | 'numeric' | 'date' | 'attachment';

export interface QuestionDraft {
  ref: string | null;
  section: string | null;
  text: string;
  type: QuestionType;
  options: string[];
  required: boolean | null;
  answerLoc: SourceLoc | null;
  sourceLoc: SourceLoc;
  notes: string;
  /** "Yes/No — if yes, describe…": a yes/no answer plus a required explanation. */
  explanationRequired: boolean;
  /** Reference of the question this one depends on ("If you answered Yes to 4.2…"), or null. */
  conditionalOn: string | null;
  extraction: { method: string; confidence: 'explicit' | 'inferred'; reasons: string[]; typeConfidence?: 'explicit' | 'inferred' | 'ambiguous'; typeAlternatives?: QuestionType[] };
}

export interface ExtractionReport {
  method: string;
  questions: QuestionDraft[];
  warnings: string[];
  skipped: { text: string; loc: SourceLoc; reason: string }[];
  sections: string[];
}

const HEADER = {
  question: /^(question|questions|question text|requirement|control question|query|item description|description of requirement)s?\b|question/i,
  id: /^(id|ref|ref\.?|reference|#|no\.?|num(ber)?|q\s*#|q\s*no\.?|question\s*(id|no\.?|#|number)|item|control\s*id)$/i,
  answer: /^(answer|response|vendor response|supplier response|your response|reply|vendor answer)s?$|^(answer|response)\b(?!.*type)/i,
  type: /(response|answer)\s*type|^type$|^format$|answer format|response format/i,
  options: /^(options|choices|allowed values|answer options)$/i,
  comments: /comment|notes?|remarks|explanation|additional (info|information)|evidence/i,
  required: /^(required|mandatory|req\.?)$/i,
  section: /^(section|category|domain|area|topic)$/i,
};

const YES_NO_START = /^(do|does|did|is|are|was|were|has|have|had|can|could|will|would|should|shall|may)\b/i;
const IMPERATIVE = /^(describe|explain|provide|list|outline|detail|specify|state|indicate|confirm|identify|summari[sz]e|attach|share|give|name|define|please)\b/i;
const REF_PREFIX = /^\s*((?:Q|Question|Item)?\s*\d{1,3}(?:\.\d{1,3}){0,3}[a-z]?|[A-Z]{1,4}[-.]\d{1,3}(?:\.\d{1,3})?)\s*[.):]?\s+(?=\S)/;

export function typeFromLabel(label: string): QuestionType | null {
  const l = label.toLowerCase().trim();
  if (!l) return null;
  if (/attach|upload|file|document(ation)? required|evidence file|copy of/.test(l)) return 'attachment';
  if (/yes\s*\/\s*no|^y\/n$|boolean|yes or no|^yes-no$/.test(l)) return 'yes_no';
  if (/multiple choice|single choice|select|choice|dropdown|pick|list of options/.test(l)) return 'multiple_choice';
  if (/numer|number|integer|count|amount|percent|figure|quantity/.test(l)) return 'numeric';
  if (/date/.test(l)) return 'date';
  if (/short/.test(l)) return 'short_text';
  if (/narrative|long|descri|paragraph|explan|essay/.test(l)) return 'long_text';
  if (/free|text|comment/.test(l)) return 'short_text';
  return null;
}

/** Labels that only say "text" do not say how long the answer should be. */
const GENERIC_TEXT_LABEL = /^(free[ -]?text|text|free form|freeform|comments?)$/i;

const ATTACH = /\b(attach|upload|enclose|supply (us with )?a copy|provide a copy|submit a copy|share a copy|include a copy)\b/i;
const EXPLAIN = /\b(if (yes|so|not|no)|if applicable|where applicable|and (explain|describe|provide details|give details)|please (explain|describe|elaborate))\b/i;
const CONDITIONAL_REF = /^\s*if (?:you (?:answered|responded|selected|replied)|the answer (?:to|for)|your answer to)\s+["“]?(yes|no)["”]?\s+(?:to|for|in)\s+(?:question\s*|q\s*)?([A-Z]{0,4}[-.]?\d{1,3}(?:\.\d{1,3})*[a-z]?)/i;
const CONDITIONAL_REF2 = /^\s*if (yes|no) (?:to|for|in)\s+(?:question\s*|q\s*)?([A-Z]{0,4}[-.]?\d{1,3}(?:\.\d{1,3})*[a-z]?)/i;
const LONG_VERB = /^(please )?(briefly |fully |clearly )?(describe|explain|outline|detail|summari[sz]e|elaborate|discuss|walk us through|tell us about|provide (a |an )?(description|overview|details|explanation|summary|narrative))\b/i;
const SHORT_VERB = /^(please )?(state|confirm|name|specify|indicate|give|identify|enter)\b/i;
const NUMERIC_Q = /\b(what (is|are) the (monthly |annual |yearly |per[- ]user |total )?(fee|price|cost|charge)s?\b|how many|how much|what (is|was) the (number|percentage|total|amount|maximum|minimum|limit|value|count)|number of|percentage of|in what year|which year|what year|headcount|for how many|within how many|in (hours|days|minutes|months)\b|(maximum|minimum) (time|number|period)|limit of (your |the )?)/i;
const DATE_Q = /^(date of|when (was|did|were|is|will)|on what date|what (is|was) the date|what date)\b|\bdate of (the |your )?(last|latest|most recent|next)\b|\(date\)|\bdd\/mm\/yyyy|\byyyy-mm-dd/i;

export function inferType(text: string): { type: QuestionType; reason: string; confidence: 'inferred' | 'ambiguous'; alternatives: QuestionType[] } {
  const t = text.trim();
  if (ATTACH.test(t)) return { type: 'attachment', reason: 'Asks for a file or copy to be attached', confidence: 'inferred', alternatives: ['long_text'] };
  if (/\(\s*yes\s*\/\s*no\s*\)|\byes\s*\/\s*no\b/i.test(t)) return { type: 'yes_no', reason: 'Text asks for Yes/No', confidence: 'inferred', alternatives: [] };
  if (DATE_Q.test(t)) return { type: 'date', reason: 'Asks for a date', confidence: 'inferred', alternatives: ['short_text'] };
  if (NUMERIC_Q.test(t)) {
    const yn = YES_NO_START.test(t);
    return { type: 'numeric', reason: 'Asks for a number or amount', confidence: yn ? 'ambiguous' : 'inferred', alternatives: yn ? ['yes_no', 'short_text'] : ['short_text'] };
  }
  if (YES_NO_START.test(t) && t.length < 260) {
    // "Do you X, and how?" or "Is X done? Describe..." — yes/no with an explanation part.
    const amb = /\b(how|which|what|describe|explain)\b/i.test(t.replace(/^\s*\w+\s+/, '')) && !EXPLAIN.test(t);
    return { type: 'yes_no', reason: 'Starts like a closed (yes/no) question', confidence: amb ? 'ambiguous' : 'inferred', alternatives: amb ? ['long_text'] : [] };
  }
  if (LONG_VERB.test(t)) return { type: 'long_text', reason: 'Asks for a description', confidence: 'inferred', alternatives: [] };
  if (/^how (do|does|are|is|will|would|can)\b/i.test(t)) return { type: 'long_text', reason: 'Asks how something is done', confidence: 'inferred', alternatives: ['short_text'] };
  // Two questions joined ("How often … and how long …?") need a fuller answer.
  if (/\?\s*$/.test(t) && /\band (how|what|which|when|where|why|who)\b/i.test(t) && !NUMERIC_Q.test(t.split(/\band\b/i)[0] ?? '')) return { type: 'long_text', reason: 'Two questions joined', confidence: 'inferred', alternatives: ['short_text'] };
  if (/^(which|what)\s+(?:\w+\s+){0,2}?(\w+s)\b(?!\s+in\b)/i.test(t) && !/^(which|what) (is|was|are|were)\b/i.test(t) && !/\b(hours|days|months|years|minutes)\b/i.exec(t.split(/\s+/).slice(0, 4).join(' '))) {
    return { type: 'long_text', reason: 'Asks for a list', confidence: 'ambiguous', alternatives: ['short_text'] };
  }
  if (/^list\b|\blist (all|the|your|each)\b/i.test(t)) return { type: 'long_text', reason: 'Asks for a list', confidence: 'inferred', alternatives: [] };
  if (SHORT_VERB.test(t) || /^(what|which|where|who|in which|during which)\b/i.test(t)) return { type: 'short_text', reason: 'Short factual question', confidence: t.length > 160 ? 'ambiguous' : 'inferred', alternatives: ['long_text'] };
  if (t.length > 160) return { type: 'long_text', reason: 'Long open question', confidence: 'inferred', alternatives: ['short_text'] };
  return { type: 'short_text', reason: 'Short open question', confidence: 'ambiguous', alternatives: ['long_text'] };
}

/** Yes/no-with-explanation and conditional dependencies are kept as separate constraints. */
export function questionConstraints(text: string): { explanationRequired: boolean; conditionalOn: string | null; reasons: string[] } {
  const reasons: string[] = [];
  const m = CONDITIONAL_REF.exec(text) ?? CONDITIONAL_REF2.exec(text);
  const conditionalOn = m ? m[2]!.replace(/\.$/, '') : null;
  if (conditionalOn) reasons.push(`Applies only if the answer to ${conditionalOn} is ${m![1]!.toLowerCase()}`);
  const explanationRequired = !conditionalOn && EXPLAIN.test(text) && YES_NO_START.test(text.trim());
  if (explanationRequired) reasons.push('Yes/No with a required explanation');
  return { explanationRequired, conditionalOn, reasons };
}

function optionsFromText(text: string): string[] {
  const m = /(?:options?|choose(?: one)?|select(?: one)?)\s*[:\-]\s*(.+)$/i.exec(text) ?? /\(([^()]*(?:\/|,)[^()]*)\)\s*\??$/.exec(text);
  if (!m) return [];
  const parts = m[1]!.split(/\s*(?:\/|,|;|\bor\b)\s*/i).map((s) => s.replace(/[.?]$/, '').trim()).filter((s) => s && s.length < 40);
  return parts.length >= 2 && parts.length <= 12 ? parts : [];
}

function splitRef(text: string): { ref: string | null; text: string } {
  const m = REF_PREFIX.exec(text);
  if (!m) return { ref: null, text: text.trim() };
  return { ref: m[1]!.replace(/^(Question|Item)\s*/i, '').trim(), text: text.slice(m[0].length).trim() };
}

function multiPartReason(text: string): string[] {
  const q = (text.match(/\?/g) ?? []).length;
  const reasons: string[] = [];
  if (q >= 2 && text.length > 60) reasons.push('Contains more than one question mark; it may need splitting');
  return reasons;
}

function finalize(d: Omit<QuestionDraft, 'type' | 'options' | 'notes' | 'explanationRequired' | 'conditionalOn'> & { typeLabel?: string | null; validation?: string[] | null; optionsText?: string | null; notes?: string }): QuestionDraft {
  const reasons = [...d.extraction.reasons];
  let type: QuestionType | null = d.typeLabel ? typeFromLabel(d.typeLabel) : null;
  let options: string[] = [];
  if (type) reasons.push(`Type from "${d.typeLabel}" column`);
  if (d.validation?.length) {
    const lower = d.validation.map((v) => v.toLowerCase());
    if (lower.includes('yes') && lower.includes('no') && lower.length <= 4) {
      if (!type) reasons.push('Type from Yes/No drop-down on the answer cell');
      type = type ?? 'yes_no';
      if (lower.length > 2) options = d.validation;
    } else {
      type = type ?? 'multiple_choice';
      options = d.validation;
      reasons.push('Options from the answer cell drop-down');
    }
  }
  if (d.optionsText) {
    const o = d.optionsText.split(/\s*(?:\/|,|;|\n)\s*/).map((s) => s.trim()).filter(Boolean);
    if (o.length >= 2) { options = o; type = type ?? 'multiple_choice'; }
  }
  if (!options.length) {
    const fromText = optionsFromText(d.text);
    if (fromText.length && !(fromText.length === 2 && /yes/i.test(fromText[0]!) && /no/i.test(fromText[1]!))) {
      options = fromText;
      if (type === 'multiple_choice' || !type) { type = 'multiple_choice'; reasons.push('Options listed in the question text'); }
    }
  }
  let typeConfidence: 'explicit' | 'inferred' | 'ambiguous' = 'explicit';
  let typeAlternatives: QuestionType[] = [];
  if (type && d.typeLabel && GENERIC_TEXT_LABEL.test(d.typeLabel.trim())) {
    const inf = inferType(d.text);
    type = inf.type === 'long_text' ? 'long_text' : 'short_text';
    reasons.push(`"${d.typeLabel}" column says text; length chosen from the wording (${type === 'long_text' ? 'long' : 'short'})`);
  }
  if (!type) {
    const inf = inferType(d.text);
    type = inf.type;
    typeConfidence = inf.confidence;
    typeAlternatives = inf.alternatives;
    reasons.push(`Type inferred: ${inf.reason}${inf.confidence === 'ambiguous' ? ` (ambiguous; could be ${inf.alternatives.join(' or ')})` : ''}`);
  } else if (type === 'long_text' && ATTACH.test(d.text)) {
    type = 'attachment';
    reasons.push('Asks for a file to be attached');
  }
  const c = questionConstraints(d.text);
  reasons.push(...c.reasons, ...multiPartReason(d.text));
  const { typeLabel: _t, validation: _v, optionsText: _o, ...rest } = d;
  return { ...rest, type, options, notes: d.notes ?? '', explanationRequired: c.explanationRequired, conditionalOn: c.conditionalOn, extraction: { ...d.extraction, reasons, typeConfidence, typeAlternatives } };
}

const looksLikeQuestion = (t: string) => /\?\s*$/.test(t) || IMPERATIVE.test(t) || YES_NO_START.test(t);

/* --------------------------------- Spreadsheets (XLSX, CSV) --------------------------------- */

interface GridRow { row: number; hidden: boolean; cells: CellInfo[] }

function findHeader(rows: GridRow[]): { row: number; cols: Record<keyof typeof HEADER, number | null> } | null {
  for (const r of rows.slice(0, 25)) {
    const cols: Record<keyof typeof HEADER, number | null> = { question: null, id: null, answer: null, type: null, options: null, comments: null, required: null, section: null };
    for (const c of r.cells) {
      const t = c.text.trim();
      if (t.length > 60) continue;
      if (cols.type === null && HEADER.type.test(t)) cols.type = c.col;
      else if (cols.id === null && HEADER.id.test(t)) cols.id = c.col;
      else if (cols.question === null && HEADER.question.test(t) && !HEADER.type.test(t)) cols.question = c.col;
      else if (cols.answer === null && HEADER.answer.test(t)) cols.answer = c.col;
      else if (cols.options === null && HEADER.options.test(t)) cols.options = c.col;
      else if (cols.required === null && HEADER.required.test(t)) cols.required = c.col;
      else if (cols.section === null && HEADER.section.test(t)) cols.section = c.col;
      else if (cols.comments === null && HEADER.comments.test(t)) cols.comments = c.col;
    }
    const qCell = r.cells.find((c) => c.col === cols.question);
    const others = [cols.id, cols.answer, cols.type, cols.options, cols.comments, cols.required, cols.section].filter((x) => x !== null).length;
    if (cols.question !== null && qCell && qCell.text.trim().length <= 40 && others >= 1) return { row: r.row, cols };
  }
  return null;
}

function gridQuestions(rows: GridRow[], sheet: string | null, validations: Record<string, string[]>, report: ExtractionReport, method: string) {
  const header = findHeader(rows);
  const locBase = (row: number): SourceLoc => (sheet ? { sheet, row } : { row });
  if (!header) {
    // Fallback: a column holding several question-like cells.
    const byCol = new Map<number, GridRow[]>();
    for (const r of rows) for (const c of r.cells) if (/\?\s*$/.test(c.text) && c.text.length > 12) byCol.set(c.col, [...(byCol.get(c.col) ?? []), r]);
    const best = [...byCol.entries()].sort((a, b) => b[1].length - a[1].length)[0];
    if (!best || best[1].length < 3) {
      if (rows.length) report.warnings.push(`${sheet ? `Sheet "${sheet}"` : 'The file'} has no "Question" column header and no run of questions; it was not treated as a questionnaire.`);
      for (const r of rows) for (const c of r.cells) if (/\?\s*$/.test(c.text)) report.skipped.push({ text: c.text, loc: { ...locBase(r.row), cell: c.ref }, reason: 'Question-like text outside a recognised question table' });
      return;
    }
    report.warnings.push(`${sheet ? `Sheet "${sheet}"` : 'The file'} has no header row; questions were inferred from column ${colLetter(best[0])} (cells ending in "?"). Check them.`);
    for (const r of best[1]) {
      const c = r.cells.find((x) => x.col === best[0])!;
      const { ref, text } = splitRef(c.text);
      const ansCol = best[0] + 1;
      const ansRef = `${colLetter(ansCol)}${r.row}`;
      report.questions.push(finalize({
        ref, section: null, text, required: null,
        answerLoc: sheet ? { sheet, row: r.row, cell: ansRef } : { row: r.row, col: ansCol },
        sourceLoc: { ...locBase(r.row), cell: c.ref },
        validation: validations[ansRef] ?? null,
        extraction: { method, confidence: 'inferred', reasons: ['No header row; inferred from a question mark'] },
      }));
    }
    return;
  }
  const { cols } = header;
  let section: string | null = null;
  for (const r of rows) {
    if (r.row <= header.row) continue;
    const at = (col: number | null) => (col === null ? '' : r.cells.find((c) => c.col === col)?.text ?? '');
    const q = r.cells.find((c) => c.col === cols.question);
    const nonEmpty = r.cells.filter((c) => c.text.trim());
    if (r.hidden) {
      if (q?.text) report.skipped.push({ text: q.text, loc: locBase(r.row), reason: 'Hidden row' });
      continue;
    }
    // Section rows: one merged cell spanning columns, or a single cell with no ID/answer/type in a row.
    const single = nonEmpty.length === 1 ? nonEmpty[0]! : null;
    if (single && (single.merged || (!at(cols.id) && !/\?\s*$/.test(single.text) && single.text.length <= 80 && !looksLikeQuestion(single.text)))) {
      section = single.text.replace(/^section\s*\d*\s*[:\-–]\s*/i, (m) => m).trim();
      report.sections.push(section);
      report.skipped.push({ text: single.text, loc: { ...locBase(r.row), cell: single.ref }, reason: single.merged ? 'Section heading (merged cell)' : 'Section heading (single label cell)' });
      continue;
    }
    if (!q || !q.text.trim()) continue;
    const reasons: string[] = [];
    let confidence: 'explicit' | 'inferred' = 'explicit';
    const idText = at(cols.id).trim();
    const split = idText ? { ref: idText, text: q.text } : splitRef(q.text);
    if (!idText && cols.id !== null && !looksLikeQuestion(split.text)) {
      confidence = 'inferred';
      reasons.push('No ID and not phrased as a question; could be a label');
    }
    const sectionCell = at(cols.section).trim();
    const ansRef = cols.answer !== null ? `${colLetter(cols.answer)}${r.row}` : null;
    const existingAnswer = cols.answer !== null ? at(cols.answer) : '';
    if (existingAnswer) reasons.push('The answer cell already contains text in the source file');
    if (cols.answer === null) reasons.push('No answer column detected');
    const reqText = at(cols.required).toLowerCase();
    const required = cols.required === null ? (/\*\s*$|\(required\)|\(mandatory\)/i.test(q.text) ? true : null) : /^(y|yes|true|required|mandatory|1)$/.test(reqText) ? true : /^(n|no|false|optional|0)$/.test(reqText) ? false : null;
    report.questions.push(finalize({
      ref: split.ref,
      section: sectionCell || section,
      text: split.text.replace(/\s*\*\s*$/, ''),
      required,
      answerLoc: ansRef ? (sheet ? { sheet, row: r.row, cell: ansRef, ...(cols.comments !== null ? { commentCell: `${colLetter(cols.comments)}${r.row}` } : {}) } : { row: r.row, col: cols.answer! }) : null,
      sourceLoc: { ...locBase(r.row), cell: q.ref },
      typeLabel: at(cols.type) || null,
      validation: ansRef ? validations[ansRef] ?? null : null,
      optionsText: at(cols.options) || null,
      notes: cols.comments !== null && at(cols.comments) ? `Source comment: ${at(cols.comments)}` : '',
      extraction: { method, confidence, reasons },
    }));
  }
}

/* --------------------------------------- Documents --------------------------------------- */

function docxQuestions(parsed: ParsedDoc, report: ExtractionReport) {
  const tables = parsed.structure.tables ?? [];
  const tableSection = new Map<number, string | null>();
  for (const s of parsed.segments) if (s.loc.table !== undefined && !tableSection.has(s.loc.table)) tableSection.set(s.loc.table, s.heading);
  const handledTables = new Set<number>();
  for (const t of tables) {
    const rows: GridRow[] = t.rows.map((r, i) => ({ row: i, hidden: false, cells: r.cells.map((text, ci) => ({ ref: `${t.index}:${i}:${ci}`, col: ci + 1, text, isFormula: false })) }));
    const header = findHeader(rows);
    if (!header) continue;
    handledTables.add(t.index);
    const before = report.questions.length;
    gridQuestions(rows, null, {}, report, 'docx-table');
    for (const q of report.questions.slice(before)) {
      const m = /^(.*\?)\s+\/\s+(.*)$/.exec(q.text);
      if (m) {
        q.text = m[1]!.trim();
        const opts = m[2]!.replace(/^(select|choose)( one)?\s*[:\-]\s*/i, '').split(/\s*(?:\/|,|;)\s*/).map((x) => x.trim()).filter(Boolean);
        if (opts.length >= 2 && !q.options.length) { q.options = opts; q.type = 'multiple_choice'; }
        q.notes = q.notes ? `${q.notes}\nCell guidance: ${m[2]}` : `Cell guidance: ${m[2]}`;
      }
    }
    for (const q of report.questions.slice(before)) {
      const row = q.sourceLoc.row!;
      q.sourceLoc = { table: t.index, tableRow: row };
      q.answerLoc = header.cols.answer !== null ? { table: t.index, tableRow: row, col: header.cols.answer - 1 } : null;
      q.section = q.section ?? tableSection.get(t.index) ?? null;
    }
  }
  for (const s of parsed.segments) {
    if (s.loc.table !== undefined) {
      if (!handledTables.has(s.loc.table) && /\?\s*$/.test(s.text)) {
        const cellText = s.text.split(' | ').find((c) => /\?\s*$/.test(c)) ?? s.text;
        const { ref, text } = splitRef(cellText.replace(/^[^:]{1,30}:\s*/, ''));
        report.questions.push(finalize({ ref, section: s.heading, text, required: null, answerLoc: null, sourceLoc: { table: s.loc.table, tableRow: s.loc.tableRow! }, extraction: { method: 'docx-table-fallback', confidence: 'inferred', reasons: ['Table without a Question header; inferred from a question mark'] } }));
      }
      continue;
    }
    paragraphQuestion(s, report, 'docx-paragraph');
  }
}

function paragraphQuestion(s: SegmentDraft, report: ExtractionReport, method: string) {
  if (s.kind === 'heading') {
    if (/\?\s*$/.test(s.text)) report.skipped.push({ text: s.text, loc: s.loc, reason: 'Heading phrased as a question (not extracted automatically; add it if it is a real question)' });
    return;
  }
  if (s.kind !== 'paragraph' && s.kind !== 'list_item' && s.kind !== 'line') return;
  const { ref, text } = splitRef(s.text);
  // Numbered items count if they contain a question mark anywhere ("Is X encrypted? Please state ...").
  const endsQ = /\?\s*$/.test(text) || /\?\s*\((yes\s*\/\s*no|required)\)\s*$/i.test(text) || (ref !== null && /\?/.test(text));
  const numberedImperative = ref !== null && IMPERATIVE.test(text) && text.length < 400;
  if (!endsQ && !numberedImperative) {
    if (ref !== null && text.length > 15 && text.length < 300 && !/[.:]$/.test(text)) report.skipped.push({ text: s.text, loc: s.loc, reason: 'Numbered item that is not phrased as a question' });
    return;
  }
  if (text.length > 600) {
    report.skipped.push({ text: s.text.slice(0, 200) + '…', loc: s.loc, reason: 'Paragraph too long to be a single question' });
    return;
  }
  const reasons: string[] = [];
  let confidence: 'explicit' | 'inferred' = ref ? 'explicit' : 'inferred';
  if (!ref) reasons.push('Unnumbered; detected by its question mark');
  if (!endsQ) { reasons.push('Numbered instruction without a question mark'); confidence = 'inferred'; }
  report.questions.push(finalize({ ref, section: s.heading, text, required: /\(required\)|\*\s*$/i.test(text) ? true : null, answerLoc: null, sourceLoc: s.loc, extraction: { method, confidence, reasons } }));
}

function pdfQuestions(parsed: ParsedDoc, report: ExtractionReport) {
  for (const s of parsed.segments) {
    if (s.kind === 'table_row') {
      const cells = s.text.split(' | ');
      const qi = cells.findIndex((c) => /\?\s*$/.test(c) && c.length > 10);
      if (qi < 0) continue;
      const refCell = qi > 0 && /^[A-Z]{0,4}[-.]?\d{1,3}(\.\d{1,3})*$/.test(cells[0]!.trim()) ? cells[0]!.trim() : null;
      const split = refCell ? { ref: refCell, text: cells[qi]! } : splitRef(cells[qi]!);
      report.questions.push(finalize({ ref: split.ref, section: s.heading, text: split.text, required: null, answerLoc: { page: s.loc.page! }, sourceLoc: s.loc, extraction: { method: 'pdf-table-row', confidence: 'inferred', reasons: ['Question found in a table-like row'] } }));
      continue;
    }
    const before = report.questions.length;
    paragraphQuestion(s, report, 'pdf-paragraph');
    for (const q of report.questions.slice(before)) q.answerLoc = s.loc.page ? { page: s.loc.page } : null;
  }
  report.warnings.push('PDF questionnaires cannot be filled in place; answers are exported as a separate response document keyed by question ID and page.');
}

export function extractQuestions(parsed: ParsedDoc): ExtractionReport {
  const report: ExtractionReport = { method: '', questions: [], warnings: [], skipped: [], sections: [] };
  switch (parsed.format) {
    case 'xlsx': {
      report.method = 'xlsx-grid';
      for (const sh of parsed.structure.sheets ?? []) {
        if (sh.info.state !== 'visible') {
          report.warnings.push(`Hidden sheet "${sh.info.name}" was skipped (${sh.rows.length} non-empty rows). Hidden content is never extracted as questions automatically.`);
          continue;
        }
        gridQuestions(sh.rows, sh.info.name, sh.info.validations, report, 'xlsx-grid');
      }
      break;
    }
    case 'csv': {
      report.method = 'csv-grid';
      const rows: GridRow[] = (parsed.structure.csvRows ?? []).map((cells, i) => ({ row: i + 1, hidden: false, cells: cells.map((text, ci) => ({ ref: `${colLetter(ci + 1)}${i + 1}`, col: ci + 1, text: text.trim(), isFormula: false })).filter((c) => c.text) }));
      gridQuestions(rows, null, {}, report, 'csv-grid');
      break;
    }
    case 'docx':
      report.method = 'docx-structure';
      docxQuestions(parsed, report);
      break;
    case 'pdf':
      report.method = 'pdf-layout';
      if (parsed.stats.ocrNeeded) report.warnings.push('This PDF has no text layer (scanned/image-only). No questions could be extracted; OCR is not available. Add questions manually or import a text-based version.');
      pdfQuestions(parsed, report);
      break;
    case 'txt': case 'md':
      report.method = 'text-lines';
      for (const s of parsed.segments) paragraphQuestion(s, report, 'text-paragraph');
      break;
  }
  // De-duplicate identical text at the same location (e.g. repeated table header rows on later pages).
  const seen = new Set<string>();
  report.questions = report.questions.filter((q) => {
    const k = `${q.ref ?? ''}|${q.text.toLowerCase()}`;
    if (seen.has(k)) { report.warnings.push(`Duplicate question skipped: "${q.text.slice(0, 60)}"`); return false; }
    seen.add(k);
    return true;
  });
  if (!report.questions.length) report.warnings.push('No questions were detected. You can add questions manually.');
  return report;
}
