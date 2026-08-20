// One-off: verify type-aware load of dbo.TransactionAccountingLine converted correctly.
import { getPool, closePool } from '../src/sql/connection';

const pool = await getPool();
const q = async (label: string, sql: string) => {
  const r = await pool.request().query(sql);
  console.log(`\n== ${label} ==`);
  console.table(r.recordset);
};

await q('Row count', `SELECT COUNT(*) AS rows FROM dbo.TransactionAccountingLine`);

await q(
  'Amount (DECIMAL) — nulls vs converted, and totals',
  `SELECT COUNT(*) AS total, COUNT(Amount) AS amount_not_null,
          SUM(CASE WHEN Amount IS NULL THEN 1 ELSE 0 END) AS amount_null,
          CAST(MIN(Amount) AS DECIMAL(18,2)) AS min_amt,
          CAST(MAX(Amount) AS DECIMAL(18,2)) AS max_amt,
          CAST(SUM(Amount) AS DECIMAL(18,2)) AS sum_amt
   FROM dbo.TransactionAccountingLine`,
);

await q(
  'Posting (BIT) distribution',
  `SELECT Posting, COUNT(*) AS n FROM dbo.TransactionAccountingLine GROUP BY Posting`,
);

await q(
  'Date / LastModifiedDate ranges',
  `SELECT MIN([Date]) AS min_date, MAX([Date]) AS max_date,
          MIN(LastModifiedDate) AS min_lmd, MAX(LastModifiedDate) AS max_lmd
   FROM dbo.TransactionAccountingLine`,
);

await q(
  'Sample rows (incl. a negative + a thousands-comma amount if present)',
  `SELECT TOP 8 Unique_Key, Type, Posting, [Date], Amount, AmountDebit, AmountCredit, ExchangeRate
   FROM dbo.TransactionAccountingLine
   ORDER BY ABS(Amount) DESC`,
);

await closePool();
