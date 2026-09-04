/*  dbo.usp_DMSMarginReport
    DMS Margin Report - per-Sales-Order Revenue / COGS / Gross Profit / Gross Margin.

    Sources (IVS_NSData):
      dbo.DMSMarginData  - GL lines (4xxxxx = Revenue, 5xxxxx = COGS),
                           filtered to ONE posting period (month).
      dbo.POtoSOLinkDMS  - PO -> SO link table, ALL rows used (no date filter),
                           so bills posted in the month link back to their SO
                           even when the PO is from a prior month.

    Linking (same as the workbook):
      Revenue lines: CreatedFrom = 'Sales Order #SOxxxxxxx'  -> SO directly.
      COGS lines:    CreatedFrom = 'Purchase Order #POxxxxxx' -> PO looked up
                     in POtoSOLinkDMS to get the SalesOrderNumber.
      Ties to the income statement TOTAL for the DMS subsidiary:
        Location = 'DMS | Main' plus blank-location lines (month-end journals
        such as GEN06 RAMP reclass carry no location but are real DMS COGS).
        The GEN07 intercompany elimination journal is excluded: it nets to
        zero within 4xxxx on the GL, and the saved search only captures part
        of it, so including it would misstate revenue.
      Lines with no resolvable SO roll into one 'No SO' row.
      Verified Aug 2026 vs NetSuite GL (role 1581):
        revenue 477,461.35  COGS 369,473.27.

    Amounts follow the Monthly Margins sign convention (no ABS):
      Revenue = -SUM(4xxxx)  -- income is a credit in the GL
      COGS    =  SUM(5xxxx)  -- expense is a debit in the GL
    Return authorizations keep their native GL sign.

    Params:
      @Year, @Month  posting period to report, e.g. 2026, 8 = 'Aug 2026'

    Example:  EXEC dbo.usp_DMSMarginReport @Year = 2026, @Month = 8;
*/
CREATE OR ALTER PROCEDURE dbo.usp_DMSMarginReport
    @Year  INT,
    @Month INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @Period NVARCHAR(20) = FORMAT(DATEFROMPARTS(@Year, @Month, 1), 'MMM yyyy');

    ;WITH polink AS (
        SELECT DISTINCT
            LTRIM(RTRIM(DocumentNumber))   AS PONumber,
            LTRIM(RTRIM(SalesOrderNumber)) AS SONumber
        FROM dbo.POtoSOLinkDMS
        WHERE SalesOrderNumber IS NOT NULL AND SalesOrderNumber <> ''
    ),
    md AS (
        SELECT
            CASE WHEN LEFT(m.Account, 1) = '4' THEN 'Revenue'
                 WHEN LEFT(m.Account, 1) = '5' THEN 'COGS' END AS RevCOGS,
            TRY_CONVERT(DECIMAL(18,2),
                REPLACE(REPLACE(REPLACE(REPLACE(CONVERT(VARCHAR(50), m.Amount),
                    '$',''), ',',''), '(','-'), ')','')) AS SignedAmount,
            COALESCE(
                CASE WHEN m.CreatedFrom LIKE 'Sales Order #%'
                     THEN LTRIM(RTRIM(SUBSTRING(m.CreatedFrom, 14, 30))) END,
                p.SONumber) AS LinkedSO,
            m.Entity,
            m.SalesRep
        FROM dbo.DMSMarginData m
        LEFT JOIN polink p
          ON m.CreatedFrom LIKE 'Purchase Order #%'
         AND p.PONumber = LTRIM(RTRIM(SUBSTRING(m.CreatedFrom, 17, 30)))
        WHERE m.PostingPeriod = @Period
          AND (m.Location = N'DMS | Main' OR m.Location IS NULL)
          AND LEFT(m.Account, 1) IN ('4', '5')
          -- ponytail: memo match is the only marker the saved search gives us for the elim journal
          AND ISNULL(m.Memo, '') NOT LIKE '%Intercompany Elim%'
    ),
    perso AS (
        SELECT
            COALESCE(LinkedSO, 'No SO') AS SONumber,
            CASE WHEN LinkedSO IS NULL THEN 'Unassigned'
                 ELSE COALESCE(
                    MAX(CASE WHEN RevCOGS = 'Revenue' THEN Entity END),
                    MAX(CASE WHEN RevCOGS = 'COGS'    THEN Entity END))
            END AS Customer,
            SUM(CASE WHEN RevCOGS = 'Revenue' THEN -SignedAmount ELSE 0 END) AS Revenue,
            SUM(CASE WHEN RevCOGS = 'COGS'    THEN  SignedAmount ELSE 0 END) AS COGS,
            CASE WHEN LinkedSO IS NULL THEN NULL
                 ELSE COALESCE(
                    MAX(CASE WHEN RevCOGS = 'Revenue'
                              AND NULLIF(LTRIM(RTRIM(SalesRep)), '') IS NOT NULL
                             THEN LTRIM(RTRIM(SalesRep)) END),
                    MAX(CASE WHEN RevCOGS = 'COGS'
                              AND NULLIF(LTRIM(RTRIM(SalesRep)), '') IS NOT NULL
                             THEN LTRIM(RTRIM(SalesRep)) END))
            END AS SalesRep
        FROM md
        GROUP BY LinkedSO
    )
    SELECT
        SONumber,
        Customer,
        Revenue,
        COGS,
        Revenue - COGS AS GrossProfit,
        CASE WHEN Revenue = 0 THEN NULL
             ELSE (Revenue - COGS) / Revenue
        END AS GrossMargin,
        SalesRep
    FROM perso
    ORDER BY CASE WHEN SONumber = 'No SO' THEN 1 ELSE 0 END, SONumber;
END
