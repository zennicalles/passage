import { describe, expect, it } from 'vitest';
import { claimsTwoPartyConflict, disagreementsFromOneSource } from './disagreement.ts';

const REAL = 'The mortality conclusions conflict: one meta-analysis reports significant reductions in all-cause and cardiovascular mortality, while another states that most trials showed no significant benefit on those endpoints.';
const passages = [{ id: 'P11', sourceId: 'S4' }, { id: 'P14', sourceId: 'S4' }, { id: 'P20', sourceId: 'S7' }];
const s = (text: string, passageIds: string[]) => ({ text, passageIds, section: 1, paragraph: 1 });

describe('a disagreement claimed from one source', () => {
  it('flags the real case: two parties set against each other, both citations from one paper', () => {
    expect(disagreementsFromOneSource([s(REAL, ['P11', 'P14'])], passages)).toEqual([{ sentenceIndex: 0, sentence: REAL, sourceId: 'S4', passageIds: ['P11', 'P14'] }]);
  });
  it('passes the same sentence when the citations come from two sources', () => {
    expect(disagreementsFromOneSource([s(REAL, ['P11', 'P20'])], passages)).toEqual([]);
  });
  it('does not flag one source reporting a conflict itself, or a plain within-study contrast', () => {
    expect(claimsTwoPartyConflict('Earlier trials gave conflicting results on mortality.')).toBe(false);
    expect(claimsTwoPartyConflict('Dapagliflozin reduced hospitalisation, whereas mortality did not differ.')).toBe(false);
    expect(claimsTwoPartyConflict('One trial found a benefit; another contradicted it.')).toBe(true);
  });
});
