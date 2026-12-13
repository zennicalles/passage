// Report text comes from a model that read web pages. Each case below is something a page could have planted.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Report } from './Report';

const html = (markdown: string) => renderToStaticMarkup(<Report markdown={markdown} />);

describe('Report renders model text safely', () => {
  it.each([
    ['a script tag', 'Text <script>alert(1)</script> after'],
    ['an image with onerror', 'Text <img src=x onerror="alert(1)"> after'],
    ['an iframe', '<iframe src="https://evil.example"></iframe>'],
  ])('drops raw HTML: %s', (_name, markdown) => {
    const out = html(markdown);
    expect(out).not.toMatch(/<script|<img|<iframe|onerror/i);
  });

  it.each([
    ['javascript:', '[x](javascript:alert(1))'],
    ['entity-encoded javascript:', '[x](jav&#x61;script:alert(1))'],
    ['data:', '[x](data:text/html;base64,PHNjcmlwdD4=)'],
    ['vbscript:', '[x](vbscript:msgbox(1))'],
    ['an autolink', '<javascript:alert(1)>'],
  ])('keeps no %s link', (_name, markdown) => {
    expect(html(markdown)).not.toMatch(/href="(?!https?:)[^"]+"/);
  });

  it('drops Markdown images, which could track readers', () => {
    expect(html('![x](https://evil.example/pixel.png)')).not.toMatch(/<img|pixel\.png/);
  });

  it('keeps tables and ordinary links, opening in a new tab without a referrer', () => {
    const out = html('| a | b |\n|---|---|\n| 1 | 2 |\n\n[PubMed](https://pubmed.ncbi.nlm.nih.gov/1/)');
    expect(out).toContain('<table>');
    expect(out).toContain('href="https://pubmed.ncbi.nlm.nih.gov/1/"');
    expect(out).toContain('rel="noopener noreferrer nofollow"');
  });

  it('renders a citation as a real link to its source, marked with its passage id', () => {
    const out = html('Drug X lowered outcome Y [P12](https://example.org/paper).');
    expect(out).toMatch(/<a href="https:\/\/example\.org\/paper"[^>]*class="citation"[^>]*data-passage="P12"[^>]*>P12<\/a>/);
  });

  it('leaves a citation whose URL was unsafe as an unlinked marker, never a script link', () => {
    const out = html('Claim [P3](javascript:alert(1)).');
    expect(out).not.toContain('javascript:');
  });
});

describe('citations inside a Markdown table', () => {
  it('render as citations in their cells, like any other', () => {
    const out = html('| Study | Result |\n|---|---|\n| TRIAL-X [P6](https://x.org/a) | 8.1% vs 11.4% [P1](https://x.org/b) |');
    expect(out).toMatch(/<td data-label="Study">TRIAL-X <a[^>]*class="citation"[^>]*data-passage="P6"/);
    expect(out).toMatch(/<td data-label="Result">8\.1% vs 11\.4% <a[^>]*class="citation"[^>]*data-passage="P1"/);
  });

  it('labels each table cell with its column heading, for the card layout on a phone', () => {
    const out = html('| Study | Design | Primary result |\n|---|---|---|\n| RECOVERY | RCT | 22.9% vs 25.7% |');
    expect(out).toContain('<td data-label="Study">RECOVERY</td>');
    expect(out).toContain('<td data-label="Primary result">22.9% vs 25.7%</td>');
    expect(out).not.toContain('<th data-label');
  });

  it('adds the citation\'s source to its spoken label and tooltip when the page knows it', () => {
    const out = renderToStaticMarkup(<Report markdown="Claim [P6](https://x.org/a)." sourceOf={(id) => (id === 'P6' ? 'source 2 of 5' : undefined)} />);
    expect(out).toContain('aria-label="Evidence P6, source 2 of 5"');
    expect(out).toContain('title="Passage P6, source 2 of 5"');
    expect(html('Claim [P6](https://x.org/a).')).toContain('aria-label="Evidence P6"');
  });
});
