// Installs the repository-local hooks and records the owner identity in .git/config (local scope only).
import { git, gitOr } from './policy.mjs';

git('config', '--local', 'core.hooksPath', '.githooks');
let name = gitOr('', 'config', '--local', '--get', 'attest.ownerName');
let email = gitOr('', 'config', '--local', '--get', 'attest.ownerEmail');
if (!name || !email) {
  name = git('config', '--get', 'user.name');
  email = git('config', '--get', 'user.email');
  git('config', '--local', 'attest.ownerName', name);
  git('config', '--local', 'attest.ownerEmail', email);
}
console.log(`Hooks installed (core.hooksPath=.githooks). Owner identity recorded locally: ${name} <${email.replace(/(.).*@/, '$1…@')}>`);
