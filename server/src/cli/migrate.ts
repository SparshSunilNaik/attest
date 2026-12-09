import { defaultDataDir } from '../config.ts';
import { currentVersion, ensureDataDir, Db, migrate } from '../db/index.ts';

const dir = process.env.ATTEST_DATA_DIR ?? defaultDataDir();
const { dbPath } = ensureDataDir(dir);
const db = new Db(dbPath);
const applied = migrate(db);
console.log(`Data directory: ${dir}\nSchema version ${currentVersion(db)}${applied.length ? ` (applied ${applied.join(', ')})` : ' (up to date)'}`);
db.close();
