// While the report is being written: outlined boxes in its shape, so the reader knows what is coming.
export function ReportSkeleton() {
  const line = 'bone h-3';
  return (
    <div aria-hidden className="skeleton-late max-w-[45rem] space-y-6">
      <div className={`${line} w-24`} />
      {[['100%', '96%', '88%', '60%'], ['100%', '92%', '70%']].map((widths, i) => (
        <div key={i} className="space-y-2.5">{widths.map((w, j) => <div key={j} className={line} style={{ width: w }} />)}</div>
      ))}
      <div className={`${line} w-32`} />
    </div>
  );
}
