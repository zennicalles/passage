import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { packedIo } from './pack.ts';
import { count } from './w7-counts.ts';

// The writer runs behind writer-w7, writer-left-out, writer-w8, writer-flag-variance and writer-w10, kept as slim copies
// (src/writer/slim.ts: no passage text). Recounting them must give the committed counts the claims read.
const runs = fileURLToPath(new URL('../../runs/', import.meta.url));
const slim = (p: string) => `${runs}writer-slim/${p}`;
const evidence = slim('evidence');
// One JSON file per run set (src/writer/pack.ts), read exactly as the folders were.
const io = packedIo(slim(''));
const c = (spec: string, only?: string[]) => count(evidence, spec, only, io);
const json = (p: string) => JSON.parse(readFileSync(`${runs}${p}`, 'utf8')) as Record<string, Record<string, unknown>>;
const like = (o: Record<string, unknown>, shape: Record<string, unknown>) => Object.fromEntries(Object.keys(shape).map((k) => [k, o[k]]));

describe('writer counts recomputed from the slim runs', () => {
  it('w7-cells: arms A, B2 and B2new', () => {
    expect({ A: c(slim('fresh-base')), B2: c(slim('w7b2')), B2new: c(slim('w7b2/new')) }).toEqual(json('w7-cells/code.json'));
  });

  it('w8: two runs a side on six questions', () => {
    const only = ['Q1', 'Q2', 'Q5', 'Q7', 'Q9', 'Q11'];
    expect({
      B2r1: c(slim('w7b2'), only), Tr1: c(slim('w8'), only),
      B2r2: c(`${slim('w8r2')}::b2r2`, only), Tr2: c(`${slim('w8r2')}::tr2`, only),
    }).toEqual(json('w8/code.json'));
  });

  it('w10: the first run on five questions, and Q5 four times an arm', () => {
    const w10 = json('w10/code.json') as unknown as { firstRun: Record<string, Record<string, unknown>>; q5: Record<string, Record<string, unknown>[]> };
    for (const arm of ['old', 'new']) {
      expect(like(c(`${slim('w10')}::-w10-${arm}`, ['Q1', 'Q2', 'Q5', 'Q7', 'Q11']), w10.firstRun[arm]!)).toEqual(w10.firstRun[arm]);
      const q5 = [c(`${slim('w10')}::-w10-${arm}`, ['Q5']), ...[2, 3, 4].map((r) => c(`${slim('w10q5')}::-w10-${arm}-r${r}`, ['Q5']))];
      expect(q5.map((c, i) => like(c, w10.q5[arm]![i]!))).toEqual(w10.q5[arm]);
    }
  });

  it('the slim runs hold no passage text: only ids, urls, cited ids, the Key studies section and flag kinds', () => {
    const allowed = new Set(['sources', 'id', 'url', 'passages', 'sentences', 'passageIds', 'report', 'markdown', 'numbersNotFound', 'name', 'foundIn', 'namedStudies', 'status', 'sourceIds']);
    const keys = (v: unknown, out: Set<string>): Set<string> => {
      if (Array.isArray(v)) v.forEach((x) => keys(x, out));
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); keys(x, out); }
      return out;
    };
    const packs = readdirSync(slim('')).filter((f) => f.endsWith('.json'));
    expect(packs).toHaveLength(7);
    for (const p of packs) {
      for (const [inner, file] of Object.entries(JSON.parse(readFileSync(join(slim(''), p), 'utf8')) as Record<string, unknown>)) {
        const extra = [...keys(file, new Set())].filter((k) => !allowed.has(k));
        expect(extra, `${p}: ${inner}`).toEqual([]);
      }
    }
  });
});
