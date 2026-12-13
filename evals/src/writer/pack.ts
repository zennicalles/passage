/* eslint-disable no-console -- a command-line script: it prints file counts only */
// One JSON file per run set in place of a folder of small files: { "<path inside the folder>": <that file's JSON> }.
// The recounts read a packed set through Io exactly as they read the folder, so the counts do not change.
//   node --conditions=source src/writer/pack.ts <folder> ...   writes <folder>.json beside each folder
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Io {
  /** Names directly inside a folder: files and sub-folders. */
  list(dir: string): string[];
  exists(path: string): boolean;
  readJson<T>(path: string): T;
}

export const diskIo: Io = {
  list: (dir) => readdirSync(dir),
  exists: (p) => existsSync(p),
  readJson: <T>(p: string) => JSON.parse(readFileSync(p, 'utf8')) as T,
};

const slash = (p: string) => p.split(sep).join('/').replace(/\/+$/, '');

/** Reads paths under root from root/<set>.json files, where <set> is the first folder below root. */
export function packedIo(root: string): Io {
  const base = slash(root);
  const packs = new Map<string, Record<string, unknown>>();
  const pack = (set: string) => {
    if (!packs.has(set)) packs.set(set, JSON.parse(readFileSync(`${base}/${set}.json`, 'utf8')) as Record<string, unknown>);
    return packs.get(set)!;
  };
  const split = (p: string) => {
    const rel = slash(p).slice(base.length + 1);
    const [set, ...rest] = rel.split('/');
    return { set: set!, inner: rest.join('/') };
  };
  return {
    list(dir) {
      const { set, inner } = split(dir);
      const prefix = inner ? `${inner}/` : '';
      return [...new Set(Object.keys(pack(set)).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length).split('/')[0]!))];
    },
    exists(p) {
      const { set, inner } = split(p);
      if (!existsSync(`${base}/${set}.json`)) return false;
      return Object.keys(pack(set)).some((k) => k === inner || k.startsWith(`${inner}/`));
    },
    readJson<T>(p: string) {
      const { set, inner } = split(p);
      const v = pack(set)[inner];
      if (v === undefined) throw new Error(`${set}.json holds no ${inner}`);
      return v as T;
    },
  };
}

/** Every JSON file under a folder, keyed by its path inside it. */
export function packFolder(dir: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const walk = (d: string) => {
    for (const f of readdirSync(d).sort()) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.json')) out[slash(relative(dir, p))] = JSON.parse(readFileSync(p, 'utf8'));
    }
  };
  walk(dir);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const dir of process.argv.slice(2)) {
    const packed = packFolder(dir);
    writeFileSync(`${slash(dir)}.json`, JSON.stringify(packed) + '\n');
    console.log(`${slash(dir)}.json: ${Object.keys(packed).length} files`);
  }
}
