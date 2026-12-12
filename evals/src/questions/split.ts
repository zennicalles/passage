/* eslint-disable no-console -- a command-line script: its printed summary is the point */
// Splits the questions into dev (we may tune on them) and held-out (run only for the final before-and-after).
// Rule, fixed before any pipeline run: within each kind, sort by sha256(SEED + group) and hold out the lowest third.
// Questions that share evidence share a group, so a held-out question never shares a study with a dev one.
// Questions we already looked at while designing are forced into dev. Writes questions/split.json.
// Run: node src/questions/split.ts
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { loadQuestions } from './load.ts';
import type { Question } from './schema.ts';

export const SEED = 'evals-split-2026-12-12';

// Seen during design: their search results were looked at before the split, so they cannot be held out.
export const FORCED_DEV: Record<string, string> = {
  q01: 'lecanemab searches were run while designing the evals',
  q25: 'semaglutide in Alzheimer\'s searches were run while designing the evals',
};

// Added after the split was fixed (and after held-out runs began): always dev, and left out of the thirds, so the
// held-out set never changes. A test checks that the held-out list is the one fixed on 12 Dec.
export const ADDED_AFTER_SPLIT: Record<string, string> = {
  q41: 'patent-led example for the home page, added 12 Dec after the held-out runs',
};

// Questions whose expected studies overlap must land on the same side.
export const GROUPS: Record<string, string> = { q28: 'colchicine', q29: 'colchicine', q01: 'lecanemab', q35: 'lecanemab' };

const groupOf = (q: Question) => GROUPS[q.id] ?? q.id;
const hash = (s: string) => createHash('sha256').update(`${SEED}|${s}`).digest('hex');

export function split(questions: Question[]): { dev: string[]; heldOut: string[] } {
  const forcedGroups = new Set(questions.filter((q) => q.id in FORCED_DEV).map(groupOf));
  const heldOut = new Set<string>();
  const original = questions.filter((q) => !(q.id in ADDED_AFTER_SPLIT));
  const kinds = [...new Set(original.map((q) => q.kind))];
  for (const kind of kinds) {
    const ofKind = original.filter((q) => q.kind === kind);
    const target = Math.round(ofKind.length / 3);
    const candidates = ofKind.filter((q) => !forcedGroups.has(groupOf(q))).sort((a, b) => hash(groupOf(a)).localeCompare(hash(groupOf(b))));
    for (const q of candidates.slice(0, target)) heldOut.add(groupOf(q));
  }
  const isHeld = (q: Question) => heldOut.has(groupOf(q));
  return { dev: questions.filter((q) => !isHeld(q)).map((q) => q.id), heldOut: questions.filter(isHeld).map((q) => q.id) };
}

if (import.meta.main) {
  const set = loadQuestions();
  const result = split(set.questions);
  writeFileSync(new URL('../../questions/split.json', import.meta.url),
    JSON.stringify({ seed: SEED, rule: 'see header of src/questions/split.ts', forcedDev: FORCED_DEV, addedAfterSplit: ADDED_AFTER_SPLIT, groups: GROUPS, ...result }, null, 1) + '\n');
  console.log(`dev ${result.dev.length}: ${result.dev.join(' ')}\nheld-out ${result.heldOut.length}: ${result.heldOut.join(' ')}`);
}
