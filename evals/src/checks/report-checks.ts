// Code checks on one finished task. No model: each check is a rule code can decide.
// A check that cannot be decided from what we were given says "not_measured". It is never counted as a pass or
// a fail, and its count is always shown next to the others.
import { CARD_KIND_BY_FAMILY, FAMILY_BY_DATASET, TaskView, type WrittenSentence } from '@research-service/shared';
import { checkSentences } from '@research-service/research';
import { disagreementsFromOneSource } from './disagreement.ts';

export type CheckStatus = 'pass' | 'fail' | 'not_measured';
const safeDecode = (u: string) => { try { return decodeURIComponent(u); } catch { return u; } };

export type CheckResult = { name: string; status: CheckStatus; detail: string };

export type CheckInput = {
  task: unknown; // as returned by GET /tasks/:id; checked against the contract first
  sentences?: WrittenSentence[]; // from result/final; not on the public API
  ledgerPaidCalls?: number; // paid steps in the ledger (Valyu + model); not on the public API
  ledgerTxIds?: Record<string, string | null>; // search step key -> Valyu tx_id
};

const EPSILON_USD = 1e-6;
// The parts by kind are each rounded to 6 decimals, so their sum may exceed the total by up to half a millionth each.
const PARTS_EPSILON_USD = 5e-6;
const result = (name: string, ok: boolean, detail: string): CheckResult => ({ name, status: ok ? 'pass' : 'fail', detail });
const notMeasured = (name: string, detail: string): CheckResult => ({ name, status: 'not_measured', detail });

export function checkTask(input: CheckInput): CheckResult[] {
  const parsed = TaskView.safeParse(input.task);
  if (!parsed.success) return [result('contract', false, parsed.error.issues.map((i) => i.message).join('; '))];
  const task = parsed.data;
  const out: CheckResult[] = [result('contract', true, 'matches the TaskView schema and its consistency rules')];

  // Cost: spent + possibly charged within the cap, and the parts add up.
  const { spentUsd, possiblyChargedUsd, byKind } = task.cost;
  out.push(result('cost_within_cap', task.costUsd <= task.limits.capUsd + EPSILON_USD,
    `cost $${task.costUsd.toFixed(4)} against cap $${task.limits.capUsd.toFixed(2)}`));
  const parts = byKind.valyuUsd + byKind.modelUsd + byKind.computeUsd;
  out.push(result('cost_adds_up', Math.abs(task.costUsd - (spentUsd + possiblyChargedUsd)) < EPSILON_USD && parts <= spentUsd + possiblyChargedUsd + PARTS_EPSILON_USD,
    `costUsd ${task.costUsd} = spent ${spentUsd} + possibly charged ${possiblyChargedUsd}; by kind ${parts.toFixed(6)}`));
  const searchCost = task.progress.searches.reduce((s, r) => s + (r.costUsd ?? 0), 0);
  out.push(result('search_costs_in_valyu_total', searchCost <= byKind.valyuUsd + possiblyChargedUsd + EPSILON_USD,
    `searches $${searchCost.toFixed(4)} against Valyu $${byKind.valyuUsd.toFixed(4)}`));

  // Steps: the public view shows only the searches; model calls are in the ledger.
  out.push(input.ledgerPaidCalls === undefined
    ? notMeasured('steps_within_limit', 'needs the ledger: model calls are not in the public view')
    : result('steps_within_limit', input.ledgerPaidCalls <= task.limits.maxSteps, `${input.ledgerPaidCalls} paid calls against ${task.limits.maxSteps}`));

  if (task.status !== 'completed') {
    for (const name of ['citations', 'disagreement_sources', 'no_invented_sources', 'metadata_kept', 'links_in_markdown']) out.push(notMeasured(name, `task ${task.status}: no report`));
    return out;
  }
  const sources = task.sources!;
  const passages = sources.flatMap((s) => s.passages);

  // Citations: every sentence cited, every cited passage exists (the research package's own check, rerun here on the stored sentences).
  if (!input.sentences) {
    out.push(notMeasured('citations', 'needs the written sentences from result/final'));
  } else {
    const c = checkSentences(input.sentences, passages);
    out.push(result('citations', c.ok, `${c.issues.length} issues; ${c.citationCheck.resolved} of ${c.citationCheck.cited} citations resolve`));
  }
  // A conflict between two bodies of evidence must cite at least two sources (disagreement.ts).
  if (!input.sentences) {
    out.push(notMeasured('disagreement_sources', 'needs the written sentences from result/final'));
  } else {
    const one = disagreementsFromOneSource(input.sentences, passages);
    out.push(result('disagreement_sources', one.length === 0, one.length
      ? `${one.length} sentences claim a conflict between two parties but cite one source: ${one.map((d) => `#${d.sentenceIndex} (${d.sourceId})`).join(', ')}`
      : 'every claimed conflict between two parties cites at least two sources'));
  }

  // No invented sources: every source was returned by a search we ran, and that search was paid for.
  const searchIds = new Set(task.progress.searches.filter((r) => r.status === 'done' || r.status === 'partial').map((r) => r.id));
  const orphans = sources.filter((s) => s.foundBy.length === 0 || s.foundBy.some((id) => !searchIds.has(id)));
  const sourceIds = new Set(sources.map((s) => s.id));
  const strayPassages = passages.filter((p) => !sourceIds.has(p.sourceId));
  let detail = `${orphans.length} sources not traced to a finished search; ${strayPassages.length} passages without a source`;
  let ok = orphans.length === 0 && strayPassages.length === 0;
  if (input.ledgerTxIds) {
    const unpaid = [...new Set(sources.flatMap((s) => s.foundBy))].filter((id) => !input.ledgerTxIds![id]);
    ok &&= unpaid.length === 0;
    detail += `; ${unpaid.length} searches without a Valyu tx_id`;
  }
  out.push(result('no_invented_sources', ok, detail));

  // Metadata kept: dataset id, family and card agree with the agreed table; Valyu's own id and url are present.
  const wrong = sources.filter((s) => FAMILY_BY_DATASET[s.source] !== s.family
    || (s.card.kind !== CARD_KIND_BY_FAMILY[s.family] && s.card.kind !== 'other')
    || !s.valyuId || !s.url);
  out.push(result('metadata_kept', wrong.length === 0, `${wrong.length} of ${sources.length} sources with a missing id or a family/card mismatch`));

  // Every [P12] link in the Markdown points at the url of the passage's own source.
  const urlOfPassage = new Map(passages.map((p) => [p.id, sources.find((s) => s.id === p.sourceId)!.url]));
  const links = [...task.report!.markdown.matchAll(/\[(P\d+)\]\(([^)\s]+)\)/g)];
  // The renderer percent-encodes characters a Markdown link cannot hold, such as the brackets in Lancet URLs.
  const same = (a: string | undefined, b: string) => a !== undefined && (a === b || safeDecode(a) === safeDecode(b));
  const badLinks = links.filter(([, id, url]) => !same(urlOfPassage.get(id!), url!));
  out.push(result('links_in_markdown', links.length > 0 && badLinks.length === 0, `${badLinks.length} of ${links.length} citation links point elsewhere`));
  return out;
}
