// What we know about one source, laid out for its kind. Every field shown comes from the backend's card;
// a field the source did not give reads "not provided", never a guess.
import type { Source, SourceCard as Card } from '@/lib/contract';
import {
  formatPhase, formatRegistryValue, hostOf, identifierLinks, KIND_LABEL, patentKind, shortAuthors, tierLabel, cleanSource,
} from '@/lib/evidence';
import { safeUrl } from '@/lib/safe-url';
import { cleanTitle, trialResults } from '@/lib/evidence-table';
import { KindIcon } from './KindIcon';
import { ResultsNote } from './ResultsNote';

export function KindBadge({ kind, label }: { kind: Card['kind']; label?: string }) {
  return (
    <span data-kind={kind} className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
      <KindIcon kind={kind} />{label ?? KIND_LABEL[kind]}
    </span>
  );
}

type Row = [label: string, value: React.ReactNode | undefined | null];

function Fields({ rows }: { rows: Row[] }) {
  return (
    <dl className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[0.8125rem] leading-snug [overflow-wrap:anywhere]">
      {rows.filter(([, value]) => value !== null).map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted">{label}</dt>
          <dd>{value === undefined || value === '' ? <span className="text-faint" title="The source did not provide this">not provided</span> : value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Valyu's "citation" is often the whole reference (authors, year, title, then a DOI run on): repeating the title is
 * noise, so it is shown only when it is something else, such as a journal name. The DOI becomes its own link.
 */
export function publishedIn(citation: string | undefined, title: string): string | undefined {
  if (!citation) return undefined;
  const plain = citation.replace(/\s*https?:\/\/doi\.org\/\S+$/, '').trim();
  const head = title.trim().slice(0, 40).toLowerCase();
  if (!plain || (head.length >= 10 && plain.toLowerCase().includes(head))) return undefined;
  return plain;
}

function rowsFor(card: Card, asOf: Date, title: string): Row[] {
  switch (card.kind) {
    case 'paper':
    case 'preprint':
      return [
        ['Authors', shortAuthors(card.authors)],
        // null: the source gave it, but it only repeats the title, so the row is left out rather than "not provided".
        ['Published in', card.citation ? publishedIn(card.citation, title) ?? null : undefined],
        ['Date', card.publicationDate],
        ['Cited by', card.citationCount === undefined ? undefined : `${card.citationCount.toLocaleString('en-GB')} papers`],
      ];
    case 'trial':
      return [
        ['Registry ID', <span key="id" className="font-mono">{card.nctId}</span>],
        ['Acronym', card.acronym],
        ['Phase', card.phase && formatPhase(card.phase)],
        ['Status', card.overallStatus && formatRegistryValue(card.overallStatus)],
        ['Enrolment', card.enrollmentCount === undefined ? undefined
          : `${card.enrollmentCount.toLocaleString('en-GB')}${card.enrollmentType ? ` (${card.enrollmentType === 'actual' ? 'actual' : 'planned'})` : ''}`],
        ['Conditions', card.conditions],
        ['Interventions', card.interventions && card.interventions.length > 0
          ? <ul key="iv">{card.interventions.map((i) => <li key={i.name}>{i.name}{i.armGroupLabels ? <span className="text-muted"> — {i.armGroupLabels}</span> : null}</li>)}</ul>
          : undefined],
        ['Primary outcome', card.primaryOutcomes && card.primaryOutcomes.length > 0
          ? <ul key="po">{card.primaryOutcomes.map((o) => <li key={o.measure}>{o.measure}{o.timeFrame ? <span className="text-muted"> ({o.timeFrame})</span> : null}</li>)}</ul>
          : undefined],
        ['Sponsor', card.leadSponsor],
        ['Started', card.startDate],
        ['Completed', card.completionDate],
        ['Results', <ResultsNote key="r" results={trialResults(card, asOf)} />],
      ];
    case 'patent':
      return [
        ['Number', <span key="n" className="font-mono">{card.country ?? ''}{card.patentNumber}</span>],
        ['Type', patentKind(card.kindCode)],
        ['Assignee', card.assignee],
        ['Filed', card.filingDate],
        ['Published', card.publishedDate],
        ['Claims', card.numberOfClaims],
        ['Classification', card.ipc],
      ];
    case 'drug_label':
      return [['Drug', card.drug], ['Label date', card.labelDate], ['DailyMed ID', <span key="d" className="font-mono">{card.dailymedId}</span>]];
    case 'web':
      return [
        ['Site', card.domain],
        // Search engines often report the crawl date as the page date, so an unreliable one is not shown at all.
        ['Page date', card.pageDateUnreliable ? <span key="pd" className="text-faint">not known reliably</span> : card.pageDate],
      ];
    case 'other':
      return [['Record ID', <span key="r" className="font-mono">{card.valyuId}</span>], ['Date', card.publicationDate]];
  }
}

/** `asOf` is when the report was made: "months since it ended" counts to then, not to today. */
export function SourceCard({ source: given, asOf = new Date(), trial }: { source: Source; asOf?: Date; trial?: string }) {
  const source = cleanSource(given);
  const card = source.card;
  const url = safeUrl(source.url);
  return (
    <section aria-label={`Source ${source.id}`} className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {/* No visible source id: the report's Sources list numbers sources in reading order, and two numbers
            for one source would confuse. The id stays in the label for tests and assistive tech. */}
        <KindBadge kind={card.kind} label={tierLabel(source, false, trial)} />
      </div>
      <h3 className="font-serif text-lg leading-snug">{cleanTitle(source.title)}</h3>
      {card.kind === 'preprint' && <p className="text-sm text-warn">Preprint: not peer reviewed.</p>}
      {card.kind === 'trial' && card.incomplete && (
        <p className="text-sm text-warn">The registry text was cut short, so some fields below are missing.</p>
      )}
      <Fields rows={rowsFor(card, asOf, source.title)} />
      {source.trialNctId && card.kind !== 'trial' && (
        <p className="text-sm">
          <span className="text-muted">Linked trial: </span>
          {trial && <>{trial}, </>}<a href={`https://clinicaltrials.gov/study/${source.trialNctId}`} target="_blank" rel="noopener noreferrer nofollow" className="font-mono text-ink underline decoration-rule-strong underline-offset-2 hover:decoration-current">{source.trialNctId}</a>
          <span className="text-muted"> (this source gives that registration number)</span>
        </p>
      )}
      {card.kind === 'trial' && trialResults(card, asOf).kind === 'none' && (
        <p className="text-xs text-muted">
          US law asks most trials to post results within a year of completion. This is Valyu’s copy of the registry and
          may lag; check ClinicalTrials.gov.
        </p>
      )}
      {card.kind === 'trial' && card.registryNote && <p className="text-xs text-muted">{card.registryNote}</p>}
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {url && <li><a href={url} target="_blank" rel="noopener noreferrer nofollow" className="text-ink underline decoration-rule-strong underline-offset-2 hover:decoration-current">Open source ↗</a> <span className="text-faint">{hostOf(url)}</span></li>}
        {identifierLinks(card).map((l) => (
          <li key={l.url}><a href={l.url} target="_blank" rel="noopener noreferrer nofollow" className="text-ink underline decoration-rule-strong underline-offset-2 hover:decoration-current">{l.label} ↗</a></li>
        ))}
      </ul>
    </section>
  );
}
