import { execFileSync } from 'node:child_process';
import { checkContent, checkPath, fail, git, ownerIdentity, PROHIBITED_IDENTITY } from './policy.mjs';

const problems = [];
const owner = ownerIdentity();
const parse = (ident) => /^(.*) <([^>]*)>/.exec(ident) ?? [];
const [, aName, aEmail] = parse(git('var', 'GIT_AUTHOR_IDENT'));
const [, cName, cEmail] = parse(git('var', 'GIT_COMMITTER_IDENT'));
if (aName !== owner.name || aEmail !== owner.email) problems.push(`Author would be "${aName} <${aEmail}>", expected the owner identity.`);
if (cName !== owner.name || cEmail !== owner.email) problems.push(`Committer would be "${cName} <${cEmail}>", expected the owner identity.`);
if (PROHIBITED_IDENTITY.test(`${aName} ${aEmail} ${cName} ${cEmail}`)) problems.push('An AI or bot identity is configured for this commit.');

const staged = git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z').split('\0').filter(Boolean);
for (const path of staged) {
  problems.push(...checkPath(path));
  let blob = '';
  try {
    blob = execFileSync('git', ['show', `:${path}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    continue;
  }
  if (blob.includes('\0')) continue; // binary
  problems.push(...checkContent(path, blob));
}
if (problems.length) fail('Commit blocked by repository policy', problems);
