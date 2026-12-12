// Runs the whole pipeline for real (Valyu + Gemini) on named tuning questions and keeps everything for reading:
// the rendered report, every model call (prompt, answer, tokens incl. thinking, cost), every Valyu call, the ledger.
//
//   node --conditions=source scripts/real-run.ts <out folder> Q1 Q2 Q7 [--arm on|off|control] [--dry]
//
// Keys: VALYU_API_KEY from the environment or the .env beside app/. The model token from VERTEX_ACCESS_TOKEN, or else
// `gcloud auth print-access-token` with the valyu configuration named for that one command (no configuration is
// changed or activated, no application-default login). Neither is ever printed, written or logged.
// --dry prints the worst case and calls nothing.
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createGeminiClient, createValyuClient, modelWorstCaseUsd } from '@research-service/providers';
import type { ModelClient, ModelRequest, ModelResponse, ValyuClient, ValyuSearchOptions } from '@research-service/shared';
import { GAP_SYSTEM, PLANNER_SYSTEM, PROMPT_HASHES } from '../src/prompts.ts';
import { PIPELINE_LIMITS } from '../src/pipeline.ts';
import { runPipelineInMemory } from '../src/retrieval.ts';

export const TUNING_QUESTIONS: Record<string, string> = {
  Q1: 'Does semaglutide reduce major adverse cardiovascular events in people with obesity who do not have diabetes?',
  Q2: 'What did the phase 3 trials of SGLT2 inhibitors in heart failure show for heart failure hospitalisation and cardiovascular death?',
  Q7: 'Do PCSK9 loss-of-function variants lower LDL cholesterol and coronary heart disease risk, and have PCSK9 inhibitors reduced cardiovascular events?',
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

const MODEL = 'gemini-3.8-flash';
const PROJECT = 'valyu-research-500172';
const CAP_USD = 0.4;
const WRITER_RESERVE_USD = 0.12;

const args = process.argv.slice(2);
const out = args[0];
const dry = args.includes('--dry');
const armAt = args.indexOf('--arm');
const arm = (armAt >= 0 ? args[armAt + 1] : 'on') as 'on' | 'off' | 'control';
const ids = args.slice(1).filter((a, i, all) => /^Q\d+$/.test(a) && all[i - 1] !== '--arm');
if (!out || !ids.length || ids.some((id) => !TUNING_QUESTIONS[id])) {
  throw new Error(`usage: real-run.ts <out folder> ${Object.keys(TUNING_QUESTIONS).join(' ')} [--arm on|off|control] [--dry]`);
}

/** Worst case of one run from the limits alone (the planner, gap check and both writer calls at their full size). */
function worstCaseRun(): number {
  const call = (chars: number, out: number) => modelWorstCaseUsd({ system: '', prompt: 'x'.repeat(chars), maxOutputTokens: out });
  return call(PIPELINE_LIMITS.plannerMaxInputChars + 4000, PIPELINE_LIMITS.plannerMaxOutputTokens) + call(74_000, 2048) + 2 * call(PIPELINE_LIMITS.writerMaxInputChars + 6000, PIPELINE_LIMITS.writerMaxOutputTokens);
}
const perRun = worstCaseRun();
process.stdout.write(`model worst case: $${perRun.toFixed(3)} per run, $${(perRun * ids.length).toFixed(3)} for ${ids.length}; task cap $${CAP_USD} each\n`);
if (dry) process.exit(0);

function valyuKey(): string {
  if (process.env.VALYU_API_KEY) return process.env.VALYU_API_KEY;
  const env = readFileSync(new URL('../../../../.env', import.meta.url), 'utf8');
  const line = env.split(/\r?\n/).find((l) => l.startsWith('VALYU_API_KEY='));
  if (!line) throw new Error('VALYU_API_KEY is not set');
  return line.slice('VALYU_API_KEY='.length).trim();
}
function vertexToken(): string {
  if (process.env.VERTEX_ACCESS_TOKEN) return process.env.VERTEX_ACCESS_TOKEN;
  try {
    return execSync('gcloud auth print-access-token', {
      env: { ...process.env, CLOUDSDK_ACTIVE_CONFIG_NAME: 'valyu', CLOUDSDK_CORE_DISABLE_PROMPTS: '1' },
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
    }).trim();
  } catch {
    throw new Error('could not get a token from gcloud (valyu configuration)');
  }
}
const token = vertexToken();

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
}

