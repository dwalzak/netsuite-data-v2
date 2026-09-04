SELECT
  CASE loc.name
    WHEN '60 - Distribution' THEN -60
    WHEN '70 - Reconditioned' THEN -70
  END AS id,
  'No Project' AS project_number,
  'No Project' AS project_name,
  NULL AS so_number,
  loc.name AS location_name,
  NULL AS status,
  NULL AS customer,
  NULL AS customer_entity,
  NULL AS customer_name,
  NULL AS salesrep_id,
  NULL AS salesrep,
  NULL AS job_writer,
  NULL AS closed_date,
  '{{period}}' AS period_name,
  NVL(np.month_cogs, 0) AS month_cogs,
  NVL(np.month_grni, 0) AS month_grni,
  NVL(np.month_cogs, 0) AS month_cost,
  NVL(np.month_cost_product, 0) AS month_cost_product,
  NVL(np.month_cost_labor, 0) AS month_cost_labor,
  NVL(np.month_cost_other, 0) AS month_cost_other,
  NVL(np.month_revenue, 0) AS month_revenue,
  NVL(np.month_revenue, 0) - NVL(np.month_cogs, 0) AS month_margin,
  NULL AS month_gp_pct,
  NVL(np.month_cogs, 0) AS cogs,
  NVL(np.month_grni, 0) AS grni,
  NVL(np.month_cogs, 0) AS cost,
  NVL(np.month_cost_product, 0) AS cost_product,
  NVL(np.month_cost_labor, 0) AS cost_labor,
  NVL(np.month_cost_other, 0) AS cost_other,
  NVL(np.month_revenue, 0) AS revenue,
  NVL(np.month_revenue, 0) - NVL(np.month_cogs, 0) AS margin,
  NULL AS gp_pct,
  NULL AS split,
  NULL AS job_project_number
FROM location loc
LEFT JOIN (
  SELECT
    loc2.name AS location_name,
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
  INNER JOIN location loc2 ON loc2.id = tl.location
  WHERE ap.periodname = '{{period}}'
    AND (loc2.name = '60 - Distribution' OR loc2.name = '70 - Reconditioned')
    AND NOT EXISTS (
      SELECT 1
      FROM NextTransactionLineLink lnk
      INNER JOIN transaction s ON s.id = lnk.previousdoc AND s.type = 'SalesOrd'
      WHERE lnk.nextdoc = t.id
    )
    AND (
      a.acctnumber LIKE '4%'
      OR a.acctnumber LIKE '5%'
      OR a.acctnumber = '239000'
    )
  GROUP BY loc2.name
) np ON np.location_name = loc.name
WHERE loc.name IN (
  '60 - Distribution',
  '70 - Reconditioned'
)
