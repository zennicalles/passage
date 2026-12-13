/* eslint-disable no-console -- a command-line script: it prints counts only */
// The randomised-evidence rule test (the research package's writer INDEX.md, "W11"), recounted by code from slim
// copies of its 20 reports: arm A is the shipped prompt and arm B adds the rule; six tuning questions one run each,
// and four replays each of the published dexamethasone task's saved evidence. The slim copies hold no passage text:
//   sources     id, tier, and per passage: the observational design word it names (as design-check.ts matches it, or
//               null), whether it says randomised, and whether it says meta-analysis
//   sentences   section, cited passage ids, and length in characters
//   calls       per model call, its output tokens and output limit
//   flags       per number flag, whether it carries a name and whether it carries foundIn
//   node --conditions=source src/writer/w11.ts slim --from <runs/w11 dir> --to runs/w11/slim.json
//   node --conditions=source src/writer/w11.ts count [--file runs/w11/slim.json]   writes runs/w11/code.json
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Source, WrittenSentence } from '@research-service/shared';
import { designCount, OBSERVATIONAL } from '../../../packages/research/experiments/writer/design-check.ts';
import { tierOf } from '../../../packages/research/src/write.ts';

/** The 20 slim copies in one file: { "<report folder>": <slim copy> }. */
export const W11_SLIM = fileURLToPath(new URL('../../runs/w11/slim.json', import.meta.url));
export const W11_CODE = fileURLToPath(new URL('../../runs/w11/code.json', import.meta.url));
export const TUNING = ['Q1', 'Q2', 'Q4', 'Q5', 'Q7', 'Q9'] as const;
export const ARMS = ['A', 'B'] as const;
const RANDOMISED = /randomi[sz]|\bRCTs?\b/i;
const META = /meta-?analys/i;

export type SlimPassage = { id: string; obs: string | null; randomised: boolean; meta: boolean };
export type Slim = {
  sources: { id: string; tier: string; passages: SlimPassage[] }[];
  sentences: { section: number; passageIds: string[]; chars: number }[];
  calls: { outputTokens: number | null; maxOutputTokens: number | null }[];
  flags: { name: boolean; foundIn: boolean }[];
};

type Full = { sources: Source[]; sentences: WrittenSentence[]; report: { numbersNotFound?: { name?: unknown; foundIn?: unknown }[] } };
type Call = { usage?: { outputTokens?: number; output_tokens?: number }; maxOutputTokens?: number };

export function slimW11(r: Full, calls: Call[]): Slim {
  return {
    sources: r.sources.map((s) => ({
      id: s.id,
      tier: tierOf(s),
      passages: s.passages.map((p) => ({ id: p.id, obs: OBSERVATIONAL.exec(p.text)?.[0] ?? null, randomised: RANDOMISED.test(p.text), meta: META.test(p.text) })),
    })),
    sentences: r.sentences.map((s) => ({ section: s.section, passageIds: s.passageIds, chars: s.text.length })),
    calls: calls.map((c) => ({ outputTokens: c.usage?.outputTokens ?? c.usage?.output_tokens ?? null, maxOutputTokens: c.maxOutputTokens ?? null })),
    flags: (r.report.numbersNotFound ?? []).map((f) => ({ name: Boolean(f.name), foundIn: Boolean(f.foundIn) })),
  };
}

/** Rebuilds just enough of each source for design-check.ts: a passage's text is only the words that decide its design. */
function asSources(s: Slim): Source[] {
  return s.sources.map((x) => ({ id: x.id, tier: x.tier, passages: x.passages.map((p) => ({ id: p.id, text: [p.obs ?? '', p.randomised ? 'randomised' : ''].join(' ') })) }) as unknown as Source);
}

/** Sources that are a meta-analysis pooling observational studies: one passage says meta-analysis and names a design. */
export const pooledMetaSources = (s: Slim) => s.sources.filter((x) => x.passages.some((p) => p.meta && p.obs)).map((x) => x.id);

export function rowOf(s: Slim) {
  const c = designCount(asSources(s), s.sentences.map((x) => ({ ...x, text: '' })) as unknown as WrittenSentence[]);
  const answer = s.sentences.filter((x) => x.section === 0);
  const meta = new Set(s.sources.filter((x) => pooledMetaSources(s).includes(x.id)).flatMap((x) => x.passages.map((p) => p.id)));
  const first = s.calls[0];
  return {
    count: c.besideRandomised,
    observational: c.observational,
    randomised: c.randomised,
    reAsked: s.calls.length > 1,
    firstCutOff: first?.outputTokens != null && first.maxOutputTokens != null && first.outputTokens >= first.maxOutputTokens - 5,
    neither: s.flags.filter((f) => !f.name && !f.foundIn).length,
    answerChars: answer.reduce((n, x) => n + x.chars, 0),
    pooledMetaInAnswer: answer.some((x) => x.passageIds.some((id) => meta.has(id))),
  };
}

const folderOf = (arm: string, q: string) => `${q}-A-r1-w11-${arm}`;
const replayOf = (arm: string, r: number) => `dexa-w11-dexa-${arm}-r${r}`;

export function countW11(file = W11_SLIM) {
  const all = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Slim>;
  const load = (d: string) => { if (!all[d]) throw new Error(`no slim copy for ${d}`); return all[d]; };
  return Object.fromEntries(ARMS.map((arm) => {
    const tuning = TUNING.map((q) => ({ q, ...rowOf(load(folderOf(arm, q))) }));
    const replays = [1, 2, 3, 4].map((r) => rowOf(load(replayOf(arm, r))));
    const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((n, x) => n + f(x), 0);
    return [arm, {
      replayCount: sum(replays, (x) => x.count),
      replaysWithPooledMetaInAnswer: replays.filter((x) => x.pooledMetaInAnswer).length,
      tuningCount: sum(tuning, (x) => x.count),
      q4AnswerChars: tuning.find((x) => x.q === 'Q4')!.answerChars,
      q9AnswerChars: tuning.find((x) => x.q === 'Q9')!.answerChars,
      reAsked: tuning.filter((x) => x.reAsked).length,
      firstCutOff: tuning.filter((x) => x.firstCutOff).length,
      neither: sum(tuning, (x) => x.neither),
    }];
  })) as Record<(typeof ARMS)[number], { replayCount: number; replaysWithPooledMetaInAnswer: number; tuningCount: number; q4AnswerChars: number; q9AnswerChars: number; reAsked: number; firstCutOff: number; neither: number }>;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  if (process.argv[2] === 'slim') {
    const from = flag('--from')!, to = flag('--to')!;
    const folders = readdirSync(from).filter((d) => existsSync(join(from, d, 'result.json'))).sort();
    const out: Record<string, Slim> = {};
    for (const d of folders) {
      const r = JSON.parse(readFileSync(join(from, d, 'result.json'), 'utf8')) as Full;
      const calls = JSON.parse(readFileSync(join(from, d, 'model-calls.json'), 'utf8')) as Call[];
      out[d] = slimW11(r, calls);
    }
    writeFileSync(to, JSON.stringify(out) + '\n');
    console.log(`${folders.length} slim copies written to ${to}`);
  } else {
    const code = countW11(flag('--file') ?? W11_SLIM);
    mkdirSync(join(W11_CODE, '..'), { recursive: true });
    writeFileSync(W11_CODE, JSON.stringify(code, null, 1) + '\n');
    for (const [arm, c] of Object.entries(code)) console.log(arm, JSON.stringify(c));
  }
}
