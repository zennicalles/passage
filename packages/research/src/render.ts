import type { Report, Source, WrittenSentence } from '@research-service/shared';
import { checkSentences, citedIds, sourceYears, stripCitations, type CheckResult } from './check.ts';

export interface RenderInput {
  sentences: WrittenSentence[];
  headings: string[];
  sources: Source[];
  /** The complete_partial note, for the user. */
  note?: string;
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
      return c.domain;
    case 'other':
      return COMPOUND_DB[s.source] ?? s.source;
  }
}

/** The year, except for web pages, whose dates are often the crawl date. */
function year(s: Source): string | undefined {
  if (s.card.kind === 'web') return undefined;
  return /^(\d{4})/.exec(s.publicationDate ?? '')?.[1];
}

/** Put the citation before the sentence's closing punctuation: "… 0.90) [P30](url)." */
function withCitation(text: string, citation: string): string {
  if (!citation) return text;
  const m = /([.!?]["'”’)]*)$/.exec(text);
  return m ? `${text.slice(0, m.index).trimEnd()} ${citation}${m[1]}` : `${text} ${citation}`;
}

/**
 * Build the report's Markdown from the writer's sentences: headings, paragraphs, each `[P12]` as a link to its
 * source's URL (`[P52, P63]` as one link per passage), then a "## Sources" list of the sources cited, in the order
 * first cited. Citations to passages we do not hold are left out here; checkSentences reports them.
 */
export function renderMarkdown({ sentences, headings, sources }: RenderInput): string {
  const sourceOf = new Map<string, Source>();
  for (const s of sources) for (const p of s.passages) sourceOf.set(p.id, s);

  const blocks: string[] = [];
  const citedSources: Source[] = [];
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
    }
    const text = stripCitations(s.text);
    if (text) current.push(withCitation(text, links.join(', ')));
  }
  flush();

  if (citedSources.length) {
    blocks.push('## Sources');
    blocks.push(
      citedSources
        .map((s) => {
          const details = [venue(s), year(s)].filter(Boolean).join(', ');
          return `- ${s.id}. [${linkText(s.title.replace(/[.\s]+$/, ''))}](${markdownUrl(s.url)}). ${details}.`;
        })
        .join('\n'),
    );
  }
  return `${blocks.join('\n\n')}\n`;
}

/** The checks and the rendered Markdown together, in the shape stored on the task. */
export function buildReport(input: RenderInput): { report: Report; check: CheckResult } {
  const passages = input.sources.flatMap((s) => s.passages);
  const check = checkSentences(input.sentences, passages, sourceYears(input.sources));
  const report: Report = {
    markdown: renderMarkdown(input),
    citationCheck: check.citationCheck,
    numbersNotFound: check.numbersNotFound,
  };
  if (input.note) report.note = input.note;
  return { report, check };
}
