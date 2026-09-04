-- Line-level GL detail behind the Monthly Margins tabs: one period, all five locations plus lines with no location.
-- Same joins as ivs-project-margins so the lines sum to the rows.
--   shops: project_id = job on the line (NULL = "No Project"); account 502900 = "WIP Absorption".
--   dist/recon: SO comes from ivs-margin-detail-so.sql (doc -> SO), joined in SQL Server on tran_id.
--   no location: journals/adjustments; the "- No Location -" row on the IS. Shown as raw lines (no project/SO).
-- Flat single SELECT so the extractor can keyset-page on tl.uniquekey past the 5k cap.
-- {{acct}} is '4' (revenue) or '5' (cost): a line can post to one 4xxx and one 5xxx account,
-- so pulling each class separately keeps line_key unique within a pull.
-- Target dbo.IVSMarginDetail, keys line_key, account_id.
SELECT
  tl.uniquekey AS line_key,
  a.id AS account_id,
  '{{period}}' AS period_name,
  NVL(loc.name, '- No Location -') AS location_name,
  t.id AS tran_id,
  tl.id AS line_id,
  j.id AS project_id,
  j.entityid AS project_number,
  BUILTIN.DF(t.type) AS tran_type,
  t.trandate AS tran_date,
  t.tranid AS doc_number,
  BUILTIN.DF(t.entity) AS entity_name,
  a.acctnumber AS account_number,
  a.fullname AS account_name,
  tl.memo AS memo,
  BUILTIN.DF(tl.item) AS item,
  tal.amount AS amount
FROM transaction t
INNER JOIN accountingperiod ap ON ap.id = t.postingperiod
INNER JOIN transactionline tl ON tl.transaction = t.id
INNER JOIN transactionaccountingline tal
  ON tal.transaction = t.id
 AND tal.transactionline = tl.id
 AND tal.posting = 'T'
INNER JOIN account a ON a.id = tal.account
LEFT JOIN location loc ON loc.id = tl.location
LEFT JOIN job j ON j.id = tl.entity
WHERE ap.periodname = '{{period}}'
  AND (
    tl.location IS NULL
    OR loc.name IN (
      '10 - Bastrop Service',
      '20 - Cleveland Service',
      '50 - Mobile Service',
      '60 - Distribution',
      '70 - Reconditioned'
    )
  )
  AND a.acctnumber LIKE '{{acct}}%'
