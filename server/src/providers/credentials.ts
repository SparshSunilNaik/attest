import { execFile } from 'node:child_process';

export type KeySource = 'session' | 'keychain' | 'environment';

/** Runs the macOS `security` tool. Injectable so tests never touch the real keychain. */
export type SecurityRunner = (args: string[], stdin?: string) => Promise<{ code: number; stdout: string }>;

export const realSecurityRunner: SecurityRunner = (args, stdin) => new Promise((resolve) => {
  const p = execFile('/usr/bin/security', args, { timeout: 10_000 }, (err, stdout) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout) }));
  if (stdin !== undefined) { p.stdin?.end(stdin); }
});

const SERVICE = 'Attest OpenRouter API key';
const ACCOUNT = 'attest-local';

export const maskKey = (k: string) => (k.length <= 8 ? '••••' : `${k.slice(0, 5)}…${k.slice(-4)}`);

/**
 * API key storage. Default: memory only (lost on restart). Optional: the ATTEST_OPENROUTER_API_KEY environment
 * variable, or the user's login Keychain (written through `security -i` on stdin so the key never appears in a
 * process list). The key is never stored in the database, backups, exports, logs or responses to the browser.
 */
export class CredentialStore {
  private sessionKey: string | null = null;
  private keychainCache: string | null | undefined;
  private runner: SecurityRunner;
  private env: Record<string, string | undefined>;
  private keychainEnabled: boolean;

  constructor(opts: { runner?: SecurityRunner; env?: Record<string, string | undefined>; keychain?: boolean } = {}) {
    this.runner = opts.runner ?? realSecurityRunner;
    this.env = opts.env ?? process.env;
    this.keychainEnabled = opts.keychain ?? process.platform === 'darwin';
  }

  static validateShape(key: string): string {
    const k = key.trim();
    if (!/^[A-Za-z0-9_\-.:]{20,200}$/.test(k)) throw new Error('That does not look like an API key (expected 20–200 letters, digits, dashes or underscores, no spaces).');
    return k;
  }

  setSession(key: string) { this.sessionKey = CredentialStore.validateShape(key); }

  async saveToKeychain(key: string) {
    if (!this.keychainEnabled) throw new Error('The macOS Keychain is not available on this system.');
    const k = CredentialStore.validateShape(key);
    // Interactive mode reads the command from stdin, so the key is not passed as a process argument.
    const cmd = `add-generic-password -U -a "${ACCOUNT}" -s "${SERVICE}" -w "${k}"\n`;
    const r = await this.runner(['-i'], cmd);
    if (r.code !== 0) throw new Error('The key could not be saved to the Keychain.');
    this.keychainCache = k;
  }

  async loadFromKeychain(): Promise<string | null> {
    if (!this.keychainEnabled) return null;
    if (this.keychainCache !== undefined) return this.keychainCache;
    const r = await this.runner(['find-generic-password', '-a', ACCOUNT, '-s', SERVICE, '-w']);
    this.keychainCache = r.code === 0 && r.stdout.trim() ? r.stdout.trim() : null;
    return this.keychainCache;
  }

  async removeFromKeychain() {
    if (!this.keychainEnabled) return;
    await this.runner(['delete-generic-password', '-a', ACCOUNT, '-s', SERVICE]);
    this.keychainCache = null;
  }

  clearSession() { this.sessionKey = null; }

  /** Resolve the key to use, without ever returning it to callers outside the provider adapter. */
  async resolve(preferKeychain: boolean): Promise<{ key: string; source: KeySource } | null> {
    if (this.sessionKey) return { key: this.sessionKey, source: 'session' };
    const env = this.env.ATTEST_OPENROUTER_API_KEY?.trim();
    if (env) return { key: env, source: 'environment' };
    if (preferKeychain) { const k = await this.loadFromKeychain(); if (k) return { key: k, source: 'keychain' }; }
    return null;
  }

  async status(preferKeychain: boolean): Promise<{ configured: boolean; source: KeySource | null; masked: string | null }> {
    const r = await this.resolve(preferKeychain);
    return { configured: !!r, source: r?.source ?? null, masked: r ? maskKey(r.key) : null };
  }

  /** Replace any occurrence of a known key in text (defence in depth for error messages). */
  async scrub(text: string, preferKeychain: boolean): Promise<string> {
    const r = await this.resolve(preferKeychain);
    return r ? text.split(r.key).join('[api key removed]') : text;
  }
}
