// Logs are one JSON line each, for Cloud Logging. Only the named fields of simple types are written: never a whole
// object or error (an axios or SDK error carries request headers, and those hold keys).
type Field = string | number | boolean | undefined;

export type Logger = (severity: 'INFO' | 'WARNING' | 'ERROR', message: string, fields?: Record<string, Field>) => void;

export const stdoutLogger: Logger = (severity, message, fields = {}) => {
  const line: Record<string, Field> = { severity, message };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && typeof v !== 'object') line[k] = v;
  process.stdout.write(`${JSON.stringify(line)}\n`);
};

export const silentLogger: Logger = () => {};

/** The name of an error and nothing else: a message can quote a request, a key or a user's question. */
export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
