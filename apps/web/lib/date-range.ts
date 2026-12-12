// The "narrow by time period" option: whole years in the form, ISO days on the wire, plain words on the page.
import type { DateRange } from './contract';

export const EARLIEST_YEAR = 1900;

/** Years typed in the form → the API's dateRange, or an error message. Blank means "any time" on that side. */
export function rangeFromYears(from: string, to: string, thisYear: number): { ok: true; value?: DateRange } | { ok: false; message: string } {
  const read = (s: string) => (s.trim() === '' ? undefined : Number(s.trim()));
  const f = read(from);
  const t = read(to);
  for (const y of [f, t]) {
    if (y !== undefined && (!Number.isInteger(y) || y < EARLIEST_YEAR || y > thisYear)) {
      return { ok: false, message: `Years must be between ${EARLIEST_YEAR} and ${thisYear}.` };
    }
  }
  if (f !== undefined && t !== undefined && f > t) return { ok: false, message: 'The first year must not be after the last.' };
  if (f === undefined && t === undefined) return { ok: true };
  return { ok: true, value: { ...(f !== undefined ? { from: `${f}-01-01` } : {}), ...(t !== undefined ? { to: `${t}-12-31` } : {}) } };
}

/** "Evidence from 2021 on", "Evidence up to 2019", "Evidence from 2015 to 2020", or undefined for any time. */
export function describeRange(range?: DateRange): string | undefined {
  const f = range?.from?.slice(0, 4);
  const t = range?.to?.slice(0, 4);
  if (f && t) return f === t ? `Evidence from ${f} only` : `Evidence from ${f} to ${t}`;
  if (f) return `Evidence from ${f} on`;
  if (t) return `Evidence up to ${t}`;
  return undefined;
}
