export interface CommitGuardOptions {
  /** Only these paths (relative to app/) count; default the whole repository. Name everything the run reads. */
  paths?: string[];
  /** Paths (relative to app/) this run writes its own results into, so they do not count as uncommitted code. */
  ignore?: string[];
  argv?: string[];
  cwd?: string;
  /** The script being run; default process.argv[1]. It always counts, even inside an ignored folder. */
  entry?: string;
  exit?: (code: number) => never;
}

export interface CommitGuardResult {
  /** The commit checked out, 12 characters. */
  commit: string;
  /** Files that differ from it (only with --allow-dirty). */
  dirty: string[];
  /** The commit, or "<commit>-dirty" when run with --allow-dirty on changed files. Write this into the result. */
  label: string;
}

/** Names the commit a run measures, and exits with code 2 if the code differs from it, unless --allow-dirty. */
export function commitGuard(options?: CommitGuardOptions): CommitGuardResult;
