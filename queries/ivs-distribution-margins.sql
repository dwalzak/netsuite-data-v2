SELECT
  so.id,
  so.tranid AS project_number,
  cust.companyname AS project_name,
  so.tranid AS so_number,
  x.location_name,
  CASE
    WHEN so.status = 'A' THEN 'Pending Approval'
    WHEN so.status = 'B' THEN 'Pending Fulfillment'
    WHEN so.status = 'C' THEN 'Cancelled'
    WHEN so.status = 'D' THEN 'Partially Fulfilled'
    WHEN so.status = 'E' THEN 'Pending Billing/Partially Fulfilled'
    WHEN so.status = 'F' THEN 'Pending Billing'
    WHEN so.status = 'G' THEN 'Billed'
    WHEN so.status = 'H' THEN 'Closed'
    ELSE so.status
  END AS status,
  so.entity AS customer,
  cust.entityid AS customer_entity,
  cust.companyname AS customer_name,
  cust.salesrep AS salesrep_id,
  (e.firstname || ' ') || e.lastname AS salesrep,
  NULL AS closed_date,
  '{{period}}' AS period_name,
  x.month_cogs,
  x.month_grni,
  CASE WHEN ABS(x.month_cogs) > 0.01 THEN x.month_cogs ELSE x.month_grni END AS month_cost,
  x.month_revenue,
  x.month_revenue - CASE WHEN ABS(x.month_cogs) > 0.01 THEN x.month_cogs ELSE x.month_grni END AS month_margin,
  CASE
    WHEN x.month_revenue = 0 THEN 0
    ELSE (x.month_revenue - CASE WHEN ABS(x.month_cogs) > 0.01 THEN x.month_cogs ELSE x.month_grni END) / x.month_revenue
  END AS month_gp_pct,
  x.month_cogs AS cogs,
  x.month_grni AS grni,
  CASE WHEN ABS(x.month_cogs) > 0.01 THEN x.month_cogs ELSE x.month_grni END AS cost,
  x.month_revenue AS revenue,
  x.month_revenue - CASE WHEN ABS(x.month_cogs) > 0.01 THEN x.month_cogs ELSE x.month_grni END AS margin,
  CASE
    WHEN x.month_revenue = 0 THEN 0
    ELSE (x.month_revenue - CASE WHEN ABS(x.month_cogs) > 0.01 THEN x.month_cogs ELSE x.month_grni END) / x.month_revenue
  END AS gp_pct,
  NULL AS split
FROM (
  SELECT
    m.so_id,
    loc.name AS location_name,
    NVL(SUM(CASE
      WHEN a.acctnumber LIKE '5%' AND t.type <> 'ItemRcpt'
      THEN tal.amount ELSE 0
    END), 0) AS month_cogs,
    NVL(SUM(CASE WHEN a.acctnumber = '239000' THEN tal.amount ELSE 0 END), 0) AS month_grni,
    -NVL(SUM(CASE WHEN a.acctnumber LIKE '4%' THEN tal.amount ELSE 0 END), 0) AS month_revenue
  FROM transaction t
  INNER JOIN accountingperiod ap ON ap.id = t.postingperiod
  INNER JOIN transactionline tl ON tl.transaction = t.id
  INNER JOIN transactionaccountingline tal
    ON tal.transaction = t.id
   AND tal.transactionline = tl.id
   AND tal.posting = 'T'
  INNER JOIN account a ON a.id = tal.account
  INNER JOIN location loc ON loc.id = tl.location
  INNER JOIN (
    SELECT lnk.nextdoc AS doc_id, MIN(s.id) AS so_id
    FROM NextTransactionLineLink lnk
    INNER JOIN transaction s ON s.id = lnk.previousdoc AND s.type = 'SalesOrd'
    GROUP BY lnk.nextdoc
  ) m ON m.doc_id = t.id
  WHERE ap.periodname = '{{period}}'
    AND (loc.name = '60 - Distribution' OR loc.name = '70 - Reconditioned')
    AND t.type <> 'ItemRcpt'
    AND (
      a.acctnumber LIKE '4%'
      OR a.acctnumber LIKE '5%'
      OR a.acctnumber = '239000'
    )
  GROUP BY m.so_id, loc.name
  HAVING
    SUM(CASE WHEN a.acctnumber LIKE '4%' THEN tal.amount ELSE 0 END) <> 0
    OR SUM(CASE WHEN a.acctnumber LIKE '5%' THEN tal.amount ELSE 0 END) <> 0
) x
INNER JOIN transaction so ON so.id = x.so_id
LEFT JOIN customer cust ON cust.id = so.entity
LEFT JOIN employee e ON e.id = cust.salesrep
ORDER BY so.tranid
