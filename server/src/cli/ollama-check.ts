// Read-only check of the local Ollama installation via its documented HTTP API. Never pulls models.
import { createContext } from '../main.ts';

const ctx = createContext();
const s = await ctx.ollama.status();
if (!s.reachable) console.log(`Ollama: not reachable at ${s.url} (${s.error}). Attest works without it.`);
else {
  console.log(`Ollama ${s.version} at ${s.url}`);
  console.log(s.models.length ? s.models.map((m) => ` - ${m.name}${m.remote ? '  [cloud-proxied: never used]' : ''}${m.embedding ? '  [embedding]' : ''}`).join('\n') : ' (no models installed)');
  console.log(`Selected drafting model: ${s.chatModel ?? 'none'}${s.chatModel ? (s.chatModelAvailable ? ' (installed)' : ' (NOT installed)') : ''}`);
}
ctx.db.close();
