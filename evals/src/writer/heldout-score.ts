/* eslint-disable no-console -- a command-line script: its printed lines are counts and shares, never report text */
// The final held-out writer score: the shipped writer's reports on the held-out questions (replay-writer.ts on the
// held-out run's "on" ledgers), read once by blind readers under the sources instrument. One arm, so no comparison:
//   node --conditions=source src/writer/heldout-score.ts pairs --reports <dir> --out <dir>
//       writes <out>/.private/pairs.jsonl, key.jsonl and second-pairs.jsonl (a seeded 30% for the second reader)
//   node --conditions=source src/writer/heldout-score.ts tally --reports <dir> --out <dir> --labels <labels.jsonl>
//       writes <out>/tally.json: supported share pooled and per question; for each question, the expected studies the
//       retrieval found and how many of them a cited source is (the report used them); key-studies cells; number flags.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PipelineResult, Source } from '@research-service/shared';
import { loadQuestions } from '../questions/load.ts';
import { seededRng } from '../planted/mutate.ts';
import { identityOf, isStudy } from '../retrieval/identity.ts';
import { resultsOfSource } from '../retrieval/score.ts';
import { wilson } from '../stats.ts';
import { pairsOf } from './compare.ts';
import { countDir } from './key-study-cells.ts';
import { countFlags } from './number-flags.ts';

const SEED = 'heldout-final-2026-12-13';
type Entry = { result: PipelineResult; question?: string; costUsd?: number; secs?: number };
const readEntry = (f: string) => JSON.parse(readFileSync(f, 'utf8')) as Entry;
const jsonl = <T>(f: string) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);
const sumKeys = <T extends Record<string, number>>(rows: T[]): T => rows.reduce((a, r) => Object.fromEntries(Object.keys(r).map((k) => [k, (a[k] ?? 0) + r[k]!])) as T, {} as T);
const ids = (dir: string) => readdirSync(dir).filter((f) => /^q\d+\.json$/.test(f)).map((f) => f.slice(0, -5)).sort();

/** A source the report cites: one of its passages is cited by a sentence. */
export function citedSources(result: PipelineResult): Source[] {
  const cited = new Set(result.sentences.flatMap((s) => s.passageIds));
  return result.sources.filter((s) => s.passages.some((p) => cited.has(p.id)));
}

/** Of the expected studies among the kept sources, those that a cited source is. */
export function usedStudies(expected: { study: string; ids: Parameters<typeof isStudy>[1] }[], result: PipelineResult) {
  const isOne = (srcs: Source[], st: (typeof expected)[number]) => srcs.some((src) => resultsOfSource(src).some((r) => isStudy(identityOf(r), st.ids)));
  const found = expected.filter((st) => isOne(result.sources, st)).map((st) => st.study);
  const cited = citedSources(result);
  return { found, cited: expected.filter((st) => found.includes(st.study) && isOne(cited, st)).map((st) => st.study) };
}

/**
 * The report's named studies by label, and an independent check of each "found" label on an expected study: does one
 * of the sources the label rests on carry that study's ID (identity.ts, IDs only)? A source with an ID that is not the
 * study is another work; a source with no ID cannot be checked this way (a web page with no DOI in its address, say).
 */
