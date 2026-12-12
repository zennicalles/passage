// Runs the whole pipeline for real (Valyu + Claude Haiku 5.5) on named tuning questions and keeps everything for reading:
// the rendered report, every model call (prompt, answer, tokens incl. thinking, cost), every Valyu call, the ledger.
//
//   node --conditions=source scripts/real-run.ts <out folder> Q1 Q2 Q7 [--arm on|off|control] [--dry]
//     [--harness fixed|loop-one|loop-family|loop-runner] [--families code] [--named] [--no-title-search] [--writer sonnet]
//     [--retrieval-only] [--label <text>]
//
// Identical Valyu requests (same query and options) are answered from <out folder>/valyu-cache-<date>.json when an
// earlier run that day made them, so arms compared on one day see the same evidence for the same search and only
// new searches are paid. A cached answer still counts its original cost against the task's cap.
//
// Keys: VALYU_API_KEY and ANTHROPIC_API_KEY from the environment, or else from the .env beside app/. Neither is ever
// printed, written or logged.
// --dry prints the worst case and calls nothing.
import { commitGuard } from '../../../scripts/commit-guard.mjs';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ANTHROPIC_MODEL, createAnthropicClient, createValyuClient, haikuWorstCaseUsd } from '@research-service/providers';
import type { ModelClient, ModelRequest, ModelResponse, ValyuClient, ValyuSearchOptions, ValyuSearchResponse } from '@research-service/shared';
import { GAP_SYSTEM, PLANNER_SYSTEM, PLANNER_SYSTEM_STUDIES, PROMPT_HASHES, TITLE_SYSTEM } from '../src/prompts.ts';
import { GAP_MAX_INPUT_CHARS, GAP_MAX_OUTPUT_TOKENS, PIPELINE_LIMITS } from '../src/pipeline.ts';
import { createConverseClient, LOOP_LIMITS, LOOP_PROMPT_HASH, type ConverseClient, type Harness } from '../src/harness.ts';
import { runPipelineInMemory, runRetrieval, type RetrievalConfig } from '../src/retrieval.ts';

// Every result names the commit it ran at; uncommitted code in what the run reads stops it.
const { label: commit } = commitGuard({ paths: ['packages/research/src', 'packages/research/scripts', 'packages/research/fixtures', 'packages/shared/src', 'packages/providers/src', 'package.json', 'pnpm-lock.yaml', 'packages/research/package.json'] });

export const TUNING_QUESTIONS: Record<string, string> = {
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
};
/** The landmark studies from the retrieval research (D10): found when the id is in a source's URL, keys or links. */
const LANDMARKS: Record<string, Record<string, string[]>> = {
  Q1: { SELECT: ['NCT03574597', 'NEJMoa2307563'] },
  Q2: {
    'DAPA-HF': ['NCT03036124', 'NEJMoa1911303'],
    'EMPEROR-Reduced': ['NCT03057977', 'NEJMoa2022190'],
    DELIVER: ['NCT03619213', 'NEJMoa2206286'],
    'EMPEROR-Preserved': ['NCT03057951', 'NEJMoa2107038'],
  },
  Q7: { 'Cohen 2006': ['NEJMoa054013', '16554528'], FOURIER: ['NCT01764633', 'NEJMoa1615664'], 'ODYSSEY OUTCOMES': ['NCT01663402', 'NEJMoa1801174'] },
};

const MODEL = ANTHROPIC_MODEL;
const CAP_USD = 0.4;
const WRITER_RESERVE_USD = 0.12;

const args = process.argv.slice(2);
const out = args[0];
const dry = args.includes('--dry');
const armAt = args.indexOf('--arm');
const arm = (armAt >= 0 ? args[armAt + 1] : 'on') as 'on' | 'off' | 'control';
const flag = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const harness = (flag('--harness') ?? 'fixed') as Harness;
const familiesArm = flag('--families') === 'code' ? 'code' : 'model';
const named = args.includes('--named');
// The title call and title searches come with --named unless switched off (as in the product).
const titleSearch = named && !args.includes('--no-title-search');
const writerArm = flag('--writer') === 'sonnet' ? 'sonnet' : 'haiku';
const retrievalOnly = args.includes('--retrieval-only');
const label = flag('--label') ?? [harness, familiesArm === 'code' ? 'fam-code' : '', named ? 'named' : '', writerArm === 'sonnet' ? 'sonnet' : '', retrievalOnly ? 'retrieval' : arm].filter(Boolean).join('-');
const ids = args.slice(1).filter((a) => /^Q\d+$/.test(a));
if (!['fixed', 'loop-one', 'loop-family', 'loop-runner'].includes(harness)) throw new Error(`unknown harness ${harness}`);
if (!out || !ids.length || ids.some((id) => !TUNING_QUESTIONS[id])) {
  throw new Error(`usage: real-run.ts <out folder> ${Object.keys(TUNING_QUESTIONS).join(' ')} [--arm on|off|control] [--dry]`);
}

