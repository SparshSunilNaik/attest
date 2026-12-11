// Usage: node server/src/cli/backup.ts create [outDir] | verify <file> | restore <file> <emptyDir>
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createContext } from '../main.ts';
import { createBackup, restoreBackup, verifyBackupFile } from '../backup/backup.ts';

const [cmd, a, b] = process.argv.slice(2);
if (cmd === 'create') {
  const ctx = createContext();
  const r = await createBackup(ctx, a);
  console.log(`Backup written: ${r.path}\n${r.files} files, ${r.size} bytes, sha256 ${r.sha256}\nIt contains private data. Store it somewhere safe.`);
  ctx.db.close();
} else if (cmd === 'verify' && a) {
  // A private, per-run work folder, always removed afterwards (it can briefly hold a copy of the backed-up data).
  const work = mkdtempSync(join(tmpdir(), 'attest-verify-backup-'));
  let ok = false;
  try { const r = await verifyBackupFile(a, work); ok = r.ok; console.log(JSON.stringify(r, null, 2)); }
  finally { rmSync(work, { recursive: true, force: true }); }
  process.exit(ok ? 0 : 1);
} else if (cmd === 'restore' && a && b) {
  const r = await restoreBackup(a, b);
  console.log(`Restored ${r.files} files into ${r.restoredTo}. Start Attest on it with: ATTEST_DATA_DIR="${r.restoredTo}" pnpm start`);
} else {
  console.error('Usage: backup.ts create [outDir] | verify <file> | restore <file> <emptyDir>');
  process.exit(2);
}
