SELECT
  x.id,
  x.project_number,
  x.project_name,
  so.so_number,
  x.location_name,
  x.status,
  x.customer,
  x.customer_entity,
  x.customer_name,
  x.salesrep_id,
  x.salesrep,
  x.job_writer,
  CASE WHEN x.status = 'Closed' THEN cls.closed_date ELSE NULL END AS closed_date,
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
  CASE WHEN x.outside_lines = 0 THEN x.month_cogs ELSE x.cogs END AS cogs,
  CASE WHEN x.outside_lines = 0 THEN x.month_grni ELSE x.grni END AS grni,
  CASE WHEN x.outside_lines = 0 THEN x.month_cogs ELSE x.cogs END AS cost,
  CASE WHEN x.outside_lines = 0 THEN x.month_cost_product ELSE x.cost_product END AS cost_product,
  CASE WHEN x.outside_lines = 0 THEN x.month_cost_labor ELSE x.cost_labor END AS cost_labor,
  CASE WHEN x.outside_lines = 0 THEN x.month_cost_other ELSE x.cost_other END AS cost_other,
  CASE WHEN x.outside_lines = 0 THEN x.month_revenue ELSE x.revenue END AS revenue,
  CASE WHEN x.outside_lines = 0 THEN x.month_revenue - x.month_cogs ELSE x.revenue - x.cogs END AS margin,
  CASE
    WHEN CASE WHEN x.outside_lines = 0 THEN x.month_revenue ELSE x.revenue END = 0 THEN 0
    ELSE (CASE WHEN x.outside_lines = 0 THEN x.month_revenue - x.month_cogs ELSE x.revenue - x.cogs END)
       / CASE WHEN x.outside_lines = 0 THEN x.month_revenue ELSE x.revenue END
  END AS gp_pct,
  CASE WHEN sp.min_loc <> sp.max_loc THEN 'Yes' ELSE '' END AS split
FROM (
  SELECT
    j.id,
    j.entityid AS project_number,
    j.companyname AS project_name,
    loc.name AS location_name,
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
    (ew.firstname || ' ') || ew.lastname AS job_writer,
    NVL(SUM(CASE
      WHEN ap.periodname = '{{period}}'
       AND a.acctnumber LIKE '5%' AND a.acctnumber <> '502900'
      THEN tal.amount ELSE 0
    END), 0) AS month_cogs,
    NVL(SUM(CASE
      WHEN ap.periodname = '{{period}}'
       AND a.acctnumber LIKE '501%' AND a.acctnumber <> '501200'
      THEN tal.amount ELSE 0
    END), 0) AS month_cost_product,
    NVL(SUM(CASE
      WHEN ap.periodname = '{{period}}'
       AND a.acctnumber IN ('501200','502100','502200','502300','502400','502800','502810','502999')
      THEN tal.amount ELSE 0
    END), 0) AS month_cost_labor,
    NVL(SUM(CASE
      WHEN ap.periodname = '{{period}}'
       AND a.acctnumber LIKE '5%'
       AND a.acctnumber NOT LIKE '501%'
       AND a.acctnumber NOT LIKE '502%'
      THEN tal.amount ELSE 0
    END), 0) AS month_cost_other,
    NVL(SUM(CASE
      WHEN ap.periodname = '{{period}}' AND a.acctnumber = '239000'
      THEN tal.amount ELSE 0
    END), 0) AS month_grni,
    -NVL(SUM(CASE
      WHEN ap.periodname = '{{period}}' AND a.acctnumber LIKE '4%'
      THEN tal.amount ELSE 0
    END), 0) AS month_revenue,
    NVL(SUM(CASE
      WHEN a.acctnumber LIKE '5%' AND a.acctnumber <> '502900'
      THEN tal.amount ELSE 0
    END), 0) AS cogs,
    NVL(SUM(CASE
      WHEN a.acctnumber LIKE '501%' AND a.acctnumber <> '501200'
      THEN tal.amount ELSE 0
    END), 0) AS cost_product,
    NVL(SUM(CASE
      WHEN a.acctnumber IN ('501200','502100','502200','502300','502400','502800','502810','502999')
      THEN tal.amount ELSE 0
    END), 0) AS cost_labor,
    NVL(SUM(CASE
      WHEN a.acctnumber LIKE '5%'
       AND a.acctnumber NOT LIKE '501%'
       AND a.acctnumber NOT LIKE '502%'
      THEN tal.amount ELSE 0
    END), 0) AS cost_other,
    NVL(SUM(CASE WHEN a.acctnumber = '239000' THEN tal.amount ELSE 0 END), 0) AS grni,
    -NVL(SUM(CASE WHEN a.acctnumber LIKE '4%' THEN tal.amount ELSE 0 END), 0) AS revenue,
    NVL(SUM(CASE
      WHEN ap.periodname <> '{{period}}'
       AND (a.acctnumber LIKE '4%' OR a.acctnumber LIKE '5%')
      THEN 1 ELSE 0
    END), 0) AS outside_lines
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
  INNER JOIN location loc ON loc.id = tl.location
  LEFT JOIN customer cust ON cust.id = j.customer
  LEFT JOIN employee e ON e.id = cust.salesrep
  LEFT JOIN employee ew ON ew.id = j.custentity_rx_jobwriterproject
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
    e.lastname,
    j.custentity_rx_jobwriterproject,
    ew.firstname,
    ew.lastname,
    loc.name
) x
LEFT JOIN (
  SELECT sn.recordid, MAX(sn.date) AS closed_date
  FROM systemnote sn
  WHERE sn.recordtypeid = -9
    AND sn.field = 'CUSTJOB.KENTITYSTATUS'
    AND sn.newvalue = 'PROJECT-Closed'
  GROUP BY sn.recordid
) cls ON cls.recordid = x.id
LEFT JOIN (
  SELECT
    tl.entity AS job_id,
    MIN(loc.name) AS min_loc,
    MAX(loc.name) AS max_loc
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
    AND (a.acctnumber LIKE '4%' OR a.acctnumber LIKE '5%')
    AND loc.name IS NOT NULL
  GROUP BY tl.entity
) sp ON sp.job_id = x.id
LEFT JOIN (
  SELECT
    tl.entity AS job_id,
    MIN(t.tranid) AS so_number
  FROM transaction t
  INNER JOIN transactionline tl ON tl.transaction = t.id
  WHERE t.type = 'SalesOrd'
  GROUP BY tl.entity
) so ON so.job_id = x.id
ORDER BY x.project_number, x.location_name