/** Claude Sonnet 5.5 costs 20 times Haiku 5.5 per token in and out ($2 / $10 against $0.10 / $0.50 per MTok). */
const SONNET_TIMES_HAIKU = 20;

/** Worst case of one run from the limits alone (every model call at its full size; the cap of $0.40 bounds it too). */
function worstCaseRun(): number {
  const call = (chars: number, out: number) => haikuWorstCaseUsd({ system: '', prompt: 'x'.repeat(chars), maxOutputTokens: out });
  const writing = retrievalOnly ? 0 : 2 * call(PIPELINE_LIMITS.writerMaxInputChars + 6000, PIPELINE_LIMITS.writerMaxOutputTokens) * (writerArm === 'sonnet' ? SONNET_TIMES_HAIKU : 1);
  // A loop turn sees at most every search's snippets and every read_more: about 12 x 8 x 400 + 10 x 3000 characters.
  const gathering =
    harness === 'fixed'
      ? call(PIPELINE_LIMITS.plannerMaxInputChars + 4000, PIPELINE_LIMITS.plannerMaxOutputTokens) + (arm === 'on' && !retrievalOnly ? call(GAP_MAX_INPUT_CHARS + 4000, GAP_MAX_OUTPUT_TOKENS) : 0)
      : LOOP_LIMITS.maxTurns * call(LOOP_LIMITS.maxSearches * 8 * 400 + LOOP_LIMITS.maxTurns * LOOP_LIMITS.readMoreChars + 8000, LOOP_LIMITS.maxOutputTokens);
  return Math.min(writerArm === 'sonnet' ? 1 : CAP_USD, gathering + writing);
}
const perRun = worstCaseRun();
process.stdout.write(`${label}: model worst case $${perRun.toFixed(3)} per run, $${(perRun * ids.length).toFixed(3)} for ${ids.length}; task cap $${writerArm === 'sonnet' ? 1 : CAP_USD} each\n`);
if (dry) process.exit(0);

