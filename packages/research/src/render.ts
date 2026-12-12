import type { AsOf, DateRange, NamedStudy, PipelineResult, Report, SearchRecord, Source, SourceFamily, WrittenSentence } from '@research-service/shared';
import { checkSentences, citedIds, reliableDate, sourceYears, stripCitations, trialFlags, type CheckResult } from './check.ts';
import { FAMILY_SEARCH } from './families.ts';

export interface RenderInput {
  sentences: WrittenSentence[];
  headings: string[];
  /** Every source held, cited or not: uncited registry records with no results are listed as looked for, not found. */
  sources: Source[];
  /** The complete_partial note, for the user. */
  note?: string;
  /** The user's question: a name in it ('AlphaFold 3') vouches for the number in that name. */
  question?: string;
  /** The searches run, for the "as of" line and report.asOf. Without them (or searchedAt) both are left out. */
  searches?: Pick<SearchRecord, 'family' | 'status'>[];
  /** When retrieval ended (ISO time). */
  searchedAt?: string;
  /** The user's date range, if set. */
  dateRange?: DateRange;
  /** The studies the system set out to find (research's statuses); a found one the report cites becomes found_cited. */
  namedStudies?: NamedStudy[];
}

/** found_not_cited becomes found_cited when the report cites a passage of one of the study's sources. */
export function markCited(studies: NamedStudy[], sentences: WrittenSentence[], sources: Source[]): NamedStudy[] {
  const sourceOf = new Map<string, string>();
  for (const s of sources) for (const p of s.passages) sourceOf.set(p.id, s.id);
  const cited = new Set(sentences.flatMap((s) => citedIds(s).flatMap((id) => (sourceOf.has(id) ? [sourceOf.get(id)!] : []))));
  return studies.map((n) =>
    (n.status === 'found_not_cited' || n.status === 'found_cited') ? { ...n, status: n.sourceIds.some((id) => cited.has(id)) ? 'found_cited' : 'found_not_cited' } : n,
  );
}
const PREPRINT_SERVER: Readonly<Record<string, string>> = {
  'valyu/valyu-arxiv': 'arXiv',
  'valyu/valyu-biorxiv': 'bioRxiv',
  'valyu/valyu-medrxiv': 'medRxiv',
  'valyu/valyu-chemrxiv': 'ChemRxiv',
};
const COMPOUND_DB: Readonly<Record<string, string>> = { 'valyu/valyu-chembl': 'ChEMBL', 'valyu/valyu-pubchem': 'PubChem' };

