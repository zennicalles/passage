// A vitest reporter: after the run, one line saying how many tests were skipped and how to run them.
// Without a Firestore emulator the store, worker, API and worker-fault tests skip; `pnpm test:store` starts one and
// runs every test. (The commit-map tests also skip outside a git clone.)
import type { Reporter, TestModule } from 'vitest/node';

export default class SkipSummary implements Reporter {
  onTestRunEnd(modules: ReadonlyArray<TestModule>): void {
    let skipped = 0;
    for (const m of modules) for (const _ of m.children.allTests('skipped')) skipped++;
    if (skipped === 0) return;
    const why = process.env.FIRESTORE_EMULATOR_HOST ? '' : ' because no Firestore emulator is running; `pnpm test:store` starts one and runs every test';
    process.stdout.write(`\n${skipped} test${skipped === 1 ? '' : 's'} skipped${why}.\n`);
  }
}