/** A key from the environment, or else from the .env beside app/. Never printed. */
function envKey(name: string): string {
  if (process.env[name]) return process.env[name];
  const env = readFileSync(new URL('../../../../.env', import.meta.url), 'utf8');
  const line = env.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is not set`);
  return line.slice(name.length + 1).trim();
}

interface ModelCall {
  step: number;
  system: string;
  maxOutputTokens: number;
  prompt: string;
  text?: string;
  usage?: ModelResponse['usage'];
  costUsd?: number;
  worstCaseUsd: number;
  ms?: number;
  modelVersion?: string;
  error?: string;
}
interface ValyuCall {
  query: string;
  options: ValyuSearchOptions;
  txId?: string | null;
  results?: number;
  costUsd?: number;
  ms?: number;
  warnings?: unknown;
  error?: string;
  /** The whole response as the client returned it, so a run's evidence can be replayed without paying again. */
  response?: unknown;
}

/** The names of the prompts, so the log says which step a call was. */
const systemName = (system: string) =>
  system === PLANNER_SYSTEM ? 'planner' : system === PLANNER_SYSTEM_STUDIES ? 'planner-studies' : system === GAP_SYSTEM ? 'gap' : system === TITLE_SYSTEM ? 'titles' : 'writer';

/** The model client prices every call as Haiku; for Sonnet the reservation and the recorded cost are scaled up. */
function asSonnet(client: ModelClient): ModelClient {
  return {
    worstCaseUsd: (r) => client.worstCaseUsd(r) * SONNET_TIMES_HAIKU,
    async generate(request, signal) {
      const r = await client.generate(request, signal);
      return { ...r, costUsd: r.usage.inputTokens * 2e-6 + (r.usage.outputTokens + r.usage.thoughtsTokens) * 10e-6 };
    },
  };
}

/** The loop's model calls, logged like the others (message count and size, not the whole history). */
function loggedConverse(c: ConverseClient, calls: ModelCall[]): ConverseClient {
  return {
    ...c,
    async converse(request, signal) {
      const call: ModelCall = { step: calls.length, system: 'loop', maxOutputTokens: request.maxOutputTokens, prompt: `${request.messages.length} messages, ${JSON.stringify(request.messages).length} chars`, worstCaseUsd: c.worstCaseUsd(request) };
      calls.push(call);
      try {
        const r = await c.converse(request, signal);
        const text = r.content.map((b) => (b.type === 'text' ? b.text : b.type === 'tool_use' ? `${b.name}(${JSON.stringify(b.input)})` : `[${b.type}]`)).join('\n');
        Object.assign(call, { text, usage: r.usage, costUsd: r.costUsd, modelVersion: r.model });
        return r;
      } catch (e) {
        call.error = e instanceof Error ? `${e.name}: ${e.message}` : 'unknown error';
        throw e;
      }
    },
  };
}

/** Same-day cache of Valyu answers by exact request; requests in flight are shared too. */
function cachedValyu(valyu: ValyuClient, file: string): ValyuClient & { paid: () => number } {
  const saved: Record<string, ValyuSearchResponse> = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, ValyuSearchResponse>) : {};
  const inFlight = new Map<string, Promise<ValyuSearchResponse>>();
  let paid = 0;
  return {
    worstCaseUsd: valyu.worstCaseUsd,
    paid: () => paid,
    async search(query, options, signal) {
      const k = JSON.stringify([query, options]);
      if (saved[k]) return structuredClone(saved[k]);
      let p = inFlight.get(k);
      if (!p) {
        p = valyu.search(query, options, signal).then((r) => {
          paid += r.costUsd;
          saved[k] = r;
          writeFileSync(file, JSON.stringify(saved));
          return r;
        });
        inFlight.set(k, p);
        p.catch(() => inFlight.delete(k));
      }
      return structuredClone(await p);
    },
  };
}

function logged(model: ModelClient, calls: ModelCall[]): ModelClient {
  return {
    worstCaseUsd: model.worstCaseUsd,
    async generate(request: ModelRequest, signal) {
      const call: ModelCall = { step: calls.length, system: systemName(request.system), maxOutputTokens: request.maxOutputTokens, prompt: request.prompt, worstCaseUsd: model.worstCaseUsd(request) };
      calls.push(call);
      try {
        const r = await model.generate(request, signal);
        Object.assign(call, { text: r.text, usage: r.usage, costUsd: r.costUsd, ms: r.ms, modelVersion: r.modelVersion });
        return r;
      } catch (e) {
        call.error = e instanceof Error ? `${e.name}: ${e.message}` : 'unknown error';
        throw e;
      }
    },
  };
}

function loggedValyu(valyu: ValyuClient, calls: ValyuCall[]): ValyuClient {
  return {
    worstCaseUsd: valyu.worstCaseUsd,
    async search(query, options, signal) {
      const call: ValyuCall = { query, options };
      calls.push(call);
      try {
        const r = await valyu.search(query, options, signal);
        Object.assign(call, { txId: r.txId, results: r.results.length, costUsd: r.costUsd, ms: r.ms, warnings: r.warnings, response: r });
        return r;
      } catch (e) {
        call.error = e instanceof Error ? `${e.name}: ${e.message}` : 'unknown error';
        throw e;
      }
    },
  };
}

const model = createAnthropicClient({ apiKey: envKey('ANTHROPIC_API_KEY') });
const sonnet = writerArm === 'sonnet' ? asSonnet(createAnthropicClient({ apiKey: envKey('ANTHROPIC_API_KEY'), model: 'claude-sonnet-5-5' })) : undefined;
const converse = harness === 'fixed' ? undefined : createConverseClient({ apiKey: envKey('ANTHROPIC_API_KEY') });
mkdirSync(out, { recursive: true });
const valyu = cachedValyu(createValyuClient({ apiKey: envKey('VALYU_API_KEY') }), join(out, `valyu-cache-${new Date().toISOString().slice(0, 10)}.json`));

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const summary: string[] = [];
await Promise.all(
  ids.map(async (id) => {
    const dir = join(out, `${stamp}-${id}-${label}`);
    mkdirSync(dir, { recursive: true });
    const modelCalls: ModelCall[] = [];
    const valyuCalls: ValyuCall[] = [];
    const started = Date.now();
    let line: string;
    try {
      const config: RetrievalConfig = {
        arm: retrievalOnly ? 'off' : arm,
        valyu: loggedValyu(valyu, valyuCalls),
        model: logged(model, modelCalls),
        // The Sonnet-writer arm only: a Sonnet writer cannot fit the product's $0.40 cap, so its arm runs with a $1 cap and a $0.60 reserve.
        capUsd: writerArm === 'sonnet' ? 1 : CAP_USD,
        writerReserveUsd: retrievalOnly ? 0 : writerArm === 'sonnet' ? 0.6 : WRITER_RESERVE_USD,
        harness,
        research: { families: familiesArm, namedStudies: named, titleSearch },
        ...(converse ? { converse: loggedConverse(converse, modelCalls) } : {}),
        ...(sonnet ? { writer: logged(sonnet, modelCalls) } : {}),
      };
      if (retrievalOnly) {
        const r = await runRetrieval(TUNING_QUESTIONS[id]!, {}, config);
        const sources = r.selection.sources.map((s) => ({ id: s.id, title: s.title, url: s.url, source: s.source, card: s.card, links: s.links, foundBy: s.foundBy }));
        writeFileSync(join(dir, 'retrieval.json'), JSON.stringify({ plan: r.plan, searches: r.searches, sources, skipped: r.skipped, costUsd: r.costUsd, loop: r.loop }, null, 2));
        const text = JSON.stringify(sources);
        const found = Object.entries(LANDMARKS[id] ?? {}).map(([name, keys]) => `${name}:${keys.some((k) => text.includes(k)) ? 'yes' : 'no'}`);
        const perFamily = Object.entries(Object.groupBy(r.searches, (s) => s.family)).map(([f, v]) => `${f} ${v?.length ?? 0}`).join(', ');
        throw Object.assign(new Error('done'), { line: `${id} retrieval: ${sources.length} sources, searches ${perFamily}, landmarks held ${found.join(' ') || '-'}${r.plan.studies ? `, named ${r.plan.studies.map((s) => s.name).join('; ')}` : ''}` });
      }
      const run = await runPipelineInMemory(TUNING_QUESTIONS[id]!, {}, config);
      writeFileSync(join(dir, 'report.md'), `# ${TUNING_QUESTIONS[id]}\n\n${run.result.report.markdown}`);
      writeFileSync(join(dir, 'result.json'), JSON.stringify(run.result, null, 2));
      if (run.loop) writeFileSync(join(dir, 'loop.json'), JSON.stringify(run.loop, null, 2));
      const text = JSON.stringify(run.result.sources);
      const found = Object.entries(LANDMARKS[id] ?? {}).map(([name, keys]) => `${name}:${keys.some((k) => text.includes(k)) ? 'yes' : 'no'}`);
      const cited = new Set([...run.result.report.markdown.matchAll(/\]\((https?:[^)]+)\)/g)].map((m) => m[1]));
      line = `${id} ${run.result.outcome}: ${run.result.sources.length} sources, citations ${run.result.report.citationCheck.cited}/${run.result.report.citationCheck.resolved}, numbers not found ${run.result.report.numbersNotFound.length}, landmarks held ${found.join(' ')}, ${cited.size} cited URLs`;
    } catch (e) {
      const done = (e as { line?: string }).line;
      line = done ?? `${id} FAILED: ${e instanceof Error ? `${e.name}: ${e.message}` : 'unknown'}`;
    }
    const modelUsd = modelCalls.reduce((n, c) => n + (c.costUsd ?? 0), 0);
    const valyuUsd = valyuCalls.reduce((n, c) => n + (c.costUsd ?? 0), 0);
    const thinking = modelCalls.map((c) => `${c.system} ${c.usage?.thoughtsTokens ?? '?'}`).join(', ');
    line += ` | model $${modelUsd.toFixed(4)} (${modelCalls.length} calls; thinking tokens ${thinking}) | Valyu $${valyuUsd.toFixed(4)} (${valyuCalls.length} searches) | ${Math.round((Date.now() - started) / 1000)} s`;
    writeFileSync(join(dir, 'model-calls.json'), JSON.stringify(modelCalls, null, 2));
    writeFileSync(join(dir, 'valyu-calls.json'), JSON.stringify(valyuCalls, null, 2));
    writeFileSync(join(dir, 'run.json'), JSON.stringify({ id, question: TUNING_QUESTIONS[id], arm, label, harness, families: familiesArm, commit, namedStudies: named, titleSearch, writer: writerArm, model: MODEL, promptHashes: PROMPT_HASHES, loopPromptHash: LOOP_PROMPT_HASH, capUsd: CAP_USD, summary: line }, null, 2));
    summary.push(`${line}\n  ${dir}`);
  }),
);
process.stdout.write(`At commit ${commit}\n` + summary.sort().join('\n') + `\nValyu paid this invocation (cache misses): $${valyu.paid().toFixed(4)}\n`);
