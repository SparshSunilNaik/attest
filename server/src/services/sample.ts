import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { Ctx } from '../context.ts';
import { createWorkspace } from './workspaces.ts';
import { importDocument, type Authority } from './documents.ts';
import { attachQuestionnaire, getProject } from './projects.ts';
import { notFound } from '../util/errors.ts';

/** The bundled, entirely fictional demo company (see fixtures/README.md). */
export const SAMPLE_DIR = fileURLToPath(new URL('../../../fixtures/corpus/velloran/', import.meta.url));

interface Expected {
  organization: { name: string; products: string[]; summary: string };
  knowledge: { file: string; title: string; authority: Authority; scope: string | null; effectiveDate: string | null; reviewDate: string | null }[];
  questionnaires: { file: string }[];
}

const sample = (): Expected => JSON.parse(readFileSync(join(SAMPLE_DIR, 'expected.json'), 'utf8')) as Expected;

/**
 * Creates the sample workspace and imports its knowledge sources with the metadata a person would enter
 * (authority, scope, dates). Only document METADATA is read from the fixture; the evaluation expectations are not used.
 */
export async function loadSampleCompany(ctx: Ctx) {
  const e = sample();
  const ws = createWorkspace(ctx, {
    name: `${e.organization.name} (fictional sample)`,
    description: 'Fictional demo company bundled with Attest. None of this data is real.',
    products: e.organization.products,
    reviewerName: 'Demo Reviewer',
    isSample: true,
  });
  const jobs: string[] = [];
  for (const k of e.knowledge) {
    const bytes = new Uint8Array(readFileSync(join(SAMPLE_DIR, k.file)));
    const res = importDocument(ctx, { workspaceId: ws.id, role: 'knowledge', fileName: k.file.split('/').pop()!, bytes, authority: k.authority, scope: k.scope, effectiveDate: k.effectiveDate, reviewDate: k.reviewDate });
    ctx.db.run('UPDATE documents SET name = ? WHERE id = ?', k.title, res.document.id);
    if (res.jobId) jobs.push(res.jobId);
  }
  return { workspace: ws, jobs };
}

export function sampleQuestionnaire(): { name: string; bytes: Uint8Array } {
  const q = sample().questionnaires[0];
  if (!q) throw notFound('Sample questionnaire');
  return { name: q.file.split('/').pop()!, bytes: new Uint8Array(readFileSync(join(SAMPLE_DIR, q.file))) };
}

export function attachSampleQuestionnaire(ctx: Ctx, workspaceId: string, projectId: string) {
  getProject(ctx, workspaceId, projectId);
  const s = sampleQuestionnaire();
  return attachQuestionnaire(ctx, workspaceId, projectId, s.name, s.bytes);
}
