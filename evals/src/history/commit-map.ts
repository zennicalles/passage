/* eslint-disable no-console -- a command-line script: it prints counts and commit ids only */
// The development history was condensed before submission. The run records, measurements and notes keep the commit
// ids they were written with (they are evidence and are not edited), so this table links each id named in a tracked
// file to its tree, which a rewrite that keeps the state keeps too, and to the submitted commit with that tree.
//   node --conditions=source src/history/commit-map.ts scan   before condensing: every tracked file's hex tokens that
//                                                             name a commit, with its tree (writes history/commit-map.json)
//   node --conditions=source src/history/commit-map.ts link   after condensing: each entry's submitted commit, the one
//                                                             in the repository with the same tree; fails if any is missing
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type Entry = {
  /** as the files write it (short or long) */ named: string[];
  /** the original full commit id */ commit: string;
  tree: string; date: string;
  /** what the state is named for, from where it is named (the commit's own subject is not kept) */ what: string;
  /** tracked files (from app/) that name it */ namedIn: string[];
  /** the commit in the submitted history with the same tree; null until the history is condensed */ submitted: string | null;
  /** the tag that marks this state in the submitted repository: record/<first seven characters> */ tag: string;
  /** set when the state is deliberately not in the submitted repository, with why */ excluded?: string;
};

/**
 * Named states left out of the submitted repository, and nothing else: early states whose working notes named people.
 * The records that name them are kept as written; the test allows exactly these.
 */
export const EXCLUDED: Record<string, string> = Object.fromEntries(
  ['b8998d235679ec944ea1f1611b0d5067e9f2f335', '4982201fd5be', '43d800f9f23b', 'e8b0680d6576', 'fc42e1abf7b9']
    .map((c) => [c, 'an early state that held working notes and is not in this repository']),
);
const exclusionFor = (commit: string) => Object.entries(EXCLUDED).find(([c]) => commit.startsWith(c))?.[1];

/** The tag for a named commit, whatever length the record writes it at. */
export const tagFor = (id: string) => `record/${id.slice(0, 7)}`;
export type CommitMap = { about: string; entries: Entry[] };

