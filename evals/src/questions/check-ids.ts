/* eslint-disable no-console -- a command-line script: its printed summary is the point */
/* eslint-disable @typescript-eslint/no-explicit-any -- registry and Valyu JSON, read field by field once */
// Checks that every expected ID exists, by asking the registry that issued it (all free, no key):
//   NCT -> ClinicalTrials.gov API v2; DOI -> Crossref; PMID (looked up from the DOI) -> PubMed E-utilities;
//   arXiv -> arXiv API; patent -> Google Patents page.
// Writes questions/id-checks.json: for each ID, whether it resolved and the title the registry gave,
// so a person can confirm the title is the study we meant. Run: node src/questions/check-ids.ts
import { writeFileSync } from 'node:fs';
import { loadQuestions } from './load.ts';

type Check = { question: string; study: string; kind: string; id: string; ok: boolean; title?: string; pmid?: string; note?: string };

const UA = { 'User-Agent': 'research-evals-id-check/1.0' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson(url: string): Promise<any | undefined> {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20_000) });
  return res.ok ? res.json() : undefined;
}

async function checkNct(nct: string) {
  const j = await getJson(`https://clinicaltrials.gov/api/v2/studies/${nct}?fields=protocolSection.identificationModule`);
  const m = j?.protocolSection?.identificationModule;
  return m ? { ok: true, title: [m.acronym, m.briefTitle].filter(Boolean).join(' | ') } : { ok: false };
}

async function checkDoi(doi: string) {
  const j = await getJson(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
  const title = j?.message?.title?.[0];
  if (!title) return { ok: false };
  await sleep(400); // PubMed allows 3 requests a second without a key
  const p = await getJson(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&term=${encodeURIComponent(doi)}[doi]`);
  const ids: string[] = p?.esearchresult?.idlist ?? [];
  return { ok: true, title: `${title} (${j.message['container-title']?.[0] ?? ''}, ${j.message.issued?.['date-parts']?.[0]?.[0] ?? ''})`, pmid: ids.length === 1 ? ids[0] : undefined };
}

async function checkArxiv(id: string) {
  const res = await fetch(`https://export.arxiv.org/api/query?id_list=${id}`, { headers: UA, signal: AbortSignal.timeout(20_000) });
  const xml = await res.text();
  const title = xml.match(/<entry>[\s\S]*?<title>([\s\S]*?)<\/title>/)?.[1]?.replace(/\s+/g, ' ').trim();
  return title ? { ok: true, title } : { ok: false };
}

async function checkPatent(number: string) {
  const res = await fetch(`https://patents.google.com/patent/${number}B1/en`, { headers: UA, signal: AbortSignal.timeout(20_000) });
  const res2 = res.ok ? res : await fetch(`https://patents.google.com/patent/${number}B2/en`, { headers: UA, signal: AbortSignal.timeout(20_000) });
  if (!res2.ok) return { ok: false };
  const title = (await res2.text()).match(/<title>([\s\S]*?)<\/title>/)?.[1]?.trim();
  return { ok: Boolean(title), title };
}

const checks: Check[] = [];
for (const q of loadQuestions().questions) {
  for (const s of q.expected) {
    for (const [kind, id] of Object.entries(s.ids) as [string, string][]) {
      if (kind === 'pmid') continue; // PMIDs are filled from the DOI check below
      let r: { ok: boolean; title?: string; pmid?: string };
      try {
        r = kind === 'nct' ? await checkNct(id) : kind === 'doi' ? await checkDoi(id) : kind === 'arxiv' ? await checkArxiv(id) : await checkPatent(id);
      } catch {
        r = { ok: false };
      }
      checks.push({ question: q.id, study: s.study, kind, id, ...r });
      console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${q.id} ${kind.padEnd(6)} ${id.padEnd(32)} ${r.pmid ? `pmid ${r.pmid} ` : ''}${(r.title ?? '').slice(0, 90)}`);
      await sleep(400);
    }
  }
}
writeFileSync(new URL('../../questions/id-checks.json', import.meta.url),
  JSON.stringify({ checkedAt: new Date().toISOString(), method: 'see header of src/questions/check-ids.ts', checks }, null, 1) + '\n');
const failed = checks.filter((c) => !c.ok);
console.log(`${checks.length - failed.length} of ${checks.length} IDs resolved`);
process.exitCode = failed.length ? 1 : 0;
