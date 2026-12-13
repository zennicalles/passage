// Writer-only replay: runs the current writer (prompt, checks, render) on the evidence a saved run selected, with
// no Valyu call. One model call per report, two with a re-ask. Keeps the report, the laid-out sentences and table,
// and every model call (prompt, answer, tokens incl. thinking, cost, time) for reading and for the evals.
//
//   node --conditions=source experiments/writer/replay-writer.ts <runs dir> <out dir> <label> Q2-A-r1 Q7-A-r1 ...
//     [--dry] [--effort low|medium|high] [--max-tokens 24000] [--number-reask] [--old-trim] [--allow-dirty] [--named-from <dir>] [--design-rule] [--sources-from <runs dir>]
//     [--model claude-sonnet-5-5]
//
// Key: ANTHROPIC_API_KEY from the environment, or else from the .env beside app/. Never printed, written or logged.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAnthropicClient } from '@research-service/providers';
import { createInMemoryRunStep } from '@research-service/providers/testing';
import type { ModelClient, ModelRequest, ModelResponse, NamedStudy, PipelineContext, SearchRecord, Source } from '@research-service/shared';
import { commitGuard } from '../../../../scripts/commit-guard.mjs';
import { PROMPT_HASHES } from '../../src/prompts.ts';
import { WRITER_CALL, writeReport } from '../../src/write.ts';
import { DESIGN_RULE_HASH, DESIGN_RULE_SYSTEM, numberProblems, oldTrim } from './arms.ts';

const argv = process.argv.slice(2);
const OPTIONS = ['--effort', '--max-tokens', '--sources-from', '--model', '--named-from'];
const flag = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const effort = flag('--effort') as 'low' | 'medium' | 'high' | undefined;
const maxTokens = flag('--max-tokens');
// --sources-from <dir>: take each run's sources from <dir>/<same run folder>/result.json (e.g. the retrieval side's E17
// passages added to E10's evidence); the question and searches still come from the saved run.
const sourcesFrom = flag('--sources-from');
// --named-from <dir>: take each run's named studies from <dir>/<run folder>.json (an array), e.g. the same evidence
// re-matched under another rule (W10); everything else comes from the saved run.
const namedFrom = flag('--named-from');
// --model <id>: another writer model (E11). The client prices every call at Haiku's rates, so the cost here is taken
// from the call's tokens at that model's list price instead.
const modelId = flag('--model');
const PRICE_PER_MTOK: Record<string, { input: number; output: number }> = { 'claude-sonnet-5-5': { input: 2, output: 10 } };
if (modelId && !PRICE_PER_MTOK[modelId]) throw new Error(`no price for ${modelId}`);
const args = argv.filter((a, i) => a !== '--dry' && a !== '--number-reask' && a !== '--old-trim' && a !== '--allow-dirty' && a !== '--design-rule' && !OPTIONS.includes(a) && !OPTIONS.includes(argv[i - 1] ?? ''));
const dry = argv.includes('--dry');
if (effort) WRITER_CALL.thinkingLevel = effort;
if (maxTokens) WRITER_CALL.maxOutputTokens = Number(maxTokens);
// --number-reask reproduces W4b (numbers not found also ask for the re-ask; not kept).
if (argv.includes('--number-reask')) WRITER_CALL.extraProblems = numberProblems;
// --old-trim reproduces the input trim before W8 (found named studies get no priority).
if (argv.includes('--old-trim')) WRITER_CALL.namedForTrim = oldTrim;
// --design-rule runs the writer with the rule on weighing designs added (experiment arm).
if (argv.includes('--design-rule')) WRITER_CALL.system = DESIGN_RULE_SYSTEM;
const [runsDir, outDir, label, ...ids] = args;
if (!runsDir || !outDir || !label || !ids.length) throw new Error('usage: replay-writer.ts <runs dir> <out dir> <label> Q2-A-r1 ...');

