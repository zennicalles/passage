// Only web links survive in a report or a source card. Anything else (javascript:, data:, a relative path) is dropped.
export function safeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? url : '';
  } catch {
    return '';
  }
}
