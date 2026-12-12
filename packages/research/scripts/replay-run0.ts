// Replays run 0 (12 Dec, 00:58) without paying: the planner's real answers from the log, Valyu refusing PubMed as it
// did (HTTP 400, not charged) and the gap check refused as Vertex did (HTTP 403). Prints what the pipeline recorded.
//   node --conditions=source scripts/replay-run0.ts <runs folder>
import { commitGuard } from '../../../scripts/commit-guard.mjs';
import { readFileSync } from 'node:fs';
import { valyuWorstCaseUsd } from '@research-service/providers';
import { createInMemoryRunStep, createScriptedModel } from '@research-service/providers/testing';
import { ProviderFailure, type SearchRecord, type ValyuClient } from '@research-service/shared';
import { research } from '../src/pipeline.ts';
import { loadFixture } from '../src/test-support/fixtures.ts';

// The replay names the commit it ran at; uncommitted code in what it reads stops it.
const { label: commit } = commitGuard({ paths: ['packages/research/src', 'packages/research/scripts', 'packages/research/fixtures', 'packages/shared/src', 'packages/providers/src', 'package.json', 'pnpm-lock.yaml', 'packages/research/package.json'] });
process.stdout.write(`At commit ${commit}\n`);

const QUESTIONS: Record<string, string> = {
  Q1: 'Does semaglutide reduce major adverse cardiovascular events in people with obesity who do not have diabetes?',
  Q2: 'What did the phase 3 trials of SGLT2 inhibitors in heart failure show for heart failure hospitalisation and cardiovascular death?',
  Q7: 'Do PCSK9 loss-of-function variants lower LDL cholesterol and coronary heart disease risk, and have PCSK9 inhibitors reduced cardiovascular events?',
};
const dir = process.argv[2]!;

for (const id of Object.keys(QUESTIONS)) {
  const calls = JSON.parse(readFileSync(`${dir}/2026-12-12T00-58-04-${id}-on/model-calls.json`, 'utf8')) as { system: string; text?: string }[];
  const plannerText = calls.find((c) => c.system === 'planner')!.text!;
  const model = createScriptedModel((_req, i) => (i === 0 ? { text: plannerText } : { failure: new ProviderFailure('model', 'rejected', false, 1, 403) }));
  const valyu: ValyuClient = {
    worstCaseUsd: valyuWorstCaseUsd,
    async search(_q, o) {
      const src = o.includedSources ?? [];
      if (src.includes('valyu/valyu-pubmed')) throw new ProviderFailure('valyu', 'rejected', false, 1, 400);
      const file = src.includes('valyu/valyu-clinical-trials') ? 'plan-Q1-clinical-trials.json' : 'plan-Q1-web.json';
      return { txId: 'replay', results: loadFixture(file).results!, costUsd: 0.003, warnings: [], ms: 1, attempts: 1 };
    },
  };
  const { runStep, ledger, wrapUpReached } = createInMemoryRunStep({ capUsd: 0.4, writerReserveUsd: 0.12 });
  const records = new Map<string, SearchRecord>();
  let ended = 'retrieval finished';
  try {
    await research({
      taskId: id,
      question: QUESTIONS[id]!,
      options: {},
      runStep,
      valyu,
      model,
      wrapUpReached,
      followUpArm: 'on',
      signal: new AbortController().signal,
      progress: { stage: async () => {}, plan: async () => {}, search: async (r) => void records.set(r.id, r) },
    });
  } catch (e) {
    ended = e instanceof ProviderFailure ? `ProviderFailure ${e.provider} ${e.kind} ${e.httpStatus}` : `${(e as Error).name} ${(e as Error).message}`;
  }
  const b = ledger.state();
  process.stdout.write(`${id}: ${ended}; spent $${b.spentUsd.toFixed(4)}, possibly charged $${b.possiblyChargedUsd}, reserved $${b.reservedUsd}\n`);
  for (const r of records.values()) process.stdout.write(`  ${r.id} ${r.family} ${r.status}${r.error ? ` "${r.error}"` : ''}\n`);
  for (const [k, s] of ledger.steps) if (s.status !== 'done') process.stdout.write(`  ledger step ${k}: ${s.status}\n`);
}
