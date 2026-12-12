import { Passage, Source } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import { arxivIdIn, closeTitle, isNamedStudy, isTheStudy, plainTitle, selectSources, statedTrial, tierOf, titledAsItsReport } from './select.ts';
import { searchesFor } from './test-support/fixtures.ts';

const QUESTIONS = {
  Q1: ['plan-Q1-'],
  Q2: ['plan-Q2-', 'r2web-Q2-', 'r2trials-Q2-'],
  Q7: ['plan-Q7-', 'r2web-Q7-', 'r2trials-Q7-'],
} as const;

describe.each(Object.entries(QUESTIONS))('select on the saved searches for %s', (_q, prefixes) => {
  const searches = searchesFor(...prefixes);
  const out = selectSources(searches);

  it('every source and passage matches the shared schemas', () => {
    expect(out.sources.length).toBeGreaterThan(5);
    for (const s of out.sources) expect(() => Source.parse(s), s.id).not.toThrow();
    for (const p of out.passages) expect(() => Passage.parse(p), p.id).not.toThrow();
  });

  it('numbers sources S1..Sn and passages P1..Pm with no gaps, and passages point at their source', () => {
    expect(out.sources.map((s) => s.id)).toEqual(out.sources.map((_, i) => `S${i + 1}`));
    expect(out.passages.map((p) => p.id)).toEqual(out.passages.map((_, i) => `P${i + 1}`));
    for (const s of out.sources) {
      expect(s.passages.length).toBeGreaterThan(0);
      s.passages.forEach((p, i) => expect(p).toMatchObject({ sourceId: s.id, order: i }));
    }
  });

  it('one source per study: no two sources share a registry ID, PubMed ID or DOI', () => {
    const seen = new Map<string, string>();
    for (const s of out.sources) {
      const c = s.card;
      const ids = [
        c.kind === 'trial' ? c.nctId : undefined,
        c.kind === 'paper' || c.kind === 'preprint' ? c.pmid : undefined,
        s.doi?.toLowerCase(),
      ].filter(Boolean) as string[];
      for (const id of ids) {
        expect(seen.get(id), `${id} in ${s.id} and ${seen.get(id)}`).toBeUndefined();
        seen.set(id, s.id);
      }
    }
  });

  it('every result is kept or dropped with a reason, and every search is credited', () => {
    const total = searches.reduce((n, s) => n + s.results.length, 0);
    const credited = new Set(out.sources.flatMap((s) => s.foundBy));
    expect(out.sources.reduce((n, s) => n + s.links.length, 0) + out.dropped.length).toBeLessThanOrEqual(total);
    for (const s of searches) if (s.results.length) expect(credited.has(s.searchId), s.searchId).toBe(true);
  });

  it('gives the same ids for the same input (a replay never renumbers)', () => {
    expect(selectSources(searches)).toEqual(out);
  });
});

describe('merging one study found in several places', () => {
  const out = selectSources(searchesFor('c-abstracts-Q1-', 'plan-Q1-web', 'e1-trials-Q1-'));
  const select = out.sources.filter((s) => /Semaglutide and Cardiovascular Outcomes in Obesity without Diabetes/i.test(s.title));

  it('the NEJM page, its PubMed web copy and the PubMed record are one source, led by the PubMed record', () => {
    expect(select).toHaveLength(1);
    const s = select[0]!;
    expect(s).toMatchObject({ source: 'valyu/valyu-pubmed', family: 'papers', doi: '10.1056/NEJMoa2307563' });
    expect(s.card.kind).toBe('paper');
    expect(s.links.map((l) => l.url)).toEqual(
      expect.arrayContaining([
        'https://pubmed.ncbi.nlm.nih.gov/37952131',
        'https://www.nejm.org/doi/full/10.1056/NEJMoa2307563',
        'https://pubmed.ncbi.nlm.nih.gov/37952131/',
      ]),
    );
    expect(s.links[0]?.source).toBe('valyu/valyu-pubmed');
    expect(new Set(s.foundBy)).toEqual(new Set(['c-abstracts-Q1-pubmed', 'plan-Q1-web']));
  });

  it('keeps passages from every merged copy, without repeats', () => {
    const s = select[0]!;
    expect(s.passages.length).toBeGreaterThan(2);
    const starts = s.passages.map((p) => p.text.slice(0, 100));
    expect(new Set(starts).size).toBe(starts.length);
  });

  it('does not merge the SELECT trial record with its paper, though their titles are alike', () => {
    const trial = out.sources.find((s) => s.card.kind === 'trial' && s.card.nctId === 'NCT03574597');
    expect(trial).toBeDefined();
    expect(trial!.id).not.toBe(select[0]!.id);
    expect(trial!.family).toBe('trials');
  });
});

