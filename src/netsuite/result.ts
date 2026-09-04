import { parse } from 'csv-parse/sync';

export interface ExtractResult {
  filePath: string;
  rowCount: number;
  format: 'csv' | 'xlsx';
}

/** Count data records in a CSV string (excludes the header). Parses, so quoted multi-line fields (memos) count once. */
export function countCsvRows(csv: string): number {
  if (!csv.trim()) return 0;
  const grid = parse(csv, { bom: true, skip_empty_lines: true, relax_column_count: true }) as string[][];
  return Math.max(0, grid.length - 1);
}