export const MAP_FILE = 'evals/history/commit-map.json';
const app = fileURLToPath(new URL('../../../', import.meta.url));
const git = (...args: string[]) => execFileSync('git', args, { cwd: app, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();

/** Whether this checkout has its git history (a tarball or a copy does not). */
export function hasHistory(): boolean {
  try {
    return git('rev-parse', '--is-inside-work-tree') === 'true' && git('rev-parse', '--show-toplevel').replace(/\\/g, '/').replace(/\/$/, '') === app.replace(/\\/g, '/').replace(/\/$/, '');
  } catch {
    return false;
  }
}

/** tree id → the commits in the repository (any branch or tag) that have it */
export function commitsByTree(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const line of git('log', '--all', '--format=%H %T').split('\n').filter(Boolean)) {
    const [c, t] = line.split(' ') as [string, string];
    out.set(t, [...(out.get(t) ?? []), c]);
  }
  return out;
}

/** "Code state measured by <claims, runs, measurements>", else "Code state named in <files>". */
function describe(named: Set<string>, namedIn: string[]): string {
  const claims = (JSON.parse(readFileSync(`${app}evals/claims/numbers.json`, 'utf8')) as { claims: Record<string, string>[] }).claims;
  const by = [
    ...claims.filter((c) => [...named].some((n) => [c.statement, c.run, c.countedOn, c.limit, c.value].join(' ').includes(n))).map((c) => `claim ${c.id}`),
    ...new Set(namedIn.filter((f) => f.startsWith('evals/runs/')).map((f) => `run ${f.split('/')[2]}`)),
    ...namedIn.filter((f) => f.includes('measurements/')).map((f) => f.split('/').pop()!),
    ...(namedIn.some((f) => f.startsWith('evals/examples/')) ? ['the README example output'] : []),
  ];
  const notes = namedIn.filter((f) => !/^evals\/(runs|claims|examples|site|history)\/|measurements\/|^evals\/src\/claims\.ts$|^docs\/evaluation\.md$/.test(f));
  return by.length ? `Code state measured by ${by.join(', ')}` : `Code state named in ${notes.join(', ')}`;
}

function scan(): CommitMap {
  // Commits on a branch or tag, and (once, before condensing) commits on none, such as an unmerged experiment's branch.
  const unreachable = git('fsck', '--unreachable', '--no-reflogs').split('\n').map((l) => /^unreachable commit ([0-9a-f]{40})/.exec(l)?.[1]).filter((c): c is string => !!c);
  const commits = [...git('rev-list', '--all').split('\n'), ...unreachable];
  const found = new Map<string, { named: Set<string>; namedIn: Set<string> }>();
  for (const file of git('ls-files').split('\n').filter((f) => f && f !== MAP_FILE)) {
    let text: string;
    try {
      text = readFileSync(`${app}${file}`, 'utf8');
    } catch {
      continue;
    }
    if (text.includes('\u0000')) continue; // binary
    for (const tok of new Set(text.match(/\b[0-9a-f]{7,40}\b/g) ?? [])) {
      const hits = commits.filter((c) => c.startsWith(tok));
      if (hits.length !== 1) continue; // not a commit, or ambiguous
      const e = found.get(hits[0]!) ?? { named: new Set(), namedIn: new Set() };
      e.named.add(tok);
      e.namedIn.add(file);
      found.set(hits[0]!, e);
    }
  }
  const entries = [...found].map(([commit, e]) => ({
    named: [...e.named].sort(), commit, tree: git('rev-parse', `${commit}^{tree}`),
    date: git('log', '-1', '--format=%aI', commit), what: describe(e.named, [...e.namedIn]),
    namedIn: [...e.namedIn].sort(), submitted: null, tag: tagFor(commit),
    ...(exclusionFor(commit) ? { excluded: exclusionFor(commit) } : {}),
  })).sort((a, b) => a.date.localeCompare(b.date));
  return {
    about: 'The development history was condensed before submission; the run records, measurements and notes keep the commit ids they were written with. Each such id is listed here with its tree (the state of every file at that commit) and the submitted commit that has the same tree. Built by src/history/commit-map.ts; checked against git by commit-map.test.ts.',
    entries,
  };
}

function link(map: CommitMap): CommitMap {
  const byTree = commitsByTree();
  const missing = map.entries.filter((e) => !e.excluded && !byTree.has(e.tree));
  if (missing.length) throw new Error(`no commit has the tree of: ${missing.map((e) => e.named[0]).join(', ')}`);
  const onHead = new Set(git('rev-list', 'HEAD').split('\n'));
  return { ...map, entries: map.entries.map((e) => {
    if (e.excluded) return { ...e, submitted: null };
    const cands = byTree.get(e.tree)!;
    return { ...e, submitted: cands.find((c) => onHead.has(c)) ?? cands[0]! };
  }) };
}

/**
 * Look up many revisions with one git process: for each, the object it names (as `<rev>^{<kind>}`), or null if this
 * repository has none. One process, because each one costs about 0.1 s on a busy Windows machine.
 */
export function peelMany(revs: string[], kind: 'commit' | 'tree'): (string | null)[] {
  if (!revs.length) return [];
  const out = execFileSync('git', ['cat-file', '--batch-check=%(objectname)'], { cwd: app, encoding: 'utf8', input: revs.map((r) => `${r}^{${kind}}\n`).join('') }).split('\n');
  return revs.map((_, i) => (/^[0-9a-f]{40}$/.test(out[i] ?? '') ? out[i]! : null));
}

/**
 * The commits records mean by `ids`, in this repository: each id itself while the original history is here, else its
 * record/ tag, else the submitted commit the map gives. Throws if one resolves to none.
 */
export function resolveRecordedMany(ids: string[]): string[] {
  const direct = peelMany(ids.flatMap((id) => [id, tagFor(id)]), 'commit');
  const map = JSON.parse(readFileSync(`${app}${MAP_FILE}`, 'utf8')) as CommitMap;
  const entryOf = (id: string) => map.entries.find((x) => x.commit.startsWith(id) || x.named.includes(id));
  const viaMap = peelMany(ids.map((id) => entryOf(id)?.submitted ?? 'no-submitted-commit'), 'commit');
  return ids.map((id, i) => {
    const found = direct[2 * i] ?? direct[2 * i + 1] ?? null;
    if (found) return found;
    const e = entryOf(id);
    if (e?.excluded) throw new Error(`commit ${id}: ${e.excluded}`);
    if (!viaMap[i]) throw new Error(`commit ${id}: not in this repository, no ${tagFor(id)} tag, and no submitted commit in ${MAP_FILE}`);
    return viaMap[i];
  });
}

/** The commit a record means by `id` (see resolveRecordedMany). */
export const resolveRecorded = (id: string): string => resolveRecordedMany([id])[0]!;

function main(): void {
  const mode = process.argv[2];
  if (mode !== 'scan' && mode !== 'link') throw new Error('usage: commit-map.ts scan | link');
  const file = `${app}${MAP_FILE}`;
  const out = mode === 'scan' ? scan() : link(JSON.parse(readFileSync(file, 'utf8')) as CommitMap);
  writeFileSync(file, `${JSON.stringify(out, null, 1)}\n`);
  console.log(`${MAP_FILE}: ${out.entries.length} commits, ${out.entries.filter((e) => e.submitted).length} linked`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
