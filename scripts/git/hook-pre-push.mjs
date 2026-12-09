import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkMessage, checkPath, fail, git, gitOr, ownerIdentity, PROHIBITED_IDENTITY } from './policy.mjs';

// stdin lines: <local ref> <local sha> <remote ref> <remote sha>
const input = readFileSync(0, 'utf8').trim();
const ZERO = /^0+$/;
const owner = ownerIdentity();
const problems = [];
const gitDir = git('rev-parse', '--absolute-git-dir');
const stampPath = join(gitDir, 'attest-verify.json');

for (const line of input.split('\n').filter(Boolean)) {
  const [localRef, localSha, remoteRef, remoteSha] = line.split(' ');
  if (ZERO.test(localSha)) { problems.push(`Deleting ${remoteRef} is not allowed.`); continue; }
  if (remoteRef !== 'refs/heads/main') problems.push(`Only main may be pushed (got ${remoteRef}).`);
  if (!ZERO.test(remoteSha)) {
    const known = gitOr('', 'cat-file', '-t', remoteSha);
    if (!known) problems.push(`Remote ${remoteRef} has commits not present locally. Fetch and fast-forward first.`);
    else if (gitOr('no', 'merge-base', '--is-ancestor', remoteSha, localSha) === 'no' && !isAncestor(remoteSha, localSha)) problems.push(`Push to ${remoteRef} is not a fast-forward.`);
  }
  const range = ZERO.test(remoteSha) ? localSha : `${remoteSha}..${localSha}`;
  const commits = git('rev-list', range).split('\n').filter(Boolean);
  for (const c of commits) {
    const [an, ae, cn, ce] = git('show', '-s', '--format=%an%x00%ae%x00%cn%x00%ce', c).split('\0');
    if (an !== owner.name || ae !== owner.email) problems.push(`${c.slice(0, 8)}: author "${an} <${ae}>" is not the owner.`);
    if (cn !== owner.name || ce !== owner.email) problems.push(`${c.slice(0, 8)}: committer "${cn} <${ce}>" is not the owner.`);
    if (PROHIBITED_IDENTITY.test(`${an} ${ae} ${cn} ${ce}`)) problems.push(`${c.slice(0, 8)}: AI or bot identity.`);
    for (const why of checkMessage(git('show', '-s', '--format=%B', c))) problems.push(`${c.slice(0, 8)}: ${why}`);
    const trailers = gitOr('', 'show', '-s', '--format=%(trailers:only)', c);
    if (/co-authored-by/i.test(trailers)) problems.push(`${c.slice(0, 8)}: has a Co-authored-by trailer.`);
  }
  for (const path of git('ls-tree', '-r', '--name-only', localSha).split('\n').filter(Boolean)) problems.push(...checkPath(path));

  // Verification stamp must match the exact tree being pushed.
  if (!existsSync(stampPath)) problems.push('No verification record. Run `pnpm verify` on a clean working tree before pushing.');
  else {
    const stamp = JSON.parse(readFileSync(stampPath, 'utf8'));
    const tree = git('rev-parse', `${localSha}^{tree}`);
    if (stamp.result !== 'pass') problems.push('The last verification did not pass.');
    else if (stamp.tree !== tree) problems.push(`Verification was run on a different tree (${String(stamp.tree).slice(0, 10)}) than the one being pushed (${tree.slice(0, 10)}). Run \`pnpm verify\` again.`);
  }
  void localRef;
}
if (problems.length) fail('Push blocked by repository policy', problems);
console.log('✓ Push checks passed: owner identity, no AI attribution, fast-forward, verified tree.');

function isAncestor(a, b) {
  try { git('merge-base', '--is-ancestor', a, b); return true; } catch { return false; }
}
