import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { commitsByTree, EXCLUDED, hasHistory, MAP_FILE, peelMany, resolveRecordedMany, type CommitMap } from './commit-map.ts';

const app = fileURLToPath(new URL('../../../', import.meta.url));
const map = JSON.parse(readFileSync(`${app}${MAP_FILE}`, 'utf8')) as CommitMap;
const withGit = hasHistory();
// Trees of many revisions at once (one git process), keyed by revision.
const treesOf = (revs: string[]) => { const t = peelMany(revs, 'tree'); return Object.fromEntries(revs.map((r, i) => [r, t[i]])); };

describe('commit ids named in the records', () => {
  it('leaves out exactly the listed early states, each with its reason and no submitted commit', () => {
    const left = map.entries.filter((e) => e.excluded);
    expect(left.map((e) => e.commit).sort()).toEqual(map.entries.filter((e) => Object.keys(EXCLUDED).some((c) => e.commit.startsWith(c))).map((e) => e.commit).sort());
    expect(left).toHaveLength(Object.keys(EXCLUDED).length);
    for (const e of left) expect([e.submitted, e.excluded]).toEqual([null, EXCLUDED[Object.keys(EXCLUDED).find((c) => e.commit.startsWith(c))!]]);
  });

  it('each entry names its commit by a prefix of it, and says where it is named', () => {
    for (const e of map.entries) {
      expect(e.named.every((n) => e.commit.startsWith(n)), e.commit).toBe(true);
      expect(e.namedIn.length, e.commit).toBeGreaterThan(0);
    }
  });

  it('every file that names a commit still names it as written', () => {
    for (const e of map.entries) {
      for (const f of e.namedIn) {
        const text = readFileSync(`${app}${f}`, 'utf8');
        expect(e.named.some((n) => new RegExp(`\\b${n}\\b`).test(text)), `${f} names ${e.named.join('/')}`).toBe(true);
      }
    }
  });

  // A tarball or copy has no history to check against: these skip there.
  // Before the history is condensed an entry may be a commit on no branch (an unmerged experiment); after it, every
  // state must be reachable from a branch or a tag, which is what a fresh clone has.
  it.skipIf(!withGit)('every named state is a commit in this repository, with the same tree', () => {
    const byTree = commitsByTree();
    const before = treesOf(map.entries.filter((e) => !e.excluded && !e.submitted).map((e) => e.commit));
    const missing = map.entries.filter((e) => !e.excluded && (e.submitted ? !byTree.has(e.tree) : before[e.commit] !== e.tree)).map((e) => `${e.named[0]} (${e.what.slice(0, 60)})`);
    expect(missing).toEqual([]);
  });

  it.skipIf(!withGit)('each submitted commit has the tree of the commit it stands for', () => {
    const linked = map.entries.filter((x) => x.submitted);
    const trees = treesOf(linked.map((e) => e.submitted!));
    expect(linked.map((e) => [e.named[0], trees[e.submitted!]])).toEqual(linked.map((e) => [e.named[0], e.tree]));
  });
});

describe('finding a recorded commit', () => {
  it.skipIf(!withGit)('resolves an id the records name, at any length, to a commit with its tree', () => {
    const pairs = map.entries.filter((x) => !x.excluded).flatMap((e) => e.named.map((n) => [n, e.tree] as const));
    const trees = peelMany(resolveRecordedMany(pairs.map(([n]) => n)), 'tree');
    expect(Object.fromEntries(pairs.map(([n], i) => [n, trees[i]]))).toEqual(Object.fromEntries(pairs));
  });

  it.skipIf(!withGit)('once linked, every entry has its record/ tag on a commit with its tree', () => {
    const linked = map.entries.filter((x) => x.submitted);
    const trees = treesOf(linked.map((e) => e.tag));
    expect(linked.map((e) => [e.tag, trees[e.tag]])).toEqual(linked.map((e) => [e.tag, e.tree]));
  });
});
