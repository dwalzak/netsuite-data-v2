-- August activity list, all-time dollars.
-- Do not drop columns. This is the report: 15 fields, always.
-- Who: posted 4-series or 5-series (not 502900, not ItemRcpt) in period 'Aug 2026'.
-- Dollars: lifetime 4%, 5% except 502900, and 239000 GRNI.
-- COGS ignores ItemRcpt (receipt reversals on 501100 are not job P&L cost).
--   ponytail: ceiling = drops any ItemRcpt debit to 5-series too; add them back if GL COGS is the spec.
-- cost = COGS if COGS > 0.01, else GRNI.
-- closed_date = MAX System Notes PROJECT-Closed (search 5815). Blank if not Closed.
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
  x.cogs,
  x.grni,
  x.cost,
  x.revenue,
  x.revenue - x.cost AS margin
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
    WHERE ap.periodname = 'Aug 2026'
      AND t.type <> 'ItemRcpt'
      AND (
        a.acctnumber LIKE '4%'
        OR (a.acctnumber LIKE '5%' AND a.acctnumber <> '502900')
      )
    GROUP BY tl.entity
    HAVING
      SUM(CASE WHEN a.acctnumber LIKE '4%' THEN tal.amount ELSE 0 END) <> 0
      OR SUM(CASE
        WHEN a.acctnumber LIKE '5%' AND a.acctnumber <> '502900' THEN tal.amount
        ELSE 0
      END) <> 0
  ) p
  INNER JOIN job j ON j.id = p.job_id
  INNER JOIN transactionline tl ON tl.entity = j.id
  INNER JOIN transaction t ON t.id = tl.transaction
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
ORDER BY x.project_number
