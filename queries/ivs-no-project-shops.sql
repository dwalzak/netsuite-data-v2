-- IVS Monthly Margins — No Project row for shop locations (10 / 20 / 50).
--
-- Ties Monthly Margins to Income Statement by Location (NetSuite report 754).
-- Job rows stay on "IVS - Project Margins". This query is the leftover month
-- activity at each shop that has a location but no job — including 502900
-- WIP Labor Absorption. All-time columns stay blank.
--
-- Change ap.periodname when you roll the month.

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
  WHERE t.posting = 'T'
    AND ap.isquarter = 'F'
    AND ap.isyear = 'F'
    AND ap.periodname = 'Aug 2026'
    AND loc.name IN (
      '10 - Bastrop Service',
      '20 - Cleveland Service',
      '50 - Mobile Service'
    )
    AND job.id IS NULL
    AND (
      a.accttype IN ('Income', 'OthIncome', 'COGS')
      OR a.acctnumber LIKE '4%'
      OR a.acctnumber LIKE '5%'
    )
)
SELECT
  CASE location_name
    WHEN '10 - Bastrop Service' THEN 'NP-10'
    WHEN '20 - Cleveland Service' THEN 'NP-20'
    WHEN '50 - Mobile Service' THEN 'NP-50'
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
