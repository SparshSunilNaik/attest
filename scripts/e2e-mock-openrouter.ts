/**
 * Browser-test server with a CONTROLLED MOCK OpenRouter transport. It exists only for end-to-end tests of the
 * outbound preview and consent flow: no network request is ever made (global fetch to any non-loopback host is
 * blocked), no API key exists and nothing is spent. Never used by the real application.
 */
import { serve } from '@hono/node-server';
// @ts-expect-error plain ESM helper without types
import { makeScratch } from './lib/scratch.mjs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createContext } from '../server/src/main.ts';
import { createApp } from '../server/src/http/app.ts';
import type { Transport } from '../server/src/providers/openrouter.ts';

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = new URL(String(input instanceof Request ? input.url : input));
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) throw new Error(`external fetch blocked in the e2e mock server: ${u.host}`);
  return realFetch(input, init);
}) as typeof fetch;

const CATALOG = { data: [{ id: 'acme/fictional-free:free', name: 'Fictional free model', context_length: 8000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['structured_outputs', 'response_format'] }] };
let chats = 0;
const transport: Transport = async (url, init) => {
  const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
  const path = new URL(url).pathname;
  if (path.endsWith('/models')) return reply(200, CATALOG);
  // Free-only price check and zero-data-retention list for the one mocked model.
  if (path.endsWith('/models/acme/fictional-free:free/endpoints')) return reply(200, { data: { id: 'acme/fictional-free:free', endpoints: [{ provider_name: 'Fictional Host', pricing: { prompt: '0', completion: '0', request: '0' }, status: 0 }] } });
  if (path.endsWith('/endpoints/zdr')) return reply(200, { data: [{ model_id: 'acme/fictional-free:free', provider_name: 'Fictional Host', safety_retention: false }] });
  if (path.endsWith('/chat/completions')) {
    chats++;
    // A fictional model reply: one statement citing the first evidence passage, plus one invented claim citing a
    // passage that was never sent, so the browser test can see Attest flag it.
    const content = { abstain: false, yes_no: 'yes', claims: [{ text: 'Customer data is encrypted at rest with AES-256.', evidence: ['E1'] }, { text: 'Encryption keys are rotated every 30 days.', evidence: ['E9'] }], needs_confirmation: [] };
    return reply(200, { model: 'acme/fictional-free:free', choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(content) } }], usage: { prompt_tokens: 700, completion_tokens: 40, cost: 0 } });
  }
  void init;
  return reply(404, { error: { code: 404, message: 'not mocked' } });
};

const dir = makeScratch('attest-e2e-or-', 'e2e-mock-openrouter');
const port = Number(process.env.ATTEST_E2E_MOCK_PORT ?? 4322);
const ctx = createContext({ dataDir: dir, port, today: '2026-12-09', ollamaUrl: 'http://127.0.0.1:9', staticDir: resolve('dist') }, {
  openrouterTransport: transport, keychain: false, env: {},
});
ctx.jobs.start();
const app = createApp(ctx);
// Test-only probe of how many chat requests reached the MOCK transport (never exposed by the real server).
const probe = (req: Request) => new URL(req.url).pathname === '/__mock/chats' ? new Response(JSON.stringify({ chats }), { headers: { 'content-type': 'application/json' } }) : null;
serve({ fetch: (req) => probe(req) ?? app.fetch(req), hostname: '127.0.0.1', port }, () => console.log(`Attest e2e mock-OpenRouter server on ${port}`));
