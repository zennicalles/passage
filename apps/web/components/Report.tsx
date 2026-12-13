// Renders the report's Markdown safely. Report text comes from a model that read web pages, so:
// raw HTML is dropped, images are dropped (a remote image could track readers), only http(s) links survive,
// and rehype-sanitize cleans whatever is left. Citations arrive as links whose text is a passage id, e.g. [P12](url).
import { useMemo } from 'react';
import Markdown, { type Components } from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import { safeUrl } from '@/lib/safe-url';

export const CITATION_TEXT = /^P\d+$/;

/** How many citations of each passage the Markdown holds: the links rendered as citations, counted from the text
 *  itself, so the number is right in the first HTML and never waits for the page to count its own links. */
export function citationCounts(markdown: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [, id] of markdown.matchAll(/\[(P\d+)\]\(/g)) counts.set(id!, (counts.get(id!) ?? 0) + 1);
  return counts;
}

interface HastNode { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HastNode[] }

const hastText = (node: HastNode): string => node.type === 'text' ? node.value ?? '' : (node.children ?? []).map(hastText).join('');

/** Gives every table cell its column's heading as data-label, so on a phone a wide table can show each row as a card
 *  ("Primary result: ...") instead of hiding columns off the side. Runs after sanitizing, which would drop it. */
function labelTableCells() {
  return (tree: unknown) => {
    const walk = (node: HastNode) => {
      if (node.tagName === 'table') {
        const rows: HastNode[] = [];
        const collect = (n: HastNode) => { if (n.tagName === 'tr') rows.push(n); else n.children?.forEach(collect); };
        collect(node);
        const cells = (row: HastNode) => (row.children ?? []).filter((c) => c.tagName === 'th' || c.tagName === 'td');
        const head = rows.find((row) => cells(row).every((c) => c.tagName === 'th'));
        const labels = head ? cells(head).map((c) => hastText(c).trim()) : [];
        for (const row of rows) {
          if (row === head) continue;
          cells(row).forEach((cell, i) => { if (labels[i]) cell.properties = { ...cell.properties, dataLabel: labels[i] }; });
        }
        return;
      }
      node.children?.forEach(walk);
    };
    walk(tree as HastNode);
  };
}

function textOf(children: React.ReactNode): string {
  return Array.isArray(children) ? children.map(textOf).join('') : typeof children === 'string' ? children : '';
}

export interface ReportProps {
  markdown: string;
  onCitation?: (passageId: string) => void;
  /** "source 1 of 13" for a passage id, added to a citation's tooltip and spoken label. */
  sourceOf?: (passageId: string) => string | undefined;
}

export function Report({ markdown, onCitation, sourceOf }: ReportProps) {
  // Kept stable across renders: a new components object makes react-markdown remount every link,
  // which drops keyboard focus each time the evidence panel opens.
  const components = useMemo<Components>(() => ({
    a({ href, children }) {
      const text = textOf(children);
      const link = { href, target: '_blank', rel: 'noopener noreferrer nofollow' } as const;
      if (!CITATION_TEXT.test(text)) return <a {...link}>{children}</a>;
      const source = sourceOf?.(text);
      return (
        <a
          {...link}
          className="citation"
          data-passage={text}
          aria-label={source ? `Evidence ${text}, ${source}` : `Evidence ${text}`}
          title={source ? `Passage ${text}, ${source}` : undefined}
          onClick={(event) => {
            // A plain click opens the passage beside the report; a new-tab click follows the link to the source.
            if (!onCitation || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
            event.preventDefault();
            onCitation(text);
          }}
        >
          {text}
        </a>
      );
    },
  }), [onCitation, sourceOf]);
  const body = useMemo(() => (
    <Markdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeSanitize, labelTableCells]}
      skipHtml
      disallowedElements={['img']}
      unwrapDisallowed
      urlTransform={safeUrl}
      components={components}
    >
      {markdown}
    </Markdown>
  ), [markdown, components]);
  return <div className="report">{body}</div>;
}
