import assert from 'node:assert';
import fs from 'node:fs';
import { parse } from 'csv-parse/sync';
import { findHeaderIdx } from '../src/sql/loader';

const opts = { bom: true, skip_empty_lines: true, relax_column_count: true } as const;

const plain = parse('A,B\n1,2\n', opts) as string[][];
assert.strictEqual(findHeaderIdx(plain), 0, 'plain CSV: header stays at row 0');

assert.strictEqual(findHeaderIdx([]), 0, 'empty grid: 0');
assert.strictEqual(findHeaderIdx([['only one cell']]), 0, 'all single-cell: falls back to 0');

const sample = process.argv[2];
if (sample) {
  const grid = parse(fs.readFileSync(sample, 'utf8'), opts) as string[][];
  const idx = findHeaderIdx(grid);
  const header = grid[idx].map((h) => h.trim());
  assert.ok(header.includes('Account') && header.includes('InternalID'), `expected report header, got: ${header.join('|')}`);
  console.log(`ok: header found at parsed row ${idx}: ${header.join(', ')} (${grid.length - idx - 1} data rows)`);
}
console.log('check-header-detect: all assertions passed');
