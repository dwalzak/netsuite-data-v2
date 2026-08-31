SELECT
  NVL(loc.name, '- No Location -') AS location_name,
  '{{period}}' AS period_name,
  -NVL(SUM(CASE WHEN a.acctnumber LIKE '4%' THEN tal.amount ELSE 0 END), 0) AS income,
  NVL(SUM(CASE WHEN a.acctnumber LIKE '5%' THEN tal.amount ELSE 0 END), 0) AS cogs,
  -NVL(SUM(CASE WHEN a.acctnumber LIKE '4%' THEN tal.amount ELSE 0 END), 0)
    - NVL(SUM(CASE WHEN a.acctnumber LIKE '5%' THEN tal.amount ELSE 0 END), 0) AS gross_profit,
  NVL(SUM(CASE WHEN a.acctnumber = '502900' THEN tal.amount ELSE 0 END), 0) AS wip_labor_absorption_502900,
  NVL(SUM(CASE
    WHEN a.acctnumber LIKE '5%' AND t.type <> 'ItemRcpt' THEN tal.amount
    ELSE 0
  END), 0) AS cogs_ex_item_receipts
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
GROUP BY loc.name
