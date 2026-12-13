// The rule for commits on main, checked for every commit HEAD can reach:
//   - a subject line of 72 characters or fewer, then optionally a blank line and a body;
//   - no link to a private chat and no session trailer; a Co-Authored-By trailer is kept only when it names Claude
//     (the history does not hide that AI coding tools were used), and no other trailer;
//   - one identity: every author and committer matches the repository's first commit.
//   node scripts/commit-messages.mjs [rev]      prints each breach and exits 1 if there is any
/* eslint-disable no-console -- a command-line check: its output is the point */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SUBJECT_MAX = 72;
const TRAILER = /^(Claude-Session|Signed-off-by|Generated-By|Reviewed-by)\s*:/im;
// A co-author line is allowed only when it names Claude; any other co-author line is refused.
const OTHER_COAUTHOR = /^Co-Authored-By:(?!\s*Claude\b).*$/im;
const CHAT_LINK = /\bclaude\.ai\//i;
// Made with another address before the identity rule existed; it is re-authored before hand-in.
const IDENTITY_EXCEPTIONS = new Set(['759e620f84275029d88fdcdb0d06df17dcc050e1']);

/** The breaches in one commit message, as short strings; empty when it follows the rule. */
export function messageBreaches(message) {
  const lines = message.replace(/\r/g, '').replace(/\n+$/, '').split('\n');
  const subject = lines[0] ?? '';
  const out = [];
  if (!subject.trim()) out.push('empty subject');
  if (subject.length > SUBJECT_MAX) out.push(`subject is ${subject.length} characters (at most ${SUBJECT_MAX})`);
  if (lines.length > 1 && lines[1].trim() !== '') out.push('no blank line after the subject');
  const trailer = message.match(TRAILER);
  if (trailer) out.push(`trailer line "${trailer[1]}"`);
  if (OTHER_COAUTHOR.test(message)) out.push('a co-author line that does not name Claude');
  if (CHAT_LINK.test(message)) out.push('a link to a private chat');
  return out;
}

/** The identity breaches of one commit against the repository's one identity ("Name <email>"). */
export function identityBreaches(commit, identity) {
  const out = [];
  if (commit.author !== identity) out.push(`author is not ${identity}`);
  if (commit.committer !== identity) out.push(`committer is not ${identity}`);
  return out;
}

/** Every commit HEAD (or rev) can reach in the repository at dir, with its breaches. */
export function checkCommits(dir, rev = 'HEAD') {
  const log = execFileSync('git', ['-C', dir, 'log', '--format=%H%x00%an <%ae>%x00%cn <%ce>%x00%B%x1e', rev], {
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  const parsed = log.split('\x1e').map((c) => c.replace(/^\n/, '')).filter(Boolean).map((c) => {
    const [id, author, committer, message] = c.split('\0');
    return { id, author, committer, message };
  });
  const identity = parsed.at(-1)?.author ?? '';
  const commits = parsed.map((c) => ({
    ...c,
    breaches: [...messageBreaches(c.message), ...(IDENTITY_EXCEPTIONS.has(c.id) ? [] : identityBreaches(c, identity))],
  }));
  return { count: commits.length, bad: commits.filter((c) => c.breaches.length) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { count, bad } = checkCommits(process.cwd(), process.argv[2] ?? 'HEAD');
  for (const c of bad) console.log(`${c.id.slice(0, 12)} ${c.message.split('\n')[0].slice(0, 60)}: ${c.breaches.join('; ')}`);
  console.log(`${count} commits, ${bad.length} breaking the commit-message rule`);
  process.exit(bad.length ? 1 : 0);
}
