// The facts behind the evidence table, computed from the task's own data: which sources the report cites, how
// many sentences cite each, and each trial's registry facts. Nothing here is a grade or a model's opinion.
import type { Source, SourceCard, TaskView } from './contract';
import { cleanSource, formatPhase, formatRegistryValue, realAuthors } from './evidence';

const CITATION = /\[(P\d+)\]\(/g;
const SENTENCE_END = /(?<=[.!?]["”’')\]]*)\s+(?=[A-Z0-9“"‘([])/;

/** Level-2 sections that list things rather than claim them: their links are not citations of evidence. */
const NOT_CLAIMS = /^##\s+(Looked for, not found|Gaps in the evidence)\s*$/im;

/**
 * The report's sentences (table rows count as one each), without the closing Sources list and without a
 * "Looked for, not found" section, wherever it sits: a record listed there is a gap, not evidence relied on.
 */
export function reportSentences(markdown: string): string[] {
  const beforeSources = markdown.split(/^##\s+Sources\s*$/m)[0] ?? '';
  const body = beforeSources
    .split(/^(?=##\s)/m)
    .filter((section) => !NOT_CLAIMS.test(section.split('\n')[0] ?? ''))
    .join('');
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
  if (card.resultsFirstPosted && /^\d{4}/.test(card.resultsFirstPosted)) return { kind: 'posted', date: card.resultsFirstPosted };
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
  const acronym = source.card.acronym?.trim();
  if (acronym && !/^(N\/A|None|null)$/i.test(acronym)) return acronym;
  const title = cleanTitle(source.title);
  const prefix = title.split(':')[0]?.trim();
  return prefix && prefix.length <= 40 && prefix !== title ? prefix : undefined;
}

/** Each trial's name by registry number, from the trial records the task holds. */
export function trialNamesByNct(sources: Source[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const s of sources) {
    const name = s.card.kind === 'trial' ? trialName(s) : undefined;
    if (name && s.card.kind === 'trial' && s.card.nctId && !names.has(s.card.nctId)) names.set(s.card.nctId, name);
  }
  return names;
}

/** A cited paper or page that reports a trial in the table, shown under that trial's row. */
export interface ReportedIn {
  source: Source;
  name: string;
  detail?: string;
  citedIn: number;
  passageIds: string[];
}

export interface EvidenceRow {
  source: Source;
  /** Sentences in the report that cite this source, or any paper or page listed under it. */
  citedIn: number;
  /** The cited passages of this source and of everything under it, in report order. */
  passageIds: string[];
  /** Whether the report cites this source's own passages (a trial row may be there only for its papers). */
  ownCited: boolean;
  /** Papers and pages that report this trial (they state its registration number), cited by the report. */
  reportedIn: ReportedIn[];
  name: string;
  detail?: string;
  phase?: string;
  size?: string;
  status?: string;
  results?: TrialResults;
  date?: string;
}

const SITE_SUFFIX = /\s+[-–]\s+(PMC|PubMed|ScienceDirect|Europe PMC|NCBI|Wiley Online Library|SpringerLink|Semantic Scholar|ResearchGate)\s*$/i;

/**
 * A page title without the site's name around it: "Alirocumab and Outcomes … | New England Journal of Medicine"
 * → "Alirocumab and Outcomes …". Also drops a leading "N/A:" and a title that repeats itself. Pipes are cut only
 * from the end and only when what is left is still a title, since a scientific title almost never uses one.
 */
export function cleanTitle(title: string): string {
  let t = plainMath(title.trim()).replace(/^N\/A\s*[:\-–]\s*/i, '');
  for (;;) {
    const cut = t.lastIndexOf(' | ');
    if (cut < 15 || t.length - cut > 80) break;
    t = t.slice(0, cut).trim();
  }
  t = t.replace(SITE_SUFFIX, '').trim();
  const half = t.match(/^(.{20,}?)[.\s]+\1\.?$/);
  return half ? half[1]! : t;
}

const SUB: Record<string, string> = Object.fromEntries([...'0123456789+-=()aehijklmnoprstuvx'].map((c, i) => [c, [...'₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ'][i]!]));
const SUP: Record<string, string> = Object.fromEntries([...'0123456789+-=()in'].map((c, i) => [c, [...'⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁱⁿ'][i]!]));

/** Inline TeX in a title, as arXiv gives it ("Pb$_{10-x}$Cu$_x$"), as plain text: "Pb₁₀₋ₓCuₓ". A sub- or superscript
 *  with a character Unicode has no small form for stays inline; once a title has TeX, a stray "$" (a title cut short) is dropped. */
export function plainMath(title: string): string {
  if (!/\$[^$]*[_^\\][^$]*\$/.test(title)) return title; // no TeX: a "$" is a dollar
  const script = (s: string, map: Record<string, string>) => ([...s].every((c) => map[c]) ? [...s].map((c) => map[c]).join('') : s);
  return title
    .replace(/\$([^$]*)\$/g, (_, math: string) => math
      .replace(/([_^])(?:\{([^{}]*)\}|(\S))/g, (__, kind: string, group?: string, one?: string) => script(group ?? one ?? '', kind === '_' ? SUB : SUP))
      .replace(/[{}\\]/g, ''))
    .replace(/\$/g, '');
}

/** The same, for the link texts of a Markdown list (the report's numbered Sources): for display only, so the page
 *  shows a title one way wherever it appears. The Markdown the API returns, and its copy, keep the provider's title. */
export function plainMathInLinks(markdown: string): string {
  return markdown.replace(/\[([^\]]*)\]\(/g, (_, text: string) => `[${plainMath(text)}](`);
}

/** How many sources the report cites: each row's own source when cited, plus the papers listed under it. */
export function citedSourceCount(rows: EvidenceRow[]): number {
  return rows.reduce((n, r) => n + (r.ownCited ? 1 : 0) + r.reportedIn.length, 0);
}

function phaseRank(phase?: string): number {
  const digits = phase?.match(/\d/g);
  return digits ? Math.max(...digits.map(Number)) : 0;
}

/** "Horby et al."; a group author ("RECOVERY Collaborative Group") is named whole, not as "Group". */
function lastNames(given?: string[]): string | undefined {
  const authors = realAuthors(given);
  const lead = authors[0];
  if (!lead) return undefined;
  const name = /\b(group|collaborat\w*|investigators|consortium|committee|team)\b/i.test(lead) ? lead : lead.split(/\s+/).pop()!;
  return authors.length > 1 ? `${name} et al.` : name;
}

/**
 * One row per cited source, except that a cited paper or page stating a trial's registration number is listed
 * under that trial's row when the trial is among the sources, so a trial appears once with its registry facts.
 * Order: trials first (highest phase first), then papers and preprints (newest first), then the rest.
 */
export function evidenceRows(task: TaskView): EvidenceRow[] {
  const sources = (task.sources ?? []).map(cleanSource);
  const sourceOf = new Map(sources.flatMap((s) => s.passages.map((p) => [p.id, s] as const)));
  const sentences = citationsPerSentence(task.report?.markdown ?? '');
  const asOf = new Date(task.finishedAt ?? task.createdAt);
  const rows = new Map<string, EvidenceRow & { firstAt: number }>();

  const trialByNct = new Map(sources.flatMap((s) => (s.card.kind === 'trial' ? [[s.card.nctId, s] as const] : [])));
  const rowFor = (source: Source, at: number) => {
    let row = rows.get(source.id);
    if (!row) {
      row = { ...describe(source, asOf), ...linkedTrialFacts(source, trialByNct, asOf), source, citedIn: 0, passageIds: [], ownCited: false, reportedIn: [], firstAt: at };
      rows.set(source.id, row);
    }
    return row;
  };
  sentences.forEach((ids, at) => {
    const countedRows = new Set<string>();
    const countedReports = new Set<string>();
    for (const id of ids) {
      const source = sourceOf.get(id);
      if (!source) continue;
      const trial = source.card.kind !== 'trial' && source.trialNctId ? trialByNct.get(source.trialNctId) : undefined;
      const row = rowFor(trial ?? source, at);
      if (!row.passageIds.includes(id)) row.passageIds.push(id);
      if (!countedRows.has(row.source.id)) { row.citedIn += 1; countedRows.add(row.source.id); }
      if (!trial) { row.ownCited = true; continue; }
      let entry = row.reportedIn.find((r) => r.source.id === source.id);
      if (!entry) {
        entry = { source, name: cleanTitle(source.title), detail: describe(source, asOf).detail, citedIn: 0, passageIds: [] };
        row.reportedIn.push(entry);
      }
      if (!entry.passageIds.includes(id)) entry.passageIds.push(id);
      if (!countedReports.has(source.id)) { entry.citedIn += 1; countedReports.add(source.id); }
    }
  });

  const group = (r: EvidenceRow) => (r.source.card.kind === 'trial' ? 0 : r.source.card.kind === 'paper' || r.source.card.kind === 'preprint' ? 1 : 2);
  const dateOf = (r: EvidenceRow) => ('publicationDate' in r.source.card ? r.source.card.publicationDate : undefined) ?? r.source.publicationDate ?? '';
  return [...rows.values()]
    .sort((a, b) => group(a) - group(b)
      // Trials: the ones the report leans on most first, then by phase (phase 4 is post-approval, not stronger).
      || (group(a) === 0 ? b.citedIn - a.citedIn || phaseRank(b.phase) - phaseRank(a.phase) : 0)
      || (group(a) === 1 ? dateOf(b).localeCompare(dateOf(a)) : 0)
      || a.firstAt - b.firstAt)
    .map(({ firstAt: _firstAt, ...row }) => row);
}

function describe(source: Source, asOf: Date): Omit<EvidenceRow, 'source' | 'citedIn' | 'passageIds' | 'ownCited' | 'reportedIn'> {
  const card = source.card;
  switch (card.kind) {
    case 'trial': {
      const status = card.overallStatus?.toUpperCase();
      return {
        name: trialName(source) ?? cleanTitle(source.title),
        detail: card.nctId,
        phase: card.phase ? formatPhase(card.phase) : undefined,
        size: card.enrollmentCount === undefined ? undefined
          : `${card.enrollmentCount.toLocaleString('en-GB')} ${card.enrollmentType === 'estimated' ? 'planned' : 'enrolled'}`,
        status: card.overallStatus ? formatRegistryValue(card.overallStatus) : undefined,
        results: trialResults(card, asOf),
        date: card.completionDate ? `${status && ENDED.has(status) ? 'Ended' : 'Ends'} ${shortDate(card.completionDate)}` : undefined,
      };
    }
    case 'paper':
    case 'preprint':
      return {
        name: cleanTitle(source.title),
        detail: lastNames(card.authors),
        date: card.publicationDate ? shortDate(card.publicationDate) : undefined,
      };
    default:
      return { name: cleanTitle(source.title), detail: hostname(source.url) };
  }
}

/**
 * A paper or web page that registers a trial (the research step links it by the registration statement in its own text)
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

const KIND_PLURAL: Record<string, [string, string]> = {
  registry_record: ['registry record', 'registry records'],
  trial_linked_paper: ['paper listed in a trial’s registry record', 'papers listed in trial registry records'],
  journal_paper: ['journal paper', 'journal papers'],
  preprint: ['preprint', 'preprints'],
  drug_label: ['drug label', 'drug labels'],
  patent: ['patent', 'patents'],
  compound_record: ['compound record', 'compound records'],
  web: ['web page', 'web pages'],
  paper: ['paper', 'papers'],
  trial: ['registry record', 'registry records'],
};

/**
 * The cited sources counted by kind, most first: "9 preprints, 4 journal papers, 1 registry record". The same
 * sources the table lists (a trial's linked papers count as papers), so the line and the table always agree.
 */
export function citedKinds(rows: EvidenceRow[]): string[] {
  const counts = new Map<string, number>();
  const add = (s: Source) => {
    const key = s.tier && KIND_PLURAL[s.tier] ? s.tier : s.card.kind;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  for (const r of rows) {
    if (r.ownCited) add(r.source);
    for (const p of r.reportedIn) add(p.source);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([key, n]) => {
      const [one, many] = KIND_PLURAL[key] ?? [key, `${key}s`];
      return `${n} ${n === 1 ? one : many}`;
    });
}

/** The report without its closing "## Sources" list, and that list (the page shows it folded, under the table). */
/** Each cited passage's source number, read from the report's own numbered Sources list
 *  ("3. [Title](url). Venue, 2022. Cited as P24, P25."), so the page and that list never disagree. */
export interface SourceNumbers {
  byPassage: Map<string, number>;
  total: number;
  /** The list's first source cited by more than one passage, for the key above the report. */
  example?: { n: number; ids: string[] };
}

export function sourceNumbers(sources?: string): SourceNumbers {
  const byPassage = new Map<string, number>();
  let total = 0;
  let example: SourceNumbers['example'];
  for (const line of (sources ?? '').split('\n')) {
    const item = /^(\d+)\.\s/.exec(line);
    if (!item) continue;
    const n = Number(item[1]);
    total = Math.max(total, n);
    const cited = /\bCited as (P\d+(?:,\s*P\d+)*)\./.exec(line);
    if (!cited) continue;
    const ids = cited[1]!.split(/,\s*/);
    for (const id of ids) if (!byPassage.has(id)) byPassage.set(id, n);
    if (!example && ids.length > 1) example = { n, ids };
  }
  return { byPassage, total, example };
}

/** "P24 and P25", "P105, P106 and P107", "P1, P5 and 3 more". */
export function listPassageIds(ids: string[]): string {
  if (ids.length <= 1) return ids.join('');
  if (ids.length === 2) return `${ids[0]} and ${ids[1]}`;
  if (ids.length === 3) return `${ids[0]}, ${ids[1]} and ${ids[2]}`;
  return `${ids.slice(0, 2).join(', ')} and ${ids.length - 2} more`;
}

export function splitSources(markdown: string): { body: string; sources?: string } {
  const match = /^##\s+Sources\s*$/m.exec(markdown);
  if (!match) return { body: markdown };
  return { body: markdown.slice(0, match.index).trimEnd(), sources: markdown.slice(match.index) };
}
