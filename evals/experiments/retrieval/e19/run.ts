// E19: per question and repeat, one round-1 retrieval with a second wording for each planned papers, trials and
// patents search ("two"); today's arm ("one") is the same run without the variant searches' results, selected again.
// Writes <out>/<stamp>-<Q>-<arm>-r<k>/retrieval.json for the evaluation's scorer; prints landmarks, cost and seconds.
//   node --conditions=source experiments/retrieval/e19/run.ts experiments/retrieval/e19
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAnthropicClient, createValyuClient } from '@research-service/providers';
import type { ModelClient, ValyuClient, ValyuSearchResponse } from '@research-service/shared';
import { runRetrieval } from '../../../../packages/research/src/retrieval.ts';
import { selectSources } from '../../../../packages/research/src/select.ts';

const out = process.argv[2]!;
const QUESTIONS: Record<string, string> = {
  Q1: 'Does semaglutide reduce major adverse cardiovascular events in people with obesity who do not have diabetes?',
  Q2: 'What did the phase 3 trials of SGLT2 inhibitors in heart failure show for heart failure hospitalisation and cardiovascular death?',
  Q4: 'What do recent patents and papers report on sulfide solid-state electrolytes for lithium batteries, including ionic conductivity and stability against lithium metal?',
  Q5: 'What did the phase 3 trials of retatrutide show for weight loss and safety?',
  Q7: 'Do PCSK9 loss-of-function variants lower LDL cholesterol and coronary heart disease risk, and have PCSK9 inhibitors reduced cardiovascular events?',
  Q9: 'How accurate is AlphaFold 3 at predicting protein-ligand complexes compared with classical docking?',
  Q11: 'Do GLP-1 receptor agonists increase the risk of acute pancreatitis?',
  q41: 'What do the University of Pennsylvania patents on modified-nucleoside mRNA claim, and which patents has Moderna asserted against the Pfizer-BioNTech COVID-19 vaccine?',
};
const LANDMARKS: Record<string, Record<string, string[]>> = {
  Q1: { SELECT: ['NCT03574597', 'NEJMoa2307563'] },
  Q2: { 'DAPA-HF': ['NCT03036124', 'NEJMoa1911303'], 'EMPEROR-Reduced': ['NCT03057977', 'NEJMoa2022190'], DELIVER: ['NCT03619213', 'NEJMoa2206286'], 'EMPEROR-Preserved': ['NCT03057951', 'NEJMoa2107038'] },
  Q7: { 'Cohen 2006': ['NEJMoa054013', '16554528'], FOURIER: ['NCT01764633', 'NEJMoa1615664'], 'ODYSSEY OUTCOMES': ['NCT01663402', 'NEJMoa1801174'] },
  q41: { US8278036: ['8278036'], US10898574: ['10898574'], US10933127: ['10933127'] },
};
const REPEATS = 3;
const BUDGET_USD = 1.45;
const PER_REPEAT_USD = 0.55;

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

const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
const lines: string[] = [];
for (let rep = 1; rep <= REPEATS; rep++) {
  if (valyuUsd + PER_REPEAT_USD > BUDGET_USD) {
    lines.push(`stopped before repeat ${rep}: Valyu paid $${valyuUsd.toFixed(3)}`);
    break;
  }
  await Promise.all(
    Object.entries(QUESTIONS).map(async ([id, question]) => {
      let run;
      try {
        run = await runRetrieval(question, {}, { arm: 'off', valyu, model, research: { namedStudies: true, queryVariants: true } });
      } catch (e) {
        lines.push(`${id} r${rep}: stopped (${e instanceof Error ? e.message : String(e)})`);
        return;
      }
      const round1 = run.searches.filter((s) => s.round === 1);
      const variant = new Set(run.plan.searches.flatMap((p, i) => (p.variant && round1[i] ? [round1[i]!.id] : [])));
      const studyOf = Object.fromEntries(run.plan.searches.flatMap((p, i) => (p.study && round1[i] ? [[round1[i]!.id, p.study]] : [])));
      const parts: string[] = [];
      for (const arm of ['one', 'two'] as const) {
        const used = round1.filter((s) => arm === 'two' || !variant.has(s.id));
        const input = used.flatMap((s) => (run.responses[s.id] ? [{ searchId: s.id, results: run.responses[s.id]!.results }] : []));
        const sel = selectSources(input, { entities: run.plan.entities, studyOf });
        const costUsd = used.reduce((n, s) => n + (run.responses[s.id]?.costUsd ?? 0), 0);
        const slowest = Math.max(0, ...used.map((s) => run.responses[s.id]?.ms ?? 0));
        const dir = join(out, `${stamp}-${id}-${arm}-r${rep}`);
        mkdirSync(dir, { recursive: true });
        writeFileSync(
          join(dir, 'retrieval.json'),
          JSON.stringify({ sources: sel.sources.map((s) => ({ id: s.id, title: s.title, url: s.url, source: s.source, card: s.card, links: s.links, foundBy: s.foundBy })), searches: used.map((s) => ({ id: s.id, family: s.family, query: s.query })) }),
        );
        const text = JSON.stringify(sel.sources);
        const marks = Object.entries(LANDMARKS[id] ?? {}).filter(([, keys]) => keys.some((k) => text.includes(k))).map(([n]) => n);
        parts.push(`${arm}: ${used.length} searches, ${sel.sources.length} sources${LANDMARKS[id] ? `, landmarks [${marks.join(',')}]` : ''}, $${costUsd.toFixed(3)}, slowest ${(slowest / 1000).toFixed(1)} s`);
      }
      lines.push(`${id} r${rep} | ${parts.join(' | ')}`);
    }),
  );
}
process.stdout.write(lines.sort().join('\n') + `\n\nValyu paid $${valyuUsd.toFixed(4)}, model $${modelUsd.toFixed(4)}\n`);
