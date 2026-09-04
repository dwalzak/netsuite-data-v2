/*  DMS Margin Report - per-Sales-Order Revenue / COGS / Gross Profit / Gross Margin.

    dbo.tvf_DMSMarginLines(@Period)   line level, with the SO each GL line resolves to
    dbo.usp_DMSMarginReport @Year, @Month   per-SO rollup of those lines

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
      Verified May-Sep 2026 vs NetSuite GL (role 1581), e.g. Aug 2026:
        revenue 477,461.35  COGS 369,473.27.

    Amounts follow the Monthly Margins sign convention (no ABS):
      Revenue = -SUM(4xxxx)  -- income is a credit in the GL
      COGS    =  SUM(5xxxx)  -- expense is a debit in the GL
    Return authorizations keep their native GL sign.

    Example:  EXEC dbo.usp_DMSMarginReport @Year = 2026, @Month = 8;
              SELECT * FROM dbo.tvf_DMSMarginLines('Aug 2026') WHERE LinkedSO = 'SO2081805';
*/
CREATE OR ALTER FUNCTION dbo.tvf_DMSMarginLines (@Period NVARCHAR(20))
RETURNS TABLE
AS RETURN
    WITH polink AS (
        SELECT DISTINCT
            LTRIM(RTRIM(DocumentNumber))   AS PONumber,
            LTRIM(RTRIM(SalesOrderNumber)) AS SONumber
        FROM dbo.POtoSOLinkDMS
        WHERE SalesOrderNumber IS NOT NULL AND SalesOrderNumber <> ''
    )
    SELECT
        m.UniqueID,
        m.Type            AS TranType,
        TRY_CONVERT(date, m.Date, 101) AS TranDate,
        m.Document_Number_ID AS DocNumber,
        m.Account,
        m.Entity,
        m.Memo,
        m.Location,
        m.CreatedFrom,
        m.SalesRep,
        CASE WHEN LEFT(m.Account, 1) = '4' THEN 'Revenue' ELSE 'COGS' END AS RevCOGS,
        TRY_CONVERT(DECIMAL(18,2),
            REPLACE(REPLACE(REPLACE(REPLACE(CONVERT(VARCHAR(50), m.Amount),
                '$',''), ',',''), '(','-'), ')','')) AS SignedAmount,
        COALESCE(
            CASE WHEN m.CreatedFrom LIKE 'Sales Order #%'
                 THEN LTRIM(RTRIM(SUBSTRING(m.CreatedFrom, 14, 30))) END,
            p.SONumber) AS LinkedSO
    FROM dbo.DMSMarginData m
    LEFT JOIN polink p
      ON m.CreatedFrom LIKE 'Purchase Order #%'
     AND p.PONumber = LTRIM(RTRIM(SUBSTRING(m.CreatedFrom, 17, 30)))
    WHERE m.PostingPeriod = @Period
      AND (m.Location = N'DMS | Main' OR m.Location IS NULL)
      AND LEFT(m.Account, 1) IN ('4', '5')
      -- ponytail: memo match is the only marker the saved search gives us for the elim journal
      AND ISNULL(m.Memo, '') NOT LIKE '%Intercompany Elim%';
GO

CREATE OR ALTER PROCEDURE dbo.usp_DMSMarginReport
    @Year  INT,
    @Month INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @Period NVARCHAR(20) = FORMAT(DATEFROMPARTS(@Year, @Month, 1), 'MMM yyyy');

    ;WITH perso AS (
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
        FROM dbo.tvf_DMSMarginLines(@Period)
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
GO

-- Read-only. Full lock-down (roles + writes limited to 3 tables) is scripts/sql/MarginsApp.sql.
GRANT SELECT  ON dbo.tvf_DMSMarginLines  TO margins_app;
GRANT EXECUTE ON dbo.usp_DMSMarginReport TO margins_app;
GO
