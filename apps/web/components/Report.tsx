// Renders the report's Markdown safely. Report text comes from a model that read web pages, so:
// raw HTML is dropped, images are dropped (a remote image could track readers), only http(s) links survive,
// and rehype-sanitize cleans whatever is left. Citations arrive as links whose text is a passage id, e.g. [P12](url).
import { useMemo } from 'react';
import Markdown, { type Components } from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import { safeUrl } from '@/lib/safe-url';

export const CITATION_TEXT = /^P\d+$/;

function textOf(children: React.ReactNode): string {
  return Array.isArray(children) ? children.map(textOf).join('') : typeof children === 'string' ? children : '';
}

export interface ReportProps {
  markdown: string;
  onCitation?: (passageId: string) => void;
}

export function Report({ markdown, onCitation }: ReportProps) {
  // Kept stable across renders: a new components object makes react-markdown remount every link,
  // which drops keyboard focus each time the evidence panel opens.
  const components = useMemo<Components>(() => ({
    a({ href, children }) {
      const text = textOf(children);
      const link = { href, target: '_blank', rel: 'noopener noreferrer nofollow' } as const;
      if (!CITATION_TEXT.test(text)) return <a {...link}>{children}</a>;
      return (
        <a
          {...link}
          className="citation"
          data-passage={text}
          aria-label={`Evidence ${text}`}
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
  }), [onCitation]);
  const body = useMemo(() => (
    <Markdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeSanitize]}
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
