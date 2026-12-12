/* eslint-disable no-console -- a command-line script: its printed summary is the point */
// The site's reliability block, from a real run of the fault tests, never typed by hand:
//   FIRESTORE_EMULATOR_HOST=<host:port> npx vitest run evals/src/faults --reporter=json --outputFile=evals/runs/fault-tests.json
//   node src/faults/reliability.ts runs/fault-tests.json      (writes runs/reliability.json)
// A row passes only if its test passed. A row whose test failed with FaultNotFired did not fire. A row with no test
// result (skipped, e.g. no emulator) is neither fired nor passed, and the page shows it as not run.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FAULT_ROWS } from './table.ts';

type Assertion = { title: string; status: string; failureMessages?: string[] };
type Report = { testResults: { assertionResults: Assertion[] }[] };
export type ReliabilityRow = { fault: string; expected: string; got: string | null; fired: boolean; passed: boolean };

export function reliabilityFrom(report: Report): ReliabilityRow[] {
  const tests = report.testResults.flatMap((f) => f.assertionResults);
  return FAULT_ROWS.map((r) => {
    const t = tests.find((x) => x.title.startsWith(`row ${r.row}: `));
    const ran = t && (t.status === 'passed' || t.status === 'failed');
    const notFired = !!t?.failureMessages?.some((m) => m.includes('FaultNotFired'));
    const passed = t?.status === 'passed';
    return { fault: `${r.row}. ${r.fault}`, expected: r.expected, got: passed ? r.expected : null, fired: !!ran && !notFired, passed };
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2];
  if (!file) throw new Error('usage: node src/faults/reliability.ts <vitest json report>');
  const rows = reliabilityFrom(JSON.parse(readFileSync(file, 'utf8')) as Report);
  writeFileSync(new URL('../../runs/reliability.json', import.meta.url), JSON.stringify(rows, null, 1) + '\n');
  console.log(`${rows.filter((r) => r.passed).length}/${rows.length} rows passed; not run: ${rows.filter((r) => !r.fired && !r.passed).map((r) => r.fault.split('.')[0]).join(', ') || 'none'}`);
}