describe('a later round', () => {
  const round1 = selectSources(searchesFor('plan-Q7-'));
  const round2 = selectSources(searchesFor('r2trials-Q7-', 'r2web-Q7-'), { prior: round1.sources });

  it('leaves every earlier source and passage exactly as it was', () => {
    for (const s of round1.sources) {
      const after = round2.sources.find((x) => x.id === s.id)!;
      expect(after.card).toEqual(s.card);
      expect(after.passages.slice(0, s.passages.length)).toEqual(s.passages);
    }
    expect(round1.sources[0]!.foundBy).toEqual(selectSources(searchesFor('plan-Q7-')).sources[0]!.foundBy); // input not mutated
  });

  it('numbers new sources and passages after the earlier ones', () => {
    const maxP = round1.passages.length;
    expect(round2.newSourceIds[0]).toBe(`S${round1.sources.length + 1}`);
    const newPassages = round2.passages.filter((p) => Number(p.id.slice(1)) > maxP);
    expect(newPassages.length).toBeGreaterThan(0);
    expect(round2.passages.map((p) => p.id)).toEqual(round2.passages.map((_, i) => `P${i + 1}`));
  });

  it('adds the two trials that round 1 missed (FOURIER, ODYSSEY OUTCOMES) as new sources', () => {
    const fresh = round2.sources.filter((s) => round2.newSourceIds.includes(s.id));
    const trials = fresh.flatMap((s) => (s.card.kind === 'trial' ? [s.card.nctId] : []));
    expect(trials).toEqual(expect.arrayContaining(['NCT01764633', 'NCT01663402']));
    expect(fresh.map((s) => s.title).join('\n')).toMatch(/FOURIER/);
    expect(fresh.map((s) => s.title).join('\n')).toMatch(/ODYSSEY/i);
    for (const t of ['NCT01764633', 'NCT01663402']) {
      expect(round1.sources.some((s) => s.card.kind === 'trial' && s.card.nctId === t)).toBe(false);
    }
  });
});

