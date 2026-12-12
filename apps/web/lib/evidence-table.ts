// The facts behind the evidence table, computed from the task's own data: which sources the report cites, how
// many sentences cite each, and each trial's registry facts. Nothing here is a grade or a model's opinion.
import type { Source, SourceCard, TaskView } from './contract';
import { formatPhase, formatRegistryValue } from './evidence';

const CITATION = /\[(P\d+)\]\(/g;
const SENTENCE_END = /(?<=[.!?]["”’')\]]*)\s+(?=[A-Z0-9“"‘([])/;

/** The report's sentences (table rows count as one each), without the closing Sources list. */
export function reportSentences(markdown: string): string[] {
  const body = markdown.split(/^##\s+Sources\s*$/m)[0] ?? '';
  return body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && !/^\|?\s*:?-{3,}/.test(line))
    .flatMap((line) => (line.startsWith('|') ? [line] : line.split(SENTENCE_END)));
}

/** Passage ids cited in each sentence, in order. */
export function citationsPerSentence(markdown: string): string[][] {
  return reportSentences(markdown)
    .map((sentence) => [...new Set([...sentence.matchAll(CITATION)].map((m) => m[1]!))])
    .filter((ids) => ids.length > 0);
}

export type TrialResults =
  | { kind: 'posted'; date: string }
  | { kind: 'none'; monthsSinceCompletion?: number }
  | { kind: 'not_due' }
  | { kind: 'unknown' };

const ENDED = new Set(['COMPLETED', 'TERMINATED']);

/**
 * Whether a trial's results are posted, by Valyu's copy of the registry. A missing results date counts as "none
 * posted" only when the trial has ended and a field Valyu sends after it (phase) is present, so the record was not
 * cut short before it. Months are counted to `asOf`, the time of the report, not today.
 */
export function trialResults(card: Extract<SourceCard, { kind: 'trial' }>, asOf: Date): TrialResults {
  if (card.resultsFirstPosted) return { kind: 'posted', date: card.resultsFirstPosted };
  const status = card.overallStatus?.toUpperCase();
  if (!status || !card.phase) return { kind: 'unknown' };
  if (!ENDED.has(status)) return { kind: 'not_due' };
  const completed = card.completionDate ? new Date(`${card.completionDate.length === 7 ? `${card.completionDate}-01` : card.completionDate}T00:00:00Z`) : undefined;
  if (!completed || Number.isNaN(completed.getTime())) return { kind: 'none' };
  const months = (asOf.getUTCFullYear() - completed.getUTCFullYear()) * 12 + (asOf.getUTCMonth() - completed.getUTCMonth());
  return { kind: 'none', monthsSinceCompletion: Math.max(0, months) };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2016-11-11" → "Nov 2016"; "2030-04" → "Apr 2030"; "2026" → "2026". */
export function shortDate(value?: string): string | undefined {
  const match = value?.match(/^(\d{4})(?:-(\d{2}))?/);
  if (!match) return undefined;
  const month = match[2] ? MONTHS[Number(match[2]) - 1] : undefined;
  return month ? `${month} ${match[1]}` : match[1];
}

/** "FOURIER" from the card, else the registry title's own prefix ("ODYSSEY Outcomes: Evaluation of ..."). */
export function trialName(source: Source): string | undefined {
  if (source.card.kind !== 'trial') return undefined;
  if (source.card.acronym) return source.card.acronym;
  const prefix = source.title.split(':')[0]?.trim();
  return prefix && prefix.length <= 40 && prefix !== source.title ? prefix : undefined;
}

export interface EvidenceRow {
  source: Source;
  /** Sentences in the report that cite this source. */
  citedIn: number;
  /** Its passages the report cites, in report order. */
  passageIds: string[];
  name: string;
  detail?: string;
  phase?: string;
  size?: string;
  status?: string;
  results?: TrialResults;
  date?: string;
}

function phaseRank(phase?: string): number {
  const digits = phase?.match(/\d/g);
  return digits ? Math.max(...digits.map(Number)) : 0;
}

function lastNames(authors?: string[]): string | undefined {
  const first = authors?.[0]?.trim().split(/\s+/).pop();
  if (!first) return undefined;
  return authors!.length > 1 ? `${first} et al.` : first;
}

/** One row per source the report cites: trials first (highest phase first), then papers and preprints (newest first), then the rest. */
export function evidenceRows(task: TaskView): EvidenceRow[] {
  const sources = task.sources ?? [];
  const sourceOf = new Map(sources.flatMap((s) => s.passages.map((p) => [p.id, s] as const)));
  const sentences = citationsPerSentence(task.report?.markdown ?? '');
  const asOf = new Date(task.finishedAt ?? task.createdAt);
  const rows = new Map<string, EvidenceRow & { firstAt: number }>();

  const trialByNct = new Map(sources.flatMap((s) => (s.card.kind === 'trial' ? [[s.card.nctId, s] as const] : [])));
  sentences.forEach((ids, at) => {
    const seen = new Set<string>();
    for (const id of ids) {
      const source = sourceOf.get(id);
      if (!source) continue;
      let row = rows.get(source.id);
      if (!row) {
        row = { ...describe(source, asOf), ...linkedTrialFacts(source, trialByNct, asOf), source, citedIn: 0, passageIds: [], firstAt: at };
        rows.set(source.id, row);
      }
      if (!row.passageIds.includes(id)) row.passageIds.push(id);
      if (!seen.has(source.id)) { row.citedIn += 1; seen.add(source.id); }
    }
  });

  const group = (r: EvidenceRow) => (r.source.card.kind === 'trial' ? 0 : r.source.card.kind === 'paper' || r.source.card.kind === 'preprint' ? 1 : 2);
  const dateOf = (r: EvidenceRow) => ('publicationDate' in r.source.card ? r.source.card.publicationDate : undefined) ?? r.source.publicationDate ?? '';
  return [...rows.values()]
    .sort((a, b) => group(a) - group(b)
      || (group(a) === 0 ? phaseRank(b.phase) - phaseRank(a.phase) : 0)
      || (group(a) === 1 ? dateOf(b).localeCompare(dateOf(a)) : 0)
      || a.firstAt - b.firstAt)
    .map(({ firstAt: _firstAt, ...row }) => row);
}

function describe(source: Source, asOf: Date): Omit<EvidenceRow, 'source' | 'citedIn' | 'passageIds'> {
  const card = source.card;
  switch (card.kind) {
    case 'trial': {
      const status = card.overallStatus?.toUpperCase();
      return {
        name: trialName(source) ?? source.title,
        detail: card.nctId,
        phase: card.phase ? formatPhase(card.phase) : undefined,
        size: card.enrollmentCount === undefined ? undefined
          : `${card.enrollmentCount.toLocaleString('en-GB')}${card.enrollmentType === 'estimated' ? ' (planned)' : ''}`,
        status: card.overallStatus ? formatRegistryValue(card.overallStatus) : undefined,
        results: trialResults(card, asOf),
        date: card.completionDate ? `${status && ENDED.has(status) ? 'Ended' : 'Ends'} ${shortDate(card.completionDate)}` : undefined,
      };
    }
    case 'paper':
    case 'preprint':
      return {
        name: source.title,
        detail: lastNames(card.authors),
        date: card.publicationDate ? shortDate(card.publicationDate) : undefined,
      };
    default:
      return { name: source.title, detail: hostname(source.url) };
  }
}

/**
 * A paper or web page that registers a trial (research links it by the registration statement in its own text)
 * takes that trial's registry facts when the trial is among the sources, and names the trial either way.
 */
function linkedTrialFacts(source: Source, trialByNct: Map<string, Source>, asOf: Date): Partial<EvidenceRow> {
  if (source.card.kind === 'trial' || !source.trialNctId) return {};
  const trial = trialByNct.get(source.trialNctId);
  const own = describe(source, asOf);
  if (!trial) return { detail: [own.detail, `linked trial ${source.trialNctId}`].filter(Boolean).join(' · ') };
  const facts = describe(trial, asOf);
  return {
    detail: [own.detail, `linked trial ${facts.name} ${source.trialNctId}`].filter(Boolean).join(' · '),
    phase: facts.phase, size: facts.size, status: facts.status, results: facts.results,
  };
}

function hostname(url: string): string | undefined {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return undefined; }
}
