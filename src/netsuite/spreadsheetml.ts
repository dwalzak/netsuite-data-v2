/**
 * NetSuite standard-report "CSV" exports sometimes come down as Excel 2003
 * SpreadsheetML (XML) instead of real CSV. This converts that XML to CSV.
 * ponytail: regex-based, not a real XML parser — fine for NetSuite's
 * machine-generated, single-worksheet exports; switch to a parser lib if we
 * ever meet a doc it chokes on.
 */

export function isSpreadsheetML(content: string): boolean {
  const head = content.slice(0, 2000);
  return head.trimStart().startsWith('<?xml') && head.includes('urn:schemas-microsoft-com:office:spreadsheet');
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function csvCell(v: string): string {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function spreadsheetMLToCsv(xml: string): string {
  const rows: string[] = [];
  const rowRe = /<Row[^>]*>([\s\S]*?)<\/Row>/g;
  const cellRe = /<Cell([^>]*?)(?:\/>|>([\s\S]*?)<\/Cell>)/g;
  const dataRe = /<Data[^>]*>([\s\S]*?)<\/Data>/;
  let rowM: RegExpExecArray | null;
  while ((rowM = rowRe.exec(xml)) !== null) {
    const cells: string[] = [];
    let cellM: RegExpExecArray | null;
    while ((cellM = cellRe.exec(rowM[1])) !== null) {
      const idxM = /ss:Index="(\d+)"/.exec(cellM[1]);
      if (idxM) while (cells.length < parseInt(idxM[1], 10) - 1) cells.push('');
      const dataM = cellM[2] ? dataRe.exec(cellM[2]) : null;
      cells.push(dataM ? decodeEntities(dataM[1]) : '');
    }
    rows.push(cells.map(csvCell).join(','));
  }
  return rows.join('\n') + '\n';
}
