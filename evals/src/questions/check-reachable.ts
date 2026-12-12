/* eslint-disable no-console -- a command-line script: its printed summary is the point */
/* eslint-disable @typescript-eslint/no-explicit-any -- registry and Valyu JSON, read field by field once */
// Can Valyu return each expected study at all? One search per study, named by its registry title.
// If a study cannot be reached this way, recall on it would measure Valyu's index, not our pipeline,
// so it is marked unreachable and left out of the recall denominator.
// Writes questions/reachability.json. Paid: every call is logged to runs/valyu-spend.jsonl; hard stop at CAP_USD.
// Run: node --env-file=<path to .env> src/questions/check-reachable.ts [--only q41,q42]
// --only checks just those questions and keeps every other entry as it was (so earlier denominators do not move).
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadQuestions } from './load.ts';
import { identityOf, isStudy } from '../retrieval/identity.ts';

const CAP_USD = 1.2;
const WORST_CALL_USD = 0.04; // 3 results at the highest per-result price we name (patents, $0.008) with margin
const LEDGER = new URL('../../runs/valyu-spend.jsonl', import.meta.url);
mkdirSync(new URL('../../runs/', import.meta.url), { recursive: true }); // before any paid call, so no cost goes unrecorded

type IdCheck = { id: string; ok: boolean; title?: string };
const idChecks: IdCheck[] = JSON.parse(readFileSync(new URL('../../questions/id-checks.json', import.meta.url), 'utf8')).checks;
const cleanTitle = (t: string) =>
  t.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/ \([^()]*, \d{4}\)$/, '').split(' | ').pop()!.slice(0, 300);
const titles = new Map(idChecks.filter((c) => c.ok && c.title).map((c) => [c.id, cleanTitle(c.title!)]));

function spentUsd(): number {
  if (!existsSync(LEDGER)) return 0;
  // This script's own spend: the ledger is shared with other paid scripts.
  return readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.script === 'check-reachable').reduce((sum, e) => sum + e.costUsd, 0);
}

async function search(body: Record<string, unknown>, label: string): Promise<any[]> {
  if (spentUsd() + WORST_CALL_USD > CAP_USD) throw new Error(`spend cap $${CAP_USD} reached`);
  const key = process.env.VALYU_API_KEY;
  if (!key) throw new Error('VALYU_API_KEY is not set');
  const started = Date.now();
  const res = await fetch('https://api.valyu.ai/v1/search', {
    method: 'POST',
    headers: { 'x-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({ response_length: 500, ...body }),
    signal: AbortSignal.timeout(60_000),
  });
  const data: any = await res.json().catch(() => ({}));
  const costUsd = Number(data.total_deduction_dollars ?? 0);
  appendFileSync(LEDGER, JSON.stringify({
    at: new Date().toISOString(), script: 'check-reachable', label, http: res.status, txId: data.tx_id ?? null, costUsd, ms: Date.now() - started,
  }) + '\n');
  return data.results ?? [];
}

type Entry = { question: string; study: string; reachable: boolean; via: string | null };
const o = process.argv.indexOf('--only');
const only = o > 0 ? new Set(process.argv[o + 1]!.split(',')) : null;
const kept: Entry[] = only ? (JSON.parse(readFileSync(new URL('../../questions/reachability.json', import.meta.url), 'utf8')).studies as Entry[]).filter((e) => !only.has(e.question)) : [];
const out: Entry[] = [...kept];
for (const q of loadQuestions().questions.filter((x) => !only || only.has(x.id))) {
  for (const s of q.expected) {
    const title = [s.ids.doi, s.ids.nct, s.ids.arxiv, s.ids.patent].map((id) => id && titles.get(id)).find(Boolean) ?? s.study;
    const tries: [string, Record<string, unknown>][] = [['all sources', { query: title, max_num_results: 3 }]];
    if (s.ids.nct) tries.push(['trials only', { query: `${s.study} ${title}`.slice(0, 380), max_num_results: 3, included_sources: ['valyu/valyu-clinical-trials'] }]);
    if (s.ids.patent) tries.push(['patents only', { query: title, max_num_results: 3, included_sources: ['valyu/valyu-patents'] }]);
    let via: string | null = null;
    for (const [how, body] of tries) {
      const hit = (await search(body, `${q.id} ${s.study} (${how})`)).find((r) => isStudy(identityOf(r), s.ids));
      if (hit) { via = `${how}: ${hit.url}`; break; }
    }
    out.push({ question: q.id, study: s.study, reachable: via !== null, via });
    console.log(`${via ? 'yes' : 'NO '} ${q.id} ${s.study.padEnd(40)} ${via ?? ''}`);
  }
}
writeFileSync(new URL('../../questions/reachability.json', import.meta.url),
  JSON.stringify({ checkedAt: new Date().toISOString(), method: 'see header of src/questions/check-reachable.ts', studies: out }, null, 1) + '\n');
console.log(`${out.filter((o) => o.reachable).length} of ${out.length} reachable; Valyu spent so far $${spentUsd().toFixed(4)}`);
