import { readFileSync } from 'node:fs';
import { QuestionSet } from './schema.ts';

export const QUESTIONS_PATH = new URL('../../questions/questions.json', import.meta.url);

export function loadQuestions(path: URL = QUESTIONS_PATH): QuestionSet {
  return QuestionSet.parse(JSON.parse(readFileSync(path, 'utf8')));
}
