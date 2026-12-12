/* eslint-disable no-console -- a command-line script */
// Fills the evals page's questionSet, judge, blindReaders and reliability blocks from the committed run folders, so no number on the page is
// typed by hand. Re-run after any judge or reader run:  node src/site-fill.ts
//   judge: the chosen judge's planted-set score (per fault type: k = caught, unsure = caught only as "partly"),
//          and every candidate tried with the same prompt and settings.
//   blindReaders: reader agreement on real sentences, and the chosen judge (majority of its runs) against them.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EvalsSite } from './site.ts';
import type { KeyEntry } from './planted/build.ts';

const root = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const json = <T>(p: string) => JSON.parse(readFileSync(root(p), 'utf8')) as T;
const jsonl = <T>(p: string) => readFileSync(root(p), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);

type Rate = { k: number; n: number; rate: number; range: [number, number] };
type Summary = { model: string; costUsd: number; score: { caught: Rate; falseAlarms: Rate; byType: Record<string, Rate>; quotesNotFound: number } };

export const CHOSEN_JUDGE = 'opus';
const CANDIDATES = ['haiku', 'sonnet', 'opus'];
const READERS = 'labels-batch1';

export function fill(site: Record<string, unknown>): Record<string, unknown> {
  const s = (m: string) => json<Summary>(`runs/judge-planted-v1-${m}/summary.json`);
  const chosen = s(CHOSEN_JUDGE);
  const key = jsonl<KeyEntry>('planted/judge-v1-key.jsonl');
  const verdicts = new Map(jsonl<{ id: string; verdict: { label: string } | null }>(`runs/judge-planted-v1-${CHOSEN_JUDGE}/verdicts.jsonl`).map((v) => [v.id, v.verdict?.label]));
  const misses = Object.entries(chosen.score.byType).map(([faultType, r]) => ({
    ...r, faultType,
    unsure: key.filter((k) => k.faultType === faultType && verdicts.get(k.id) === 'partly').length,
  }));
  const judge = {
    model: chosen.model,
    misses,
    pooled: chosen.score.caught,
    falseAlarms: chosen.score.falseAlarms,
    candidates: CANDIDATES.map((m) => {
      const c = s(m);
      return { model: c.model, caught: c.score.caught, falseAlarms: c.score.falseAlarms, invalidQuotes: c.score.quotesNotFound, costUsd: Math.round(c.costUsd * 1000) / 1000 };
    }),
    handCheck: null,
    invalidQuotes: { k: chosen.score.quotesNotFound, n: chosen.score.caught.n + chosen.score.falseAlarms.n },
  };
  const agreement = json<{ n: number; agreement: Rate; kappa: { value: number; range: [number, number] } }>(`runs/${READERS}/agreement.json`);
  const vs = json<{ judgeRuns: number; verdictCounted: string; sentencesChangedBetweenRuns: Rate; exactAgreement: Rate; readersFlaggedCaught: Rate; falseAlarmsOnReaderSupported: Rate }>(`runs/${READERS}/judge-vs-readers.json`);
  const readerModel = json<{ model: string }>(`runs/${READERS}-reader-a/batch.json`).model;
  const blindReaders = {
    model: readerModel, nSentences: agreement.n,
    agreement: agreement.agreement, kappa: { value: agreement.kappa.value, range: agreement.kappa.range },
    judgeAgreement: vs.exactAgreement,
    judgeCaught: vs.readersFlaggedCaught,
    judgeFalseAlarms: vs.falseAlarmsOnReaderSupported,
  };
  const selfAgreement = { runs: vs.judgeRuns, changed: vs.sentencesChangedBetweenRuns, verdictCounted: vs.verdictCounted };
  const provisional = {
    ...(site.provisional as Record<string, string> | undefined),
    judge: 'Judge prompt version 1; the judge will be re-measured if its prompt changes, and a table never mixes versions.',
    blindReaders: `The first batch of ${agreement.n} real report sentences, from three of the pipeline's tuning questions (not the scored set); more batches follow.`,
  };
  const reliability = json<unknown[]>('runs/reliability.json');
  const qs = json<{ questions: { expected: unknown[] }[] }>('questions/questions.json').questions;
  const split = json<{ dev: string[]; heldOut: string[] }>('questions/split.json');
  const reach = json<{ studies: { reachable: boolean }[] }>('questions/reachability.json').studies;
  const questionSet = {
    nQuestions: qs.length, nDev: split.dev.length, nHeldOut: split.heldOut.length,
    nStudies: qs.reduce((n, q) => n + q.expected.length, 0), nReachable: reach.filter((r) => r.reachable).length,
  };
  return { ...site, questionSet, provisional, judge: { ...judge, selfAgreement }, blindReaders, reliability };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = root('site/evals.json');
  const next = fill(JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>);
  EvalsSite.parse(next);
  writeFileSync(file, JSON.stringify(next, null, 1) + '\n');
  console.log('site/evals.json: judge, blindReaders and reliability filled');
}
