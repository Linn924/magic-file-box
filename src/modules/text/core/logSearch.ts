import type {SourceRow} from '@shared/fileSource';

export const LOG_RESULT_LIMIT = 10000;
export interface LogMatchLine {
  line: number;
  record: number;
  column: number;
  count: number;
  preview: string;
}
export interface LogSearchResult {
  count: number;
  matchedLines: number;
  scanned: number;
  lines: LogMatchLine[];
}
/** Scan bounded record pages, retaining only a short excerpt for each result line. */
export async function scanLogMatches(
  pages: AsyncIterable<SourceRow[]>, query: string, signal: AbortSignal,
  progress: (result: LogSearchResult) => void = () => {}, limit = LOG_RESULT_LIMIT, caseSensitive = false,
): Promise<LogSearchResult> {
  const result: LogSearchResult = {count: 0, matchedLines: 0, scanned: 0, lines: []};
  const term = query.trim();
  if (!term) return result;
  const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi');
  let pending: LogMatchLine | undefined, line = -1, offset = 0, carry = '', previousRecord = 0, nextAllowed = 0;
  function flush() {
    if (!pending) return;
    result.matchedLines++;
    if (result.lines.length < limit) result.lines.push(pending);
    pending = undefined;
  }
  for await (const rows of pages) {
    signal.throwIfAborted();
    for (const row of rows) {
      const number = row.line ?? row.index + 1;
      if (!row.continued || number !== line) {
        flush(); line = number; offset = 0; carry = ''; nextAllowed = 0;
      }
      const text = carry + row.cells[0], base = offset - carry.length;
      pattern.lastIndex = Math.max(0, nextAllowed - base);
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(text))) {
        nextAllowed = base + match.index + match[0].length;
        result.count++;
        if (!pending) {
          const from = Math.max(0, match.index - 60), to = Math.min(text.length, match.index + match[0].length + 140);
          pending = {line, record: match.index < carry.length ? previousRecord : row.index,
            column: base + match.index, count: 0,
            preview: (base + from > 0 ? '…' : '') + text.slice(from, Math.min(to, from + 240)) + (to < text.length || to - from > 240 ? '…' : '')};
        }
        pending.count++;
        if (result.count % 4096 === 0) {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
          signal.throwIfAborted();
        }
      }
      offset += row.cells[0].length;
      carry = term.length > 1 ? text.slice(-(term.length - 1)) : '';
      previousRecord = row.index;
      result.scanned = number;
    }
    progress({...result, lines: result.lines.slice()});
    // Also yield for pages with no matches, so cancelling and reading remain responsive.
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    signal.throwIfAborted();
  }
  flush();
  signal.throwIfAborted();
  return result;
}
