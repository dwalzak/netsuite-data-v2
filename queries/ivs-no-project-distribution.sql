-- IVS Monthly Margins — No Project row for Distribution / Reconditioned.
--
-- Same rule as the shop query: location is set, no job and no sales order.
-- 502900 is included if it ever posts here (it is $0 on the Aug 2026 IS).
-- All-time columns stay blank. Change ap.periodname when you roll the month.

WITH gl AS (
  SELECT
    loc.name AS location_name,
    ap.periodname AS period_name,
    CASE
      WHEN a.accttype IN ('Income', 'OthIncome') OR a.acctnumber LIKE '4%'
        THEN NVL(tal.credit, 0) - NVL(tal.debit, 0)
      ELSE 0
    END AS revenue_amt,
    CASE
      WHEN a.accttype = 'COGS' OR a.acctnumber LIKE '5%'
        THEN NVL(tal.debit, 0) - NVL(tal.credit, 0)
      ELSE 0
    END AS cost_amt
  FROM transaction t
  INNER JOIN transactionaccountingline tal
    ON tal.transaction = t.id
   AND tal.posting = 'T'
  INNER JOIN transactionline tl
    ON tl.transaction = tal.transaction
   AND tl.id = tal.transactionline
  INNER JOIN account a
    ON a.id = tal.account
  INNER JOIN accountingperiod ap
    ON ap.id = t.postingperiod
  INNER JOIN location loc
    ON loc.id = NVL(tl.location, t.location)
  LEFT JOIN job
    ON job.id = tl.entity
  LEFT JOIN transaction so_created
    ON so_created.id = tl.createdfrom
   AND so_created.type = 'SalesOrd'
  LEFT JOIN transaction so_from_tran
    ON so_from_tran.id = t.createdfrom
   AND so_from_tran.type = 'SalesOrd'
  WHERE t.posting = 'T'
    AND ap.isquarter = 'F'
    AND ap.isyear = 'F'
    AND ap.periodname = 'Aug 2026'
    AND loc.name IN (
      '60 - Distribution',
      '70 - Reconditioned'
    )
    AND job.id IS NULL
    AND t.type != 'SalesOrd'
    AND so_created.id IS NULL
    AND so_from_tran.id IS NULL
    AND (
      a.accttype IN ('Income', 'OthIncome', 'COGS')
      OR a.acctnumber LIKE '4%'
      OR a.acctnumber LIKE '5%'
    )
)
SELECT
  CASE location_name
    WHEN '60 - Distribution' THEN 'NP-60'
    WHEN '70 - Reconditioned' THEN 'NP-70'
  END AS id,
  'No Project' AS project_number,
  'No Project' AS project_name,
  '' AS so_number,
  location_name,
  period_name,
  SUM(revenue_amt) AS month_revenue,
  SUM(cost_amt) AS month_cost,
  SUM(revenue_amt) - SUM(cost_amt) AS month_margin,
  CASE
    WHEN SUM(revenue_amt) = 0 THEN 0
    ELSE (SUM(revenue_amt) - SUM(cost_amt)) / SUM(revenue_amt)
  END AS month_gp_pct,
  NULL AS revenue,
  NULL AS cost,
  NULL AS margin,
  NULL AS gp_pct,
  '' AS status,
  NULL AS closed_date,
  '' AS customer_name,
  '' AS salesrep
FROM gl
GROUP BY location_name, period_name
