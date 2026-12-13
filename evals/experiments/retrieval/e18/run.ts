// E18: one round-1 retrieval per question with deep planned searches (papers 15, web 10, trials 6, patents 9);
// shallower arms come from cutting each planned search's results to its first N and selecting again on the same
// plan. Round 2 is left out (arm 'off' with named-study search on). Writes <out>/<stamp>-<Q>-<arm>-r1/retrieval.json
// for the evaluation's scorer, and prints landmarks, q41's patents, cost and seconds per arm.
//   node --conditions=source experiments/retrieval/e18/run.ts experiments/retrieval/e18
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAnthropicClient, createValyuClient } from '@research-service/providers';
import type { ModelClient, SourceFamily, ValyuClient, ValyuSearchResponse } from '@research-service/shared';
import { FAMILY_SEARCH, searchOptions } from '../../../../packages/research/src/families.ts';
import { runRetrieval } from '../../../../packages/research/src/retrieval.ts';
import { selectSources } from '../../../../packages/research/src/select.ts';

const out = process.argv[2]!;
const QUESTIONS: Record<string, string> = {
  Q1: 'Does semaglutide reduce major adverse cardiovascular events in people with obesity who do not have diabetes?',
  Q2: 'What did the phase 3 trials of SGLT2 inhibitors in heart failure show for heart failure hospitalisation and cardiovascular death?',
  Q3: 'What limits the operational stability of perovskite solar cells, and how far do encapsulation and other strategies extend their lifetime?',
  Q4: 'What do recent patents and papers report on sulfide solid-state electrolytes for lithium batteries, including ionic conductivity and stability against lithium metal?',
  Q5: 'What did the phase 3 trials of retatrutide show for weight loss and safety?',
  Q6: 'Is zorbitinib effective in glioblastoma?',
  Q7: 'Do PCSK9 loss-of-function variants lower LDL cholesterol and coronary heart disease risk, and have PCSK9 inhibitors reduced cardiovascular events?',
  Q8: 'What are the physicochemical properties of imatinib, and which molecular targets does it inhibit?',
  Q9: 'How accurate is AlphaFold 3 at predicting protein-ligand complexes compared with classical docking?',
  Q10: 'How has global measles vaccination coverage changed since 2019?',
  Q11: 'Do GLP-1 receptor agonists increase the risk of acute pancreatitis?',
  q41: 'What do the University of Pennsylvania patents on modified-nucleoside mRNA claim, and which patents has Moderna asserted against the Pfizer-BioNTech COVID-19 vaccine?',
};
const LANDMARKS: Record<string, Record<string, string[]>> = {
  Q1: { SELECT: ['NCT03574597', 'NEJMoa2307563'] },
  Q2: { 'DAPA-HF': ['NCT03036124', 'NEJMoa1911303'], 'EMPEROR-Reduced': ['NCT03057977', 'NEJMoa2022190'], DELIVER: ['NCT03619213', 'NEJMoa2206286'], 'EMPEROR-Preserved': ['NCT03057951', 'NEJMoa2107038'] },
  Q7: { 'Cohen 2006': ['NEJMoa054013', '16554528'], FOURIER: ['NCT01764633', 'NEJMoa1615664'], 'ODYSSEY OUTCOMES': ['NCT01663402', 'NEJMoa1801174'] },
  q41: { US8278036: ['8278036'], US10898574: ['10898574'], US10933127: ['10933127'] },
};
const DEEP: Partial<Record<SourceFamily, number>> = { papers: 15, web: 10, trials: 6, patents: 9 };
const TODAY: Partial<Record<SourceFamily, number>> = { papers: 5, web: 5, trials: 3, patents: 3 };
const ARMS: Record<string, Partial<Record<SourceFamily, number>>> = {
  today: TODAY,
  'papers10': { ...TODAY, papers: 10 },
  'papers15': { ...TODAY, papers: 15 },
  'web10': { ...TODAY, web: 10 },
  'trials6': { ...TODAY, trials: 6 },
  'patents6': { ...TODAY, patents: 6 },
  'patents9': { ...TODAY, patents: 9 },
  'deep': DEEP,
};
const STABILITY_RUNS = new Set(['Q1', 'Q2', 'Q3', 'Q5', 'Q7', 'Q11']);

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
const totals: Record<string, { landmarks: number; costUsd: number }> = {};
const stability: string[] = [];
const ids = process.argv.slice(3).length ? process.argv.slice(3) : Object.keys(QUESTIONS);
await Promise.all(
  ids.map(async (id) => {
    const question = QUESTIONS[id]!;
    let run;
    try {
      run = await runRetrieval(question, {}, { arm: 'off', valyu, model, research: { namedStudies: true, depth: DEEP } });
    } catch (e) {
      lines.push(`${id}: stopped (${e instanceof Error ? e.message : String(e)})`);
      return;
    }
    const round1 = run.searches.filter((s) => s.round === 1);
    const planned = new Map(run.plan.searches.map((p, i) => [round1[i]?.id, !p.study]));
    const studyOf = Object.fromEntries(run.plan.searches.flatMap((p, i) => (p.study && round1[i] ? [[round1[i]!.id, p.study]] : [])));
    // Slowest planned search at depth (searches run in parallel, so this bounds the task's search time).
    const slowest = Math.max(0, ...round1.map((s) => run.responses[s.id]?.ms ?? 0));
    const perArm: string[] = [];
    for (const [arm, depth] of Object.entries(ARMS)) {
      let costUsd = 0;
      const input = round1.flatMap((s) => {
        const r = run.responses[s.id];
        if (!r) return [];
        const n = planned.get(s.id) ? (depth[s.family] ?? r.results.length) : r.results.length;
        const kept = r.results.slice(0, n);
        costUsd += r.results.length ? (r.costUsd * kept.length) / r.results.length : 0;
        return [{ searchId: s.id, results: kept }];
      });
      const sel = selectSources(input, { entities: run.plan.entities, studyOf });
      const dir = join(out, `${stamp}-${id}-${arm}-r1`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'retrieval.json'), JSON.stringify({ sources: sel.sources.map((s) => ({ id: s.id, title: s.title, url: s.url, card: s.card, links: s.links, foundBy: s.foundBy })) }));
      const text = JSON.stringify(sel.sources);
      const marks = Object.entries(LANDMARKS[id] ?? {}).filter(([, keys]) => keys.some((k) => text.includes(k))).length;
      totals[arm] = { landmarks: (totals[arm]?.landmarks ?? 0) + marks, costUsd: (totals[arm]?.costUsd ?? 0) + costUsd };
      perArm.push(`${arm} ${sel.sources.length}s${LANDMARKS[id] ? ` ${marks}/${Object.keys(LANDMARKS[id]!).length}L` : ''} $${costUsd.toFixed(3)}`);
    }
    lines.push(`${id}: slowest search ${(slowest / 1000).toFixed(1)} s | ${perArm.join(' | ')}`);
    if (STABILITY_RUNS.has(id)) {
      for (const family of ['papers', 'trials'] as const) {
        const s = round1.find((x) => x.family === family && planned.get(x.id));
        const deep = s && run.responses[s.id];
        if (!s || !deep) continue;
        const shallow = await valyu.search(s.query, searchOptions(FAMILY_SEARCH[family], undefined), new AbortController().signal).catch(() => undefined);
        if (!shallow) continue;
        const a = shallow.results.map((x) => String(x.url));
        const b = deep.results.slice(0, a.length).map((x) => String(x.url));
        stability.push(`${id} ${family}: ${a.filter((x, i) => b[i] === x).length}/${a.length} same position, ${a.filter((x) => b.includes(x)).length}/${a.length} in deep top ${a.length}; ${(shallow.ms / 1000).toFixed(1)} s at today's depth vs ${(deep.ms / 1000).toFixed(1)} s deep`);
      }
    }
  }),
);
process.stdout.write(lines.sort().join('\n') + '\n\nlandmarks and cost over all questions:\n');
for (const [arm, t] of Object.entries(totals)) process.stdout.write(`  ${arm}: landmarks ${t.landmarks}, Valyu $${t.costUsd.toFixed(3)} (round 1)\n`);
process.stdout.write(`\nrank stability:\n  ${stability.join('\n  ')}\n\nValyu paid $${valyuUsd.toFixed(4)}, model $${modelUsd.toFixed(4)}\n`);
