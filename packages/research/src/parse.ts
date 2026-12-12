import {
  CARD_KIND_BY_FAMILY,
  FAMILY_BY_DATASET,
  type SourceCard,
  type SourceFamily,
} from '@research-service/shared';
import { cleanText, normalise, trimText } from './text.ts';
import type { ValyuResult } from './valyu-result.ts';

/** Characters of a result's text we keep. Valyu's responseLength is not a hard cap, so code trims. */
export const KEEP_CHARS: Readonly<Record<SourceFamily, number>> = {
  papers: 4000,
  preprints: 4000,
  trials: 12000,
  web: 4000,
  patents: 4000,
  drug_labels: 4000,
  compounds: 4000,
};

/** A titled record must have at least this many letters and digits before titles may merge it. */
const MIN_TITLE_KEY = 25;
const PAPER_LIKE: ReadonlySet<SourceFamily> = new Set(['papers', 'preprints', 'web']);

/** One search result, read and checked: what select needs to merge it and cut passages. */
export interface ParsedRecord {
  dataset: string;
  family: SourceFamily;
  valyuId: string;
  url: string;
  title: string;
  card: SourceCard;
  /** Cleaned, trimmed text the passages are cut from. */
  text: string;
  /** Merge keys, strongest first: 'nct:…', 'patent:…', 'pmid:…', 'pmc:…', 'doi:…', 'arxiv:…', 'url:…', 'title:…'. */
  keys: string[];
  raw: ValyuResult;
}

// Valyu writes "N/A" for a missing field (a trial's acronym, results date, a site's contact): read as absent.
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' && v.trim() !== 'N/A' ? v.trim() : undefined);
const int = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : undefined;
};

/** 'https://doi.org/10.48550/arxiv.2506.00147' → '10.48550/arxiv.2506.00147'. */
export function cleanDoi(doi: unknown): string | undefined {
  const d = str(doi)?.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  return d && /^10\.\d{4,}\//.test(d) ? d : undefined;
}

