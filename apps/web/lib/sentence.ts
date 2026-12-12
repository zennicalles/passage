// Finds the sentence a citation backs, so it can be marked while its passage is open.

/** Where the sentence that ends at `before` starts: just after the last sentence end, or 0. */
export function sentenceStart(text: string, before: number): number {
  const head = text.slice(0, before);
  // A full stop, ? or ! (and any closing quote or bracket), then space, then what looks like a new sentence.
  // "8.1%" and "e.g. drug" do not match: no space after the dot, or a lower-case word follows.
  const ends = /[.!?]["”’')\]]*\s+(?=[A-Z0-9“"‘([])/g;
  let start = 0;
  for (const match of head.matchAll(ends)) start = match.index + match[0].length;
  return start;
}

/** A DOM range over the citation's sentence, up to (not including) the citation link, which has its own style. */
export function citedSentenceRange(link: HTMLElement): Range | null {
  const block = link.closest('p, li, td, th, blockquote');
  if (!block) return null;
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  const starts: number[] = [];
  let total = 0;
  for (const t of nodes) { starts.push(total); total += t.data.length; }
  const inLink = nodes.filter((t) => link.contains(t));
  const first = inLink[0];
  if (!first) return null;
  const linkStart = starts[nodes.indexOf(first)]!;
  const from = sentenceStart(nodes.map((t) => t.data).join(''), linkStart);
  const at = nodes.findIndex((t, i) => from >= starts[i]! && from < starts[i]! + t.data.length);
  if (at === -1) return null;
  const range = document.createRange();
  range.setStart(nodes[at]!, from - starts[at]!);
  range.setEndBefore(link);
  return range;
}

/** Marks the ranges with the ::highlight(cited) style, where the browser supports it. Returns a clean-up. */
export function markCited(ranges: (Range | null)[]): () => void {
  const kept = ranges.filter((r): r is Range => r !== null);
  if (kept.length === 0 || typeof CSS === 'undefined' || !('highlights' in CSS) || typeof Highlight === 'undefined') return () => {};
  CSS.highlights.set('cited', new Highlight(...kept));
  return () => { CSS.highlights.delete('cited'); };
}