// The commit the replay ran at; refuses uncommitted code unless --allow-dirty (then labelled "<commit>-dirty").
const { label: commit } = commitGuard({ ignore: ['packages/research/experiments/writer/runs'] });

const WRITER_RESERVE_USD = 0.1;

function envKey(name: string): string {
  if (process.env[name]) return process.env[name];
  const env = readFileSync(new URL('../../../../../.env', import.meta.url), 'utf8');
  const line = env.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is not set`);
  return line.slice(name.length + 1).trim();
}

interface Call {
  step: number;
  maxOutputTokens: number;
  prompt: string;
  worstCaseUsd: number;
  text?: string;
  usage?: ModelResponse['usage'];
  costUsd?: number;
  ms?: number;
  modelVersion?: string;
  error?: string;
}

function logged(model: ModelClient, calls: Call[]): ModelClient {
  return {
    ...model,
    async generate(request: ModelRequest, signal) {
      const call: Call = { step: calls.length, maxOutputTokens: request.maxOutputTokens, prompt: request.prompt, worstCaseUsd: model.worstCaseUsd(request) };
      calls.push(call);
      try {
        const r = await model.generate(request, signal);
        const price = modelId ? PRICE_PER_MTOK[modelId]! : undefined;
        const costUsd = price ? (r.usage.inputTokens * price.input + (r.usage.outputTokens + r.usage.thoughtsTokens) * price.output) / 1_000_000 : r.costUsd;
        Object.assign(call, { text: r.text, usage: r.usage, costUsd, ms: r.ms, modelVersion: r.modelVersion });
        return r;
      } catch (e) {
        call.error = e instanceof Error ? `${e.name}: ${e.message}` : 'unknown error';
        throw e;
      }
    },
  };
}

/** The saved run folder for a label such as Q2-A-r1. */
function runFor(id: string): string {
  const dir = readdirSync(runsDir!).find((d) => d.endsWith(`-${id}`));
  if (!dir) throw new Error(`no saved run ${id}`);
  return join(runsDir!, dir);
}

const FAMILY_OF: Record<string, SearchRecord['family']> = { 'valyu/valyu-pubmed': 'papers', 'valyu/valyu-clinical-trials': 'trials', 'valyu/valyu-drug-labels': 'drug_labels', 'valyu/valyu-patents': 'patents', 'valyu/valyu-chembl': 'compounds', 'valyu/valyu-arxiv': 'preprints' };

const model = dry ? undefined : createAnthropicClient({ apiKey: envKey('ANTHROPIC_API_KEY'), ...(modelId ? { model: modelId } : {}) });
mkdirSync(outDir, { recursive: true });
process.stdout.write(`${label}: writer ${PROMPT_HASHES.writer}${modelId ? `, model ${modelId}` : ''}${effort ? `, effort ${effort}` : ''}${maxTokens ? `, max ${maxTokens} tokens` : ''}${WRITER_CALL.extraProblems ? ', numbers in the re-ask' : ''}${WRITER_CALL.namedForTrim ? ', old trim' : ''}${WRITER_CALL.system ? `, design rule ${DESIGN_RULE_HASH}` : ''}${namedFrom ? `, named studies from ${namedFrom}` : ''}, ${ids.length} reports, worst case about $${(ids.length * 2 * 0.06).toFixed(2)}\n`);
// Every input is checked before any model call goes out: a missing file must not kill calls already in flight.
const missing = ids.filter((id) => {
  try {
    const run = runFor(id);
    const extra = sourcesFrom ? join(sourcesFrom, run.split(/[\\/]/).pop()!, 'result.json') : join(run, 'result.json');
    const named = namedFrom ? join(namedFrom, `${run.split(/[\\/]/).pop()!}.json`) : join(run, 'result.json');
    return !existsSync(join(run, 'result.json')) || !existsSync(join(run, 'run.json')) || !existsSync(extra) || !existsSync(named);
  } catch {
    return true;
  }
});
if (missing.length) throw new Error(`no saved result or question for ${missing.join(', ')}: nothing sent`);
if (dry) process.exit(0);

const lines: string[] = [];
await Promise.all(
  ids.map(async (id) => {
    const from = runFor(id);
    const sourcesFile = sourcesFrom ? join(sourcesFrom, from.split(/[\\/]/).pop()!, 'result.json') : join(from, 'result.json');
    const result = JSON.parse(readFileSync(sourcesFile, 'utf8')) as { sources: Source[]; namedStudies?: NamedStudy[] };
    if (namedFrom) result.namedStudies = JSON.parse(readFileSync(join(namedFrom, `${from.split(/[\\/]/).pop()!}.json`), 'utf8')) as NamedStudy[];
    const run = JSON.parse(readFileSync(join(from, 'run.json'), 'utf8')) as { question: string };
    const saved = existsSync(join(from, 'valyu-calls.json'))
      ? (JSON.parse(readFileSync(join(from, 'valyu-calls.json'), 'utf8')) as { options: { includedSources?: string[]; searchType?: string }; results: number }[])
      : [];
    const searches = saved.map((c, i) => ({
      id: `search-1-${String(i).padStart(2, '0')}`,
      round: 1 as const,
      query: '',
      family: c.options.searchType === 'web' ? ('web' as const) : (FAMILY_OF[c.options.includedSources?.[0] ?? ''] ?? 'papers'),
      includedSources: c.options.includedSources ?? [],
      status: c.results ? ('done' as const) : ('empty' as const),
    }));
    const calls: Call[] = [];
    const { runStep, ledger, wrapUpReached } = createInMemoryRunStep({ capUsd: 0.4, writerReserveUsd: WRITER_RESERVE_USD });
    const ctx: PipelineContext = {
      taskId: `writer-replay-${id}`,
      question: run.question,
      options: {},
      runStep,
      valyu: { worstCaseUsd: () => 0, search: () => Promise.reject(new Error('no Valyu in a writer replay')) },
      model: logged(model!, calls),
      progress: { stage: async () => {}, plan: async () => {}, search: async () => {}, totalSteps: async () => {} },
      wrapUpReached,
      followUpArm: 'off',
      signal: new AbortController().signal,
    };
    const dir = join(outDir, `${id}-${label}`);
    mkdirSync(dir, { recursive: true });
    const started = Date.now();
    let line: string;
    try {
      const out = await writeReport(ctx, { question: run.question, sources: result.sources, notMentioned: [], partial: false, searches, searchedAt: '2026-12-12T00:00:00.000Z', ...(result.namedStudies ? { namedStudies: result.namedStudies } : {}) });
      writeFileSync(join(dir, 'report.md'), out.report.markdown);
      writeFileSync(join(dir, 'result.json'), JSON.stringify({ ...out, from, commit, promptHashes: PROMPT_HASHES }, null, 1));
      const usd = calls.reduce((n, c) => n + (c.costUsd ?? 0), 0);
      line = `${id}: ${calls.length} writer call(s), ${out.sentences.length} sentences, numbers not found ${out.report.numbersNotFound.length}, ${out.report.markdown.length} chars | $${usd.toFixed(4)} | ${Math.round((Date.now() - started) / 1000)} s`;
    } catch (e) {
      line = `${id}: FAILED ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`;
    }
    writeFileSync(join(dir, 'model-calls.json'), JSON.stringify(calls, null, 1));
    writeFileSync(join(dir, 'ledger.json'), JSON.stringify([...ledger.steps.entries()].map(([k, v]) => ({ key: k, status: v.status })), null, 1));
    lines.push(line);
    process.stdout.write(`${line}\n`);
  }),
);
writeFileSync(join(outDir, `${label}-summary.txt`), `commit ${commit}\n${lines.sort().join('\n')}\n`);
