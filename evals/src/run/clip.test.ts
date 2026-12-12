import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { clipValue, writeClipped } from './clip.ts';

const dir = mkdtempSync(join(tmpdir(), 'evals-clip-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
mkdirSync(join(dir, 'questions'));
writeFileSync(join(dir, 'run.json'), JSON.stringify({ runId: 'r', note: 'short' }));
writeFileSync(join(dir, 'questions', 'q01.r0.json'), JSON.stringify({ passages: [{ id: 'P1', text: 'x'.repeat(1000) }] }));
writeFileSync(join(dir, 'verdicts.jsonl'), `${JSON.stringify({ id: 'a', reason: 'y'.repeat(400) })}\n`);

describe('clipped run folder', () => {
  it('cuts long strings anywhere, leaving short ones and other values alone', () => {
    expect(clipValue({ a: 'z'.repeat(301), b: ['ok', 3, null] }, 300)).toEqual({ a: `${'z'.repeat(300)}…`, b: ['ok', 3, null] });
  });
  it('writes the chosen files clipped, with an index, and nothing else', () => {
    const entries = [
      { file: 'run.json', about: 'what ran' },
      { file: 'questions/q01.r0.json', about: 'one question' },
      { file: 'verdicts.jsonl', about: 'judge verdicts' },
    ];
    writeClipped(dir, entries);
    const q = JSON.parse(readFileSync(join(dir, 'clipped', 'questions', 'q01.r0.json'), 'utf8'));
    expect(q.passages[0].text).toHaveLength(301);
    expect(JSON.parse(readFileSync(join(dir, 'clipped', 'verdicts.jsonl'), 'utf8')).reason).toHaveLength(301);
    expect(JSON.parse(readFileSync(join(dir, 'clipped', 'index.json'), 'utf8'))).toEqual(entries);
  });
  it('refuses, writing nothing, when the copy would be over the limit', () => {
    rmSync(join(dir, 'clipped'), { recursive: true, force: true });
    expect(() => writeClipped(dir, [{ file: 'run.json', about: '' }], 10)).toThrow(/over the 10-byte limit/);
    expect(existsSync(join(dir, 'clipped'))).toBe(false);
  });
});
