/* eslint-disable no-console -- a command-line script: it prints file names and counts only */
// The README's example output: one finished task, laid out from its stored files so a reader can follow it from the
// generated searches to the served report. Built by code, never by hand, so it can be rebuilt if the task is replaced.
//   node --conditions=source src/run/example-output.ts --view <served task JSON> --ledger <ledger export JSON>
//        --task-commit <commit the task ran on> --out examples/<taskId>
// Writes queries.json, sources.json, report.md and README.md. Long strings are cut to 300 characters, as in the run
// files the site serves (clip.ts); the report is the task's own text and is written whole.
//
// Search settings: the ledger stores each search's response, not the request it sent. The pipeline builds every request
// from its family's settings and the task's date range (packages/research/src/families.ts, searchOptions); this script
// calls the same function, and refuses to run if families.ts differs from the commit the task ran on.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FAMILY_SEARCH, FOLLOW_UP_SEARCH, searchOptions } from '@research-service/research';
import type { DateRange, SourceFamily } from '@research-service/shared';
import { resolveRecorded } from '../history/commit-map.ts';
import { clipValue } from './clip.ts';
import { runCommit } from './guard.ts';

type ViewSearch = { id: string; round: number; query: string; family: SourceFamily; includedSources: string[]; status: string; subQuestionId?: string; resultCount: number; costUsd: number; ms: number };
type Passage = { id: string; order: number; text: string };
type ViewSource = {
  id: string; url: string; title: string; source: string; family: string; tier?: string; card?: Record<string, unknown>; passages: Passage[]; foundBy: string[];
  publicationDate?: string; doi?: string; trialNctId?: string; citationCount?: number;
};
type NamedStudy = { name: string; origin: string; status: string; searchIds: string[]; sourceIds: string[]; relatedSourceIds?: string[] };
type View = {
  id: string; question: string; status: string; outcome: string; createdAt: string; finishedAt: string; costUsd: number; options: { dateRange?: DateRange };
  progress: { searches: ViewSearch[] }; cost: Record<string, unknown>; report: { markdown: string; namedStudies?: NamedStudy[]; citationCheck?: unknown; numbersNotFound?: unknown; trialFlags?: unknown };
  sources: ViewSource[];
};
type Step = { key: string; kind: string; status: string; costUsd: number; valueJson?: string };
type SearchValue = { txId?: string; results: { title?: string; url?: string; source?: string; publication_date?: string }[]; costUsd: number; warnings?: unknown[]; ms?: number; attempts?: number };

/** Every request setting a search sent: its family's settings (or the follow-up round's) and the task's date range. */
export function requestSettings(search: Pick<ViewSearch, 'round' | 'family'>, dateRange?: DateRange) {
  return searchOptions(search.round === 1 ? FAMILY_SEARCH[search.family] : FOLLOW_UP_SEARCH, dateRange);
}

