SELECT
  CASE loc.name
    WHEN '10 - Bastrop Service' THEN -11
    WHEN '20 - Cleveland Service' THEN -21
    WHEN '50 - Mobile Service' THEN -51
  END AS id,
  'WIP Absorption' AS project_number,
  'WIP Absorption' AS project_name,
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
  NVL(w.month_cogs, 0) AS month_cogs,
  0 AS month_grni,
  NVL(w.month_cogs, 0) AS month_cost,
  0 AS month_cost_product,
  NVL(w.month_cogs, 0) AS month_cost_labor,
  0 AS month_cost_other,
  0 AS month_revenue,
  0 - NVL(w.month_cogs, 0) AS month_margin,
  NULL AS month_gp_pct,
  NVL(w.month_cogs, 0) AS cogs,
  0 AS grni,
  NVL(w.month_cogs, 0) AS cost,
  0 AS cost_product,
  NVL(w.month_cogs, 0) AS cost_labor,
  0 AS cost_other,
  0 AS revenue,
  0 - NVL(w.month_cogs, 0) AS margin,
  NULL AS gp_pct,
  NULL AS split
FROM location loc
LEFT JOIN (
  SELECT
    loc2.name AS location_name,
    NVL(SUM(tal.amount), 0) AS month_cogs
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
    AND a.acctnumber = '502900'
    AND loc2.name IN (
      '10 - Bastrop Service',
      '20 - Cleveland Service',
      '50 - Mobile Service'
    )
  GROUP BY loc2.name
) w ON w.location_name = loc.name
WHERE loc.name IN (
  '10 - Bastrop Service',
  '20 - Cleveland Service',
  '50 - Mobile Service'
)
