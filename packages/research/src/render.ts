import type { AsOf, DateRange, NamedStudy, PipelineResult, Report, SearchRecord, Source, SourceFamily, WrittenSentence } from '@research-service/shared';
import { checkSentences, citedIds, reliableDate, sourceYears, stripCitations, trialFlags, type CheckResult } from './check.ts';
import { FAMILY_SEARCH } from './families.ts';
import { titleNames } from './select.ts';
import { TABLE_COLUMNS, type TableColumn } from './write-prompts.ts';

export interface TableCell {
  text: string;
  passageIds: string[];
  /** Filled by code from the registry record, not written by the model. */
  byCode?: boolean;
}

/** One row of the key-studies table. */
export interface TableRow {
  study: string;
  /** The trial this row is, when code can tell (its registry record, a linked paper, or its acronym). */
  nctId?: string;
  /** The row's own sources: the trial's registry record and papers linked to it. Empty when code cannot tell. */
  ownSourceIds: string[];
  cells: Record<TableColumn, TableCell>;
}

export const COLUMN_LABELS: Readonly<Record<TableColumn, string>> = {
  designPopulation: 'Design and population',
  intervention: 'Intervention or comparison',
  primary: 'Primary result',
  secondary: 'Key secondary result',
};

/**
 * The labels when no row is a trial code can tell (no registry record, linked paper or acronym): experiments,
 * benchmarks and cohorts are not described in a trial's words. The writer's four fields are the same.
 */
export const STUDY_COLUMN_LABELS: Readonly<Record<TableColumn, string>> = {
  designPopulation: 'Setup or sample',
  intervention: 'What was compared',
  primary: 'Main result',
  secondary: 'Other result',
};

/** Shown under the table when a result cell is marked. */
export const SECOND_HAND_NOTE = '† The cited source is not this trial\'s registry record and does not state its registration number, so it may not be the trial\'s own paper.';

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
  searches?: (Pick<SearchRecord, 'family' | 'status'> & { id?: string })[];
  /** When retrieval ended (ISO time). */
  searchedAt?: string;
  /** The user's date range, if set. */
  dateRange?: DateRange;
  /** The key-studies table, rendered at section tableSection in place of that section's sentences. */
  table?: TableRow[];
  tableSection?: number;
  /** Paragraph subheadings, keyed "section.paragraph". */
  subheadings?: Record<string, string>;
  /** Render the first paragraph in bold: it is the report's headline. */
  boldFirst?: boolean;
  /** The studies the system set out to find (the retrieval side's statuses); a found one the report cites becomes found_cited. */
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

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };

/**
 * A source's title as the Sources list shows it: cleaned as the page cleans it, HTML entities decoded ("&quot;"), and
 * no leading punctuation (": Phonon bands"), and a phrase repeated as the whole title shown once. Display only: the
 * writer's evidence is not changed.
 */
export function sourcesTitle(title: string): string {
  return cleanTitle(title)
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
      e[0] === '#' ? String.fromCodePoint(e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? m))
    .replace(/^[\s:;,.|\u2013\u2014-]+/, '')
    .replace(/[.\s]+$/, '')
    // A record whose title is one phrase said two or more times over shows it once.
    .replace(/^(.{12,}?)(?:\s+\1)+$/s, '$1');
}

