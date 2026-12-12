// The backend key may be read in one file only. Anywhere else, a stray process.env read could end up in a page
// (a client component reading a server variable gets its real value baked into prerendered HTML).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const APP_CODE = ['app', 'components', 'lib'];
const ALLOWED = new Set(['lib/backend.ts']);
// NODE_ENV is inlined by Next on purpose and is not a secret.
const ENV_READ = /process\.env(?!\.NODE_ENV\b)/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe('secrets stay on the server', () => {
  it('reads process.env only in lib/backend.ts', () => {
    const offenders = APP_CODE.flatMap((d) => files(join(ROOT, d)))
      .map((f) => relative(ROOT, f).replaceAll('\\', '/'))
      .filter((f) => !ALLOWED.has(f) && ENV_READ.test(readFileSync(join(ROOT, f), 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('marks lib/backend.ts server-only', () => {
    expect(readFileSync(join(ROOT, 'lib/backend.ts'), 'utf8')).toMatch(/^import 'server-only';$/m);
  });
});
