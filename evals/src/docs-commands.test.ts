import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The reproduction commands docs/evaluation.md prints, run exactly as printed, from app/ as it says. verify:clean runs
// this in a fresh clone with no build step, which is the case a reader is in.
const app = fileURLToPath(new URL('../../', import.meta.url));
const doc = readFileSync(`${app}docs/evaluation.md`, 'utf8');
const block = /## Raw data[\s\S]*?```bash\n([\s\S]*?)```/.exec(doc)?.[1] ?? '';
const commands = block.split('\n').map((l) => l.replace(/\s+#.*$/, '').trim()).filter(Boolean);

describe('the documented reproduction commands', () => {
  it('are found in docs/evaluation.md', () => {
    expect(commands.length).toBeGreaterThan(0);
  });

  it.each(commands)('%s exits 0 and leaves the committed files as they were', (command) => {
    const before = readFileSync(`${app}evals/claims/numbers.json`, 'utf8');
    execSync(command, { cwd: app, stdio: 'pipe', timeout: 120_000 });
    expect(readFileSync(`${app}evals/claims/numbers.json`, 'utf8')).toBe(before);
  }, 150_000);
});
