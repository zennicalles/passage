/* eslint-disable no-console */
// Turns a finished task, as the API returns it (question, sources, report.namedStudies), into a run folder that
// replay-writer reads: <out dir>/task-<id>/result.json and run.json. The writer then reruns on the task's own
// evidence, with no searches. The output holds publisher text, so write it under runs/, which git ignores.
//   node --conditions=source evals/experiments/writer/task-to-run.ts <task json> <out dir> <id>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NamedStudy, Source } from '@research-service/shared';

const [taskFile, outDir, id] = process.argv.slice(2);
if (!taskFile || !outDir || !id) throw new Error('usage: task-to-run.ts <task json> <out dir> <id>');
const task = JSON.parse(readFileSync(taskFile, 'utf8')) as { id: string; question: string; sources: Source[]; report?: { namedStudies?: NamedStudy[] } };
const dir = join(outDir, `task-${id}`);
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'result.json'), JSON.stringify({ sources: task.sources, ...(task.report?.namedStudies ? { namedStudies: task.report.namedStudies } : {}) }, null, 1));
writeFileSync(join(dir, 'run.json'), JSON.stringify({ question: task.question, fromTask: task.id }, null, 1));
console.log(`${dir}: ${task.sources.length} sources, ${task.sources.reduce((n, s) => n + s.passages.length, 0)} passages, ${task.report?.namedStudies?.length ?? 0} named studies`);
