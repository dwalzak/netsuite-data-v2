export interface ExtractResult {
  filePath: string;
  rowCount: number;
  format: 'csv' | 'xlsx';
}

/** Count data rows in a CSV string (excludes the header line). */
export function countCsvRows(csv: string): number {
  const trimmed = csv.replace(/\r\n/g, '\n').trim();
  if (!trimmed) return 0;
  return Math.max(0, trimmed.split('\n').length - 1);
}
