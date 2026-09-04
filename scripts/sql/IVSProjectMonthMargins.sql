-- dbo.IVSProjectMonthMargins
-- One row per project (or Dist SO) per posting period. Amounts are THAT month only.
-- Year / quarter / customer / salesperson totals = SUM of these rows.
-- Same location split as Excel: shops from IVSProjectMargins (not 60/70),
-- Dist/Recon from IVSDistributionMargins.
--
-- EXEC dbo.usp_RefreshIVSProjectMonthMargins;

IF OBJECT_ID(N'dbo.usp_RefreshIVSProjectAllTime', N'P') IS NOT NULL
    DROP PROCEDURE dbo.usp_RefreshIVSProjectAllTime;
IF OBJECT_ID(N'dbo.IVSProjectAllTime', N'U') IS NOT NULL
    DROP TABLE dbo.IVSProjectAllTime;
GO

IF OBJECT_ID(N'dbo.IVSProjectMonthMargins', N'U') IS NULL
CREATE TABLE dbo.IVSProjectMonthMargins (
    src              NVARCHAR(20)  NOT NULL,
    period_name      NVARCHAR(50)  NOT NULL,
    period_year      INT           NOT NULL,
    period_month     TINYINT       NOT NULL,
    period_qtr       TINYINT       NOT NULL,
    id               NVARCHAR(50)  NOT NULL,
    project_number   NVARCHAR(100) NULL,
    project_name     NVARCHAR(300) NULL,
    so_number        NVARCHAR(50)  NULL,
    location_name    NVARCHAR(200) NULL,
    status           NVARCHAR(50)  NULL,
    customer_name    NVARCHAR(300) NULL,
    salesrep         NVARCHAR(200) NULL,
    job_writer       NVARCHAR(200) NULL,
    closed_date      DATE          NULL,
    month_revenue    FLOAT         NOT NULL,
    month_cost       FLOAT         NOT NULL,
    month_cost_product FLOAT      NOT NULL,
    month_cost_labor FLOAT         NOT NULL,
    month_cost_other FLOAT         NOT NULL,
    month_margin     FLOAT         NOT NULL,
    refreshed_at     DATETIME2     NOT NULL
        CONSTRAINT DF_IVSProjectMonthMargins_refreshed DEFAULT (SYSUTCDATETIME())
);
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_IVSProjectMonthMargins_lookup'
      AND object_id = OBJECT_ID(N'dbo.IVSProjectMonthMargins')
)
CREATE NONCLUSTERED INDEX IX_IVSProjectMonthMargins_lookup
    ON dbo.IVSProjectMonthMargins (period_year, period_qtr, period_name, customer_name, salesrep, project_number);
GO

CREATE OR ALTER PROCEDURE dbo.usp_RefreshIVSProjectMonthMargins
AS
BEGIN
    SET NOCOUNT ON;

    IF OBJECT_ID(N'dbo.IVSProjectMonthMargins', N'U') IS NULL
        THROW 50000, 'dbo.IVSProjectMonthMargins does not exist.', 1;

    TRUNCATE TABLE dbo.IVSProjectMonthMargins;

    INSERT INTO dbo.IVSProjectMonthMargins (
        src, period_name, period_year, period_month, period_qtr,
        id, project_number, project_name, so_number, location_name, status,
        customer_name, salesrep, job_writer, closed_date,
        month_revenue, month_cost, month_cost_product, month_cost_labor, month_cost_other,
        month_margin, refreshed_at
    )
    SELECT
        s.src,
        s.period_name,
        s.period_year,
        s.period_month,
        CAST(((s.period_month - 1) / 3) + 1 AS TINYINT),
        s.id,
        s.project_number,
        s.project_name,
        s.so_number,
        s.location_name,
        s.status,
        COALESCE(NULLIF(LTRIM(RTRIM(s.customer_name)), ''), N'(No Customer)'),
        COALESCE(NULLIF(LTRIM(RTRIM(s.salesrep)), ''), N'(No Salesperson)'),
        NULLIF(LTRIM(RTRIM(s.job_writer)), ''),
        TRY_CONVERT(date, s.closed_date),
        s.month_revenue,
        s.month_cost,
        s.month_cost_product,
        s.month_cost_labor,
        s.month_cost_other,
        s.month_margin,
        SYSUTCDATETIME()
    FROM (
        SELECT
            N'Shop' AS src,
            LTRIM(RTRIM(period_name)) AS period_name,
            TRY_CONVERT(int, RIGHT(LTRIM(RTRIM(period_name)), 4)) AS period_year,
            CAST(MONTH(TRY_CONVERT(date, LEFT(LTRIM(RTRIM(period_name)), 3) + ' 1 2000')) AS TINYINT) AS period_month,
            id, project_number, project_name, so_number, location_name, status,
            customer_name, salesrep, job_writer, closed_date,
            ISNULL(TRY_CONVERT(float, month_revenue), 0) AS month_revenue,
            ISNULL(TRY_CONVERT(float, month_cost), 0) AS month_cost,
            ISNULL(TRY_CONVERT(float, month_cost_product), 0) AS month_cost_product,
            ISNULL(TRY_CONVERT(float, month_cost_labor), 0) AS month_cost_labor,
            ISNULL(TRY_CONVERT(float, month_cost_other), 0) AS month_cost_other,
            ISNULL(TRY_CONVERT(float, month_margin), 0) AS month_margin
        FROM dbo.IVSProjectMargins
        WHERE period_name IS NOT NULL
          AND location_name IS NOT NULL
          AND location_name NOT IN (N'60 - Distribution', N'70 - Reconditioned')

        UNION ALL

        SELECT
            N'Dist',
            LTRIM(RTRIM(period_name)),
            TRY_CONVERT(int, RIGHT(LTRIM(RTRIM(period_name)), 4)),
            CAST(MONTH(TRY_CONVERT(date, LEFT(LTRIM(RTRIM(period_name)), 3) + ' 1 2000')) AS TINYINT),
            id, project_number, project_name, so_number, location_name, status,
            customer_name, salesrep, job_writer, closed_date,
            ISNULL(TRY_CONVERT(float, month_revenue), 0),
            ISNULL(TRY_CONVERT(float, month_cost), 0),
            ISNULL(TRY_CONVERT(float, month_cost_product), 0),
            ISNULL(TRY_CONVERT(float, month_cost_labor), 0),
            ISNULL(TRY_CONVERT(float, month_cost_other), 0),
            ISNULL(TRY_CONVERT(float, month_margin), 0)
        FROM dbo.IVSDistributionMargins
        WHERE period_name IS NOT NULL
          AND location_name IS NOT NULL
    ) s
    WHERE s.period_year IS NOT NULL
      AND s.period_month IS NOT NULL
      AND (s.month_revenue <> 0 OR s.month_cost <> 0);
END
GO