describe('dropping', () => {
  it('drops datasets we do not search and says why', () => {
    const out = selectSources(searchesFor('e1-who-Q10-', 'e1-opentargets-Q7-'));
    expect(out.sources).toHaveLength(0);
    expect(out.dropped.map((d) => d.reason)).toEqual(['unknown_source', 'unknown_source']);
  });

  it('a name nothing mentions removes every result and is reported as not mentioned', () => {
    const out = selectSources(searchesFor('plan-Q1-'), { entities: [{ name: 'zorbitinib' }] });
    expect(out.sources).toHaveLength(0);
    expect(out.dropped.every((d) => d.reason === 'no_named_entity')).toBe(true);
    expect(out.entities).toEqual([{ name: 'zorbitinib', mentioned: false }]);
  });

  describe('E14: a named study\'s own record is kept when it names none of the entities', () => {
    const paper = (id: string, title: string, content: string) => ({
      id, source: 'valyu/valyu-pubmed', url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`, title, content, doi: `10.1000/${id}`,
    });
    const odyssey = paper('101', 'ODYSSEY OUTCOMES: alirocumab and cardiovascular outcomes after acute coronary syndrome', 'Alirocumab reduced major adverse cardiovascular events.');
    const other = paper('102', 'Alirocumab in familial hypercholesterolaemia', 'Alirocumab lowered LDL cholesterol.');
    const pcsk9 = paper('103', 'PCSK9 inhibition and LDL cholesterol', 'PCSK9 inhibitors lower LDL cholesterol.');
    const entities = [{ name: 'PCSK9' }];

    it('keeps the record that names the study, from that study\'s search', () => {
      const out = selectSources([{ searchId: 's1', results: [pcsk9] }, { searchId: 's2', results: [odyssey, other] }] as never, { entities, studyOf: { s2: { name: 'ODYSSEY OUTCOMES' } } });
      expect(out.sources.map((x) => x.title)).toEqual([pcsk9.title, odyssey.title]);
      expect(out.dropped.map((d) => d.valyuId)).toEqual(['102']);
    });

    it('does not keep it from a search that was not for the study', () => {
      const out = selectSources([{ searchId: 's1', results: [pcsk9, odyssey] }] as never, { entities, studyOf: { s2: { name: 'ODYSSEY OUTCOMES' } } });
      expect(out.sources.map((x) => x.title)).toEqual([pcsk9.title]);
    });

    it('keeps nothing when no result names any entity, so an invented drug still ends with no sources', () => {
      const out = selectSources([{ searchId: 's2', results: [odyssey] }] as never, { entities: [{ name: 'zorbitinib' }], studyOf: { s2: { name: 'ODYSSEY OUTCOMES' } } });
      expect(out.sources).toHaveLength(0);
      expect(out.dropped.map((d) => [d.valyuId, d.reason])).toEqual([['101', 'no_named_entity']]);
    });
  });

  it('E15: a title search keeps the paper whose title matches the expected one, though it names neither study nor entity', () => {
    const druker = { id: '201', source: 'valyu/valyu-pubmed', url: 'https://pubmed.ncbi.nlm.nih.gov/201/', doi: '10.1000/201',
      title: 'Efficacy and safety of a specific inhibitor of the BCR-ABL tyrosine kinase in chronic myeloid leukemia', content: 'STI571 was well tolerated.' };
    const other = { ...druker, id: '202', url: 'https://pubmed.ncbi.nlm.nih.gov/202/', doi: '10.1000/202', title: 'Tyrosine kinase signalling in leukaemia' };
    const anchor = { ...druker, id: '203', url: 'https://pubmed.ncbi.nlm.nih.gov/203/', doi: '10.1000/203', title: 'Imatinib in chronic myeloid leukaemia', content: 'Imatinib is standard.' };
    const out = selectSources([{ searchId: 's1', results: [anchor] }, { searchId: 's2', results: [druker, other] }] as never, {
      entities: [{ name: 'imatinib' }],
      studyOf: { s2: { name: 'IRIS', title: 'Efficacy and safety of a specific inhibitor of the BCR-ABL tyrosine kinase in chronic myeloid leukemia' } },
    });
    expect(out.sources.map((x) => x.title)).toEqual([anchor.title, druker.title]);
  });

  it('a named drug keeps the results that mention it, by name or synonym', () => {
    const all = selectSources(searchesFor('plan-Q1-'));
    const out = selectSources(searchesFor('plan-Q1-'), { entities: [{ name: 'semaglutide', synonyms: ['Wegovy'] }] });
    expect(out.entities).toEqual([{ name: 'semaglutide', mentioned: true }]);
    expect(out.sources.length).toBeGreaterThan(all.sources.length * 0.8);
    for (const s of out.sources) expect(`${s.title} ${s.passages.map((p) => p.text).join(' ')}`).toMatch(/semaglutide|wegovy/i);
  });

  it('empty and failed searches give no sources and no errors', () => {
    const out = selectSources(searchesFor('e1-trials-Q6-', 'e1-fdaevents-Q11-', 'e1-medrxiv-Q5-'));
    expect(out).toMatchObject({ sources: [], passages: [], dropped: [] });
  });
});

describe('the trial a source states', () => {
  const rec = (kind: 'paper' | 'trial', text: string) => ({ card: { kind } as Source['card'], text, raw: {} });
  it('links a paper to the one registration its text states', () => {
    expect(statedTrial(rec('paper', 'Funded by Novo Nordisk; SELECT ClinicalTrials.gov number, NCT03574597.'))).toBe('NCT03574597');
    expect(statedTrial(rec('paper', 'Registered as NCT 03574597 and again NCT03574597.'))).toBe('NCT03574597');
  });
  it('links none when the text states two different trials, or for a trial record itself', () => {
    expect(statedTrial(rec('paper', 'Pooled NCT03036124 and NCT03619213.'))).toBeUndefined();
    expect(statedTrial(rec('trial', 'NCT03574597'))).toBeUndefined();
  });
});

describe('evidence tier and the named-study match', () => {
  const src = (card: Record<string, unknown>, extra: Partial<Source> = {}) =>
    ({ title: 'A title', card: card as Source['card'], ...extra }) as Pick<Source, 'title' | 'card' | 'trialNctId'>;

  it('tier comes from the card and the stated trial only', () => {
    expect(tierOf(src({ kind: 'trial', nctId: 'NCT03036124' }))).toBe('registry_record');
    expect(tierOf(src({ kind: 'paper' }, { trialNctId: 'NCT03036124' }))).toBe('trial_linked_paper');
    expect(tierOf(src({ kind: 'paper' }))).toBe('journal_paper');
    expect(tierOf(src({ kind: 'preprint' }, { trialNctId: 'NCT03036124' }))).toBe('preprint');
    expect(tierOf(src({ kind: 'web' }, { trialNctId: 'NCT03036124' }))).toBe('web');
    expect(tierOf(src({ kind: 'drug_label' }))).toBe('drug_label');
    expect(tierOf(src({ kind: 'patent' }))).toBe('patent');
    expect(tierOf(src({ kind: 'other' }))).toBe('compound_record');
  });

  it('every selected source carries its tier', () => {
    const out = selectSources(searchesFor(...Object.values(QUESTIONS)[0]!));
    expect(out.sources.length).toBeGreaterThan(0);
    for (const s of out.sources) expect(s.tier).toBe(tierOf(s));
  });

  it('a study is matched by its title, registry acronym, NCT id or expected title; never by passage text', () => {
    const trial = { title: 'Dapagliflozin in HFpEF', card: { kind: 'trial', nctId: 'NCT03619213', acronym: 'DELIVER' } as Source['card'] };
    expect(isNamedStudy(trial, 'DELIVER')).toBe(true);
    expect(isNamedStudy(trial, 'nct03619213')).toBe(true);
    const paper = { title: 'Dapagliflozin in Heart Failure with Mildly Reduced or Preserved Ejection Fraction', card: { kind: 'paper' } as Source['card'] };
    expect(isNamedStudy(paper, 'DELIVER')).toBe(false);
    expect(isNamedStudy(paper, 'DELIVER', 'Dapagliflozin in heart failure with mildly reduced or preserved ejection fraction')).toBe(true);
    expect(isNamedStudy({ title: 'Results of the DELIVERANCE study', card: { kind: 'paper' } as Source['card'] }, 'DELIVER')).toBe(false);
  });

  it("a sibling trial's paper is not the study's own by title (seen in E17b and the E15b runs)", () => {
    const paper = (title: string) => ({ title, card: { kind: 'paper' } as Source['card'] });
    const dapaHf = 'Dapagliflozin in Patients with Heart Failure and Reduced Ejection Fraction';
    expect(isNamedStudy(paper('Dapagliflozin in Heart Failure with Mildly Reduced or Preserved Ejection Fraction.'), 'DAPA-HF', dapaHf)).toBe(false);
    expect(isNamedStudy(paper('Dapagliflozin in Patients with Heart Failure and Reduced Ejection Fraction.'), 'DAPA-HF', dapaHf)).toBe(true);
    const sustain6 = 'Semaglutide and Cardiovascular Outcomes in Patients with Type 2 Diabetes';
    expect(isNamedStudy(paper('Oral Semaglutide and Cardiovascular Outcomes in Patients with Type 2 Diabetes.'), 'SUSTAIN-6', sustain6)).toBe(false);
    expect(isNamedStudy(paper('Empagliflozin in Heart Failure with a Preserved Ejection Fraction.'), 'EMPEROR-Reduced', 'Empagliflozin in Heart Failure with a Reduced Ejection Fraction')).toBe(false);
  });
});

describe('E20b: a search that may keep only the named study itself', () => {
  const result = (id: string, title: string, url: string) => ({ id, title, url, content: `${title}. LK-99 text.`, source: 'valyu/valyu-arxiv', source_type: 'paper' });
  const search = {
    searchId: 'search-1-09',
    results: [
      result('2307.12008', 'The First Room-Temperature Ambient-Pressure Superconductor', 'https://arxiv.org/abs/2307.12008'),
      result('2308.03823', 'Synthesis and characterisation of LK-99', 'https://arxiv.org/abs/2308.03823'),
    ],
  } as unknown as Parameters<typeof selectSources>[0][number];
  const entities = [{ name: 'LK-99', synonyms: [] }];

  it('keeps the result whose title is the expected one and drops the rest, though they name the entity', () => {
    const ordinary = { searchId: 'search-1-00', results: [result('2311.03558', 'Replication and study of anomalies in LK-99', 'https://arxiv.org/abs/2311.03558')] } as unknown as typeof search;
    const out = selectSources([ordinary, search], { entities, studyOf: { 'search-1-09': { name: 'Lee, Kim, Kwon LK-99 original preprint 2023', title: 'The first room-temperature ambient-pressure superconductor', only: true } } });
    expect(out.sources.map((s) => s.title)).toEqual(['Replication and study of anomalies in LK-99', 'The First Room-Temperature Ambient-Pressure Superconductor']);
    expect(out.dropped.map((d) => [d.searchId, d.reason])).toEqual([['search-1-09', 'not_the_named_study']]);
    // With no other result naming the topic, the study's own result is not kept either (the invented-drug guard).
    expect(selectSources([search], { entities, studyOf: { 'search-1-09': { name: 'x', title: 'The first room-temperature ambient-pressure superconductor', only: true } } }).sources).toEqual([]);
  });

  it('keeps the result whose link carries the arXiv id the name gives, and not a longer id that starts the same', () => {
    expect(isTheStudy('Anything', 'https://arxiv.org/abs/2307.12008v2', { name: 'arXiv 2307.12008' })).toBe(true);
    expect(isTheStudy('Anything', 'https://arxiv.org/abs/2307.120081', { name: 'arXiv 2307.12008' })).toBe(false);
    expect(isTheStudy('Anything', 'https://arxiv.org/abs/2307.12008', { name: 'Medusa' })).toBe(false);
    expect(arxivIdIn('arXiv:2307.12008v3')).toBe('2307.12008');
    expect(arxivIdIn('NCT04509973')).toBeUndefined();
  });
});

describe('title comparison reads through the provider\'s markup, and near misses still differ', () => {
  const plain = 'Superconductor Pb10-xCux(PO4)6O showing levitation at room temperature and atmospheric pressure and mechanism';
  it('the same title matches with LaTeX, inline tags, the spaces left where tags were, and a Unicode minus', () => {
    // As Valyu returns arXiv 2307.12037 and 2308.06256.
    expect(closeTitle('Superconductor Pb$_{10-x}$Cu$_x$(PO$_4$)$_6$O showing levitation at room temperature and atmospheric pressure and mechanism', plain)).toBe(true);
    const puphal = 'Single crystal synthesis, structure, and magnetism of Pb10-xCux(PO4)6O';
    expect(closeTitle('Single crystal synthesis, structure, and magnetism of Pb10\u2212<i>x</i>Cu<i>x</i>(PO4)6O', puphal)).toBe(true);
    expect(closeTitle('Single crystal synthesis, structure, and magnetism of Pb10\u2212 x Cu x (PO4)6O', puphal)).toBe(true);
    expect(plainTitle('Pb$_{10-x}$Cu$_x$(PO$_4$)$_6$O')).toBe('Pb10-xCux(PO4)6O');
  });

  it('ordinary words are never glued', () => {
    expect(plainTitle('Semaglutide in Type 2 diabetes: a 3D model with x 10 cells')).toBe('Semaglutide in Type 2 diabetes: a 3D model with x 10 cells');
    expect(plainTitle('Effect of 12 mg vs 6 mg of Dexamethasone in Adults With COVID-19')).toBe('Effect of 12 mg vs 6 mg of Dexamethasone in Adults With COVID-19');
  });

  it('two different papers on the same compound do not match', () => {
    expect(closeTitle('Ferromagnetism and insulating behavior with a logarithmic temperature dependence of resistivity in Pb$_{10-x}$Cu$_x$(PO$_4$)$_6$O', plain)).toBe(false);
    expect(closeTitle('Single crystal synthesis, structure, and magnetism of Pb10\u2212<i>x</i>Cu<i>x</i>(PO4)6O', 'First order transition in Pb$_{10-x}$Cu$_x$(PO$_4$)$_6$O containing Cu$_2$S')).toBe(false);
  });

  it('a trial and its extension study do not match', () => {
    expect(closeTitle('Lecanemab in Early Alzheimer\'s Disease: Long-Term Results of the Open-Label Extension', 'Lecanemab in Early Alzheimer\'s Disease')).toBe(false);
  });

  it('a paper and a notice about it do not match, even when the title is long enough to pass on words alone', () => {
    const hoke = 'Reversible photo-induced trap formation in mixed-halide hybrid perovskites for photovoltaics';
    expect(closeTitle(`Erratum: ${hoke}`, hoke)).toBe(false);
    expect(closeTitle(`Correction to: ${hoke}`, hoke)).toBe(false);
    expect(closeTitle(`Addendum: Accurate structure prediction of biomolecular interactions with AlphaFold 3`, 'Accurate structure prediction of biomolecular interactions with AlphaFold 3')).toBe(false);
    expect(closeTitle(hoke, hoke)).toBe(true);
  });
});

describe("a title in the journals' forms for a trial's own report", () => {
  it('accepts the report forms (titles from the tuning runs, and published reports for the forms they lack)', () => {
    const yes: [string, string][] = [
      ['Dulaglutide and cardiovascular outcomes in type 2 diabetes (REWIND): a double-blind, randomised placebo-controlled trial.', 'REWIND'],
      ['Retatrutide in adults with obesity and type 2 diabetes (TRIUMPH-2): a double-blind, parallel-group, randomised, placebo-controlled, phase 3 trial.', 'TRIUMPH-2'],
      ['Efficacy and safety of retatrutide in type 2 diabetes (TRANSCEND-T2D-1): a double-blind, randomised, phase 3 trial - The Lancet', 'TRANSCEND-T2D-1'],
      ['Effect of 12 mg vs 6 mg of Dexamethasone on the Number of Days Alive Without Life Support in Adults With COVID-19 and Severe Hypoxemia: The COVID STEROID 2 Randomized Trial', 'COVID STEROID 2 trial'],
      ['Effect of Continued Weekly Subcutaneous Semaglutide vs Placebo on Weight Loss Maintenance in Adults With Overweight or Obesity: The STEP 4 Randomized Clinical Trial', 'STEP 4'],
      ['DELIVER: a randomised, double-blind trial of dapagliflozin in heart failure with mildly reduced or preserved ejection fraction', 'DELIVER'],
      ['Final results of the ODYSSEY OUTCOMES trial', 'ODYSSEY OUTCOMES'],
    ];
    for (const [title, name] of yes) expect(titledAsItsReport(title, name), title).toBe(true);
  });

  it('rejects the forms of a paper about the trial (titles from the tuning runs)', () => {
    const no: [string, string][] = [
      ['Amylase, Lipase, and Acute Pancreatitis in People With Type 2 Diabetes Treated With Liraglutide: Results From the LEADER Randomized Trial.', 'LEADER'],
      ['Cardiovascular event reduction with PCSK9 inhibition among 1578 patients with familial hypercholesterolemia: Results from the SPIRE randomized trials', 'SPIRE'],
      ['Dapagliflozin in heart failure with preserved and mildly reduced ejection fraction: rationale and design of the DELIVER trial.', 'DELIVER'],
      ['Baseline Characteristics of Patients With HF With Mildly Reduced and Preserved Ejection Fraction: DELIVER Trial.', 'DELIVER'],
      ['Effect of Dapagliflozin on Health Status: A Prespecified Analysis of the DELIVER Randomized Clinical Trial', 'DELIVER'],
      ['Cardiac and Kidney Benefits of Empagliflozin in Heart Failure Across the Spectrum of Kidney Function: Insights From EMPEROR-Reduced.', 'EMPEROR-Reduced'],
      ['Lessons From LEADER – All-round Leadership', 'LEADER'],
      ['EMPEROR-Preserved: A promise fulfilled.', 'EMPEROR-Preserved'],
      ['Semaglutide Effects on Cardiovascular Outcomes in People With Overweight or Obesity (SELECT) rationale and design.', 'SELECT'],
      ['Dexamethasone 12 mg versus 6 mg for patients with COVID-19 and severe hypoxaemia: a pre-planned, secondary Bayesian analysis of the COVID STEROID 2 trial', 'COVID STEROID 2 trial'],
      ['A review of trials (DELIVER): what they show', 'DELIVER'],
    ];
    for (const [title, name] of no) expect(titledAsItsReport(title, name), title).toBe(false);
  });
});

describe("the title comparison reads through an arXiv abstract page's id", () => {
  const title = 'Accelerating Large Language Model Decoding with Speculative Sampling';
  it('drops a leading arXiv id, with or without a version', () => {
    expect(closeTitle(`[2302.01318] ${title}`, title)).toBe(true);
    expect(closeTitle(`[2302.01318v2] ${title}`, title)).toBe(true);
  });
  it('a page about the paper still does not match it', () => {
    expect(closeTitle(`A review of ${title}`, title)).toBe(false);
    expect(closeTitle(`[2302.01318] A review of ${title}`, title)).toBe(false);
  });
});
