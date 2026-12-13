// E16: per question and repeat, the pinned product runs retrieval; then the patent arm replays that run's plan,
// title call and round-1 searches (not its select) and adds the patent call and patent searches; round 2 is live.
//   node --conditions=source experiments/retrieval/e16/run.ts experiments/retrieval/e16
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAnthropicClient, createValyuClient } from '@research-service/providers';
import type { ModelClient, ValyuClient, ValyuSearchResponse } from '@research-service/shared';
import { runRetrieval } from '../../../../packages/research/src/retrieval.ts';

const out = process.argv[2]!;
const QUESTIONS: Record<string, string> = {
  Q4: 'What do recent patents and papers report on sulfide solid-state electrolytes for lithium batteries, including ionic conductivity and stability against lithium metal?',
  q41: 'What do the University of Pennsylvania patents on modified-nucleoside mRNA claim, and which patents has Moderna asserted against the Pfizer-BioNTech COVID-19 vaccine?',
};
const Q41_PATENTS = ['8278036', '10898574', '10933127'];

function envKey(name: string): string {
  if (process.env[name]) return process.env[name];
  const env = readFileSync(new URL('../../../../../.env', import.meta.url), 'utf8');
  const line = env.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is not set`);
  return line.slice(name.length + 1).trim();
}

mkdirSync(out, { recursive: true });
const cacheFile = join(out, `valyu-cache-${new Date().toISOString().slice(0, 10)}.json`);
const saved: Record<string, ValyuSearchResponse> = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : {};
let valyuUsd = 0;
let modelUsd = 0;
const realValyu = createValyuClient({ apiKey: envKey('VALYU_API_KEY') });
const valyu: ValyuClient = {
  worstCaseUsd: realValyu.worstCaseUsd,
  async search(query, options, signal) {
    const k = JSON.stringify([query, options]);
    if (saved[k]) return structuredClone(saved[k]!);
    const r = await realValyu.search(query, options, signal);
    valyuUsd += r.costUsd;
    saved[k] = r;
    writeFileSync(cacheFile, JSON.stringify(saved));
    return structuredClone(r);
  },
};
const realModel = createAnthropicClient({ apiKey: envKey('ANTHROPIC_API_KEY') });
const model: ModelClient = {
  worstCaseUsd: realModel.worstCaseUsd,
  async generate(request, signal) {
    const r = await realModel.generate(request, signal);
    modelUsd += r.costUsd;
    return r;
  },
};

type Run = Awaited<ReturnType<typeof runRetrieval>>;
const held = (run: Run) =>
  Q41_PATENTS.filter((n) => run.selection.sources.some((s) => s.card.kind === 'patent' && s.card.patentNumber.replace(/\D/g, '').includes(n)));
const save = (dir: string, run: Run) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'retrieval.json'), JSON.stringify({ sources: run.selection.sources, searches: run.searches, plan: run.plan }));
};
const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
for (const rep of [1, 2]) {
  for (const [id, question] of Object.entries(QUESTIONS)) {
    const base = await runRetrieval(question, {}, { arm: 'on', valyu, model });
    // Same plan, titles and round-1 searches; select and round 2 run again with the patent results in.
    const replay = { steps: new Map([...base.ledger.steps].filter(([k, s]) => /^(plan-1|titles-1|search-1)-\d{2}$/.test(k) && s.status === 'done')) };
    const pat = await runRetrieval(question, {}, { arm: 'on', valyu, model, research: { patentTitles: true }, replayAllFrom: replay as unknown as typeof base.ledger });
    save(join(out, `${stamp}-${id}-base-r${rep}`), base);
    save(join(out, `${stamp}-${id}-patents-r${rep}`), pat);
    const patentSearches = pat.plan.searches.filter((s) => s.family === 'patents' && s.study).map((s) => s.query);
    const planned = base.plan.searches.some((s) => s.family === 'patents');
    process.stdout.write(
      `${id} r${rep}: plan searches patents ${planned}; patent titles ${patentSearches.length} [${patentSearches.join(' | ')}]; sources ${base.selection.sources.length} -> ${pat.selection.sources.length}` +
        (id === 'q41' ? `; q41 patents held ${held(base).join(',') || '-'} -> ${held(pat).join(',') || '-'}` : '') +
        '\n',
    );
  }
}
process.stdout.write(`Valyu paid $${valyuUsd.toFixed(4)}, model $${modelUsd.toFixed(4)}\n`);
