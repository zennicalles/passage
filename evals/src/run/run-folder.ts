// One eval run on disk, so anyone can argue with the numbers:
//   <runs>/<runId>/run.json                   what ran: commit, prompt hashes, models, caps, spend
//   <runs>/<runId>/questions/<id>.r<n>.json   each question's arm results, repeat n
//   <runs>/<runId>/retrieval.json             the site's retrieval block, rebuilt from the files above by rescore
//   <runs>/<runId>/.private/{valyu,model}/    every Valyu response and model reply in full (git-ignored)
// The private cache makes an exact replay possible at $0. Publishers' full text never leaves it; the public copy
// for the site carries clipped passages and IDs (decided 12 Dec).
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ModelClient, ValyuClient } from '@research-service/shared';
import type { QuestionArms } from '../retrieval/arms.ts';
import { createSearchCache, type SearchCache } from '../retrieval/search-cache.ts';
import { createModelCache, type ModelCache } from './model-cache.ts';

export type RunRecord = {
  runId: string;
  commit: string;
  startedAt: string;
  promptHashes: Record<string, string>;
  models: Record<string, string>;
  capsUsd: { valyu: number; model: number };
  questionIds: string[];
  repeats: number;
  spend?: { liveValyuUsd: number; liveModelUsd: number; replayedSearches: number; replayedModelCalls: number };
};

export interface Run {
  dir: string;
  valyu: SearchCache;
  model: ModelCache;
  saveQuestion(result: QuestionArms, repeat: number): void;
  saveRecord(record: RunRecord): void;
}

const json = (x: unknown) => JSON.stringify(x, null, 1) + '\n';

/** live = null replays the run from its private cache and can never spend. */
export function openRun(runsDir: string, runId: string, live: { valyu: ValyuClient; model: ModelClient } | null): Run {
  if (!/^[\w.-]+$/.test(runId)) throw new Error(`bad run id: ${runId}`);
  const dir = join(runsDir, runId);
  mkdirSync(join(dir, 'questions'), { recursive: true });
  const valyu = createSearchCache(join(dir, '.private', 'valyu'), live?.valyu ?? null);
  const model = createModelCache(join(dir, '.private', 'model'), live?.model ?? null);
  return {
    dir,
    valyu,
    model,
    saveQuestion: (result, repeat) => writeFileSync(join(dir, 'questions', `${result.question}.r${repeat}.json`), json(result)),
    saveRecord: (record) =>
      writeFileSync(join(dir, 'run.json'), json({
        ...record,
        spend: {
          liveValyuUsd: valyu.liveSpentUsd, liveModelUsd: model.liveSpentUsd,
          replayedSearches: valyu.hits, replayedModelCalls: model.hits,
        },
      })),
  };
}

/** Every saved question result, grouped by repeat: repeats[n] holds repeat n's results in question-id order. */
export function readRepeats(dir: string): QuestionArms[][] {
  const repeats: QuestionArms[][] = [];
  for (const file of readdirSync(join(dir, 'questions')).sort()) {
    const m = /^(.+)\.r(\d+)\.json$/.exec(file);
    if (!m) continue;
    (repeats[Number(m[2])] ??= []).push(JSON.parse(readFileSync(join(dir, 'questions', file), 'utf8')) as QuestionArms);
  }
  return repeats.filter(Boolean);
}
