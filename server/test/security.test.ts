import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { zipSync, strToU8 } from 'fflate';
import { makeEnv, type TestEnv } from './helpers.ts';
import { sniffFormat, sanitizeFileName } from '../src/ingest/sniff.ts';
import { listZip, readEntry, assertSafeXml } from '../src/ingest/safe-zip.ts';
import { buildFtsQuery } from '../src/retrieval/query.ts';
import { ParseError } from '../src/ingest/types.ts';
import { OllamaClient } from '../src/answer/ollama.ts';
import { loadConfig } from '../src/config.ts';

let env: TestEnv;
let ws: string;
beforeAll(async () => {
  env = makeEnv();
  ws = (await env.req('POST', '/api/workspaces', { name: 'Hostile Co', reviewerName: 'Tester' })).body.id;
});
afterAll(() => env.close());

/** Build a ZIP whose central directory lies about an entry's size. */
function lyingZip(): Uint8Array {
  const big = Buffer.alloc(50 * 1024 * 1024, 0x41);
  const comp = deflateRawSync(big);
  const name = Buffer.from('word/document.xml');
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(100, 22); local.writeUInt16LE(name.length, 26);
  const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(8, 10); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(100, 24); cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(0, 42);
  const cdOffset = local.length + name.length + comp.length;
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(cen.length + name.length, 12); eocd.writeUInt32LE(cdOffset, 16);
  return new Uint8Array(Buffer.concat([local, name, comp, cen, name, eocd]));
}

describe('upload validation', () => {
  it('rejects disguised, macro-enabled and unsupported files', () => {
    expect(() => sniffFormat('report.pdf', strToU8('hello'))).toThrow(ParseError);
    expect(() => sniffFormat('a.docx', strToU8('%PDF-1.7 x'))).toThrow(/not an Office Open XML/);
    expect(() => sniffFormat('a.xlsm', strToU8('x'))).toThrow(/not supported/);
    expect(() => sniffFormat('a.exe', strToU8('MZ'))).toThrow(/not supported/);
    expect(() => sniffFormat('a.txt', new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toThrow(/binary/);
    expect(() => sniffFormat('a.txt', new Uint8Array([0xff, 0xfe, 0x00, 0x41]))).toThrow();
    const macro = zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'xl/workbook.xml': strToU8('<workbook/>'), 'xl/vbaProject.bin': strToU8('x') });
    expect(() => sniffFormat('a.xlsx', macro)).toThrow(/macro/i);
  });
  it('sanitizes file names (no paths, no control characters)', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('C:\\evil\\a<b>.txt')).toBe('a_b_.txt');
    expect(sanitizeFileName('\u0000\u0007.hidden')).not.toMatch(/[\u0000-\u001f]/);
  });
  it('rejects ZIP traversal, lying sizes (bomb) and DTDs', () => {
    const trav = zipSync({ '../evil.txt': strToU8('x') });
    expect(() => listZip(trav)).toThrow(/unsafe entry path/);
    const lying = lyingZip();
    const entry = listZip(lying)[0]!;
    expect(() => readEntry(lying, entry)).toThrow(/ZIP bomb|declared/);
    expect(() => assertSafeXml('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>', 'p')).toThrow(/DTD/);
  });
  it('API refuses hostile uploads with a clear error', async () => {
    const r = await env.upload(`/api/workspaces/${ws}/documents`, 'bomb.docx', lyingZip());
    // The ZIP passes sniffing (it has word/document.xml) but parsing fails safely in the isolated worker.
    expect([202, 415]).toContain(r.status);
    await env.idle();
    const docs = (await env.req('GET', `/api/workspaces/${ws}/documents`)).body;
    const d = docs.find((x: any) => x.name === 'bomb');
    if (d) { expect(d.parseStatus).toBe('failed'); expect(d.error).toMatch(/bomb|declared|size/i); }
    const r2 = await env.upload(`/api/workspaces/${ws}/documents`, 'x.html', strToU8('<script>alert(1)</script>'));
    expect(r2.status).toBe(415);
  });
  it('enforces the upload size limit', async () => {
    const small = makeEnv({ maxUploadBytes: 1024 });
    const w = (await small.req('POST', '/api/workspaces', { name: 'Tiny' })).body.id;
    const r = await small.upload(`/api/workspaces/${w}/documents`, 'big.txt', new Uint8Array(4096).fill(65));
    expect(r.status).toBe(413);
    small.close();
  });
});

