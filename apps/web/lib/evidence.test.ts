import { describe, expect, it } from 'vitest';
import { SOURCES } from '../fake-backend/fixtures.ts';
import { formatPhase, formatRegistryValue, identifierLinks, indexPassages, neighbours, passageForReading, patentKind, shortAuthors } from './evidence';

describe('evidence helpers', () => {
  it('finds every passage and its source, and the passages around it', () => {
    const index = indexPassages(SOURCES);
    const hit = index.get('P2')!;
    expect(hit.source.id).toBe('S1');
    expect(neighbours(hit)).toMatchObject({ before: { id: 'P1' }, after: { id: 'P3' } });
    expect(neighbours(index.get('P1')!).before).toBeUndefined();
    expect(index.get('P999')).toBeUndefined();
  });

  it('builds links only from identifiers the source gave', () => {
    expect(identifierLinks({ kind: 'paper', doi: '10.1/x', pmid: '123' }).map((l) => l.url))
      .toEqual(['https://doi.org/10.1/x', 'https://pubmed.ncbi.nlm.nih.gov/123/']);
    expect(identifierLinks({ kind: 'paper' })).toEqual([]);
    expect(identifierLinks({ kind: 'trial', nctId: 'NCT01234567' })[0]!.url).toBe('https://clinicaltrials.gov/study/NCT01234567');
    expect(identifierLinks({ kind: 'trial', nctId: 'not-an-nct' })).toEqual([]);
  });

  it('writes registry values in plain words', () => {
    expect(formatPhase('PHASE3')).toBe('Phase 3');
    expect(formatPhase('PHASE2, PHASE3')).toBe('Phase 2, Phase 3');
    expect(formatPhase('NA')).toBe('Not applicable');
    expect(formatPhase('EARLY_PHASE1')).toBe('Early phase 1');
    expect(formatRegistryValue('ACTIVE_NOT_RECRUITING')).toBe('Active, not recruiting');
    expect(formatRegistryValue('COMPLETED')).toBe('Completed');
    expect(patentKind('B2')).toBe('Granted (B2)');
    expect(patentKind('A1')).toBe('Application (A1)');
    expect(shortAuthors(['A', 'B', 'C', 'D'])).toBe('A, B, C et al.');
  });
});

describe('passage text for reading', () => {
  it('drops crawled images and link targets, keeping every word', () => {
    // From the LK-99 run: a news page's photo credit, as Valyu's crawl keeps it.
    const raw = '![](https://media.springernature.com/w300/fig.png) Credit: [Rokas Tenys](https://www.alamy.com/search?q=1) / Alamy Stock Photo In the weeks since';
    expect(passageForReading(raw)).toBe('Credit: Rokas Tenys / Alamy Stock Photo In the weeks since');
    expect(passageForReading('two preprints ([https://arxiv.org/abs/2307.12008](https://arxiv.org/abs/2307.12008); 2023')).toBe('two preprints (https://arxiv.org/abs/2307.12008; 2023');
    expect(passageForReading('#### **Absence of superconductivity in LK-99 at ambient conditions** Kumar et al.')).toBe('Absence of superconductivity in LK-99 at ambient conditions Kumar et al.');
    expect(passageForReading('Results\n## Methods\n__Patients__ were enrolled')).toBe('Results\nMethods\nPatients were enrolled');
    expect(passageForReading('ranked #1 overall; P<0.05* for both')).toBe('ranked #1 overall; P<0.05* for both');
    expect(passageForReading("Fig S1).\n<FG id='Fig1'>\nFigure 1\n<F href='Fig1.jpg'>\nPatients with critical COVID-19\n</F>\n</FG>")).toBe('Fig S1).\n\nFigure 1\n\nPatients with critical COVID-19');
    expect(passageForReading('Lucian Pascut](#auth-Aff4)[4](#Aff4), - [Ion Errea](#auth-Ion)')).toBe('Lucian Pascut, - Ion Errea');
  });

  it('keeps the words of a link with no address and of italics, but not a footnote or significance mark', () => {
    expect(passageForReading('so the [material were not a result of superconductivity]() at all')).toBe('so the material were not a result of superconductivity at all');
    expect(passageForReading('an empty []() link')).toBe('an empty link');
    expect(passageForReading('Write to Jin-Won Kim at [Jin1@hankyung.com](mailto:Jin1@hankyung.com)')).toBe('Write to Jin-Won Kim at Jin1@hankyung.com');
    expect(passageForReading('as reported before *16, 17*. The sample')).toBe('as reported before 16, 17. The sample');
    expect(passageForReading('HR 0.80* and 1.2* (p<0.05*); x * y * z; Table 2*')).toBe('HR 0.80* and 1.2* (p<0.05*); x * y * z; Table 2*');
    expect(passageForReading('S cm<sup>-1</sup> at 10<sup>-3</sup>')).toBe('S cm<sup>-1</sup> at 10<sup>-3</sup>');
    expect(passageForReading('Courtesy of the Committee.](https://image.example.org/a.jpg) The white paper')).toBe('Courtesy of the Committee. The white paper');
    expect(passageForReading("but it's not. **The current evidence shows")).toBe("but it's not. The current evidence shows");
    expect(passageForReading('populations of HF patients. 2## Methods We report 3.3.1#### Vomiting All')).toBe('populations of HF patients. 2 Methods We report 3.3.1 Vomiting All');
    // An image cut off mid-URL must not swallow the words after it.
    expect(passageForReading('![A full stop? The root of the illusion](https://files.example.org/ro')).toBe('A full stop? The root of the illusion');
    expect(passageForReading('see ![x](https://a.org/i.png) then (a) and (b) results')).toBe('see then (a) and (b) results');
    expect(passageForReading('superconducting [ferromagnetic](https://en.wikipedia.')).toBe('superconducting ferromagnetic');
    expect(passageForReading('Plain text stays as it is.')).toBe('Plain text stays as it is.');
  });
  it('leaves email addresses out of author lists', () => {
    expect(shortAuthors(['recoverytrial@ndph.ox.ac.uk', 'Wei Shen Lim'])).toBe('Wei Shen Lim');
  });
});

describe('identifiers given only inside the citation string', () => {
  it('links the DOI Valyu ran on to the end of its citation', async () => {
    const { identifierLinks: links } = await import('./evidence');
    const card = { kind: 'paper', citation: 'Kow et al. (2023). Intermediate- to high-dose dexamethasone. https://doi.org/10.1007/s10787-023-01251-8' } as Parameters<typeof links>[0];
    expect(links(card)).toEqual([{ label: 'DOI 10.1007/s10787-023-01251-8', url: 'https://doi.org/10.1007/s10787-023-01251-8' }]);
  });
});
