-- Monthly project margins (change periodname for another month).
-- Same 15 report fields as all-time, plus period_name and gp_pct.
-- Who: posted 4-series or 5-series (not 502900, not ItemRcpt) in that period.
-- Dollars: that period only. cost = COGS if COGS > 0.01, else GRNI.
-- GP$ = revenue - cost. GP% = GP$ / revenue, else 0.
-- closed_date = MAX System Notes PROJECT-Closed (search 5815).
SELECT
  x.period_name,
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
  x.cogs,
  x.grni,
  x.cost,
  x.revenue,
  x.revenue - x.cost AS margin,
  CASE
    WHEN x.revenue = 0 THEN 0
    ELSE (x.revenue - x.cost) / x.revenue
  END AS gp_pct
FROM (
  SELECT
    ap.periodname AS period_name,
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
      WHEN a.acctnumber LIKE '5%' AND a.acctnumber <> '502900' AND t.type <> 'ItemRcpt' THEN tal.amount
      ELSE 0
    END), 0) AS cogs,
    NVL(SUM(CASE WHEN a.acctnumber = '239000' THEN tal.amount ELSE 0 END), 0) AS grni,
    CASE
      WHEN NVL(SUM(CASE
        WHEN a.acctnumber LIKE '5%' AND a.acctnumber <> '502900' AND t.type <> 'ItemRcpt' THEN tal.amount
        ELSE 0
      END), 0) > 0.01
      THEN NVL(SUM(CASE
        WHEN a.acctnumber LIKE '5%' AND a.acctnumber <> '502900' AND t.type <> 'ItemRcpt' THEN tal.amount
        ELSE 0
      END), 0)
      ELSE NVL(SUM(CASE WHEN a.acctnumber = '239000' THEN tal.amount ELSE 0 END), 0)
    END AS cost,
    -NVL(SUM(CASE WHEN a.acctnumber LIKE '4%' THEN tal.amount ELSE 0 END), 0) AS revenue
  FROM transaction t
  INNER JOIN accountingperiod ap ON ap.id = t.postingperiod
  INNER JOIN transactionline tl ON tl.transaction = t.id
  INNER JOIN job j ON j.id = tl.entity
  INNER JOIN transactionaccountingline tal
    ON tal.transaction = t.id
   AND tal.transactionline = tl.id
   AND tal.posting = 'T'
  INNER JOIN account a ON a.id = tal.account
  LEFT JOIN customer cust ON cust.id = j.customer
  LEFT JOIN employee e ON e.id = cust.salesrep
  WHERE ap.periodname = 'Aug 2026'
    AND (
      a.acctnumber LIKE '4%'
      OR (a.acctnumber LIKE '5%' AND a.acctnumber <> '502900' AND t.type <> 'ItemRcpt')
      OR a.acctnumber = '239000'
    )
  GROUP BY
    ap.periodname,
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
  HAVING
    SUM(CASE WHEN a.acctnumber LIKE '4%' THEN tal.amount ELSE 0 END) <> 0
    OR SUM(CASE
      WHEN a.acctnumber LIKE '5%' AND a.acctnumber <> '502900' AND t.type <> 'ItemRcpt' THEN tal.amount
      ELSE 0
    END) <> 0
) x
LEFT JOIN (
  SELECT sn.recordid, MAX(sn.date) AS closed_date
  FROM systemnote sn
  WHERE sn.recordtypeid = -9
    AND sn.field = 'CUSTJOB.KENTITYSTATUS'
    AND sn.newvalue = 'PROJECT-Closed'
  GROUP BY sn.recordid
) cls ON cls.recordid = x.id
ORDER BY x.project_number