describe('HTTP hardening', () => {
  it('rejects non-loopback Host headers (DNS rebinding)', async () => {
    const r = await env.req('GET', '/api/workspaces', undefined, { host: 'evil.example:4317' });
    expect(r.status).toBe(421);
  });
  it('requires the CSRF header and same-origin for writes; never sends CORS headers', async () => {
    const r = await env.req('POST', '/api/workspaces', { name: 'x' }, { 'x-attest-request': '0' });
    expect(r.status).toBe(403);
    const o = await env.req('POST', '/api/workspaces', { name: 'x' }, { origin: 'https://evil.example' });
    expect(o.status).toBe(403);
    const g = await env.req('GET', '/api/workspaces');
    expect(g.headers.get('access-control-allow-origin')).toBeNull();
    expect(g.headers.get('x-content-type-options')).toBe('nosniff');
  });
  it('refuses to bind to non-loopback interfaces', () => {
    expect(() => loadConfig({ host: '0.0.0.0' })).toThrow(/loopback/);
  });
  it('refuses remote Ollama URLs (no SSRF, no remote inference) and cloud models', async () => {
    expect(() => new OllamaClient('http://10.0.0.5:11434', env.ctx.db)).toThrow(/this machine/);
    expect(() => new OllamaClient('http://ollama.example.com', env.ctx.db)).toThrow();
    const r = await env.req('PUT', '/api/model/settings', { chatModel: 'gpt-oss:20b-cloud' });
    expect(r.status).toBe(400);
  });
  it('FTS query building cannot inject operators', () => {
    const q = buildFtsQuery('encryption" OR body:* NEAR( -) AND "x');
    expect(q!.fts.split(' OR ').every((t) => /^".*"$/.test(t))).toBe(true);
  });
});

describe('workspace isolation', () => {
  it('cannot read or cite another workspace’s documents, passages or questions', async () => {
    const other = (await env.req('POST', '/api/workspaces', { name: 'Other Co' })).body.id;
    const up = await env.upload(`/api/workspaces/${other}/documents`, 'secret.md', strToU8('# Secret\n\nThe vault encryption key rotation happens every 30 days.'), { authority: 'approved_policy' });
    await env.idle();
    const s = (await env.req('GET', `/api/workspaces/${ws}/search?q=vault%20encryption%20rotation`)).body;
    expect(s.hits.length).toBe(0);
    expect((await env.req('GET', `/api/workspaces/${ws}/documents/${up.body.documentId}`)).status).toBe(404);
    const pid = (await env.req('GET', `/api/workspaces/${other}/search?q=rotation`)).body.hits[0].passageId;
    expect((await env.req('GET', `/api/workspaces/${ws}/passages/${pid}`)).status).toBe(404);
    const proj = (await env.req('POST', `/api/workspaces/${ws}/projects`, { name: 'P' })).body.id;
    const q = (await env.req('POST', `/api/workspaces/${ws}/projects/${proj}/questions`, { text: 'How often are keys rotated?' })).body;
    const cite = await env.req('POST', `/api/workspaces/${ws}/questions/${q.id}/revisions`, { text: 'Every 30 days [1].', evidencePassageIds: [pid] });
    expect(cite.status).toBe(400);
    expect((await env.req('GET', `/api/workspaces/${other}/questions/${q.id}/answer`)).status).toBe(404);
  });
});
