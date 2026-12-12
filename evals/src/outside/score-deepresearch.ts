/* eslint-disable no-console -- a command-line script: its printed summary is the point */
// Scores Valyu DeepResearch's reports with the same code as ours:
// - expected studies found: the identity match over its cited sources (url, DOI);
// - sentence pairs for the same blind readers and judge: each sentence with the excerpts Valyu gives for the sources
//   it cites. Not like for like: those excerpts are shorter than our writer's passages, so a sentence can look
//   unsupported only because its excerpt is short. The page says so.
//   node src/outside/score-deepresearch.ts runs/deepresearch-heldout-1
// Writes <run>/.private/pairs.jsonl (publishers' text, git-ignored) and <run>/studies.json.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadQuestions } from '../questions/load.ts';
import { studiesFound } from '../retrieval/score.ts';
import type { ResultLike } from '../retrieval/identity.ts';
import type { JudgeInput } from '../judge/judge.ts';

type DrSource = { source_id?: string; url?: string; doi?: string; snippet?: string; locations?: unknown; title?: string };
export type DrSentence = { text: string; cited: string[] };

const MARKER = /\[\[(\d+)\]\]\([^)]*\)/g;

/** Report sentences with the source ids they cite. Headings, tables and list markers are not sentences. */
export function sentencesOf(markdown: string): DrSentence[] {
  const out: DrSentence[] = [];
  for (const block of markdown.split(/\n\s*\n/)) {
    const lines = block.split('\n').filter((l) => !/^\s*(#|\||---)/.test(l));
    const text = lines.map((l) => l.replace(/^\s*([-*]|\d+\.)\s+/, '')).join(' ').trim();
    if (!text) continue;
    for (const raw of text.split(/(?<=[.!?])\s+(?=[A-Z*(])/)) {
      const cited = [...raw.matchAll(MARKER)].map((m) => m[1]!);
      const clean = raw.replace(MARKER, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').replace(/\s+([.,;:])/g, '$1').trim();
      if (clean.length >= 20) out.push({ text: clean, cited: [...new Set(cited)] });
    }
  }
  return out;
}

/** The excerpts Valyu gives for a source (its `locations`, else its snippet). */
export function excerptsOf(s: DrSource): string {
  let locations: unknown = s.locations;
  if (typeof locations === 'string') {
    try {
      locations = JSON.parse(locations.replace(/'/g, '"'));
    } catch {
      locations = [];
    }
  }
  const parts = Array.isArray(locations) ? locations.map((l) => String((l as { excerpt?: unknown }).excerpt ?? '')).filter(Boolean) : [];
  return (parts.length ? parts.join('\n…\n') : (s.snippet ?? '')).trim();
}

const DOI_IN_URL = /10\.\d{4,9}\/[^\s?#]+/i;
export const resultOf = (s: DrSource): ResultLike => ({ url: s.url, doi: s.doi ?? DOI_IN_URL.exec(s.url ?? '')?.[0] });

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const run = process.argv[2];
  if (!run) throw new Error('usage: node src/outside/score-deepresearch.ts <run folder>');
  const questions = new Map(loadQuestions().questions.map((q) => [q.id, q]));
  const reach = JSON.parse(readFileSync(new URL('../../questions/reachability.json', import.meta.url), 'utf8')) as { studies: { question: string; study: string; reachable: boolean }[] };
  const unreachable = new Set(reach.studies.filter((x) => !x.reachable).map((x) => `${x.question}|${x.study}`));
  const pairs: JudgeInput[] = [];
  const studies: Record<string, unknown>[] = [];
  for (const file of readdirSync(join(run, '.private')).filter((f) => /^q\d+\.json$/i.test(f)).sort()) {
    const qid = file.replace(/\.json$/, '');
    const d = JSON.parse(readFileSync(join(run, '.private', file), 'utf8')) as { status?: string; output?: string; sources?: DrSource[]; created_at?: string; completed_at?: string; cost_credits?: number };
    const sources = new Map((d.sources ?? []).map((s) => [String(s.source_id), s]));
    const q = questions.get(qid)!;
    const r = studiesFound(q.expected ?? [], [...sources.values()].map(resultOf));
    // Valyu's own timestamps: the task's time on their side, from creation to completion.
    const secs = d.created_at && d.completed_at ? Math.round((Date.parse(d.completed_at) - Date.parse(d.created_at)) / 1000) : null;
    studies.push({
      questionId: qid, status: d.status, nSources: sources.size, found: r.found, missed: r.missed,
      // Studies no Valyu search could reach (questions/reachability.json) leave the denominator, as they do for ours.
      unreachable: (q.expected ?? []).filter((e) => unreachable.has(`${qid}|${e.study}`)).map((e) => e.study),
      secs, credits: d.cost_credits ?? null, reportChars: (d.output ?? '').length,
    });
    if (d.status !== 'completed' || typeof d.output !== 'string') continue;
    sentencesOf(d.output).forEach((s, i) => {
      const passages = s.cited.map((id) => ({ id: `S${id}`, text: excerptsOf(sources.get(id) ?? {}) })).filter((p) => p.text);
      if (passages.length) pairs.push({ id: `dr-${qid}-${String(i + 1).padStart(3, '0')}`, sentence: s.text, passages });
    });
  }
  writeFileSync(join(run, '.private', 'pairs.jsonl'), pairs.map((p) => JSON.stringify(p)).join('\n') + '\n');
  writeFileSync(join(run, 'studies.json'), JSON.stringify(studies, null, 1) + '\n');
  const n = (k: string) => studies.reduce((t, s) => t + (s[k] as string[]).length, 0);
  const foundReachable = studies.reduce((t, s) => t + (s.found as string[]).filter((x) => !(s.unreachable as string[]).includes(x)).length, 0);
  const secs = studies.map((s) => s.secs as number | null).filter((x): x is number => x !== null).sort((a, b) => a - b);
  const summary = {
    nReports: studies.length, completed: studies.filter((s) => s.status === 'completed').length, citedSentences: pairs.length,
    found: n('found'), expected: n('found') + n('missed'), foundReachable, expectedReachable: n('found') + n('missed') - n('unreachable'),
    credits: studies.reduce((t, s) => t + ((s.credits as number | null) ?? 0), 0), medianSecs: secs[Math.floor(secs.length / 2)] ?? null,
    minSecs: secs[0] ?? null, maxSecs: secs.at(-1) ?? null,
  };
  writeFileSync(join(run, 'summary.json'), JSON.stringify(summary, null, 1) + '\n');
  console.log(JSON.stringify(summary));
}
