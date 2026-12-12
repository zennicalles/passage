// scripts/commit-guard.mjs against a throwaway git repository: a run names its commit and refuses uncommitted code.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { commitGuard } from '../../../scripts/commit-guard.mjs';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'commit-guard-'));
  dirs.push(dir);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q');
  mkdirSync(join(dir, 'packages', 'research', 'src'), { recursive: true });
  writeFileSync(join(dir, 'packages', 'research', 'src', 'step.ts'), 'export const a = 1;\n');
  git('add', '.');
  git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'first');
  return { dir, head: git('rev-parse', '--short=12', 'HEAD').trim() };
}

class Exited extends Error {
  readonly code: number;
  constructor(code: number) {
    super(`exit ${code}`);
    this.code = code;
  }
}
const exit = (code: number): never => {
  throw new Exited(code);
};

describe('commitGuard', () => {
  it('names the commit on a clean folder', () => {
    const { dir, head } = repo();
    expect(commitGuard({ cwd: dir, argv: [], exit })).toEqual({ commit: head, dirty: [], label: head });
  });

  it('refuses a changed or new code file, and runs with --allow-dirty labelled as dirty', () => {
    const { dir, head } = repo();
    writeFileSync(join(dir, 'packages', 'research', 'src', 'step.ts'), 'export const a = 2;\n');
    writeFileSync(join(dir, 'packages', 'research', 'src', 'new.ts'), 'export {};\n');
    expect(() => commitGuard({ cwd: dir, argv: [], exit })).toThrow(new Exited(2));
    const r = commitGuard({ cwd: dir, argv: ['--allow-dirty'], exit });
    expect(r.label).toBe(`${head}-dirty`);
    expect(r.dirty.sort()).toEqual(['packages/research/src/new.ts', 'packages/research/src/step.ts']);
  });

  it('counts only the paths a run says it reads, when it names them', () => {
    const { dir, head } = repo();
    mkdirSync(join(dir, 'packages', 'web'), { recursive: true });
    writeFileSync(join(dir, 'packages', 'web', 'page.ts'), 'export {};\n');
    expect(commitGuard({ cwd: dir, argv: [], exit, paths: ['packages/research'] }).label).toBe(head);
    expect(() => commitGuard({ cwd: dir, argv: [], exit, paths: ['packages/web'] })).toThrow(new Exited(2));
  });

  it('always counts the script being run, even inside a folder it ignores', () => {
    const { dir } = repo();
    const folder = join(dir, 'packages', 'research', 'experiments', 'w10');
    mkdirSync(folder, { recursive: true });
    const script = join(folder, 'replay.ts');
    writeFileSync(script, 'export {};\n');
    writeFileSync(join(folder, 'result.json'), '{}');
    const opts = { cwd: dir, argv: [], exit, ignore: ['packages/research/experiments/w10'], entry: script };
    expect(() => commitGuard(opts)).toThrow(new Exited(2));
    expect(commitGuard({ ...opts, argv: ['--allow-dirty'] }).dirty).toEqual(['packages/research/experiments/w10/replay.ts']);
  });

  it("ignores docs, run outputs and the caller's own result folder", () => {
    const { dir, head } = repo();
    mkdirSync(join(dir, 'evals', 'runs', 'r1'), { recursive: true });
    writeFileSync(join(dir, 'evals', 'runs', 'r1', 'run.json'), '{}');
    writeFileSync(join(dir, 'NOTES.md'), 'x');
    mkdirSync(join(dir, 'packages', 'research', 'experiments', 'e22'), { recursive: true });
    writeFileSync(join(dir, 'packages', 'research', 'experiments', 'e22', 'result.json'), '{}');
    expect(commitGuard({ cwd: dir, argv: [], exit, ignore: ['packages/research/experiments/e22'] }).label).toBe(head);
  });
});
