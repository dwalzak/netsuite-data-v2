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
  NVL((ew.firstname || ' ') || ew.lastname, (jw.firstname || ' ') || jw.lastname) AS job_writer,
  NULL AS closed_date,
  '{{period}}' AS period_name,
  x.month_cogs,
  x.month_grni,
  x.month_cogs AS month_cost,
  x.month_cost_product,
  x.month_cost_labor,
  x.month_cost_other,
  x.month_revenue,
  x.month_revenue - x.month_cogs AS month_margin,
  CASE
    WHEN x.month_revenue = 0 THEN 0
    ELSE (x.month_revenue - x.month_cogs) / x.month_revenue
  END AS month_gp_pct,
  x.month_cogs AS cogs,
  x.month_grni AS grni,
  x.month_cogs AS cost,
  x.month_cost_product AS cost_product,
  x.month_cost_labor AS cost_labor,
  x.month_cost_other AS cost_other,
  x.month_revenue AS revenue,
  x.month_revenue - x.month_cogs AS margin,
  CASE
    WHEN x.month_revenue = 0 THEN 0
    ELSE (x.month_revenue - x.month_cogs) / x.month_revenue
  END AS gp_pct,
  NULL AS split,
  jproj.entityid AS job_project_number
FROM (
  SELECT
    m.so_id,
    loc.name AS location_name,
    NVL(SUM(CASE
      WHEN a.acctnumber LIKE '5%' AND a.acctnumber <> '502900'
      THEN tal.amount ELSE 0
    END), 0) AS month_cogs,
    NVL(SUM(CASE
      WHEN a.acctnumber LIKE '501%' AND a.acctnumber <> '501200'
      THEN tal.amount ELSE 0
    END), 0) AS month_cost_product,
    NVL(SUM(CASE
      WHEN a.acctnumber IN ('501200','502100','502200','502300','502400','502800','502810','502999')
      THEN tal.amount ELSE 0
    END), 0) AS month_cost_labor,
    NVL(SUM(CASE
      WHEN a.acctnumber LIKE '5%'
       AND a.acctnumber NOT LIKE '501%'
       AND a.acctnumber NOT LIKE '502%'
      THEN tal.amount ELSE 0
    END), 0) AS month_cost_other,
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
LEFT JOIN job jproj ON jproj.id = so.job
LEFT JOIN employee ew ON ew.id = so.custbody_rx_jobwriter
LEFT JOIN employee jw ON jw.id = jproj.custentity_rx_jobwriterproject
ORDER BY so.tranid
