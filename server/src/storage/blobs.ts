import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { newId } from '../util/ids.ts';

/**
 * Managed copies of imported files, content-addressed per workspace, owner-only permissions.
 * Paths are always derived from validated ids and hex hashes, never from user-supplied names.
 */
export class BlobStore {
  readonly root: string;
  constructor(dataDir: string) {
    this.root = resolve(dataDir, 'workspaces');
  }

  private dirFor(workspaceId: string): string {
    if (!/^ws_[0-9a-z]{6,32}$/.test(workspaceId)) throw new Error('Invalid workspace id.');
    return join(this.root, workspaceId, 'blobs');
  }

  /** Returns a path relative to the data root. */
  put(workspaceId: string, sha256: string, bytes: Uint8Array): string {
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('Invalid hash.');
    const dir = this.dirFor(workspaceId);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    const target = join(dir, sha256);
    if (!existsSync(target)) {
      const tmp = join(dir, `.${newId('tmp')}`);
      writeFileSync(tmp, bytes, { mode: 0o600 });
      renameSync(tmp, target);
    }
    chmodSync(target, 0o600);
    return relative(this.root, target);
  }

  resolvePath(rel: string): string {
    const abs = resolve(this.root, rel);
    if (!abs.startsWith(this.root + sep)) throw new Error('Blob path escapes the data directory.');
    return abs;
  }

  read(rel: string): Buffer {
    return readFileSync(this.resolvePath(rel));
  }

  remove(rel: string): void {
    rmSync(this.resolvePath(rel), { force: true });
  }

  removeWorkspace(workspaceId: string): void {
    const dir = join(this.root, workspaceId);
    if (!/^ws_[0-9a-z]{6,32}$/.test(workspaceId)) throw new Error('Invalid workspace id.');
    rmSync(dir, { recursive: true, force: true });
  }
}
