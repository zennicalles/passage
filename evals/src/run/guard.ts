import { commitGuard } from '../../../scripts/commit-guard.mjs';

/**
 * What a replay or measurement reads: the pipeline's code, this package's own code and questions, and the lockfile. Only these
 * count, so someone's unrelated unsaved work elsewhere in the shared folder does not stop a run.
 */
export const RUN_READS = [
  'package.json', 'pnpm-lock.yaml',
  'packages/shared/src', 'packages/shared/package.json',
  'packages/providers/src', 'packages/providers/package.json',
  'packages/research/src', 'packages/research/package.json',
  'evals/src', 'evals/questions', 'evals/package.json',
];

/**
 * The commit a run measures; exits with code 2 if what it reads differs from that commit (unless --allow-dirty).
 * `allowDirty` is for runs that measure nothing (a scripted --fake run): they still name the commit, "-dirty" if so.
 */
export function runCommit(allowDirty = false): string {
  return commitGuard({ paths: RUN_READS, ignore: ['evals/runs'], ...(allowDirty ? { argv: [...process.argv, '--allow-dirty'] } : {}) }).label;
}
