-- Power Apps / SharePoint feed for the monthly margins workbook.
-- 1. Primary key on IVSProjectMargins (Power Apps can only Patch a table with a PK;
--    IVSDistributionMargins already has one). Identity so the loader's MERGE is untouched.
-- 2. dbo.vw_IVSMonthlyMargins: both margin tables, typed columns, same rows as the
--    location tabs (nonzero month revenue or cost). Read from the view; write notes
--    to the base table named in src using row_id / the composite key.

IF COL_LENGTH(N'dbo.IVSProjectMargins', N'row_id') IS NULL
    ALTER TABLE dbo.IVSProjectMargins
        ADD row_id INT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_IVSProjectMargins PRIMARY KEY CLUSTERED;
GO

CREATE OR ALTER VIEW dbo.vw_IVSMonthlyMargins
AS
SELECT
    src,
    row_id,
    id,
    period_name,
    TRY_CONVERT(int, RIGHT(period_name, 4)) AS period_year,
    MONTH(TRY_CONVERT(date, LEFT(period_name, 3) + ' 1 2000')) AS period_month,
    location_name,
    project_number,
    project_name,
    so_number,
    status,
    TRY_CONVERT(date, closed_date) AS closed_date,
    customer_name,
    salesrep,
    job_writer,
    TRY_CONVERT(float, month_revenue)      AS month_revenue,
    TRY_CONVERT(float, month_cost)         AS month_cost,
    TRY_CONVERT(float, month_cost_product) AS month_cost_product,
    TRY_CONVERT(float, month_cost_labor)   AS month_cost_labor,
    TRY_CONVERT(float, month_cost_other)   AS month_cost_other,
    TRY_CONVERT(float, month_margin)       AS month_margin,
    TRY_CONVERT(float, month_gp_pct)       AS month_gp_pct,
    TRY_CONVERT(float, revenue)      AS revenue,
    TRY_CONVERT(float, cost)         AS cost,
    TRY_CONVERT(float, cost_product) AS cost_product,
    TRY_CONVERT(float, cost_labor)   AS cost_labor,
    TRY_CONVERT(float, cost_other)   AS cost_other,
    TRY_CONVERT(float, margin)       AS margin,
    TRY_CONVERT(float, gp_pct)       AS gp_pct,
    split,
    job_project_number,
    notes,
    -- same ordering the workbook uses: projects, then No Project, then WIP Absorption
    CASE project_number WHEN 'WIP Absorption' THEN 2 WHEN 'No Project' THEN 1 ELSE 0 END AS sort_group
FROM (
    SELECT N'IVSProjectMargins' AS src, row_id, id, period_name, location_name,
           project_number, project_name, so_number, status, closed_date,
           customer_name, salesrep, job_writer,
           month_revenue, month_cost, month_cost_product, month_cost_labor, month_cost_other,
           month_margin, month_gp_pct, revenue, cost, cost_product, cost_labor, cost_other,
           margin, gp_pct, split, CAST(NULL AS NVARCHAR(MAX)) AS job_project_number, notes
    FROM dbo.IVSProjectMargins
    WHERE location_name NOT IN (N'60 - Distribution', N'70 - Reconditioned')
    UNION ALL
    SELECT N'IVSDistributionMargins', NULL, id, period_name, location_name,
           project_number, project_name, so_number, status, closed_date,
           customer_name, salesrep, job_writer,
           month_revenue, month_cost, month_cost_product, month_cost_labor, month_cost_other,
           month_margin, month_gp_pct, revenue, cost, cost_product, cost_labor, cost_other,
           margin, gp_pct, split,
           CASE WHEN project_number IN (N'No Project', N'WIP Absorption') THEN NULL ELSE job_project_number END,
           notes
    FROM dbo.IVSDistributionMargins
) x
WHERE period_name IS NOT NULL
  AND location_name IS NOT NULL
  AND (TRY_CONVERT(float, month_revenue) <> 0 OR TRY_CONVERT(float, month_cost) <> 0);
GO
