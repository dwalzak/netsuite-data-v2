// List a table's columns and types, flagging non-text (conversion-prone) ones.
// Usage: npx tsx scripts/columns.ts [transactions]
import { getPool, closePool } from '../src/sql/connection';

const table = process.argv[2] || 'transactions';
const pool = await getPool();
const r = await pool
  .request()
  .input('t', table)
  .query(
    `SELECT COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA='dbo' AND TABLE_NAME=@t ORDER BY ORDINAL_POSITION`,
  );

const isText = (t: string) => /char|text/i.test(t);
const typed = r.recordset.filter((c: { DATA_TYPE: string }) => !isText(c.DATA_TYPE));

console.log(`dbo.${table}: ${r.recordset.length} columns`);
console.log('\nNON-TEXT columns (text -> type conversion happens here — the error is on one of these):');
if (typed.length === 0) console.log('  (none — every column is text/nvarchar)');
for (const c of typed) console.log(`  ${c.COLUMN_NAME}  ->  ${c.DATA_TYPE}`);
await closePool();
