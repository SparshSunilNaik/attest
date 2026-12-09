import { Worker } from 'node:worker_threads';
import { parseCsv } from './parsers/csv.ts';
import { parseDocx } from './parsers/docx.ts';
import { parsePdf } from './parsers/pdf.ts';
import { parseText } from './parsers/text.ts';
import { parseXlsx } from './parsers/xlsx.ts';
import { ParseError, type DocFormat, type ParsedDoc } from './types.ts';

/** Parse in the current thread. Prefer `parseIsolated` for untrusted uploads. */
export async function parseInline(bytes: Uint8Array, format: DocFormat): Promise<ParsedDoc> {
  switch (format) {
    case 'pdf': return parsePdf(bytes);
    case 'docx': return parseDocx(bytes);
    case 'xlsx': return parseXlsx(bytes);
    case 'csv': return parseCsv(bytes);
    case 'txt': case 'md': return parseText(bytes, format);
  }
}

export interface IsolationLimits { timeoutMs: number; memoryMb: number; signal?: AbortSignal }

/**
 * Parse in a worker thread with a hard timeout and a V8 heap limit, so a hostile or pathological
 * document cannot hang or exhaust the server. The worker is terminated on timeout or cancellation.
 */
export function parseIsolated(bytes: Uint8Array, format: DocFormat, limits: IsolationLimits): Promise<ParsedDoc> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./parse-worker.ts', import.meta.url), {
      workerData: { bytes, format },
      resourceLimits: { maxOldGenerationSizeMb: limits.memoryMb, maxYoungGenerationSizeMb: 64 },
      stdout: true,
      stderr: true,
    });
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      limits.signal?.removeEventListener('abort', onAbort);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(() => done(() => reject(new ParseError('timeout', `Parsing took longer than ${Math.round(limits.timeoutMs / 1000)} s and was stopped.`))), limits.timeoutMs);
    const onAbort = () => done(() => reject(new ParseError('cancelled', 'Parsing was cancelled.')));
    limits.signal?.addEventListener('abort', onAbort);
    worker.on('message', (msg: { ok: true; doc: ParsedDoc } | { ok: false; code: string; message: string }) => {
      if (msg.ok) done(() => resolve(msg.doc));
      else done(() => reject(new ParseError(msg.code, msg.message)));
    });
    worker.on('error', (err) => {
      const oom = /memory|heap/i.test(String((err as Error | undefined)?.message ?? err)) || (err as { code?: string }).code === 'ERR_WORKER_OUT_OF_MEMORY';
      done(() => reject(new ParseError(oom ? 'memory' : 'parser_crash', oom ? 'The document needed more memory than allowed and was rejected.' : 'The parser failed on this document.')));
    });
    worker.on('exit', (code) => {
      if (!settled) done(() => reject(new ParseError('parser_crash', `The parser exited unexpectedly (code ${code}).`)));
    });
  });
}
