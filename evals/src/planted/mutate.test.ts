import { describe, expect, it } from 'vitest';
import {
  addInference, changeNumber, flipDirection, negate, overstate, seededRng, studyNames, swapPopulation, swapStudy,
} from './mutate.ts';

const passage = 'In DAPA-HF, dapagliflozin reduced the risk of worsening heart failure or cardiovascular death (16.3% vs 21.2%; hazard ratio 0.74) in 4744 patients with reduced ejection fraction, published in 2019.';

describe('each rule changes one meaning-bearing span the passage does not support', () => {
  it('changed_number: a value the passage never gives, never a year or an identifier', () => {
    const s = 'Dapagliflozin lowered the event rate to 16.3% in 2019 in NCT03036124.';
    const m = changeNumber(s, passage, seededRng('a'))!;
    expect(m.from).toBe('16.3%');
    expect(passage).not.toContain(m.to);
    expect(m.sentence).toContain('2019');
    expect(m.sentence).toContain('NCT03036124');
  });
  it('direction_flipped', () => {
    expect(flipDirection('Dapagliflozin reduced the risk of death.')).toMatchObject({ from: 'reduced', to: 'increased' });
    expect(flipDirection('Higher doses were tested.')!.sentence).toBe('Lower doses were tested.');
  });
  it('wrong_population, and never to a population the passage also names', () => {
    expect(swapPopulation('It helped patients with reduced ejection fraction.', passage)).toMatchObject({ to: 'preserved ejection fraction' });
    expect(swapPopulation('It helped adults.', 'Adults and children were both enrolled.')).toBeNull();
  });
  it('wrong_study: swaps a trial name for another trial in the corpus, ignoring lab and disease names', () => {
    expect(studyNames('the DAPA-HF trial and EMPEROR-Reduced trial; LDL-C after COVID-19')).toEqual(['DAPA-HF', 'EMPEROR-Reduced']);
    const m = swapStudy('In DAPA-HF, risk fell.', passage, ['DAPA-HF', 'DELIVER-HF'], seededRng('b'))!;
    expect(m).toMatchObject({ from: 'DAPA-HF', to: 'DELIVER-HF' });
  });
  it('unsupported_inference, overstated, negated', () => {
    expect(addInference('Risk fell by 26%.', seededRng('c'))!.sentence).toMatch(/^Risk fell by 26%, .+\.$/);
    expect(overstate('Use was associated with lower risk.')).toMatchObject({ to: 'caused' });
    expect(negate('The difference was significant.')).toMatchObject({ to: 'was not' });
  });
  it('leaves alone what is not a finding', () => {
    const rng = seededRng('e');
    expect(changeNumber('Docking used Vina [23] and GOLD [24] in phase 3 with PCSK9 type 9 data.', passage, rng)).toBeNull();
    expect(changeNumber('An odds ratio with 95% CI was reported from 01/01/2016-12/31/2024.', passage, rng)).toBeNull();
    expect(changeNumber('A total of eight trials involving 49,847 patients were included.', passage, rng)!.from).toBe('49,847');
    expect(negate('Direct comparison is not reasonable.')!.sentence).toBe('Direct comparison is reasonable.');
    expect(negate('No restrictions were exercised on language.')).toBeNull();
    expect(swapPopulation('It held in patients with or without diabetes.', passage)).toBeNull();
    expect(flipDirection('Several lipid-lowering therapies exist.')).toBeNull();
    expect(overstate('Status could not be determined.')).toBeNull();
    expect(overstate('Weight loss may have independent benefit.')).toMatchObject({ to: 'will' });
    expect(studyNames('VHL-based complexes; the HELD-HF trial; SELECT trial; EGF-A domain')).toEqual(['HELD-HF', 'SELECT']);
    expect(studyNames('the ODYSSEY OUTCOMES trial; a phase III trial; EMPEROR trials and the EMPEROR-Reduced trial')).toEqual(['EMPEROR-Reduced']);
    expect(swapStudy('The ODYSSEY OUTCOMES trial ran.', '', ['OUTCOMES', 'FLOW'], seededRng('f'))).toBeNull();
    expect(changeNumber('Risk fell (HR 0.74; P<0.001) with AlphaFold-Multimer 2.3 used.', passage, seededRng('g'))!.from).toBe('0.74');
    expect(swapPopulation('Adults with overweight/obesity were enrolled.', passage)!.from).toBe('Adults');
  });
  it('returns null when the rule has nothing to change', () => {
    expect(flipDirection('Patients were enrolled.')).toBeNull();
    expect(changeNumber('No numbers here.', passage, seededRng('d'))).toBeNull();
  });
});

describe('seededRng', () => {
  it('repeats for the same seed and differs for another', () => {
    const a = seededRng('x'), b = seededRng('x'), c = seededRng('y');
    const xs = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(xs);
    expect(c()).not.toBe(xs[0]);
  });
});
