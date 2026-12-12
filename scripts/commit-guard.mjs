// For every replay or measurement: name the commit the result came from, and refuse to run on uncommitted code.
// Several people (and sessions) share one working folder, so a run can pick up someone else's unsaved change and
// report it as the committed code's result. Call commitGuard() first and write its `label` into the result.
//
//   const { label } = commitGuard({ ignore: ['packages/research/experiments/runs/e22'] });   // your own outputs
//   const { label } = commitGuard({ paths: ['packages/research/fixtures', 'packages/research/src/prompts.ts'] });
//                     (only what the run reads: someone else's unrelated work in progress does not stop it)
//   node my-run.mjs --allow-dirty    runs anyway; the label then ends in "-dirty" and the changed files are listed
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const APP_ROOT = join(import.meta.dirname, '..');

/** Never code: docs, the web app, and the folders runs write their results into. */
const ALWAYS_IGNORED = [':(exclude,glob)**/*.md', ':(exclude)apps/web', ':(exclude)evals/runs', ':(exclude)evals/site'];

/**
 * @param {{ paths?: string[]; ignore?: string[]; argv?: string[]; cwd?: string; exit?: (code: number) => never }} [options]
 * @returns {{ commit: string; dirty: string[]; label: string }}
 */
export function commitGuard(options = {}) {
  const cwd = options.cwd ?? APP_ROOT;
  const argv = options.argv ?? process.argv;
  const exit = options.exit ?? ((code) => process.exit(code));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  const commit = git('rev-parse', '--short=12', 'HEAD').trim();
  const excludes = [...ALWAYS_IGNORED, ...(options.ignore ?? []).map((p) => `:(exclude)${p}`)];
  // Untracked files count: a new source file someone has not committed changes what a run imports.
  const dirty = git('status', '--porcelain', '--untracked-files=all', '--', ...(options.paths ?? ['.']), ...excludes)
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => line.slice(3));
  if (dirty.length > 0 && !argv.includes('--allow-dirty')) {
    const shown = dirty.slice(0, 10).map((f) => `  ${f}`).join('\n');
    const more = dirty.length > 10 ? `\n  ...and ${dirty.length - 10} more` : '';
    process.stderr.write(
      `Refusing to run: the working folder differs from commit ${commit} in ${dirty.length} file(s), so the result ` +
        `would not be that commit's.\n${shown}${more}\nCommit or move those changes, or pass --allow-dirty to run anyway ` +
        `(the result is then labelled ${commit}-dirty).\n`,
    );
    return exit(2);
  }
  const label = dirty.length > 0 ? `${commit}-dirty` : commit;
  process.stderr.write(`Running at commit ${label}.\n`);
  return { commit, dirty, label };
}