/** The passage ids the report cites: every [P<n>] link in its Markdown. */
export function citedPassageIds(markdown: string): Set<string> {
  return new Set([...markdown.matchAll(/\[(P\d+)\]\(/g)].map((m) => m[1]!));
}

export function buildExample(view: View, steps: Step[], meta: { commit: string; taskCommit: string }) {
  const value = <T>(key: string) => { const s = steps.find((x) => x.key === key); return s?.valueJson ? (JSON.parse(s.valueJson) as T) : undefined; };
  const plan = JSON.parse(value<{ text: string }>('plan-1-00')?.text ?? '{}') as { subQuestions?: { question: string; family: string }[] };
  const subQuestion = (id?: string) => {
    const i = id ? Number(id.replace(/^q/, '')) - 1 : -1;
    return i >= 0 && plan.subQuestions?.[i] ? { id: id!, question: plan.subQuestions[i]!.question } : null;
  };
  const named = view.report.namedStudies ?? [];
  const keptByUrl = new Map(view.sources.map((s) => [s.url, s.id]));
  const searches = view.progress.searches.map((s, order) => {
    const v = value<SearchValue>(s.id);
    if (v && v.results.length !== s.resultCount) throw new Error(`${s.id}: the view says ${s.resultCount} results, the ledger holds ${v.results.length}`);
    const study = named.find((n) => n.searchIds.includes(s.id));
    return {
      order: order + 1, id: s.id, round: s.round, family: s.family, datasets: s.includedSources.length ? s.includedSources : ['web'],
      settings: requestSettings(s, view.options.dateRange), query: s.query,
      for: subQuestion(s.subQuestionId) ?? (study ? { namedStudy: study.name } : null),
      status: s.status, resultCount: s.resultCount, costUsd: s.costUsd, ms: s.ms, attempts: v?.attempts ?? null, warnings: v?.warnings ?? [], valyuTxId: v?.txId ?? null,
      results: (v?.results ?? []).map((r) => ({ title: r.title, url: r.url, dataset: r.source, publicationDate: r.publication_date ?? null, keptAs: (r.url && keptByUrl.get(r.url)) || null })),
    };
  });
  const cited = citedPassageIds(view.report.markdown);
  const sources = view.sources.map((s) => ({
    id: s.id, title: s.title, kind: s.card?.kind ?? null, tier: s.tier ?? null, family: s.family, dataset: s.source, url: s.url,
    ids: { doi: s.doi ?? (s.card?.doi as string | undefined) ?? null, pmid: (s.card?.pmid as string | undefined) ?? null, pmcid: (s.card?.pmcid as string | undefined) ?? null, nct: s.trialNctId ?? (s.card?.nctId as string | undefined) ?? null },
    publicationDate: s.publicationDate ?? null, citationCount: s.citationCount ?? null, foundBy: s.foundBy,
    cited: s.passages.some((p) => cited.has(p.id)), citedPassages: s.passages.filter((p) => cited.has(p.id)).map((p) => p.id),
    namedStudyOwn: named.filter((n) => n.sourceIds.includes(s.id)).map((n) => n.name),
    namedStudyRelated: named.filter((n) => n.relatedSourceIds?.includes(s.id)).map((n) => n.name),
    card: s.card ?? null,
    passages: s.passages.map((p) => ({ id: p.id, order: p.order, cited: cited.has(p.id), text: p.text })),
  }));
  const queries = {
    taskId: view.id, question: view.question, taskCommit: meta.taskCommit, builtAt: meta.commit,
    settingsFrom: `searchOptions in packages/research/src/families.ts, identical at ${meta.taskCommit} and ${meta.commit}; the ledger stores responses, not requests`,
    dateRange: view.options.dateRange ?? null, searches: searches.length, results: searches.reduce((n, s) => n + s.resultCount, 0),
    valyuUsd: Math.round(searches.reduce((n, s) => n + s.costUsd, 0) * 1e6) / 1e6,
    searchList: searches,
  };
  const sourcesFile = {
    taskId: view.id, sources: sources.length, cited: sources.filter((s) => s.cited).length, citedPassages: cited.size,
    namedStudies: named.map((n) => ({ name: n.name, origin: n.origin, status: n.status, sourceIds: n.sourceIds, relatedSourceIds: n.relatedSourceIds ?? [] })),
    sourceList: sources,
  };
  return { queries: clipValue(queries), sources: clipValue(sourcesFile), report: view.report.markdown };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const viewFile = flag('--view'), ledgerFile = flag('--ledger'), taskCommit = flag('--task-commit'), out = flag('--out');
  if (!viewFile || !ledgerFile || !taskCommit || !out) throw new Error('usage: --view <task JSON> --ledger <ledger export> --task-commit <commit> --out <dir>');
  const commit = runCommit();
  // The settings come from the code; they are the task's only if that code is the same as when the task ran. The task's
  // commit is found through its record/ tag or the commit map once the history has been condensed.
  const taskState = resolveRecorded(taskCommit);
  try {
    execFileSync('git', ['diff', '--quiet', taskState, 'HEAD', '--', 'packages/research/src/families.ts'], { cwd: fileURLToPath(new URL('../../../', import.meta.url)) });
  } catch {
    throw new Error(`packages/research/src/families.ts differs between ${taskCommit} and HEAD: the settings would not be the task's`);
  }
  const view = JSON.parse(readFileSync(viewFile, 'utf8')) as View;
  const exported = JSON.parse(readFileSync(ledgerFile, 'utf8')) as Record<string, Step[]>;
  const steps = exported[view.id];
  if (!steps) throw new Error(`the ledger export holds no task ${view.id}`);
  const ex = buildExample(view, steps, { commit, taskCommit });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'queries.json'), JSON.stringify(ex.queries, null, 1) + '\n');
  writeFileSync(join(out, 'sources.json'), JSON.stringify(ex.sources, null, 1) + '\n');
  writeFileSync(join(out, 'report.md'), ex.report.endsWith('\n') ? ex.report : ex.report + '\n');
  const date = view.createdAt.slice(0, 10);
  writeFileSync(join(out, 'README.md'), [
    `One task from the deployed service (${view.id}, run ${date} on commit ${taskCommit}): "${view.question}"`,
    '`queries.json` holds the generated Valyu searches in the order run, each with its family, datasets, settings, result count and cost; `sources.json` the selected sources with their metadata and which the report cites; `report.md` the report as served.',
    `Built by \`evals/src/run/example-output.ts\` at ${commit} from the stored task and its ledger; long strings, passages included, are cut to 300 characters, as in the other run files.`,
  ].join('\n\n') + '\n');
  const q = ex.queries as { searches: number; results: number; valyuUsd: number };
  const s = ex.sources as { sources: number; cited: number };
  console.log(`${out}: ${q.searches} searches, ${q.results} results, $${q.valyuUsd} Valyu; ${s.sources} sources, ${s.cited} cited`);
}
