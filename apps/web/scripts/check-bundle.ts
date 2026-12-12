/* eslint-disable no-console -- a command-line check: its output is the point */
// Proves the backend key, and the site's access code and the cookie it earns, are not in anything a browser can receive.
//
//   node scripts/check-bundle.ts          build with made-up values, then search every file the build can serve:
//                                         the JavaScript under static/ AND the prerendered pages under server/app/.
//                                         (A client component that reads a server variable gets the real value
//                                         baked into prerendered HTML, while the JavaScript stays clean.)
//   node scripts/check-bundle.ts --live https://example.vercel.app
//                                         fetch the live pages and every script they load, and search them for the
//                                         real key, read from BACKEND_API_KEY, and the access code if SITE_ACCESS_CODE
//                                         is set. Neither is ever printed.
//
// A control string that must be found keeps the check honest: if the search reads nothing, the check fails.

import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const CONTROL = 'Research reports where every claim opens the passage behind it.'; // PRODUCT_TAGLINE, in every page

// The access cookie's value, computed as lib/access.ts does; it grants access, so it is as secret as the code.
const accessCookie = (code: string) => createHmac('sha256', code).update('passage-access-v1').digest('base64url');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function fail(message: string): never {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

async function checkBuild() {
  const distDir = '.next-bundle-check';
  const secret = `bundlecheck-secret-${crypto.randomUUID()}`;
  const url = `https://bundlecheck-${crypto.randomUUID()}.invalid`;
  const code = `bundlecheck-code-${crypto.randomUUID()}`;
  const secrets = [secret, url, code, accessCookie(code)];
  rmSync(distDir, { recursive: true, force: true });
  const build = spawnSync('npx', ['next', 'build'], {
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, NEXT_DIST_DIR: distDir, BACKEND_API_KEY: secret, BACKEND_URL: url, SITE_GATE: 'submit', SITE_ACCESS_CODE: code, NEXT_TELEMETRY_DISABLED: '1' },
  });
  if (build.status !== 0) fail('next build failed');

  const served = [...walk(join(distDir, 'static')), ...walk(join(distDir, 'server', 'app')).filter((f) => /\.(html|rsc|body)$/.test(f))];
  let controlSeen = false;
  const leaks: string[] = [];
  for (const file of served) {
    const text = readFileSync(file, 'utf8');
    if (text.includes(CONTROL)) controlSeen = true;
    if (secrets.some((x) => text.includes(x))) leaks.push(file);
  }
  rmSync(distDir, { recursive: true, force: true });
  if (!controlSeen) fail(`the control string was not found in ${served.length} files, so the search proves nothing`);
  if (leaks.length > 0) fail(`backend key, URL, access code or access cookie found in: ${leaks.join(', ')}`);
  console.log(`OK: searched ${served.length} servable files; control found; no backend key, URL, access code or cookie.`);
}

async function checkLive(base: string) {
  const key = process.env.BACKEND_API_KEY;
  if (!key) fail('set BACKEND_API_KEY to the deployed key (it is read, never printed)');
  const pages = ['/', '/this-page-does-not-exist'];
  const texts: string[] = [];
  const scripts = new Set<string>();
  for (const path of pages) {
    const html = await (await fetch(new URL(path, base))).text();
    texts.push(html);
    for (const m of html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+\.js)"/g)) scripts.add(m[1]!);
  }
  for (const path of scripts) texts.push(await (await fetch(new URL(path, base))).text());
  if (!texts.some((t) => t.includes(CONTROL))) fail('the control string was not found on the live site');
  if (texts.some((t) => t.includes(key))) fail('the backend key was found on the live site');
  const code = process.env.SITE_ACCESS_CODE?.trim();
  if (code && texts.some((t) => t.includes(code) || t.includes(accessCookie(code)))) fail('the access code or its cookie was found on the live site');
  console.log(`OK: ${pages.length} pages and ${scripts.size} scripts from ${base}; control found; no backend key${code ? ', access code or cookie' : ''}.`);
}

const live = process.argv.indexOf('--live');
if (live >= 0) await checkLive(process.argv[live + 1] ?? fail('give the site URL after --live'));
else await checkBuild();
