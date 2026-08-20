// Confirm the loader's NULL Amounts are genuine CSV blanks, not failed conversions.
// Usage: node scripts/check-amount.mjs <csv> [columnName=Amount]
import fs from 'node:fs';
import { parse } from 'csv-parse/sync';

const file = process.argv[2];
const colName = (process.argv[3] || 'Amount').toLowerCase();
const grid = parse(fs.readFileSync(file, 'utf8'), { bom: true, skip_empty_lines: true, relax_column_count: true });
const header = grid[0];
const idx = header.findIndex((h) => String(h).trim().toLowerCase() === colName);
console.log(`column "${header[idx]}" at index ${idx}`);

let blank = 0, ok = 0, bad = 0;
const badSamples = [];
for (let i = 1; i < grid.length; i++) {
  const v = String(grid[i][idx] ?? '').trim();
  if (v === '') { blank++; continue; }
  const cleaned = v.replace(/[$,\s]/g, '');               // same chars the SQL strips
  if (cleaned !== '' && !Number.isNaN(Number(cleaned))) ok++;
  else { bad++; if (badSamples.length < 10) badSamples.push(v); }
}
console.log({ total: grid.length - 1, blank, convertible: ok, NOT_convertible: bad });
if (badSamples.length) console.log('examples that would become NULL:', badSamples);
else console.log('=> every non-blank value is convertible; the SQL NULLs are all genuine blanks.');
