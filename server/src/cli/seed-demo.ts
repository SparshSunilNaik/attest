// Creates the fictional sample company in the configured data directory (same as the "Open the sample company" button).
import { createContext } from '../main.ts';
import { loadSampleCompany } from '../services/sample.ts';

const ctx = createContext();
ctx.jobs.start();
const r = await loadSampleCompany(ctx);
await ctx.jobs.whenIdle();
console.log(`Sample workspace created: ${r.workspace.name} (${r.workspace.id})`);
await ctx.jobs.stop();
ctx.db.close();
