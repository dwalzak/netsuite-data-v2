// Check how many of the given Unique_Keys exist in the table.
// Usage: npx tsx scripts/check-keys.ts <comma,separated,keys>
import { getPool, closePool } from '../src/sql/connection';

const keys = (process.argv[2] || '').split(',').map((k) => k.trim()).filter((k) => /^\d+$/.test(k));
const pool = await getPool();
const r = await pool
  .request()
  .query(`SELECT COUNT(*) AS found FROM dbo.TransactionAccountingLine WHERE Unique_Key IN (${keys.join(',')})`);
console.log(`checked ${keys.length} formerly-missing keys -> found ${r.recordset[0].found} in dbo.TransactionAccountingLine`);
await closePool();