/** Scheme, www, fragment, trailing slash and utm_ tracking dropped; the rest of the query kept (Lancet PDFs differ only by query). */
export function normaliseUrl(url: string): string {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (/^utm_/i.test(k)) u.searchParams.delete(k);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const path = decodeURIComponent(u.pathname).replace(/\/+$/, '');
    return `${host}${path}${u.search}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

/** Keys found in a URL: identifiers it names, then the URL itself. Never from page text: that may cite another paper. */
export function keysFromUrl(url: string): string[] {
  const keys: string[] = [];
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return [];
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const path = decodeURIComponent(u.pathname);
  const nct = host.endsWith('clinicaltrials.gov') ? /NCT\d{8}/i.exec(path + u.search) : null;
  if (nct) keys.push(`nct:${nct[0].toUpperCase()}`);
  const patent = host === 'patents.google.com' ? /\/patent\/([A-Z]{2}\d+)/.exec(path) : null;
  if (patent?.[1]) keys.push(`patent:${patent[1]}`);
  if (host.endsWith('ncbi.nlm.nih.gov')) {
    const pmc = /\/(?:pmc\/articles\/)?PMC(\d+)/i.exec(path);
    if (pmc) keys.push(`pmc:${pmc[1]}`);
    else {
      const pmid = host.startsWith('pubmed.') ? /^\/(\d+)/.exec(path) : null;
      if (pmid) keys.push(`pmid:${pmid[1]}`);
    }
  }
  const doi =
    /\/doi\/(?:full\/|abs\/|pdf\/|epub\/|epdf\/)?(10\.\d{4,}\/[^?#\s]+)/i.exec(path) ??
    (host.endsWith('doi.org') ? /^\/(10\.\d{4,}\/[^?#\s]+)/.exec(path) : null) ??
    (/(bio|med)rxiv\.org$/.test(host) ? /\/content\/(10\.1101\/[\d.]+?)(?:v\d+)?(?:\.full.*)?$/.exec(path) : null);
  if (doi?.[1]) keys.push(`doi:${doi[1].toLowerCase()}`);
  const arxiv = host === 'arxiv.org' ? /\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/.exec(path) : null;
  if (arxiv) keys.push(`arxiv:${arxiv[1]}`);
  keys.push(`url:${normaliseUrl(url)}`);
  return keys;
}

/** Title with site suffixes (" - PubMed", " | NEJM") removed, for merging a paper with its publisher's page. */
export function titleKey(title: string): string | undefined {
  const t = normalise(title.replace(/\s+[-|–]\s+(PubMed|PMC|NCBI)\s*$/i, '').replace(/\s+\|\s+[^|]*$/, ''));
  return t.length >= MIN_TITLE_KEY ? `title:${t}` : undefined;
}

/** Every merge key for a record, strongest first, without repeats. */
function recordKeys(r: ValyuResult, family: SourceFamily, card: SourceCard, url: string, title: string): string[] {
  const keys: string[] = [];
  if (card.kind === 'trial') keys.push(`nct:${card.nctId.toUpperCase()}`);
  if (card.kind === 'patent') keys.push(`patent:${patentKey(card.patentNumber, card.country)}`);
  const pmid = str(r.pmid);
  if (pmid) keys.push(`pmid:${pmid}`);
  const pmcid = str(r.pmcid)?.replace(/^PMC/i, '');
  if (pmcid) keys.push(`pmc:${pmcid}`);
  const doi = cleanDoi(r.doi);
  if (doi) {
    keys.push(`doi:${doi.toLowerCase()}`);
    const ax = /^10\.48550\/arxiv\.(\d{4}\.\d{4,5})/i.exec(doi);
    if (ax) keys.push(`arxiv:${ax[1]}`);
  }
  keys.push(...keysFromUrl(url));
  if (PAPER_LIKE.has(family)) {
    const t = titleKey(title);
    if (t) keys.push(t);
  }
  return [...new Set(keys)];
}

/** 'EP4439767A1' → 'EP4439767'; '11916186' (country US) → 'US11916186'. */
function patentKey(number: string, country?: string): string {
  const n = number.replace(/\s+/g, '').toUpperCase();
  const withCountry = /^[A-Z]{2}/.test(n) ? n : `${(country ?? 'US').toUpperCase()}${n}`;
  return withCountry.replace(/([A-Z]{2}\d+)[A-Z]\d?$/, '$1');
}

// ---------- cards and text per family ----------

function paperCard(r: ValyuResult, kind: 'paper' | 'preprint'): SourceCard {
  return dropUndefined({
    kind,
    authors: Array.isArray(r.authors) && r.authors.length ? r.authors.filter((a) => typeof a === 'string') : undefined,
    citation: str(r.citation),
    publicationDate: str(r.publication_date),
    doi: cleanDoi(r.doi),
    pmid: str(r.pmid),
    pmcid: str(r.pmcid),
    citationCount: int(r.citation_count),
  });
}

interface TrialJson {
  [key: string]: unknown;
}

/** Trial content is a JSON string. A short responseLength drops later fields (never seen to break the JSON). */
function readTrialJson(content: unknown): TrialJson | undefined {
  if (typeof content === 'object' && content !== null && !Array.isArray(content)) return content as TrialJson;
  if (typeof content !== 'string') return undefined;
  try {
    const v: unknown = JSON.parse(content);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as TrialJson) : undefined;
  } catch {
    return undefined;
  }
}

const list = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : [];

/** The registry's ACTUAL or ESTIMATED; anything else is left out. */
function enrollmentType(v: unknown): 'actual' | 'estimated' | undefined {
  const t = str(v)?.toLowerCase();
  return t === 'actual' || t === 'estimated' ? t : undefined;
}

function trialCard(r: ValyuResult, t: TrialJson | undefined): SourceCard {
  const nctId = str(t?.nct_id) ?? str(r.id) ?? '';
  const interventions = list(t?.interventions)
    .map((i) =>
      dropUndefined({
        type: str(i.type) ?? '',
        name: str(i.name) ?? '',
        description: str(i.description),
        armGroupLabels: str(i.arm_group_labels),
      }),
    )
    .filter((i) => i.name);
  const primaryOutcomes = list(t?.primary_outcomes)
    .map((o) => dropUndefined({ measure: str(o.measure) ?? '', timeFrame: str(o.time_frame), description: str(o.description) }))
    .filter((o) => o.measure);
  // Later fields go missing when the text was cut: the sponsor is the last field Valyu sends, and a cut
  // string field ends in "…". A trial that truly has no sponsor is also marked; "incomplete" is the safe side.
  const cut = !t || !('lead_sponsor' in t) || Object.values(t).some((v) => typeof v === 'string' && v.endsWith('…'));
  return dropUndefined({
    kind: 'trial' as const,
    nctId,
    acronym: str(t?.acronym),
    phase: str(t?.phases),
    overallStatus: str(t?.overall_status),
    enrollmentCount: int(t?.enrollment_count),
    enrollmentType: enrollmentType(t?.enrollment_type),
    startDate: str(t?.start_date),
    completionDate: str(t?.completion_date),
    resultsFirstPosted: str(t?.results_first_posted),
    conditions: str(t?.conditions),
    interventions: interventions.length ? interventions : undefined,
    primaryOutcomes: primaryOutcomes.length ? primaryOutcomes : undefined,
    leadSponsor: str(t?.lead_sponsor),
    registryNote: str(r.metadata?.modification_note),
    incomplete: cut ? (true as const) : undefined,
  });
}

/** Readable text for a trial, one section per paragraph, so passages break between sections. */
function trialText(t: TrialJson): string {
  const line = (label: string, v: unknown): string | undefined => {
    const s = typeof v === 'number' ? String(v) : str(v);
    return s ? `${label}: ${s}` : undefined;
  };
  const head = [
    line('Title', t.official_title ?? t.brief_title),
    str(t.official_title) && str(t.brief_title) ? line('Short title', t.brief_title) : undefined,
    line('Acronym', t.acronym),
    line('Registry ID', t.nct_id),
    line('Status', t.overall_status),
    line('Phase', t.phases),
    line('Study type', t.study_type),
    line(
      'Design',
      [t.allocation, t.intervention_model, t.masking, t.primary_purpose].map(str).filter(Boolean).join(', '),
    ),
    line('Enrollment', [t.enrollment_count, str(t.enrollment_type)?.toLowerCase()].filter((x) => x !== undefined).join(' ')),
    line('Start date', t.start_date),
    line('Completion date', t.completion_date),
    line('Results first posted', t.results_first_posted),
    line('Conditions', t.conditions),
  ].filter(Boolean);
  const items = (label: string, v: unknown, fmt: (x: Record<string, unknown>) => string): string | undefined => {
    const xs = list(v);
    return xs.length ? `${label}:\n${xs.map((x) => `- ${fmt(x)}`).join('\n')}` : undefined;
  };
  const outcome = (o: Record<string, unknown>) =>
    [str(o.measure), str(o.time_frame) && `(time frame: ${str(o.time_frame)})`, str(o.description)].filter(Boolean).join(' ');
  return [
    head.join('\n'),
    line('Summary', t.brief_summary),
    line('Description', t.detailed_description),
    items('Interventions', t.interventions, (i) =>
      [`${str(i.type) ?? ''} ${str(i.name) ?? ''}`.trim(), str(i.arm_group_labels) && `(arms: ${str(i.arm_group_labels)})`, str(i.description)]
        .filter(Boolean)
        .join(' '),
    ),
    items('Primary outcomes', t.primary_outcomes, outcome),
    items('Secondary outcomes', t.secondary_outcomes, outcome),
    line('Eligibility', t.eligibility_criteria),
    line('Lead sponsor', t.lead_sponsor),
  ]
    .filter(Boolean)
    .join('\n\n');
}

function patentCard(r: ValyuResult): SourceCard {
  const m = r.metadata ?? {};
  const fromContent = typeof r.content === 'string' ? /Patent Number:\**\s*([A-Z]{2})\s*(\d+)\s+([A-Z]\d?)\b/.exec(r.content) : null;
  const number = str(m.patent_number) ?? str(r.id) ?? '';
  const kindCode = /^[A-Z]{2}\d+([A-Z]\d?)$/.exec(number)?.[1] ?? fromContent?.[3];
  const ipcParts = [m.ipcr_section, m.ipcr_class, m.ipcr_subclass].map(str);
  const ipc =
    ipcParts.every(Boolean) && str(m.ipcr_main_group)
      ? `${ipcParts.join('')} ${str(m.ipcr_main_group)}${str(m.ipcr_subgroup) ? `/${str(m.ipcr_subgroup)}` : ''}`
      : undefined;
  return dropUndefined({
    kind: 'patent' as const,
    patentNumber: number,
    kindCode,
    assignee: str(m.parties_assignees_name),
    filingDate: str(m.filing_date),
    publishedDate: str(m.date_published) ?? str(r.publication_date),
    numberOfClaims: int(m.number_of_claims),
    ipc,
    country: str(m.country) ?? fromContent?.[1] ?? /^([A-Z]{2})\d/.exec(number)?.[1],
  });
}

function webCard(url: string, r: ValyuResult): SourceCard {
  let domain = '';
  try {
    domain = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    /* keep '' */
  }
  // Web dates are often the crawl or page-update date (a 2023 NEJM paper's page carried 2026). A web card
  // is only built when no paper record joined the source, so nothing confirmed the date.
  return dropUndefined({ kind: 'web' as const, domain, pageDate: str(r.publication_date), pageDateUnreliable: true });
}

/** Structured content (ChEMBL, PubChem) as "key: value" lines. */
export function structuredText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(structuredText).join('\n\n');
  if (typeof content !== 'object' || content === null) return '';
  return Object.entries(content)
    .filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && v.length === 0))
    .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join('\n');
}

/** UTF-8 bytes of one result's content a search step stores. Valyu ignores responseLength for structured content:
 *  one PubChem result for imatinib carried 1.2 MB of assays, over what a ledger entry may hold (1 MiB). Far above
 *  KEEP_CHARS, so the text parse keeps is the same. Worst step: 10 results x (40 KB + ~31 KB of other fields). */
export const STORED_CONTENT_BYTES = 40_000;

const utf8Bytes = (t: string) => Buffer.byteLength(t, 'utf8');

/** The first characters of text that fit in `bytes` UTF-8 bytes. encodeInto never splits a character. */
function fitBytes(text: string, bytes: number): string {
  const { read } = new TextEncoder().encodeInto(text.slice(0, bytes), new Uint8Array(bytes));
  return text.slice(0, read);
}

/** The response as a search step stores it: every field of every result kept, except content over
 *  STORED_CONTENT_BYTES, which becomes its text cut to fit. */
export function storedResponse<T extends { results: ValyuResult[] }>(response: T): T {
  const size = (c: unknown) => utf8Bytes(typeof c === 'string' ? c : (JSON.stringify(c) ?? ''));
  const big = (c: unknown) => c !== null && c !== undefined && size(c) > STORED_CONTENT_BYTES;
  if (!response.results.some((r) => big(r.content))) return response;
  return {
    ...response,
    results: response.results.map((r) => (big(r.content) ? { ...r, content: fitBytes(structuredText(r.content), STORED_CONTENT_BYTES) } : r)),
  };
}

/** Read one Valyu result. Returns undefined for a dataset not in FAMILY_BY_DATASET (select drops and logs it). */
export function parseResult(r: ValyuResult): ParsedRecord | undefined {
  const dataset = str(r.source);
  const family = dataset ? FAMILY_BY_DATASET[dataset] : undefined;
  if (!dataset || !family) return undefined;
  const url = str(r.url) ?? '';
  const valyuId = str(r.id) ?? url;
  let card: SourceCard;
  let text: string;
  // PubMed titles can carry markup ("<i> PCSK9 </i> Variants ..."): drop the tags and squeeze the spaces.
  let title = (str(r.title) ?? '').replace(/<\/?[a-z][^>]*>/gi, ' ').replace(/\s+/g, ' ').trim();
  switch (CARD_KIND_BY_FAMILY[family]) {
    case 'trial': {
      const t = readTrialJson(r.content);
      card = trialCard(r, t);
      text = t ? trialText(t) : String(r.content ?? '');
      // The brief title reads better than the official one; the acronym (SELECT, FOURIER) is how people name a trial.
      const base = str(t?.brief_title) ?? str(t?.official_title) ?? title;
      const acronym = str(t?.acronym);
      title = acronym && !base.toUpperCase().includes(acronym.toUpperCase()) ? `${acronym}: ${base}` : base;
      break;
    }
    case 'paper':
    case 'preprint':
      card = paperCard(r, CARD_KIND_BY_FAMILY[family] === 'paper' ? 'paper' : 'preprint');
      text = str(r.content) ?? str(r.abstract) ?? '';
      break;
    case 'patent':
      card = patentCard(r);
      text = str(r.content) ?? '';
      break;
    case 'drug_label':
      card = dropUndefined({
        kind: 'drug_label' as const,
        dailymedId: valyuId.replace(/^dailymed-/, ''),
        drug: title || undefined,
        labelDate: str(r.publication_date),
      });
      text = str(r.content) ?? '';
      break;
    case 'web':
      card = webCard(url, r);
      text = str(r.content) ?? str(r.description) ?? '';
      break;
    default:
      card = dropUndefined({ kind: 'other' as const, valyuId, publicationDate: str(r.publication_date), reason: 'no_card' as const });
      text = structuredText(r.content);
  }
  text = trimText(cleanText(text), KEEP_CHARS[family]);
  return { dataset, family, valyuId, url, title: title || url, card, text, keys: recordKeys(r, family, card, url, title), raw: r };
}

/** Remove keys whose value is undefined, so optional fields are absent rather than present-and-undefined. */
export function dropUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}
