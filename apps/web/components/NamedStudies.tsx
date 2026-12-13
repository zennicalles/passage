// "Studies it set out to find": each study the planner or the follow-up step named, and what
// became of it. Code sets every status from the search records and the report's citations; nothing is guessed.
import type { NamedStudy, Source, TaskView } from '@/lib/contract';
import { cleanTitle } from '@/lib/evidence-table';

const STATUS: Record<NamedStudy['status'], { label: string; tone: string }> = {
  found_cited: { label: 'Found and cited', tone: 'text-ok' },
  found_not_cited: { label: 'Found, not cited', tone: 'text-muted' },
  // Quiet, not a warning: a name can be wrong, and a search may have returned the report that selection then dropped.
  not_found: { label: 'Own report not held', tone: 'text-muted' },
  not_searched: { label: 'Not searched', tone: 'text-faint' },
};

function SourceLine({ source, onPassage }: { source: Source; onPassage?: (id: string) => void }) {
  return (
    <p className="text-xs">
      {onPassage && source.passages[0] ? (
        <button type="button" onClick={() => onPassage(source.passages[0]!.id)} className="text-left text-accent underline">{cleanTitle(source.title)}</button>
      ) : cleanTitle(source.title)}
    </p>
  );
}

const REASON: Record<NonNullable<NamedStudy['reason']>, string> = {
  already_held: 'already among the sources',
  over_cap: 'skipped near the cost cap',
  not_in_passage: 'the name was not in the passage it came from',
  duplicate: 'the same study under another name',
  bad_name: 'not a study name',
};

export function NamedStudies({ task, onPassage }: { task: TaskView; onPassage?: (id: string) => void }) {
  const studies = task.report?.namedStudies;
  if (!studies || studies.length === 0) return null;
  const sourceById = new Map((task.sources ?? []).map((s) => [s.id, s]));
  const queryById = new Map(task.progress.searches.map((s) => [s.id, s.query]));
  return (
    <div aria-label="Studies it set out to find" role="group" className="space-y-2">
      <h3 className="text-sm font-medium">Studies it set out to find <span className="font-normal text-muted">({studies.length})</span></h3>
      {studies.some((s) => s.status === 'not_found' && s.origin === 'plan') && (
        // The report's own note under its gaps list, word for word, shown on the same condition.
        <p className="text-xs text-muted">
          The planning step names studies from what the model already knows, before any search, so it can name one that is
          wrong or off the question. A study it names only by its authors may still be cited above under its paper's title.
        </p>
      )}
      <ul className="divide-y divide-rule rounded border border-rule text-sm">
        {studies.map((study) => {
          const status = STATUS[study.status];
          const found = study.sourceIds.flatMap((id) => sourceById.get(id) ?? []);
          const related = (study.relatedSourceIds ?? []).flatMap((id) => sourceById.get(id) ?? []);
          const queries = study.searchIds.flatMap((id) => queryById.get(id) ?? []);
          return (
            <li key={`${study.origin}-${study.name}`} data-named-study={study.status} className="space-y-0.5 px-3 py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-medium">{study.name}</span>
                <span className={`text-xs font-medium ${status.tone}`}>
                  {status.label}{study.reason ? `: ${REASON[study.reason]}` : ''}
                </span>
              </div>
              <p className="text-xs text-muted">
                {study.origin === 'plan' ? 'Named in the plan' : 'Named by the sources'}
                {study.namedIn.length > 0 && onPassage && (
                  <> in {study.namedIn.map((id, i) => (
                    <span key={id}>{i > 0 && ', '}<button type="button" onClick={() => onPassage(id)} className="font-mono text-accent underline">{id}</button></span>
                  ))}</>
                )}
                {study.title && <>; expected paper: <q>{study.title}</q></>}
                {queries.length > 0 && <>; searched as <q className="font-mono">{queries[0]}</q>{queries.length > 1 ? ` and ${queries.length - 1} more` : ''}</>}
              </p>
              {found.map((source) => <SourceLine key={source.id} source={source} onPassage={onPassage} />)}
              {related.length > 0 && (
                <div data-related-sources className="pt-0.5 text-xs">
                  <p className="text-muted">Found writing about it, not its own report:</p>
                  {related.map((source) => <SourceLine key={source.id} source={source} onPassage={onPassage} />)}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
