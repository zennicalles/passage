// The clipped copy of a run folder that the site serves: chosen files, every long string cut to 300 characters
// (publishers' text never leaves the full run folder in full), an index.json that lists each file with a line on
// what it holds, and a hard 2 MB limit. The web app's build copies <run>/clipped/ to /evals-runs/<runId>/.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const CLIP_CHARS = 300;
export const CLIP_MAX_BYTES = 2 * 1024 * 1024;

export type ClipEntry = { file: string; about: string };

/** Cut every string longer than `max` characters, anywhere in a JSON value. */
export function clipValue(value: unknown, max = CLIP_CHARS): unknown {
  if (typeof value === 'string') return value.length > max ? `${value.slice(0, max)}…` : value;
  if (Array.isArray(value)) return value.map((v) => clipValue(v, max));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clipValue(v, max)]));
  return value;
}

function clipFile(text: string, file: string): string {
  if (file.endsWith('.jsonl')) return text.split('\n').filter(Boolean).map((l) => JSON.stringify(clipValue(JSON.parse(l)))).join('\n') + '\n';
  if (file.endsWith('.json')) return JSON.stringify(clipValue(JSON.parse(text)), null, 1) + '\n';
  throw new Error(`only .json and .jsonl files are clipped: ${file}`);
}

/** Writes <runDir>/clipped/ afresh. Throws, writing nothing, if the clipped copy would exceed the size limit. */
export function writeClipped(runDir: string, entries: ClipEntry[], maxBytes = CLIP_MAX_BYTES): { bytes: number; files: number } {
  const out = entries.map((e) => ({ ...e, text: clipFile(readFileSync(join(runDir, e.file), 'utf8'), e.file) }));
  const index = JSON.stringify(entries.map(({ file, about }) => ({ file, about })), null, 1) + '\n';
  const bytes = out.reduce((n, e) => n + Buffer.byteLength(e.text), Buffer.byteLength(index));
  if (bytes > maxBytes) throw new Error(`clipped copy is ${bytes} bytes, over the ${maxBytes}-byte limit`);
  const dir = join(runDir, 'clipped');
  rmSync(dir, { recursive: true, force: true });
  for (const e of out) {
    mkdirSync(dirname(join(dir, e.file)), { recursive: true });
    writeFileSync(join(dir, e.file), e.text);
  }
  writeFileSync(join(dir, 'index.json'), index);
  return { bytes, files: out.length + 1 };
}
