// Which study is a search result? We read only the result's own identity: its url, doi, id and (PubMed) pmid/pmcid
// fields. Never its text: a review lists the trial it discusses in its references, and that must not count.
export type Identity = { nct?: string; doi?: string; pmid?: string; pmcid?: string; arxiv?: string; patent?: string };

// The fields of a Valyu result we look at. Everything else is ignored on purpose.
export type ResultLike = {
  url?: string; doi?: string | null; id?: string | number | null;
  pmid?: string | number | null; pmcid?: string | null; source?: string;
  metadata?: Record<string, unknown> | null;
};

export const normDoi = (d: string) =>
  decodeURIComponent(d).trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '').replace(/^doi:/, '').replace(/[.,;)\]]+$/, '');

const NCT = /\b(NCT\d{8})\b/i;
const ARXIV = /arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/i;
const PUBMED = /pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)\/?(?:$|[?#])/i;
const PMC = /(?:pubmed\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov\/pmc\/articles)\/(PMC\d+)/i;
const DOI_IN_URL = /(?:doi\.org\/|\/doi\/(?:full\/|abs\/|pdf\/)?|\/fulltext\/|\/content\/)(10\.\d{4,9}\/[^?#\s]+?)(?:v\d+)?(?:\/full|\.full|\.pdf)?(?:$|[?#])/i;
// The Lancet family puts the DOI suffix in the URL as a PII: .../PIIS0140-6736(23)02511-4/fulltext
const LANCET_PII = /PII(S\d{4}-\d{3}[\dX]\(\d{2}\)\d{5}-[\dX])/i;
// Publishers that put the DOI suffix in the URL without its prefix (found as false misses in E3, 12 Dec):
// Nature: nature.com/articles/<suffix> = 10.1038/<suffix>; CDC MMWR: .../mmwr/volumes/73/wr/mm7345a4.htm = 10.15585/mmwr.mm7345a4
const NATURE = /nature\.com\/articles\/((?:s\d{5}-\d{3}-\d{4,5}-[\dx]|[a-z]+\d+))(?:$|[?#/.])/i;
const MMWR = /cdc\.gov\/mmwr\/volumes\/\d+\/wr\/(mm\d{4}a\d+)\.htm/i;
const GOOGLE_PATENT = /patents\.google\.com\/patent\/([A-Z]{2}\d+)/i;

export function identityOf(r: ResultLike): Identity {
  const id: Identity = {};
  const url = r.url ?? '';
  const ownId = r.id == null ? '' : String(r.id);

  const nct = ownId.match(NCT)?.[1] ?? url.match(/clinicaltrials\.gov\/(?:study|ct2\/show)\/(NCT\d{8})/i)?.[1];
  if (nct) id.nct = nct.toUpperCase();

  const doi = r.doi || url.match(DOI_IN_URL)?.[1] || (url.match(LANCET_PII) ? `10.1016/${url.match(LANCET_PII)![1]}` : undefined)
    || (url.match(NATURE) ? `10.1038/${url.match(NATURE)![1]}` : undefined)
    || (url.match(MMWR) ? `10.15585/mmwr.${url.match(MMWR)![1]}` : undefined);
  if (doi) id.doi = normDoi(doi);

  const pmid = r.pmid != null && r.pmid !== '' ? String(r.pmid) : url.match(PUBMED)?.[1];
  if (pmid) id.pmid = pmid;
  const pmcid = r.pmcid || url.match(PMC)?.[1];
  if (pmcid) id.pmcid = pmcid.toUpperCase();

  const arxiv = url.match(ARXIV)?.[1] ?? (id.doi?.match(/^10\.48550\/arxiv\.(\d{4}\.\d{4,5})/)?.[1]);
  if (arxiv) id.arxiv = arxiv;

  const meta = r.metadata ?? {};
  const patentNumber = typeof meta.patent_number === 'string' ? meta.patent_number : undefined;
  const country = typeof meta.country === 'string' ? meta.country : 'US';
  const patent = url.match(GOOGLE_PATENT)?.[1] ?? (patentNumber ? `${country}${patentNumber}` : undefined);
  if (patent) id.patent = patent.toUpperCase().replace(/(B\d|A\d)$/, '');
  return id;
}

// True when the result is the expected study under any of the study's IDs.
export function isStudy(result: Identity, expected: Identity): boolean {
  return (
    (!!expected.nct && result.nct === expected.nct.toUpperCase()) ||
    (!!expected.doi && result.doi === normDoi(expected.doi)) ||
    (!!expected.pmid && result.pmid === expected.pmid) ||
    (!!expected.arxiv && result.arxiv === expected.arxiv) ||
    (!!expected.patent && result.patent === expected.patent.toUpperCase())
  );
}
