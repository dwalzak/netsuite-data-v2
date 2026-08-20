// Quick row count for a table. Usage: npx tsx scripts/count.ts [dbo.transactions]
import { getPool, closePool } from '../src/sql/connection';

const table = process.argv[2] || 'dbo.transactions';
const pool = await getPool();
const r = await pool.request().query(`SELECT COUNT(*) AS n FROM ${table}`);
console.log(`${table}: ${r.recordset[0].n} rows`);
await closePool();