/** A URL safe inside Markdown's (...): spaces, brackets and angle brackets percent-encoded (Lancet URLs hold "(22)"). */
export function markdownUrl(url: string): string {
  return url.replace(/[ ()<>[\]]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}

const SITE_SUFFIX = /\s+[-–]\s+(PMC|PubMed|ScienceDirect|Europe PMC|NCBI|Wiley Online Library|SpringerLink|Semantic Scholar|ResearchGate)\s*$/i;

/**
 * A page title without the site's name around it: "Alirocumab and Outcomes … | New England Journal of Medicine"
 * → "Alirocumab and Outcomes …". Also drops a leading "N/A:" and a title that repeats itself. The same rule as the
 * web app's cleanTitle (apps/web/lib/evidence-table.ts), so the report and the page name a source alike.
 */
export function cleanTitle(title: string): string {
  let t = title.trim().replace(/^N\/A\s*[:\-–]\s*/i, '');
  for (;;) {
    const cut = t.lastIndexOf(' | ');
    if (cut < 15 || t.length - cut > 80) break;
    t = t.slice(0, cut).trim();
  }
  t = t.replace(SITE_SUFFIX, '').trim();
  const half = t.match(/^(.{20,}?)[.\s]+\1\.?$/);
  return half ? half[1]! : t;
}

/** Link text with Markdown's brackets escaped. */
function linkText(text: string): string {
  return text.replace(/([[\]\\])/g, '\\$1').replace(/\s+/g, ' ').trim();
}

/** Where a source comes from, in words: "PubMed", "medRxiv preprint", "ClinicalTrials.gov NCT03574597", a domain. */
export function venue(s: Source): string {
  const c = s.card;
  switch (c.kind) {
    case 'paper':
      return 'PubMed';
    case 'preprint':
      return `${PREPRINT_SERVER[s.source] ?? 'Preprint'} preprint, not peer reviewed`;
    case 'trial':
      return `ClinicalTrials.gov ${c.nctId}`;
    case 'patent':
      return `Patent ${/^[A-Z]{2}/.test(c.patentNumber) ? c.patentNumber : `${c.country ?? ''} ${c.patentNumber}`.trim()}`;
    case 'drug_label':
      return 'DailyMed drug label';
    case 'web':
      return /(^|\.)pubmed\.ncbi\.nlm\.nih\.gov$/i.test(c.domain) ? 'PubMed' : /(^|\.)pmc\.ncbi\.nlm\.nih\.gov$/i.test(c.domain) ? 'PubMed Central' : c.domain;
    case 'other':
      return COMPOUND_DB[s.source] ?? s.source;
  }
}

/** The year, where the date can be trusted (most web pages carry the crawl date). */
function year(s: Source): string | undefined {
  return /^(\d{4})/.exec(reliableDate(s) ?? '')?.[1];
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** '2026-11-17' → 'November 2026'; '2026' → '2026'. */
function monthYear(date: string): string {
  const m = /^(\d{4})(?:-(\d{2}))?/.exec(date);
  if (!m) return date;
  const month = m[2] ? MONTHS[Number(m[2]) - 1] : undefined;
  return month ? `${month} ${m[1]}` : m[1]!;
}

/** '2026-12-12' → '12 December 2026'. */
function dayMonthYear(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : date;
}

const FAMILY_WORDS: Readonly<Record<SourceFamily, string>> = {
  papers: 'PubMed',
  preprints: 'preprint servers',
  trials: 'ClinicalTrials.gov',
  web: 'the web',
  patents: 'patents',
  drug_labels: 'DailyMed drug labels',
  compounds: 'ChEMBL and PubChem',
};

function listWords(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** The newest trusted date among these sources (YYYY, YYYY-MM or YYYY-MM-DD), leaving out registry records (their date is the registration). */
function newestDate(sources: Source[]): string | undefined {
  let newest: string | undefined;
  for (const s of sources) {
    if (s.card.kind === 'trial') continue;
    const d = /^\d{4}(?:-\d{2}(?:-\d{2})?)?/.exec(reliableDate(s) ?? '')?.[0];
    if (d && (!newest || d > newest)) newest = d;
  }
  return newest;
}

/** What was searched and how recent the evidence is, as data (contract item 20c). */
export function buildAsOf(input: Pick<RenderInput, 'searches' | 'searchedAt' | 'dateRange' | 'sources'>): AsOf | undefined {
  const searches = input.searches ?? [];
  if (!searches.length || !input.searchedAt) return undefined;
  const datasets = [...new Set(searches.flatMap((s) => FAMILY_SEARCH[s.family].includedSources ?? ['web']))];
  const newestEvidence = newestDate(input.sources);
  return {
    searchedAt: input.searchedAt,
    searches: searches.length,
    failedSearches: searches.filter((s) => s.status === 'failed').length,
    datasets,
    ...(newestEvidence ? { newestEvidence } : {}),
    ...(input.dateRange && (input.dateRange.from || input.dateRange.to) ? { dateRange: input.dateRange } : {}),
  };
}

/**
 * The "as of" line, from report.asOf: "Searched on 12 December 2026: 9 searches of PubMed, ClinicalTrials.gov and the
 * web. The newest source found is from November 2026; the newest cited, October 2026."
 */
export function asOfLine(asOf: AsOf | undefined, searches: Pick<SearchRecord, 'family'>[], cited: Source[]): string | undefined {
  if (!asOf) return undefined;
  const families = [...new Set(searches.map((s) => s.family))].map((f) => FAMILY_WORDS[f]);
  const range = asOf.dateRange
    ? `, limited to work published ${asOf.dateRange.from ? `from ${dayMonthYear(asOf.dateRange.from)}` : ''}${asOf.dateRange.from && asOf.dateRange.to ? ' ' : ''}${asOf.dateRange.to ? `to ${dayMonthYear(asOf.dateRange.to)}` : ''}`
    : '';
  const parts = [
    `Searched on ${dayMonthYear(asOf.searchedAt)}: ${asOf.searches} ${asOf.searches === 1 ? 'search' : 'searches'} of ${listWords(families)}${range}${asOf.failedSearches ? ` (${asOf.failedSearches} failed)` : ''}.`,
  ];
  if (asOf.newestEvidence) {
    const h = monthYear(asOf.newestEvidence);
    const newestCited = newestDate(cited);
    const c = newestCited ? monthYear(newestCited) : undefined;
    parts.push(
      !c ? `The newest source found is from ${h}.` : c === h ? `The newest source cited is from ${c}, also the newest found.` : `The newest source cited is from ${c}; the newest found, ${h}.`,
    );
  }
  return `*${parts.join(' ')}*`;
}

/** The passage of a registry record that holds its header (status, enrolment), else its first. */
function headerPassage(s: Source) {
  return s.passages.find((p) => /Registry ID:|Status:/.test(p.text)) ?? s.passages[0];
}

/** 'PHASE2, PHASE3' or 'PHASE2|PHASE3' → 'phase 2/3'; 'NA' → undefined. */
function phaseWords(phase?: string): string | undefined {
  const n = phase?.match(/\d/g);
  return n?.length ? `phase ${[...new Set(n)].join('/')}` : phase && /EARLY/i.test(phase) ? 'early phase 1' : undefined;
}

/**
 * The registry records held that have no results posted, one line each, built from the record's own fields and
 * citing it: "DAPA-VO2 (NCT04197635): phase 4, completed, 74 enrolled; no results posted [P75](url)."
 */
/** Studies the task searched for by name that no search returned (item 20b status not_found), one line each. */

function missingStudyLines(studies: NamedStudy[]): string[] {
  return studies
    .filter((n) => n.status === 'not_found')
    .map((n) => {
      const searches = n.searchIds.length === 1 ? '1 search' : `${n.searchIds.length} searches`;
      return `- ${n.name}${n.title ? ` ("${n.title}")` : ''}: not returned by ${searches}.`;
    });
}

/** The section that lists gaps, not claims: the web app skips it when counting citations (contract item 20b). */
export const GAPS_HEADING = 'Gaps in the evidence';

const MONTH_MS = 30.44 * 24 * 3600 * 1000;

/**
 * Completed interventional trials held with no results posted, biggest first, each with the months between its
 * completion date and the search; `others` counts every other held registry record with no results (not completed,
 * observational, or its type not stated), given as one line.
 */
function noResultsLines(held: Source[], searchedAt?: string): { lines: string[]; others: number } {
  const rows: { n: number; line: string }[] = [];
  let others = 0;
  const now = Date.parse(searchedAt ?? '');
  for (const s of held) {
    const c = s.card;
    // Valyu writes "N/A" for an absent date or acronym.
    if (c.kind !== 'trial' || /^\d{4}/.test(c.resultsFirstPosted ?? '')) continue;
    const p = headerPassage(s);
    if (!p) continue;
    const interventional = s.passages.some((q) => /^Study type:\s*INTERVENTIONAL\b/im.test(q.text));
    const done = /^\d{4}(-\d{2}(-\d{2})?)?/.exec(c.completionDate ?? '')?.[0];
    const from = done ? Date.parse(done.length === 4 ? `${done}-12-31` : done.length === 7 ? `${done}-01` : done) : NaN;
    const months = Number.isFinite(from) && Number.isFinite(now) ? Math.floor((now - from) / MONTH_MS) : undefined;
    if (c.overallStatus !== 'COMPLETED' || !interventional || !done || months === undefined || months < 0) {
      others++;
      continue;
    }
    const acronym = c.acronym?.trim();
    const name = acronym && !/^N\/A$/i.test(acronym) ? acronym : cleanTitle(s.title);
    const facts = [
      phaseWords(c.phase),
      c.enrollmentCount !== undefined ? `${c.enrollmentCount.toLocaleString('en-GB')} ${c.enrollmentType === 'estimated' ? 'planned' : 'enrolled'}` : undefined,
      `completed ${monthYear(done!)}`,
      months >= 1 ? `no results posted ${months} ${months === 1 ? 'month' : 'months'} later` : 'no results posted yet',
    ].filter(Boolean);
    rows.push({ n: c.enrollmentCount ?? 0, line: `- ${linkText(name)} (${c.nctId}): ${facts.join(', ')} [${p.id}](${markdownUrl(s.url)}).` });
  }
  return { lines: rows.sort((a, b) => b.n - a.n).map((r) => r.line), others };
}

/** Put the citation before the sentence's closing punctuation: "… 0.90) [P30](url)." */
function withCitation(text: string, citation: string): string {
  if (!citation) return text;
  const m = /([.!?]["'”’)]*)$/.exec(text);
  return m ? `${text.slice(0, m.index).trimEnd()} ${citation}${m[1]}` : `${text} ${citation}`;
}

/**
 * Build the report's Markdown from the writer's sentences: headings, paragraphs, each `[P12]` as a link to its
 * source's URL (`[P52, P63]` as one link per passage); then the "as of" line; then "## Gaps in the evidence" (completed
 * trials held with no results posted, and named studies no search returned, each under its own subheading); then a numbered "## Sources" list of the sources cited, in the order first
 * cited. Citations to passages we do not hold are left out here; checkSentences reports them.
 */
export function renderMarkdown(input: RenderInput): string {
  const { sentences, headings, sources } = input;
  const sourceOf = new Map<string, Source>();
  for (const s of sources) for (const p of s.passages) sourceOf.set(p.id, s);

  const blocks: string[] = [];
  const citedSources: Source[] = [];
  /** The passage ids the body cites from each source, so a reader of the plain Markdown can map [P83] to its line. */
  const citedAs = new Map<Source, Set<string>>();
  let section: number | undefined;
  let paragraph: number | undefined;
  let current: string[] = [];
  const flush = () => {
    if (current.length) blocks.push(current.join(' '));
    current = [];
  };

  for (const s of sentences) {
    if (s.section !== section) {
      flush();
      section = s.section;
      paragraph = undefined;
      const heading = headings[s.section]?.trim();
      if (heading) blocks.push(`## ${heading.replace(/^#+\s*/, '')}`);
    }
    if (s.paragraph !== paragraph) {
      flush();
      paragraph = s.paragraph;
    }
    const links: string[] = [];
    for (const id of citedIds(s)) {
      const src = sourceOf.get(id);
      if (!src) continue;
      links.push(`[${id}](${markdownUrl(src.url)})`);
      if (!citedSources.includes(src)) citedSources.push(src);
      citedAs.set(src, (citedAs.get(src) ?? new Set<string>()).add(id));
    }
    const text = stripCitations(s.text);
    if (text) current.push(withCitation(text, links.join(', ')));
  }
  flush();

  const asOf = asOfLine(buildAsOf(input), input.searches ?? [], citedSources);
  if (asOf) blocks.push(asOf);

  // Two kinds, never mixed, each under its own code-written label: trials we found that finished without posting
  // results, and studies we searched for by name that no search returned.
  const noResults = noResultsLines(sources, input.searchedAt);
  const missing = missingStudyLines(input.namedStudies ?? []);
  if (noResults.lines.length || missing.length) {
    blocks.push(`## ${GAPS_HEADING}`);
    if (noResults.lines.length) {
      const rest = noResults.others
        ? `\n\n${noResults.others} other registered ${noResults.others === 1 ? 'study' : 'studies'} found ${noResults.others === 1 ? 'has' : 'have'} no results posted either: not yet completed, observational, or of unstated type.`
        : '';
      blocks.push(`### Completed trials with no results posted\n\n${noResults.lines.join('\n')}${rest}`);
    }
    if (missing.length) blocks.push(`### Named studies searched for and not found\n\n${missing.join('\n')}`);
  }

  if (citedSources.length) {
    blocks.push('## Sources');
    blocks.push(
      citedSources
        .map((s, i) => {
          const details = [venue(s), year(s)].filter(Boolean).join(', ');
          const ids = [...(citedAs.get(s) ?? [])].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
          return `${i + 1}. [${linkText(cleanTitle(s.title).replace(/[.\s]+$/, ''))}](${markdownUrl(s.url)}). ${details}. Cited as ${ids.join(', ')}.`;
        })
        .join('\n'),
    );
  }
  return `${blocks.join('\n\n')}\n`;
}

/** The checks and the rendered Markdown together, in the shape stored on the task. */
export function buildReport(input: RenderInput): { report: Report; check: CheckResult } {
  const passages = input.sources.flatMap((s) => s.passages);
  const check = checkSentences(input.sentences, passages, sourceYears(input.sources), {
    ...(input.question ? { question: input.question } : {}),
    titles: new Map(input.sources.map((s) => [s.id, s.title])),
  });
  const report: Report = {
    markdown: renderMarkdown(input),
    citationCheck: check.citationCheck,
    numbersNotFound: check.numbersNotFound,
  };
  if (input.note) report.note = input.note;
  const asOf = buildAsOf(input);
  if (asOf) report.asOf = asOf;
  if (input.namedStudies?.length) report.namedStudies = markCited(input.namedStudies, input.sentences, input.sources);
  const flags = trialFlags(input.sentences, input.sources);
  if (flags.length) report.trialFlags = flags;
  return { report, check };
}

/** What the code-written "nothing found" report needs (contract item 22). */
export interface NoEvidenceInput {
  question: string;
  /** Every search made; resultCount is what Valyu returned before selection. */
  searches: Pick<SearchRecord, 'family' | 'status' | 'resultCount'>[];
  searchedAt: string;
  /** Names in the question that no returned result mentions. */
  notMentioned: string[];
  namedStudies?: NamedStudy[];
  dateRange?: DateRange;
  /** The free simulate path: no search was run, and the report says so first. */
  simulated?: boolean;
}

const orWords = (items: string[]) => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`);

/**
 * Item 22: the report of a task whose searches all ran and kept nothing, written by code with no model call. It says
 * which case it was, with the real counts (every search empty; or results that never name the question's subject),
 * that finding nothing is not the answer "no", what to try, the as-of line, and the named studies not found.
 */
export function noEvidenceReport(input: NoEvidenceInput): PipelineResult {
  const n = input.searches.length;
  const families = listWords([...new Set(input.searches.map((s) => FAMILY_WORDS[s.family]))]);
  const returned = input.searches.reduce((sum, s) => sum + (s.resultCount ?? 0), 0);
  const searchesWord = `${n} ${n === 1 ? 'search' : 'searches'}`;
  const opening = input.simulated
    ? [
        'This is a simulated result: no search was run.',
        'A real task whose searches all run and keep nothing ends like this, with the searches counted and the reminder that finding nothing is not the answer "no".',
      ]
    : [
        returned === 0
          ? `None of the ${searchesWord} of ${families} returned a result.`
          : input.notMentioned.length
            ? `The ${searchesWord} returned ${returned.toLocaleString('en-GB')} ${returned === 1 ? 'result' : 'results'}, and none of them mentions ${orWords(input.notMentioned)}.`
            : `The ${searchesWord} returned ${returned.toLocaleString('en-GB')} ${returned === 1 ? 'result' : 'results'}, and none of them was about this question.`,
      ];
  const advice = `Check the spelling of the name${input.dateRange && (input.dateRange.from || input.dateRange.to) ? ', or widen the date range' : ''}.`;
  const blocks = [(input.simulated ? opening : [...opening, 'This means the search found nothing, not that the answer is no.', advice]).join(' ')];
  const asOf = input.simulated ? undefined : buildAsOf({ searches: input.searches, searchedAt: input.searchedAt, sources: [], ...(input.dateRange ? { dateRange: input.dateRange } : {}) });
  const line = asOfLine(asOf, input.searches, []);
  if (line) blocks.push(line);
  const missing = input.simulated ? [] : missingStudyLines(input.namedStudies ?? []);
  if (missing.length) blocks.push(`## ${GAPS_HEADING}`, `### Named studies searched for and not found\n\n${missing.join('\n')}`);
  const report: Report = { markdown: `${blocks.join('\n\n')}\n`, citationCheck: { cited: 0, resolved: 0 }, numbersNotFound: [] };
  if (asOf) report.asOf = asOf;
  if (!input.simulated && input.namedStudies?.length) report.namedStudies = input.namedStudies;
  return { outcome: 'no_evidence', report, sources: [], sentences: [], headings: [] };
}
