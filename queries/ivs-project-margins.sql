-- IVS Project Margins (jobs → dbo.IVSProjectMargins).
-- Source Manager substitutes {{period}} (e.g. Aug 2026).
-- 502900 WIP Labor Absorption is in COGS (Income Statement by Location).
-- UNION ALL adds one No Project row per shop: month only, no all-time.

SELECT
  w.id,
  w.project_number,
  w.project_name,
  so.so_number,
  s.shop AS location_name,
  w.status,
  w.customer,
  w.customer_entity,
  w.customer_name,
  w.salesrep_id,
  w.salesrep,
  w.closed_date,
  w.period_name,
  w.month_cogs,
  w.month_grni,
  w.month_cost,
  w.month_revenue,
  w.month_margin,
  w.month_gp_pct,
  w.cogs,
  w.grni,
  w.cost,
  w.revenue,
  w.margin,
  w.gp_pct
FROM (
  SELECT
    x.id,
    x.project_number,
    x.project_name,
    x.status,
    x.customer,
    x.customer_entity,
    x.customer_name,
    x.salesrep_id,
    x.salesrep,
    CASE WHEN x.status = 'Closed' THEN cls.closed_date ELSE NULL END AS closed_date,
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
    x.cogs,
    x.grni,
    CASE WHEN ABS(x.cogs) > 0.01 THEN x.cogs ELSE x.grni END AS cost,
    x.revenue,
    x.revenue - CASE WHEN ABS(x.cogs) > 0.01 THEN x.cogs ELSE x.grni END AS margin,
    CASE
      WHEN x.revenue = 0 THEN 0
      ELSE (x.revenue - CASE WHEN ABS(x.cogs) > 0.01 THEN x.cogs ELSE x.grni END) / x.revenue
    END AS gp_pct
  FROM (
    SELECT
      j.id,
      j.entityid AS project_number,
      j.companyname AS project_name,
      CASE
        WHEN j.entitystatus = 1 THEN 'Closed'
        WHEN j.entitystatus = 2 THEN 'In Progress'
        ELSE 'Other'
      END AS status,
      j.customer,
      cust.entityid AS customer_entity,
      cust.companyname AS customer_name,
      cust.salesrep AS salesrep_id,
      (e.firstname || ' ') || e.lastname AS salesrep,
      NVL(SUM(CASE
        WHEN ap.periodname = '{{period}}'
         AND a.acctnumber LIKE '5%' AND t.type <> 'ItemRcpt'
        THEN tal.amount ELSE 0
      END), 0) AS month_cogs,
      NVL(SUM(CASE
        WHEN ap.periodname = '{{period}}' AND a.acctnumber = '239000'
        THEN tal.amount ELSE 0
      END), 0) AS month_grni,
      -NVL(SUM(CASE
        WHEN ap.periodname = '{{period}}' AND a.acctnumber LIKE '4%'
        THEN tal.amount ELSE 0
      END), 0) AS month_revenue,
      NVL(SUM(CASE
        WHEN a.acctnumber LIKE '5%' AND t.type <> 'ItemRcpt'
        THEN tal.amount ELSE 0
      END), 0) AS cogs,
      NVL(SUM(CASE WHEN a.acctnumber = '239000' THEN tal.amount ELSE 0 END), 0) AS grni,
      -NVL(SUM(CASE WHEN a.acctnumber LIKE '4%' THEN tal.amount ELSE 0 END), 0) AS revenue
    FROM (
      SELECT tl.entity AS job_id
      FROM transaction t
      INNER JOIN accountingperiod ap ON ap.id = t.postingperiod
      INNER JOIN transactionline tl ON tl.transaction = t.id
      INNER JOIN transactionaccountingline tal
        ON tal.transaction = t.id
       AND tal.transactionline = tl.id
       AND tal.posting = 'T'
      INNER JOIN account a ON a.id = tal.account
      WHERE ap.periodname = '{{period}}'
        AND t.type <> 'ItemRcpt'
        AND (a.acctnumber LIKE '4%' OR a.acctnumber LIKE '5%')
      GROUP BY tl.entity
      HAVING
        SUM(CASE WHEN a.acctnumber LIKE '4%' THEN tal.amount ELSE 0 END) <> 0
        OR SUM(CASE WHEN a.acctnumber LIKE '5%' THEN tal.amount ELSE 0 END) <> 0
    ) p
    INNER JOIN job j ON j.id = p.job_id
    INNER JOIN transactionline tl ON tl.entity = j.id
    INNER JOIN transaction t ON t.id = tl.transaction
    INNER JOIN accountingperiod ap ON ap.id = t.postingperiod
    INNER JOIN transactionaccountingline tal
      ON tal.transaction = tl.transaction
     AND tal.transactionline = tl.id
     AND tal.posting = 'T'
    INNER JOIN account a ON a.id = tal.account
    LEFT JOIN customer cust ON cust.id = j.customer
    LEFT JOIN employee e ON e.id = cust.salesrep
    WHERE a.acctnumber LIKE '4%'
       OR a.acctnumber LIKE '5%'
       OR a.acctnumber = '239000'
    GROUP BY
      j.id,
      j.entityid,
      j.companyname,
      j.entitystatus,
      j.customer,
      cust.entityid,
      cust.companyname,
      cust.salesrep,
      e.firstname,
      e.lastname
  ) x
  LEFT JOIN (
    SELECT sn.recordid, MAX(sn.date) AS closed_date
    FROM systemnote sn
    WHERE sn.recordtypeid = -9
      AND sn.field = 'CUSTJOB.KENTITYSTATUS'
      AND sn.newvalue = 'PROJECT-Closed'
    GROUP BY sn.recordid
  ) cls ON cls.recordid = x.id
) w
LEFT JOIN (
  SELECT
    tl.entity AS job_id,
    MIN(loc.name) AS shop
  FROM transaction t
  INNER JOIN accountingperiod ap ON ap.id = t.postingperiod
  INNER JOIN transactionline tl ON tl.transaction = t.id
  INNER JOIN transactionaccountingline tal
    ON tal.transaction = t.id
   AND tal.transactionline = tl.id
   AND tal.posting = 'T'
  INNER JOIN account a ON a.id = tal.account
  LEFT JOIN location loc ON loc.id = tl.location
  WHERE ap.periodname = '{{period}}'
    AND t.type <> 'ItemRcpt'
    AND (a.acctnumber LIKE '4%' OR a.acctnumber LIKE '5%')
    AND loc.name IS NOT NULL
  GROUP BY tl.entity
) s ON s.job_id = w.id
LEFT JOIN (
  SELECT
    tl.entity AS job_id,
    MIN(t.tranid) AS so_number
  FROM transaction t
  INNER JOIN transactionline tl ON tl.transaction = t.id
  WHERE t.type = 'SalesOrd'
  GROUP BY tl.entity
) so ON so.job_id = w.id

UNION ALL

SELECT
  CASE loc.name
    WHEN '10 - Bastrop Service' THEN 'NP-10'
    WHEN '20 - Cleveland Service' THEN 'NP-20'
    WHEN '50 - Mobile Service' THEN 'NP-50'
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
  LEFT JOIN job j ON j.id = tl.entity
  WHERE ap.periodname = '{{period}}'
    AND t.type <> 'ItemRcpt'
    AND loc2.name IN (
      '10 - Bastrop Service',
      '20 - Cleveland Service',
      '50 - Mobile Service'
    )
    AND j.id IS NULL
    AND (
      a.acctnumber LIKE '4%'
      OR a.acctnumber LIKE '5%'
      OR a.acctnumber = '239000'
    )
  GROUP BY loc2.name
) np ON np.location_name = loc.name
WHERE loc.name IN (
  '10 - Bastrop Service',
  '20 - Cleveland Service',
  '50 - Mobile Service'
)

ORDER BY project_number
