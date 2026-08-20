// Quick uniqueness analysis of a downloaded CSV.
// Usage: node scripts/analyze-csv.mjs "<path-to-csv>" [keyColumnIndex=0]
import fs from 'node:fs';
import crypto from 'node:crypto';
import { parse } from 'csv-parse';

const file = process.argv[2];
const keyCol = Number(process.argv[3] ?? 0);

const parser = fs.createReadStream(file).pipe(
  parse({ bom: true, relax_column_count: true, skip_empty_lines: true }),
);

let header = null;
let total = 0;
let blankKeys = 0;
const keys = new Set();
const rows = new Set();

for await (const rec of parser) {
  if (!header) {
    header = rec;
    continue;
  }
  total++;
  const k = (rec[keyCol] ?? '').trim();
  if (k === '') blankKeys++;
  keys.add(k);
  rows.add(crypto.createHash('md5').update(rec.join('')).digest('hex'));
}

console.log('columns         :', header.length);
console.log('key column      :', JSON.stringify(header[keyCol]));
console.log('all columns     :', header.join(' | '));
console.log('total data rows :', total);
console.log('distinct keys   :', keys.size, '   (key duplicates:', total - keys.size + ')');
console.log('blank keys      :', blankKeys);
console.log('distinct rows   :', rows.size, '   (fully-identical row dupes:', total - rows.size + ')');
