// Logs are one JSON line each, for Cloud Logging. Only the named fields of simple types are written: never a whole
// object or error (an axios or SDK error carries request headers, and those hold keys).
type Field = string | number | boolean | undefined;

export type Logger = (severity: 'INFO' | 'WARNING' | 'ERROR', message: string, fields?: Record<string, Field>) => void;

export const stdoutLogger: Logger = (severity, message, fields = {}) => {
  const line: Record<string, Field> = { severity, message };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && typeof v !== 'object') line[k] = v;
  process.stdout.write(`${JSON.stringify(line)}\n`);
};

/** The name of an error and nothing else: a message can quote a request, a key or a user's question. */
export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

/** Environment variables whose values are secrets: their exact values are cut from anything we log or store. */
const SECRET_ENV = ['VALYU_API_KEY', 'ANTHROPIC_API_KEY', 'API_KEYS'];

/**
 * Text from an error made safe to keep. Removes every secret value in the environment (and each key inside API_KEYS),
 * anything shaped like a key or a bearer token, and everything from the first { or [ on, because a provider's
 * response body or a request's JSON can follow there. At most 300 characters.
 */
export function redact(text: string, env: Record<string, string | undefined> = process.env, cutBody = true): string {
  let out = text;
  const secrets: string[] = [];
  for (const name of SECRET_ENV) {
    const value = env[name];
    if (!value) continue;
    secrets.push(value);
    if (name === 'API_KEYS') {
      try {
        secrets.push(...Object.values(JSON.parse(value) as Record<string, string>).filter((v) => typeof v === 'string'));
      } catch {
        // not JSON: the whole value is already listed
      }
    }
  }
  // The body cut comes first, so the markers below ("[secret]") are not taken for the start of a body.
  const body = cutBody ? out.search(/[{[]/) : -1;
  if (body >= 0) out = `${out.slice(0, body)}[body removed]`;
  for (const secret of secrets.filter((s) => s.length >= 8).sort((a, b) => b.length - a.length)) out = out.split(secret).join('[secret]');
  out = out
    .replace(/(authorization|x-api-key|api[_-]?key)\s*[:=]?\s*(?:bearer\s+)?\S+/gi, '$1 [secret]')
    .replace(/bearer\s+(?!\[secret\])\S+/gi, 'Bearer [secret]')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[secret]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[secret]')
    .replace(/[A-Za-z0-9+/]{40,}={0,2}/g, '[secret]');
  return out.length > 300 ? `${out.slice(0, 300)}…` : out;
}

/**
 * An unexpected error (our own bug), described for the log: its name, a redacted message, and its first stack
 * frames as "function (file:line)" with the machine's own path prefix cut off.
 */
export function describeBug(error: unknown, env: Record<string, string | undefined> = process.env): { name: string; message: string; stack: string } {
  if (!(error instanceof Error)) return { name: typeof error, message: redact(String(error), env), stack: '' };
  const frames = (error.stack ?? '')
    .split('\n')
    .filter((line) => line.trimStart().startsWith('at '))
    .slice(0, 5)
    .map((line) =>
      line
        .trim()
        .slice(3)
        .replaceAll('\\', '/')
        // "fn (C:/any path/apps/api/src/x.ts:1:2)" → "fn (apps/api/src/x.ts:1:2)": the path can hold spaces.
        .replace(/(\(|^)(?:file:\/+)?[^()]*?\/((?:apps|packages|evals|scripts|node_modules)\/)/, '$1$2'),
    );
  // Frames are code locations ("fn [as alias] (file:line)"): secrets are cut, but not the brackets.
  return { name: error.name, message: redact(error.message, env), stack: redact(frames.join(' | '), env, false) };
}
