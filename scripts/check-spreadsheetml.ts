import assert from 'node:assert';
import fs from 'node:fs';
import { parse } from 'csv-parse/sync';
import { isSpreadsheetML, spreadsheetMLToCsv } from '../src/netsuite/spreadsheetml';
import { findHeaderIdx } from '../src/sql/loader';

assert.strictEqual(isSpreadsheetML('A,B\n1,2\n'), false, 'plain CSV is not XML');

const mini =
  '<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet">' +
  '<Worksheet><Table>' +
  '<Row><Cell><Data ss:Type="String">Title &amp; Co, &quot;Inc&quot;</Data></Cell></Row>' +
  '<Row><Cell><Data ss:Type="String">A</Data></Cell><Cell ss:Index="3"><Data ss:Type="String">C</Data></Cell></Row>' +
  '<Row><Cell><Data ss:Type="Number">1.5</Data></Cell><Cell/><Cell><Data ss:Type="String">x</Data></Cell></Row>' +
  '</Table></Worksheet></Workbook>';
assert.ok(isSpreadsheetML(mini));
const g = parse(spreadsheetMLToCsv(mini), { relax_column_count: true }) as string[][];
assert.deepStrictEqual(g[0], ['Title & Co, "Inc"'], 'entities + quoting');
assert.deepStrictEqual(g[1], ['A', '', 'C'], 'ss:Index gap filled');
assert.deepStrictEqual(g[2], ['1.5', '', 'x'], 'empty cell preserved');

const sample = process.argv[2];
if (sample) {
  const xml = fs.readFileSync(sample, 'utf8');
  assert.ok(isSpreadsheetML(xml), 'sample detected as SpreadsheetML');
  const csv = spreadsheetMLToCsv(xml);
  const grid = parse(csv, { bom: true, skip_empty_lines: true, relax_column_count: true }) as string[][];
  const idx = findHeaderIdx(grid);
  const header = grid[idx].map((h) => h.trim());
  assert.ok(header.includes('Account') && header.includes('InternalID'), `bad header: ${header.join('|')}`);
  console.log(`ok: converted sample -> header at row ${idx} [${header.join(', ')}], ${grid.length - idx - 1} data rows`);
}
console.log('check-spreadsheetml: all assertions passed');
