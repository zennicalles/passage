import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOOP_PROMPT_HASH } from './harness.ts';
import { PROMPT_HASHES } from './prompts.ts';

// A measured prompt must not change without an experiment entry: every prompt's hash is listed in the experiment
// record's "Prompt versions" table. Changing a prompt means adding its new hash there, with where it comes from.
describe('prompt hashes are pinned in docs/experiments/retrieval.md', () => {
  const index = readFileSync(new URL('../../../docs/experiments/retrieval.md', import.meta.url), 'utf8');
  const table = index.slice(index.indexOf('## Prompt versions'), index.indexOf('## Planned'));
  it.each(Object.entries({ ...PROMPT_HASHES, loop: LOOP_PROMPT_HASH }))('%s', (_name, hash) => {
    expect(table).toContain(`\`${hash}\``);
  });
});
