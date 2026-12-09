// Repository policy shared by the Git hooks and the verification script.
// Repository-local only: nothing here reads or writes global Git configuration.
import { execFileSync } from 'node:child_process';

export const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export const gitOr = (fallback, ...args) => { try { return git(...args); } catch { return fallback; } };

/** Commit-message content that indicates AI co-authorship or attribution. Any Co-authored-by trailer is rejected:
 *  every commit in this repository belongs solely to the owner. */
export const PROHIBITED_MESSAGE = [
  { re: /^\s*co-authored-by\s*:/im, why: 'Co-authored-by trailers are not allowed (sole owner authorship).' },
  { re: /\b(claude|anthropic|chatgpt|openai|codex|copilot|gemini|cursor ?ai|tabnine|codeium|aider)\b/i, why: 'AI assistant names are not allowed in commit messages.' },
  { re: /(generated|written|created|authored|assisted)\s+(with|by|using)\s+(an?\s+)?(ai|llm|assistant|model)/i, why: 'AI attribution is not allowed in commit messages.' },
  { re: /^\s*(ai-generated|generated-by|assisted-by|ai-assisted)\s*:/im, why: 'AI attribution trailers are not allowed.' },
  { re: /noreply@anthropic\.com|🤖/i, why: 'AI attribution markers are not allowed.' },
];

/** Identities that must never author or commit. */
export const PROHIBITED_IDENTITY = /(claude|anthropic|openai|chatgpt|codex|copilot|\[bot\]|bot@|noreply@github\.com|gemini)/i;

/** Paths that must never be committed. */
export const PROHIBITED_PATHS = [
  { re: /^\.github\/workflows\//, why: 'GitHub Actions workflows are not allowed in this repository.' },
  { re: /^\.github\/actions\//, why: 'GitHub Actions are not allowed in this repository.' },
  { re: /^\.gitlab-ci\.yml$|^\.circleci\/|^azure-pipelines\.yml$|^\.travis\.yml$|^bitbucket-pipelines\.yml$|^Jenkinsfile$/, why: 'External CI configuration is not allowed.' },
  { re: /(^|\/)\.env(\.[^/]*)?$/, allow: /(^|\/)\.env\.(example|sample|template)$/, why: 'Environment files may hold real credentials.' },
  { re: /\.(pem|key|p12|pfx|jks|keystore)$/i, why: 'Key material must not be committed.' },
  { re: /\.attest-backup(\.zip)?$/, why: 'Attest backups contain private workspace data.' },
  { re: /\.(sqlite|sqlite3|db|db-wal|db-shm)$/i, why: 'Databases must not be committed.' },
  { re: /\.(gguf|safetensors|onnx|bin|pt|ckpt)$/i, why: 'Model weights must not be committed.' },
  { re: /^(\.data|data|uploads|exports|release-artifacts|test-results|playwright-report|bench\/results|eval\/results)\//, why: 'Private data, uploads, exports and generated results must not be committed.' },
  { re: /\.zip$/i, allow: /^fixtures\/hostile\//, why: 'Archives may contain private data (only hostile test fixtures are allowed).' },
];

/** High-confidence credential formats for staged-content scanning. */
export const SECRET_PATTERNS = [
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{22,}\b/,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/,
  /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\bsk-ant-[A-Za-z0-9_-]{20,}/,
  /\bnpm_[A-Za-z0-9]{36}\b/,
  /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/,
];

export function ownerIdentity() {
  const name = gitOr('', 'config', '--local', '--get', 'attest.ownerName');
  const email = gitOr('', 'config', '--local', '--get', 'attest.ownerEmail');
  if (!name || !email) throw new Error('Owner identity is not recorded. Run `pnpm hooks:install` once.');
  return { name, email };
}

export function checkMessage(message) {
  const body = message.split('\n').filter((l) => !l.startsWith('#')).join('\n');
  return PROHIBITED_MESSAGE.filter((p) => p.re.test(body)).map((p) => p.why);
}

export function checkPath(path) {
  return PROHIBITED_PATHS.filter((p) => p.re.test(path) && !(p.allow && p.allow.test(path))).map((p) => `${path}: ${p.why}`);
}

export function checkContent(path, text) {
  // The policy file itself and the detector definitions contain patterns, not credentials.
  if (/^scripts\/git\/policy\.mjs$/.test(path)) return [];
  return SECRET_PATTERNS.filter((re) => re.test(text)).map((re) => `${path}: content matches a credential pattern (${re.source.slice(0, 32)}…)`);
}

export function fail(title, problems) {
  console.error(`\n✖ ${title}`);
  for (const p of problems) console.error(`  - ${p}`);
  console.error('');
  process.exit(1);
}
