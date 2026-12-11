import type { Authority } from './types.ts';

export type Destination = Authority | 'questionnaire';

/** Open the shared import tray from anywhere (buttons, Home, drag and drop). */
export function openImport(files: File[] = [], prefer?: 'questionnaire' | 'knowledge') {
  window.dispatchEvent(new CustomEvent('attest:import', { detail: { files, prefer } }));
}

/** Where the user last worked, per browser; used for "Resume". Only ids, never content. */
export interface LastPlace { ws: string; area: string; project: string | null; question: string | null; at: string }
export function lastPlace(): LastPlace | null { try { return JSON.parse(localStorage.getItem('attest.last') ?? 'null'); } catch { return null; } }
export function rememberPlace(p: Omit<LastPlace, 'at'>) { try { localStorage.setItem('attest.last', JSON.stringify({ ...p, at: new Date().toISOString() })); } catch { /* storage unavailable */ } }

/** A suggestion from the file name only. Shown as a suggestion; never applied silently. */
export function suggest(name: string): { dest: Destination; why: string } | null {
  const n = name.toLowerCase();
  if (/questionnaire|due[- ]?diligence|\brf[pi]\b|vendor[- ](security|risk)|security[- ]review|supplier[- ]assessment|assessment|\bcaiq\b|\bsig\b|survey/.test(n)) return { dest: 'questionnaire', why: 'looks like a client questionnaire' };
  if (/approved[- ]?answers?|answer[- ]library|previous[- ]responses?|responses?[- ]\d{4}/.test(n)) return { dest: 'approved_response', why: 'looks like a library of past answers' };
  if (/brochure|deck|faq|marketing|blog|whitepaper|draft|launch/.test(n)) return { dest: 'unreviewed', why: 'looks like marketing or a draft' };
  if (/polic|standard|procedure|plan\b|plan[- ]|handbook|statement/.test(n)) return { dest: 'approved_policy', why: 'looks like a policy' };
  if (/spec|architecture|schedule|sla\b|service[- ]level|agreement|terms|matrix|register|profile|list|factsheet|overview/.test(n)) return { dest: 'approved_spec', why: 'looks like a specification' };
  return null;
}
