// The api's own bearer keys. API_KEYS holds named keys as JSON, {"web": "...", "reviewer": "..."}, so one key can
// be revoked without the other and logs can say which one was used, never the key itself.
import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (s: string) => createHash('sha256').update(s).digest();

export interface ApiKeys {
  /** The key's name, or undefined when the header holds no known key. */
  nameOf(authorization: string | undefined): string | undefined;
}

export function parseApiKeys(json: string | undefined): ApiKeys {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json ?? '');
  } catch {
    throw new Error('API_KEYS must be JSON: {"name": "key", ...}');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('API_KEYS must be a JSON object');
  const keys = Object.entries(parsed as Record<string, unknown>).map(([name, key]) => {
    if (typeof key !== 'string' || key.length < 16) throw new Error(`API_KEYS: the key named ${name} must be a string of at least 16 characters`);
    return { name, hash: digest(key) };
  });
  if (keys.length === 0) throw new Error('API_KEYS holds no key');
  return {
    nameOf(authorization) {
      const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? '');
      if (!match) return undefined;
      const given = digest(match[1]!);
      // Compare against every key, in constant time each, so timing tells nothing about which one nearly matched.
      let found: string | undefined;
      for (const k of keys) if (timingSafeEqual(k.hash, given)) found ??= k.name;
      return found;
    },
  };
}