export function namedCheck(expected: { study: string; ids: Parameters<typeof isStudy>[1] }[], result: PipelineResult) {
  const norm = (s: string) => s.replace(/\([^)]*\)/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const labels = { found_cited: 0, found_not_cited: 0, not_found_related: 0, not_found: 0, not_searched: 0 };
  const found = { expected: 0, ownById: 0, otherWorkById: 0, noIdOnly: 0, notExpected: 0 };
  const byId = new Map(result.sources.map((src) => [src.id, src]));
  const otherWork: string[] = [];
  for (const n of result.report.namedStudies ?? []) {
    labels[n.status === 'not_found' ? (n.relatedSourceIds?.length ? 'not_found_related' : 'not_found') : n.status]++;
    if (n.status !== 'found_cited' && n.status !== 'found_not_cited') continue;
    const st = expected.find((e) => norm(e.study) === norm(n.name));
    if (!st) { found.notExpected++; continue; }
    found.expected++;
    const ids = n.sourceIds.flatMap((id) => { const src = byId.get(id); return src ? resultsOfSource(src).map(identityOf) : []; });
    if (ids.some((i) => isStudy(i, st.ids))) found.ownById++;
    else if (ids.some((i) => Object.keys(i).length > 0)) { found.otherWorkById++; otherWork.push(n.name); }
    else found.noIdOnly++;
  }
  return { labels, found, otherWork };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd] = process.argv.slice(2);
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const reports = flag('--reports'), out = flag('--out');
  if (!reports || !out) throw new Error('usage: pairs|tally --reports <dir> --out <dir> [--labels <file>]');
  const qs = ids(reports);
  if (cmd === 'pairs') {
    const rows = qs.flatMap((q) => pairsOf(readEntry(join(reports, `${q}.json`)).result, 'new', q, 'sources'));
    const rng = seededRng(SEED);
    const order = rows.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j]!, order[i]!]; }
    const second = order.slice(0, Math.round(rows.length * 0.3)).map((i) => rows[i]!);
    mkdirSync(join(out, '.private'), { recursive: true });
    const w = (f: string, xs: unknown[]) => writeFileSync(join(out, '.private', f), xs.map((x) => JSON.stringify(x)).join('\n') + '\n');
    w('pairs.jsonl', rows.map((r) => r.pair)); w('key.jsonl', rows.map((r) => r.key)); w('second-pairs.jsonl', second.map((r) => r.pair));
    writeFileSync(join(out, 'plan.json'), JSON.stringify({ seed: SEED, instrument: 'sources', questions: qs, pairs: rows.length, second: second.length }, null, 1) + '\n');
    console.log(`${qs.length} reports, ${rows.length} cited sentences, second reader on ${second.length}`);
  } else if (cmd === 'cells') {
    // The readers' labels on the table cells alone ("<row>, <Column>: ..." sentences), for a like-for-like comparison
    // with a cells-only reader round. Writes cells.json.
    const labelsFile = flag('--labels');
    if (!labelsFile) throw new Error('cells --out <scored run> --labels <labels.jsonl>');
    const labels = new Map(readFileSync(labelsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { id: string; label: string | null }).map((l) => [l.id, l.label]));
    const c = { n: 0, supported: 0, partly: 0, not: 0, unanswered: 0 };
    for (const l of readFileSync(join(out, '.private', 'pairs.jsonl'), 'utf8').split('\n').filter(Boolean)) {
      const p = JSON.parse(l) as { id: string; sentence: string };
      if (!/^(.+?), [A-Z][^:]{0,40}: /.test(p.sentence)) continue;
      c.n++;
      const label = labels.get(p.id);
      if (label === 'supported' || label === 'partly' || label === 'not') c[label]++;
      else c.unanswered++;
    }
    writeFileSync(join(out, 'cells.json'), JSON.stringify(c, null, 1) + '\n');
    console.log(JSON.stringify(c));
  } else if (cmd === 'code') {
    // The counts that need no reader: completion, fallbacks, expected studies cited, key-studies rows, number flags. Also
    // lays the reports out as <q>-A-r1-final/result.json in .private/layout, for e11.ts's cells-only reader pairs.
    const all = loadQuestions().questions;
    const flat = join(out, '.private', 'flat'), layout = join(out, '.private', 'layout');
    const per = qs.map((q) => {
      const e = readEntry(join(reports, `${q}.json`));
      mkdirSync(flat, { recursive: true });
      writeFileSync(join(flat, `${q}.json`), readFileSync(join(reports, `${q}.json`)));
      mkdirSync(join(layout, `${q}-A-r1-final`), { recursive: true });
      writeFileSync(join(layout, `${q}-A-r1-final`, 'result.json'), JSON.stringify(e.result));
      const used = usedStudies(all.find((x) => x.id === q)!.expected, e.result);
      const named = namedCheck(all.find((x) => x.id === q)!.expected, e.result);
      return { id: q, namedLabels: named.labels, namedFound: named.found, namedOtherWork: named.otherWork, outcome: e.result.outcome, writerFallback: e.result.report.writerFallback ?? null, studiesFound: used.found.length, studiesCited: used.cited.length,
        foundNotCited: used.found.filter((s) => !used.cited.includes(s)), costUsd: e.costUsd ?? null, secs: e.secs ?? null };
    });
    const costs = per.map((x) => x.costUsd).filter((x): x is number => x !== null), secs = per.map((x) => x.secs).filter((x): x is number => x !== null);
    const code = {
      reports: qs.length, completed: per.filter((x) => x.outcome === 'complete').length,
      fallbackEffortLow: per.filter((x) => x.writerFallback === 'effort_low').length, fallbackFirstAnswer: per.filter((x) => x.writerFallback === 'first_answer').length,
      studies: { found: per.reduce((n, x) => n + x.studiesFound, 0), citedOfFound: per.reduce((n, x) => n + x.studiesCited, 0) },
      keyStudyCells: countDir(flat), numberFlags: countFlags(flat),
      namedLabels: sumKeys(per.map((x) => x.namedLabels)), namedFoundCheck: sumKeys(per.map((x) => x.namedFound)),
      meanCostUsd: costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : null, meanSecs: secs.length ? secs.reduce((a, b) => a + b, 0) / secs.length : null,
      perQuestion: per,
    };
    writeFileSync(join(out, 'code.json'), JSON.stringify(code, null, 1) + '\n');
    console.log(`${code.completed}/${code.reports} complete; studies cited ${code.studies.citedOfFound}/${code.studies.found}; rows ${JSON.stringify(code.keyStudyCells.total)}; flags ${code.numberFlags.flags}`);
  } else if (cmd === 'tally') {
    const labelsFile = flag('--labels');
    if (!labelsFile) throw new Error('tally needs --labels');
    const label = new Map(jsonl<{ id: string; label: string | null }>(labelsFile).map((l) => [l.id, l.label]));
    const key = jsonl<{ id: string; question: string }>(join(out, '.private', 'key.jsonl'));
    const all = loadQuestions().questions;
    const perQuestion = qs.map((q) => {
      const e = readEntry(join(reports, `${q}.json`));
      const mine = key.filter((k) => k.question === q).map((k) => label.get(k.id));
      const answered = mine.filter((l): l is string => l !== null && l !== undefined);
      const used = usedStudies(all.find((x) => x.id === q)!.expected, e.result);
      return { id: q, sentences: e.result.sentences.length, cited: mine.length, answered: answered.length,
        supported: answered.filter((l) => l === 'supported').length, partly: answered.filter((l) => l === 'partly').length,
        notSupported: answered.filter((l) => l === 'not').length,
        studiesFound: used.found.length, studiesCited: used.cited.length, foundNotCited: used.found.filter((s) => !used.cited.includes(s)),
        outcome: e.result.outcome, writerFallback: e.result.report.writerFallback ?? null, costUsd: e.costUsd ?? null, secs: e.secs ?? null };
    });
    const sum = (k: 'answered' | 'supported' | 'partly' | 'notSupported' | 'studiesFound' | 'studiesCited' | 'cited') => perQuestion.reduce((n, x) => n + x[k], 0);
    const flat = join(out, '.private', 'flat');
    mkdirSync(flat, { recursive: true });
    for (const q of qs) writeFileSync(join(flat, `${q}.json`), readFileSync(join(reports, `${q}.json`)));
    const costs = perQuestion.map((x) => x.costUsd).filter((x): x is number => x !== null), secs = perQuestion.map((x) => x.secs).filter((x): x is number => x !== null);
    const tally = {
      instrument: 'sources', reports: qs.length,
      supported: { k: sum('supported'), n: sum('answered'), share: sum('supported') / sum('answered'), range: wilson(sum('supported'), sum('answered')) },
      partly: sum('partly'), notSupported: sum('notSupported'), unanswered: sum('cited') - sum('answered'),
      studies: { found: sum('studiesFound'), citedOfFound: sum('studiesCited') },
      keyStudyCells: countDir(flat), numberFlags: countFlags(flat),
      completed: perQuestion.filter((x) => x.outcome === 'complete').length, writerFallbacks: perQuestion.filter((x) => x.writerFallback).length,
      fallbackEffortLow: perQuestion.filter((x) => x.writerFallback === 'effort_low').length, fallbackFirstAnswer: perQuestion.filter((x) => x.writerFallback === 'first_answer').length,
      meanCostUsd: costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : null, meanSecs: secs.length ? secs.reduce((a, b) => a + b, 0) / secs.length : null,
      perQuestion: perQuestion.map(({ foundNotCited, ...x }) => ({ ...x, foundNotCited })),
    };
    writeFileSync(join(out, 'tally.json'), JSON.stringify(tally, null, 1) + '\n');
    console.log(`supported ${tally.supported.k}/${tally.supported.n}; studies found ${tally.studies.found}, cited ${tally.studies.citedOfFound}; key cells ${JSON.stringify(tally.keyStudyCells.total)}; flags ${tally.numberFlags.flags}`);
  } else throw new Error('pairs | tally');
}
