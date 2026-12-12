/** Passage cutting: about 900 characters, never more than 1,500, split on sentence or paragraph breaks. */
export const PASSAGE_TARGET_CHARS = 900;
export const PASSAGE_MAX_CHARS = 1500;
/** A last piece shorter than this is joined to the one before it, when that still fits. */
const SHORT_TAIL_CHARS = 200;
/** Pieces with fewer letters or digits than this ("7", "**") are dropped. */
const MIN_PASSAGE_SIGNAL = 20;

/**
 * Tidy whitespace without losing paragraph breaks, and drop Markdown's backslash escapes ("aged \\>= 40" becomes
 * "aged >= 40"): passages are shown as plain text. A backslash before a letter (LaTeX such as \\alpha) stays.
 */
export function cleanText(text: string): string {
  return text
    .replace(/\\([\\`*_{}[\]()#+\-.!<>|~])/g, '$1')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Cut a text at a character limit, backing off to the last space so no word is split. */
export function trimText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  const space = cut.lastIndexOf(' ');
  return (space > maxChars * 0.8 ? cut.slice(0, space) : cut).trimEnd();
}

/** Split one over-long sentence into pieces of at most `max` characters at spaces. */
function hardSplit(sentence: string, max: number): string[] {
  const out: string[] = [];
  let rest = sentence;
  while (rest.length > max) {
    const piece = trimText(rest, max);
    out.push(piece);
    rest = rest.slice(piece.length).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

const BREAK = /(\n{2,}|(?<=[.!?])\s+(?=[A-Z0-9#*[(]))/;

/** Cut text into passages of about `target` characters on sentence or paragraph breaks; none over `max`. */
export function splitPassages(text: string, target = PASSAGE_TARGET_CHARS, max = PASSAGE_MAX_CHARS): string[] {
  const parts = cleanText(text).split(BREAK);
  const units: { text: string; sep: string }[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const piece = parts[i]?.trim();
    const sep = parts[i - 1]?.includes('\n') ? '\n\n' : ' ';
    if (!piece || !/[\p{L}\p{N}]/u.test(piece)) continue; // '**', '---': markup with no words
    hardSplit(piece, max).forEach((p, j) => units.push({ text: p, sep: j === 0 ? sep : ' ' }));
  }
  const out: string[] = [];
  let cur = '';
  for (const u of units) {
    if (cur && cur.length + u.sep.length + u.text.length > target) {
      out.push(cur);
      cur = u.text;
    } else {
      cur = cur ? cur + u.sep + u.text : u.text;
    }
  }
  if (cur) {
    const prev = out.at(-1);
    if (prev !== undefined && cur.length < SHORT_TAIL_CHARS && prev.length + 1 + cur.length <= max) {
      out[out.length - 1] = `${prev}\n\n${cur}`;
    } else {
      out.push(cur);
    }
  }
  return out.filter((p) => (p.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= MIN_PASSAGE_SIGNAL);
}

/** Lower-case, letters and digits only: used to compare passages and titles. */
export function normalise(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}
