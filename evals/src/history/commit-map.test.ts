import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { commitsByTree, EXCLUDED, hasHistory, MAP_FILE, resolveRecorded, type CommitMap } from './commit-map.ts';

const app = fileURLToPath(new URL('../../../', import.meta.url));
const map = JSON.parse(readFileSync(`${app}${MAP_FILE}`, 'utf8')) as CommitMap;
const withGit = hasHistory();
const treeOf = (c: string) => execFileSync('git', ['rev-parse', `${c}^{tree}`], { cwd: app, encoding: 'utf8' }).trim();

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
    const missing = map.entries.filter((e) => !e.excluded && (e.submitted ? !byTree.has(e.tree) : treeOf(e.commit) !== e.tree)).map((e) => `${e.named[0]} (${e.what.slice(0, 60)})`);
    expect(missing).toEqual([]);
  });

  it.skipIf(!withGit)('each submitted commit has the tree of the commit it stands for', () => {
    for (const e of map.entries.filter((x) => x.submitted)) expect(treeOf(e.submitted!), e.named[0]).toBe(e.tree);
  });
});

describe('finding a recorded commit', () => {
  it.skipIf(!withGit)('resolves an id the records name, at any length, to a commit with its tree', () => {
    for (const e of map.entries.filter((x) => !x.excluded)) for (const n of e.named) expect(treeOf(resolveRecorded(n)), n).toBe(e.tree);
  });

  it.skipIf(!withGit)('once linked, every entry has its record/ tag on a commit with its tree', () => {
    for (const e of map.entries.filter((x) => x.submitted)) expect(treeOf(e.tag), e.tag).toBe(e.tree);
  });
});
