-- Doc -> Sales Order map for the Dist/Recon drill-down, one period.
-- Same rule as ivs-distribution-margins: MIN(SO id) linked to the document via NextTransactionLineLink.
-- Only docs with a line in 60/70 (a few hundred a month, well under the 5k cap; grouped so it is not paged).
-- Target dbo.IVSMarginDetailSO, keys tran_id, period_name.
SELECT
  d.id AS tran_id,
  '{{period}}' AS period_name,
  MIN(s.id) AS so_id,
  MIN(s.tranid) KEEP (DENSE_RANK FIRST ORDER BY s.id) AS so_number
FROM NextTransactionLineLink lnk
INNER JOIN transaction s ON s.id = lnk.previousdoc AND s.type = 'SalesOrd'
INNER JOIN transaction d ON d.id = lnk.nextdoc
INNER JOIN accountingperiod ap ON ap.id = d.postingperiod
INNER JOIN transactionline tl ON tl.transaction = d.id
INNER JOIN location loc ON loc.id = tl.location
WHERE ap.periodname = '{{period}}'
  AND loc.name IN ('60 - Distribution', '70 - Reconditioned')
GROUP BY d.id
