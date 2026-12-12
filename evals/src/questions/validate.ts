/* eslint-disable no-console -- a command-line script: its printed summary is the point */
// Prints a one-line summary, or the schema errors and exit code 1.
import { loadQuestions } from './load.ts';

const set = loadQuestions();
const byKind = Object.groupBy(set.questions, (q) => q.kind);
const studies = set.questions.reduce((n, q) => n + q.expected.length, 0);
console.log(`ok: ${set.questions.length} questions, ${studies} expected studies;`,
  Object.entries(byKind).map(([k, qs]) => `${k} ${qs?.length}`).join(', '));