/** Sources that are the same paper: the same DOI, else the same PubMed id, else the same shown title and year. */
function samePaperKey(s: Source): string {
  if (s.doi) return `doi:${s.doi.toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '')}`;
  if (s.card.kind === 'paper' && s.card.pmid) return `pmid:${s.card.pmid}`;
  return `title:${sourcesTitle(s.title).toLowerCase()}|${year(s) ?? ''}`;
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

/** "A, B and C". An item that is itself a pair ("ChEMBL and PubChem") joins the list as two, so "and" comes once. */
function listWords(items: string[]): string {
  const all = items.flatMap((i) => i.split(' and '));
  return all.length <= 1 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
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

/** What was searched and how recent the evidence is, as data */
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
export function headerPassage(s: Source) {
  return s.passages.find((p) => /Registry ID:|Status:/.test(p.text)) ?? s.passages[0];
}

/** 'PHASE2, PHASE3' or 'PHASE2|PHASE3' → 'phase 2/3'; 'NA' → undefined. */
export function phaseWords(phase?: string): string | undefined {
  const n = phase?.match(/\d/g);
  return n?.length ? `phase ${[...new Set(n)].join('/')}` : phase && /EARLY/i.test(phase) ? 'early phase 1' : undefined;
}

/** Names reach us clipped at this many characters, so a name this long may have been cut mid-word. */
const NAME_CLIP = 80;

/** A study's name for the reader: one that may have been clipped ends at its last whole word, with an ellipsis. */
export function shownName(name: string): string {
  const t = name.trim();
  if (t.length < NAME_CLIP) return t;
  const cut = t.slice(0, NAME_CLIP).replace(/\s+\S*$/, '').replace(/[\s,;:.(–-]+$/, '');
  return `${cut || t.slice(0, NAME_CLIP)}…`;
}

/** The subheading for named studies whose own report is not among the sources held. */
export const NOT_FOUND_HEADING = 'Named studies whose own report was not found';

/** Said once under that subheading when any name came from the planning step. */
export const PLAN_NAMES_NOTE =
  'The planning step names studies from what the model already knows, before any search, so it can name one that is ' +
  'wrong or off the question. A study it names only by its authors may still be cited above under its paper\'s title.';

/**
 * One line per named study with status not_found: no held source is its own report (a search may have returned it and
 * selection left it out, so the line never says no search found it). Each line says where the name came from (the
 * plan, or a passage the follow-up step read), how many searches by name ran (done, partial or empty; failed ones
 * said apart), and how many held sources name it in their title (related sources). Studies not searched are left out.
 */
function missingStudyLines(
  studies: readonly NamedStudy[],
  searches: readonly { id?: string; status: SearchRecord['status'] }[] = [],
  link: (passageId: string) => string = (id) => id,
): { lines: string[]; fromPlan: boolean } {
  const statusOf = new Map(searches.flatMap((x) => (x.id ? [[x.id, x.status] as const] : [])));
  const missing = studies.filter((n) => n.status === 'not_found');
  const lines = missing.map((n) => {
    const known = n.searchIds.filter((id) => statusOf.has(id));
    const ran = known.length ? known.filter((id) => ['done', 'partial', 'empty'].includes(statusOf.get(id)!)).length : n.searchIds.length;
    const failed = known.filter((id) => statusOf.get(id) === 'failed').length;
    const named = n.namedIn.map(link).join(', ');
    const where = n.origin === 'plan' ? `expected by the plan${named ? `, also named in ${named}` : ''}` : `named in ${named || 'a passage'}`;
    const runs = `${ran} ${ran === 1 ? 'search' : 'searches'} by name${failed ? `; ${failed} ${failed === 1 ? 'search' : 'searches'} failed` : ''}`;
    const related = n.relatedSourceIds?.length ?? 0;
    const titled = related ? `; ${related} held ${related === 1 ? 'source names' : 'sources name'} it in their title` : '';
    return `- ${shownName(n.name)}${n.title ? ` ("${n.title}")` : ''}: ${where}; its own report is not among the sources held (${runs})${titled}.`;
  });
  return { lines, fromPlan: missing.some((n) => n.origin === 'plan') };
}

/** The not-found subsection, or nothing. */
function notFoundBlock(m: { lines: string[]; fromPlan: boolean }): string | undefined {
  if (!m.lines.length) return undefined;
  return `### ${NOT_FOUND_HEADING}\n\n${m.fromPlan ? `${PLAN_NAMES_NOTE}\n\n` : ''}${m.lines.join('\n')}`;
}

/** The section that lists gaps, not claims: the web app skips it when counting citations */
export const GAPS_HEADING = 'Gaps in the evidence';

const MONTH_MS = 30.44 * 24 * 3600 * 1000;

/** The subheading for completed trials whose registry record has no results posted. */
export const REGISTRY_NO_RESULTS_HEADING = 'Registry records with no results posted';

/** Said once under that subheading: an empty registry results tab does not mean the trial is unpublished. */
export const REGISTRY_NO_RESULTS_NOTE =
  'These trials are marked complete on ClinicalTrials.gov with no results posted there. Their results may already be ' +
  'published in a journal paper the searches did not return, or in one held here that does not name the trial.';

/**
 * The first passage of another held source that names a registry record's trial: its NCT id anywhere (title,
 * citation or passage text), its acronym in a title as a whole word, or its acronym in passage text written exactly as
 * the registry writes it (case-sensitive, whole word), since acronyms such as RECOVERY are also ordinary words. Naming a
 * trial is not publishing its results: only a paper linked by its own fields says that.
 */
function namingPassage(record: Source, held: readonly Source[], acronym?: string): { id: string; url: string } | undefined {
  if (record.card.kind !== 'trial') return undefined;
  const nct = record.card.nctId;
  const exact = acronym ? new RegExp(`(?<![A-Za-z0-9])${acronym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`) : undefined;
  for (const s of held) {
    if (s === record || !s.passages.length) continue;
    const inPassage = s.passages.find((p) => p.text.includes(nct) || Boolean(exact?.test(p.text)));
    if (inPassage) return { id: inPassage.id, url: s.url };
    if (s.title.includes(nct) || (s.citation ?? '').includes(nct) || Boolean(acronym && titleNames(s.title, acronym))) return { id: s.passages[0]!.id, url: s.url };
  }
  return undefined;
}

/**
 * Completed interventional trials held with no results posted, biggest first, each with the months between its
 * completion date and the search; `others` counts every other held registry record with no results (not completed,
 * observational, or its type not stated), given as one line.
 */
function noResultsLines(held: Source[], searchedAt?: string, cited: ReadonlySet<string> = new Set()): { lines: string[]; published: string[]; others: number } {
  const rows: { n: number; line: string }[] = [];
  const publishedRows: { n: number; line: string }[] = [];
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
    ].filter(Boolean);
    // A paper that states this trial's registration number is held. It may be the results paper or only the protocol,
    // so the line says a paper is held, never that results are published. Said by code, so the gaps section never
    // contradicts a report that cites that paper.
    const papers = held.filter((x) => x.tier === 'trial_linked_paper' && x.trialNctId === c.nctId);
    const citedIds = papers.flatMap((x) => x.passages.filter((q) => cited.has(q.id)).map((q) => q.id));
    const link = `[${p.id}](${markdownUrl(s.url)})`;
    if (papers.length) {
      const said = citedIds.length ? `a paper stating its registration number is cited (${citedIds.join(', ')}); no results posted to the registry` : 'a paper stating its registration number is held but not cited; no results posted to the registry';
      publishedRows.push({ n: c.enrollmentCount ?? 0, line: `- ${linkText(name)} (${c.nctId}): ${[...facts, said].join(', ')} ${link}.` });
      continue;
    }
    facts.push(months >= 1 ? `no results posted on the registry ${months} ${months === 1 ? 'month' : 'months'} later` : 'no results posted on the registry yet');
    const naming = namingPassage(s, held, acronym && !/^N\/A$/i.test(acronym) ? acronym : undefined);
    const named = naming ? `; a held source names it: [${naming.id}](${markdownUrl(naming.url)})` : '';
    rows.push({ n: c.enrollmentCount ?? 0, line: `- ${linkText(name)} (${c.nctId}): ${facts.join(', ')} ${link}${named}.` });
  }
  const order = (r: { n: number; line: string }[]) => r.sort((a, b) => b.n - a.n).map((x) => x.line);
  return { lines: order(rows), published: order(publishedRows), others };
}

/** Under a key-studies table of one row. */
export const ONE_ROW_NOTE = 'One study is tabled here; what other sources report is under The evidence.';

/** Text safe inside a table cell: pipes escaped, line breaks flattened. */
function cellText(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
}

/**
 * The key-studies table, as a GFM table even for one row. With one row, a line under it says other sources are in the
 * evidence section, so a single study does not read as the whole picture. A result cell whose citations all come from
 * outside the row's own sources (when code knows them) is marked †.
 */
function renderTable(rows: TableRow[], cite: (ids: string[]) => string, sourceIdOf: (passageId: string) => string | undefined): string[] {
  const filled = rows.filter((r) => TABLE_COLUMNS.some((c) => r.cells[c].text.trim()));
  if (!filled.length) return [];
  let marked = false;
  const labels = filled.some((r) => r.nctId || r.ownSourceIds.length) ? COLUMN_LABELS : STUDY_COLUMN_LABELS;
  const cell = (r: TableRow, c: TableColumn): string => {
    const x = r.cells[c];
    const text = cellText(stripCitations(x.text).replace(/[.\s]+$/, ''));
    if (!text) return 'not reported in the sources';
    const secondHand =
      (c === 'primary' || c === 'secondary') && r.ownSourceIds.length > 0 && !x.passageIds.some((id) => r.ownSourceIds.includes(sourceIdOf(id) ?? ''));
    if (secondHand) marked = true;
    return `${text}${secondHand ? ' †' : ''} ${cite(x.passageIds)}`.trim();
  };
  const out: string[] = [];
  const lines = [`| Study | ${TABLE_COLUMNS.map((c) => labels[c]).join(' | ')} |`, `|${' --- |'.repeat(TABLE_COLUMNS.length + 1)}`];
  for (const r of filled) lines.push(`| ${cellText(r.study)} | ${TABLE_COLUMNS.map((c) => cell(r, c)).join(' | ')} |`);
  out.push(lines.join('\n'));
  if (filled.length === 1) out.push(ONE_ROW_NOTE);
  if (marked) out.push(SECOND_HAND_NOTE);
  return out;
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
/**
 * A trial record's name, by the web app's rule (trialName in apps/web/lib/evidence-table.ts), so the report and the page
 * name a trial alike: the record's acronym (not N/A, None or null), else the title's part before ":" when it is at most
 * 40 characters and not the whole title.
 */
export function trialRecordName(source: Source): string | undefined {
  if (source.card.kind !== 'trial') return undefined;
  const acronym = source.card.acronym?.trim();
  if (acronym && !/^(N\/A|None|null)$/i.test(acronym)) return acronym;
  const title = cleanTitle(source.title);
  const prefix = title.split(':')[0]?.trim();
  return prefix && prefix.length <= 40 && prefix !== title ? prefix : undefined;
}

/**
 * The end of a Sources line for a paper linked to a trial ("Linked to TRIUMPH-1, NCT05929066.") or a web page that
 * reports one ("Reports TRIUMPH-1, NCT05929066."), named from the task's own trial record, as the page's card does.
 */
function trialLink(source: Source, names: Map<string, string>): string {
  const nct = source.trialNctId;
  if (!nct || (source.tier !== 'trial_linked_paper' && source.tier !== 'web')) return '';
  const name = names.get(nct);
  return ` ${source.tier === 'web' ? 'Reports' : 'Linked to'} ${name ? `${name}, ` : ''}${nct}.`;
}

export function renderMarkdown(input: RenderInput): string {
  const { sentences, headings, sources } = input;
  const sourceOf = new Map<string, Source>();
  for (const s of sources) for (const p of s.passages) sourceOf.set(p.id, s);

  const blocks: string[] = [];
  const citedSources: Source[] = [];
  /** The passage ids the body cites from each source, so a reader of the plain Markdown can map [P83] to its line. */
  const citedAs = new Map<Source, Set<string>>();
  /** The citation links for these ids, noting each source as cited. */
  const cite = (ids: string[]): string => {
    const links: string[] = [];
    for (const id of ids) {
      const src = sourceOf.get(id);
      if (!src) continue;
      links.push(`[${id}](${markdownUrl(src.url)})`);
      if (!citedSources.includes(src)) citedSources.push(src);
      const used = citedAs.get(src) ?? new Set<string>();
      citedAs.set(src, used.add(id));
    }
    return links.join(', ');
  };

  // Sections in heading order; sentences keep their order within a section.
  const sectionIds = [...new Set(sentences.map((s) => s.section))];
  if (input.table && input.tableSection !== undefined && !sectionIds.includes(input.tableSection)) sectionIds.push(input.tableSection);
  sectionIds.sort((a, b) => a - b);
  let first = true;
  for (const section of sectionIds) {
    const heading = headings[section]?.trim();
    if (section === input.tableSection && input.table) {
      const table = renderTable(input.table, cite, (id) => sourceOf.get(id)?.id);
      if (table.length && heading) blocks.push(`## ${heading.replace(/^#+\s*/, '')}`);
      blocks.push(...table);
      continue;
    }
    const inSection = sentences.filter((s) => s.section === section);
    if (!inSection.length) continue;
    if (heading) blocks.push(`## ${heading.replace(/^#+\s*/, '')}`);
    for (const paragraph of [...new Set(inSection.map((s) => s.paragraph))]) {
      const sub = input.subheadings?.[`${section}.${paragraph}`]?.trim();
      if (sub) blocks.push(`### ${sub.replace(/^#+\s*/, '')}`);
      const text = inSection
        .filter((s) => s.paragraph === paragraph)
        .map((s) => {
          const t = stripCitations(s.text);
          return t ? withCitation(t, cite(citedIds(s))) : '';
        })
        .filter(Boolean)
        .join(' ');
      if (!text) continue;
      blocks.push(first && input.boldFirst ? `**${text}**` : text);
      first = false;
    }
  }

  const asOf = asOfLine(buildAsOf(input), input.searches ?? [], citedSources);
  if (asOf) blocks.push(asOf);

  // Two kinds, never mixed, each under its own code-written label: trials we found that finished without posting
  // results, and studies we searched for by name that no search returned.
  const citedPassages = new Set([...citedAs.values()].flatMap((ids) => [...ids]));
  const noResults = noResultsLines(sources, input.searchedAt, citedPassages);
  const missing = notFoundBlock(
    missingStudyLines(input.namedStudies ?? [], input.searches, (id) => {
      const src = sourceOf.get(id);
      return src ? `[${id}](${markdownUrl(src.url)})` : id;
    }),
  );
  if (noResults.lines.length || noResults.published.length || missing) {
    blocks.push(`## ${GAPS_HEADING}`);
    if (noResults.lines.length) {
      const rest = noResults.others
        ? `\n\n${noResults.others} other registry ${noResults.others === 1 ? 'record' : 'records'} found ${noResults.others === 1 ? 'has' : 'have'} no results posted either: not yet completed, observational, or of unstated type.`
        : '';
      blocks.push(`### ${REGISTRY_NO_RESULTS_HEADING}\n\n${REGISTRY_NO_RESULTS_NOTE}\n\n${noResults.lines.join('\n')}${rest}`);
    }
    if (noResults.published.length) blocks.push(`### Completed trials with a paper but no results posted to the registry\n\n${noResults.published.join('\n')}`);
    if (missing) blocks.push(missing);
  }

  if (citedSources.length) {
    const trialNames = new Map<string, string>();
    for (const s of sources) {
      const name = trialRecordName(s);
      if (name && s.card.kind === 'trial' && s.card.nctId && !trialNames.has(s.card.nctId)) trialNames.set(s.card.nctId, name);
    }
    blocks.push('## Sources');
    // The same paper held twice (two searches, two records) is one line with all its passages.
    const lines = new Map<string, { s: Source; ids: Set<string> }>();
    for (const s of citedSources) {
      const line = lines.get(samePaperKey(s)) ?? { s, ids: new Set<string>() };
      for (const id of citedAs.get(s) ?? []) line.ids.add(id);
      lines.set(samePaperKey(s), line);
    }
    blocks.push(
      [...lines.values()]
        .map(({ s, ids: held }, i) => {
          const details = [venue(s), year(s)].filter(Boolean).join(', ');
          const ids = [...held].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
          return `${i + 1}. [${linkText(sourcesTitle(s.title))}](${markdownUrl(s.url)}). ${details}. Cited as ${ids.join(', ')}.${trialLink(s, trialNames)}`;
        })
        .join('\n'),
    );
  }
  return `${blocks.join('\n\n')}\n`;
}

/** The checks and the rendered Markdown together, in the shape stored on the task. */
/** Each table cell sentence's leading label: its row's study name, as layOut writes it ("Study, Label: text"). */
export function cellLabels(sentences: WrittenSentence[], table: TableRow[] | undefined, tableSection: number | undefined): Map<number, string> {
  const labels = new Map<number, string>();
  if (!table || tableSection === undefined) return labels;
  sentences.forEach((s, i) => {
    const row = s.section === tableSection ? table[s.paragraph] : undefined;
    if (row) labels.set(i, `${row.study}, `);
  });
  return labels;
}

/** The code checks on a report's sentences and cells, as buildReport and the writer's re-ask both run them. */
export function checkReport(input: Pick<RenderInput, 'sentences' | 'sources' | 'question' | 'table' | 'tableSection'>): CheckResult {
  return checkSentences(input.sentences, input.sources.flatMap((s) => s.passages), sourceYears(input.sources), {
    ...(input.question ? { question: input.question } : {}),
    titles: new Map(input.sources.map((s) => [s.id, s.title])),
    labels: cellLabels(input.sentences, input.table, input.tableSection),
  });
}

export function buildReport(input: RenderInput): { report: Report; check: CheckResult } {
  const check = checkReport(input);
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

/** What the code-written "nothing found" report needs. */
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
 * The report of a task whose searches all ran and kept nothing, written by code with no model call. It says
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
  const missing = input.simulated ? undefined : notFoundBlock(missingStudyLines(input.namedStudies ?? [], input.searches));
  if (missing) blocks.push(`## ${GAPS_HEADING}`, missing);
  const report: Report = { markdown: `${blocks.join('\n\n')}\n`, citationCheck: { cited: 0, resolved: 0 }, numbersNotFound: [] };
  if (asOf) report.asOf = asOf;
  if (!input.simulated && input.namedStudies?.length) report.namedStudies = input.namedStudies;
  return { outcome: 'no_evidence', report, sources: [], sentences: [], headings: [] };
}
