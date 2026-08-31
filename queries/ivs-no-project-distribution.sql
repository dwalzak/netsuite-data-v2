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
  NULL AS closed_date,
  '{{period}}' AS period_name,
  NVL(np.month_cogs, 0) AS month_cogs,
  NVL(np.month_grni, 0) AS month_grni,
  CASE WHEN ABS(NVL(np.month_cogs, 0)) > 0.01 THEN np.month_cogs ELSE NVL(np.month_grni, 0) END AS month_cost,
  NVL(np.month_revenue, 0) AS month_revenue,
  NVL(np.month_revenue, 0) - CASE WHEN ABS(NVL(np.month_cogs, 0)) > 0.01 THEN np.month_cogs ELSE NVL(np.month_grni, 0) END AS month_margin,
  CASE
    WHEN NVL(np.month_revenue, 0) = 0 THEN 0
    ELSE (NVL(np.month_revenue, 0) - CASE WHEN ABS(NVL(np.month_cogs, 0)) > 0.01 THEN np.month_cogs ELSE NVL(np.month_grni, 0) END) / np.month_revenue
  END AS month_gp_pct,
  NULL AS cogs,
  NULL AS grni,
  NULL AS cost,
  NULL AS revenue,
  NULL AS margin,
  NULL AS gp_pct
FROM location loc
LEFT JOIN (
  SELECT
    loc2.name AS location_name,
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
  INNER JOIN location loc2 ON loc2.id = tl.location
  LEFT JOIN (
    SELECT lnk.nextdoc AS doc_id, MIN(s.id) AS so_id
    FROM NextTransactionLineLink lnk
    INNER JOIN transaction s ON s.id = lnk.previousdoc AND s.type = 'SalesOrd'
    GROUP BY lnk.nextdoc
  ) m ON m.doc_id = t.id
  WHERE ap.periodname = '{{period}}'
    AND (loc2.name = '60 - Distribution' OR loc2.name = '70 - Reconditioned')
    AND t.type <> 'ItemRcpt'
    AND m.so_id IS NULL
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
