import * as XLSX from 'xlsx';

export type FindOptions = {
  query: string;
  caseSensitive: boolean;
  whole: boolean;
  source: 'display' | 'expression';
};
export function createFindMatcher(options: FindOptions) {
  const pattern = new RegExp(
    options.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    options.caseSensitive ? 'u' : 'iu',
  );
  return (text: string) => {
    if (!options.query) return false;
    const match = pattern.exec(text);
    return !!match && (!options.whole || (match.index === 0 && match[0].length === text.length));
  };
}
export function orderedAddresses(addresses: Iterable<string>) {
  return [...new Set(addresses)]
    .filter((a) => /^[A-Z]{1,3}[1-9]\d*$/.test(a))
    .sort((a, b) => {
      const p = XLSX.utils.decode_cell(a),
        q = XLSX.utils.decode_cell(b);
      return p.r - q.r || p.c - q.c;
    });
}
