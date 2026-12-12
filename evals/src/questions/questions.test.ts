import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadQuestions } from './load.ts';
import { FORCED_DEV, GROUPS, split, ADDED_AFTER_SPLIT } from './split.ts';

const set = loadQuestions();
const saved = JSON.parse(readFileSync(new URL('../../questions/split.json', import.meta.url), 'utf8'));
const checks = JSON.parse(readFileSync(new URL('../../questions/id-checks.json', import.meta.url), 'utf8')).checks;

describe('question set', () => {
  it('validates against the schema', () => {
    expect(set.questions.length).toBeGreaterThanOrEqual(40);
  });

  it('has every expected ID resolved by its registry', () => {
    const resolved = new Set(checks.filter((c: { ok: boolean }) => c.ok).map((c: { id: string }) => c.id));
    for (const q of set.questions) for (const s of q.expected)
      for (const [kind, id] of Object.entries(s.ids)) if (kind !== 'pmid') expect(resolved, `${q.id} ${id}`).toContain(id);
  });

  it('keeps the tuning questions of the research pipeline out', () => {
    const banned = ['NCT03574597', 'NCT03036124', 'NCT03057977', 'NCT03619213', 'NCT03057951', 'NCT01764633', 'NCT01663402'];
    const text = JSON.stringify(set).toLowerCase();
    for (const id of banned) expect(text).not.toContain(id.toLowerCase());
    for (const word of ['pcsk9', 'sglt2', 'pancreatitis', 'retatrutide', 'perovskite', 'alphafold', 'measles', 'imatinib'])
      expect(text).not.toContain(word);
  });
});

describe('split', () => {
  const result = split(set.questions);

  it('is the one written down in split.json', () => {
    expect(result).toEqual({ dev: saved.dev, heldOut: saved.heldOut });
  });

  it('keeps forced questions in dev and each group on one side', () => {
    for (const id of Object.keys(FORCED_DEV)) expect(result.dev).toContain(id);
    const side = (id: string) => (result.dev.includes(id) ? 'dev' : 'heldOut');
    for (const [a, groupA] of Object.entries(GROUPS))
      for (const [b, groupB] of Object.entries(GROUPS)) if (groupA === groupB) expect(side(a)).toBe(side(b));
  });

  it('keeps the held-out set fixed on 12 Dec: questions added later are always dev', () => {
    expect(result.heldOut).toEqual(['q02', 'q03', 'q05', 'q06', 'q08', 'q13', 'q22', 'q24', 'q28', 'q29', 'q30', 'q36', 'q40']);
    for (const id of Object.keys(ADDED_AFTER_SPLIT)) expect(result.dev).toContain(id);
  });

  it('holds out about a third of every kind', () => {
    for (const kind of new Set(set.questions.map((q) => q.kind))) {
      const ofKind = set.questions.filter((q) => q.kind === kind).length;
      const held = result.heldOut.filter((id) => set.questions.find((q) => q.id === id)!.kind === kind).length;
      expect(held).toBeGreaterThanOrEqual(1);
      expect(Math.abs(held - ofKind / 3)).toBeLessThanOrEqual(1);
    }
  });
});
