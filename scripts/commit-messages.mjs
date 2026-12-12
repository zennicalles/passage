// The rule for commit messages on main, checked for every commit HEAD can reach:
//   - a subject line of 72 characters or fewer, then optionally a blank line and a body;
//   - no Claude-Session line and no claude.ai link; a Co-Authored-By trailer is kept only when it names Claude (the
//     history does not hide that AI coding tools were used), and no other trailer;
//   - no names of people or of the tools' working sessions, and no references to documents outside the repository;
//   - a subject that does not start with a role label ("evals: ...", "research: ...").
//   node scripts/commit-messages.mjs [rev]      prints each breach and exits 1 if there is any
/* eslint-disable no-console -- a command-line check: its output is the point */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SUBJECT_MAX = 72;
const TRAILER = /^(Claude-Session|Signed-off-by|Generated-By|Reviewed-by)\s*:/im;
// A co-author line is allowed only when it names Claude; any other co-author line is refused.
const OTHER_COAUTHOR = /^Co-Authored-By:(?!\s*Claude\b).*$/im;
const WORDS = [
  /\bAske\b/,
  /\bvalyu-(platform|engine|web|evals|research|writer|product)\b/i,
  /CONTRACT\.md/i,
  /\bcontract item\b/i,
  /\bthe lead\b/i,
  /\bclaude\.ai\//i,
];
const ROLE_PREFIX = /^(engine|research|evals|product|platform|web|writer|lead)\s*(\([^)]*\))?\s*:/i;

/** The breaches in one commit message, as short strings; empty when it follows the rule. */
export function messageBreaches(message) {
  const lines = message.replace(/\r/g, '').replace(/\n+$/, '').split('\n');
  const subject = lines[0] ?? '';
  const out = [];
  if (!subject.trim()) out.push('empty subject');
  if (subject.length > SUBJECT_MAX) out.push(`subject is ${subject.length} characters (at most ${SUBJECT_MAX})`);
  if (lines.length > 1 && lines[1].trim() !== '') out.push('no blank line after the subject');
  if (ROLE_PREFIX.test(subject)) out.push('subject starts with a role label');
  const trailer = message.match(TRAILER);
  if (trailer) out.push(`trailer line "${trailer[1]}"`);
  if (OTHER_COAUTHOR.test(message)) out.push('a co-author line that does not name Claude');
  for (const word of WORDS) {
    const hit = message.match(word);
    if (hit) out.push(`"${hit[0]}"`);
  }
  return out;
}

/** Every commit HEAD (or rev) can reach in the repository at dir, with its breaches. */
export function checkCommits(dir, rev = 'HEAD') {
  const log = execFileSync('git', ['-C', dir, 'log', '--format=%H%x00%B%x1e', rev], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const commits = log.split('\x1e').map((c) => c.replace(/^\n/, '')).filter(Boolean).map((c) => {
    const [id, message] = c.split('\0');
    return { id, message, breaches: messageBreaches(message) };
  });
  return { count: commits.length, bad: commits.filter((c) => c.breaches.length) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { count, bad } = checkCommits(process.cwd(), process.argv[2] ?? 'HEAD');
  for (const c of bad) console.log(`${c.id.slice(0, 12)} ${c.message.split('\n')[0].slice(0, 60)}: ${c.breaches.join('; ')}`);
  console.log(`${count} commits, ${bad.length} breaking the commit-message rule`);
  process.exit(bad.length ? 1 : 0);
}
