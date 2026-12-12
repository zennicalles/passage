import { readFileSync } from 'node:fs';
import type { SearchResults, ValyuResult } from '../valyu-result.ts';

/** Saved Valyu responses from the research round (image_url removed; checked for keys and private text). */
const DIR = new URL('../../fixtures/valyu/', import.meta.url);

export interface FixtureEntry {
  file: string;
  exp: string;
  question: string;
  query: string;
  options: Record<string, unknown>;
  costUsd: number;
}

export interface SavedResponse {
  success: boolean;
  error?: string;
  results?: ValyuResult[];
  warnings?: { type: string; message: string }[];
  [key: string]: unknown;
}

export const fixtureIndex: FixtureEntry[] = JSON.parse(readFileSync(new URL('index.json', DIR), 'utf8')) as FixtureEntry[];

export function loadFixture(file: string): SavedResponse {
  return JSON.parse(readFileSync(new URL(file, DIR), 'utf8')) as SavedResponse;
}

/** Every saved search whose file name starts with one of the prefixes, as select input, in index order. */
export function searchesFor(...prefixes: string[]): SearchResults[] {
  return fixtureIndex
    .filter((f) => prefixes.some((p) => f.file.startsWith(p)))
    .map((f) => ({ searchId: f.file.replace(/\.json$/, ''), results: loadFixture(f.file).results ?? [] }));
}

export function allResults(): { file: string; result: ValyuResult }[] {
  return fixtureIndex.flatMap((f) => (loadFixture(f.file).results ?? []).map((result) => ({ file: f.file, result })));
}
