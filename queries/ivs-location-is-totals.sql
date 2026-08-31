-- Location Income / COGS / GP for the same accounts as report 754
-- (Income Statement by Location, cr=754). Includes 502900.
-- Load into dbo.IVSLocationISTotals and compare to SUM(month_*) on the
-- margin tables (jobs/SOs + No Project). Change the period literal to roll.

SELECT
  loc.name AS location_name,
  ap.periodname AS period_name,
  SUM(
    CASE
      WHEN a.accttype IN ('Income', 'OthIncome') OR a.acctnumber LIKE '4%'
        THEN NVL(tal.credit, 0) - NVL(tal.debit, 0)
      ELSE 0
    END
  ) AS income,
  SUM(
    CASE
      WHEN a.accttype = 'COGS' OR a.acctnumber LIKE '5%'
        THEN NVL(tal.debit, 0) - NVL(tal.credit, 0)
      ELSE 0
    END
  ) AS cogs,
  SUM(
    CASE
      WHEN a.accttype IN ('Income', 'OthIncome') OR a.acctnumber LIKE '4%'
        THEN NVL(tal.credit, 0) - NVL(tal.debit, 0)
      ELSE 0
    END
  )
  - SUM(
    CASE
      WHEN a.accttype = 'COGS' OR a.acctnumber LIKE '5%'
        THEN NVL(tal.debit, 0) - NVL(tal.credit, 0)
      ELSE 0
    END
  ) AS gross_profit,
  SUM(
    CASE
      WHEN a.acctnumber = '502900'
        THEN NVL(tal.debit, 0) - NVL(tal.credit, 0)
      ELSE 0
    END
  ) AS wip_labor_absorption_502900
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
LEFT JOIN location loc
  ON loc.id = NVL(tl.location, t.location)
WHERE t.posting = 'T'
  AND ap.isquarter = 'F'
  AND ap.isyear = 'F'
  AND ap.periodname = 'Aug 2026'
  AND (
    a.accttype IN ('Income', 'OthIncome', 'COGS')
    OR a.acctnumber LIKE '4%'
    OR a.acctnumber LIKE '5%'
  )
GROUP BY loc.name, ap.periodname
ORDER BY loc.name
