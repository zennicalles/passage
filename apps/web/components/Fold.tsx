// A secondary part of the report page, folded: its title and its result on one line, so folding hides no verdict.
// A plain <details>, so it opens with the keyboard and works without JavaScript.
export function Fold({ id, title, result, tone = 'text-muted', defaultOpen = false, children }: {
  id: string;
  title: string;
  result?: React.ReactNode;
  tone?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details id={id} data-fold={id} className="fold scroll-mt-6" open={defaultOpen}>
      <summary>
        <span aria-hidden className="chev">›</span>
        <span className="fold-title text-[0.9375rem] font-semibold text-ink">{title}</span>
        {result !== undefined && <span className={`text-sm ${tone}`}>{result}</span>}
      </summary>
      <div className="pb-8 sm:pl-5">{children}</div>
    </details>
  );
}
