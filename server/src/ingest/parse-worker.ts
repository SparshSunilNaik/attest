import { parentPort, workerData } from 'node:worker_threads';
import { parseInline } from './parse.ts';
import { ParseError, type DocFormat } from './types.ts';

const { bytes, format } = workerData as { bytes: Uint8Array; format: DocFormat };
try {
  const doc = await parseInline(bytes, format);
  parentPort!.postMessage({ ok: true, doc });
} catch (err) {
  const e = err instanceof ParseError ? err : new ParseError('parser_error', 'The document could not be parsed.');
  parentPort!.postMessage({ ok: false, code: e.code, message: e.message });
}