/** The names of the prompts, so the log says which step a call was. */
const systemName = (system: string) => (system === PLANNER_SYSTEM ? 'planner' : system === GAP_SYSTEM ? 'gap' : 'writer');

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
        Object.assign(call, { txId: r.txId, results: r.results.length, costUsd: r.costUsd, ms: r.ms, warnings: r.warnings });
        return r;
      } catch (e) {
        call.error = e instanceof Error ? `${e.name}: ${e.message}` : 'unknown error';
        throw e;
      }
    },
  };
}

const gemini = createGeminiClient({
  model: MODEL,
  sdk: {
    vertexai: true,
    project: PROJECT,
    location: 'global',
    // A token from the valyu gcloud configuration; no application-default login on this machine.
    googleAuthOptions: { authClient: { getRequestHeaders: async () => new Headers({ Authorization: `Bearer ${token}` }) } as never },
  },
});
const valyu = createValyuClient({ apiKey: valyuKey() });

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const summary: string[] = [];
await Promise.all(
  ids.map(async (id) => {
    const dir = join(out, `${stamp}-${id}-${arm}`);
    mkdirSync(dir, { recursive: true });
    const modelCalls: ModelCall[] = [];
    const valyuCalls: ValyuCall[] = [];
    const started = Date.now();
    let line: string;
    try {
      const run = await runPipelineInMemory(TUNING_QUESTIONS[id]!, {}, { arm, valyu: loggedValyu(valyu, valyuCalls), model: logged(gemini, modelCalls), capUsd: CAP_USD, writerReserveUsd: WRITER_RESERVE_USD });
      writeFileSync(join(dir, 'report.md'), `# ${TUNING_QUESTIONS[id]}\n\n${run.result.report.markdown}`);
      writeFileSync(join(dir, 'result.json'), JSON.stringify(run.result, null, 2));
      const text = JSON.stringify(run.result.sources);
      const found = Object.entries(LANDMARKS[id] ?? {}).map(([name, keys]) => `${name}:${keys.some((k) => text.includes(k)) ? 'yes' : 'no'}`);
      const cited = new Set([...run.result.report.markdown.matchAll(/\]\((https?:[^)]+)\)/g)].map((m) => m[1]));
      line = `${id} ${run.result.outcome}: ${run.result.sources.length} sources, citations ${run.result.report.citationCheck.cited}/${run.result.report.citationCheck.resolved}, numbers not found ${run.result.report.numbersNotFound.length}, landmarks held ${found.join(' ')}, ${cited.size} cited URLs`;
    } catch (e) {
      line = `${id} FAILED: ${e instanceof Error ? `${e.name}: ${e.message}` : 'unknown'}`;
    }
    const modelUsd = modelCalls.reduce((n, c) => n + (c.costUsd ?? 0), 0);
    const valyuUsd = valyuCalls.reduce((n, c) => n + (c.costUsd ?? 0), 0);
    const thinking = modelCalls.map((c) => `${c.system} ${c.usage?.thoughtsTokens ?? '?'}`).join(', ');
    line += ` | model $${modelUsd.toFixed(4)} (${modelCalls.length} calls; thinking tokens ${thinking}) | Valyu $${valyuUsd.toFixed(4)} (${valyuCalls.length} searches) | ${Math.round((Date.now() - started) / 1000)} s`;
    writeFileSync(join(dir, 'model-calls.json'), JSON.stringify(modelCalls, null, 2));
    writeFileSync(join(dir, 'valyu-calls.json'), JSON.stringify(valyuCalls, null, 2));
    writeFileSync(join(dir, 'run.json'), JSON.stringify({ id, question: TUNING_QUESTIONS[id], arm, model: MODEL, promptHashes: PROMPT_HASHES, capUsd: CAP_USD, summary: line }, null, 2));
    summary.push(`${line}\n  ${dir}`);
  }),
);
process.stdout.write(summary.sort().join('\n') + '\n');
