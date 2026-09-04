-- IVS Margins desktop app: least-privilege login.
-- The exe connects as margins_app (password compiled in). Re-run this script
-- to reset privileges to the list below.
--
-- WRITE — the only tables this login can change (3):
--   1. dbo.MarginsAppUsers              add / remove / edit approved users
--   2. dbo.IVSProjectMargins.notes      shop notes
--   3. dbo.IVSDistributionMargins.notes Dist/Recon notes
--
-- READ — SELECT (or EXEC) only; no INSERT/UPDATE/DELETE:
--   vw_IVSMonthlyMargins, IVSProjectMonthMargins, IVSMarginDetail,
--   IVSMarginDetailSO, IVSLocationISTotals, tvf_DMSMarginLines,
--   usp_DMSMarginReport
--
-- Add a user by hand:
--   INSERT dbo.MarginsAppUsers (upn, display_name) VALUES ('jane@company.com', 'Jane Doe');

IF OBJECT_ID(N'dbo.MarginsAppUsers', N'U') IS NULL
CREATE TABLE dbo.MarginsAppUsers (
    upn          NVARCHAR(256) NOT NULL CONSTRAINT PK_MarginsAppUsers PRIMARY KEY,
    display_name NVARCHAR(200) NULL,
    added_at     DATETIME2     NOT NULL CONSTRAINT DF_MarginsAppUsers_added DEFAULT (SYSUTCDATETIME())
);
GO

IF COL_LENGTH(N'dbo.MarginsAppUsers', N'is_admin') IS NULL
    ALTER TABLE dbo.MarginsAppUsers ADD is_admin BIT NOT NULL CONSTRAINT DF_MarginsAppUsers_admin DEFAULT (0);
GO
UPDATE dbo.MarginsAppUsers SET is_admin = 1 WHERE upn = N'dwalzak@indvalve.com';
GO

IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'margins_app')
    CREATE USER margins_app WITH PASSWORD = 'k2Mfptbc1eDFmGAIVzTJ9LQ8';
GO

-- ---- strip broad roles and any prior grants on app objects / dbo schema ----
DECLARE @role sysname, @obj nvarchar(256), @sql nvarchar(400);

DECLARE roles CURSOR LOCAL FAST_FORWARD FOR
    SELECT r.name
    FROM sys.database_role_members m
    JOIN sys.database_principals r ON r.principal_id = m.role_principal_id
    JOIN sys.database_principals u ON u.principal_id = m.member_principal_id
    WHERE u.name = N'margins_app'
      AND r.name <> N'public';
OPEN roles;
FETCH NEXT FROM roles INTO @role;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @sql = N'ALTER ROLE ' + QUOTENAME(@role) + N' DROP MEMBER margins_app;';
    EXEC (@sql);
    FETCH NEXT FROM roles INTO @role;
END
CLOSE roles;
DEALLOCATE roles;

BEGIN TRY
    SET @sql = N'REVOKE CONTROL, ALTER, TAKE OWNERSHIP ON DATABASE::' + QUOTENAME(DB_NAME()) + N' FROM margins_app;';
    EXEC (@sql);
END TRY
BEGIN CATCH
END CATCH

BEGIN TRY
    REVOKE SELECT, INSERT, UPDATE, DELETE, EXECUTE, ALTER, CONTROL, REFERENCES, VIEW DEFINITION ON SCHEMA::dbo FROM margins_app;
END TRY
BEGIN CATCH
END CATCH

DECLARE objs CURSOR LOCAL FAST_FORWARD FOR
    SELECT QUOTENAME(SCHEMA_NAME(o.schema_id)) + N'.' + QUOTENAME(o.name)
    FROM sys.objects o
    WHERE o.name IN (
        N'vw_IVSMonthlyMargins', N'IVSProjectMonthMargins', N'MarginsAppUsers',
        N'IVSMarginDetail', N'IVSMarginDetailSO', N'IVSLocationISTotals',
        N'IVSProjectMargins', N'IVSDistributionMargins',
        N'tvf_DMSMarginLines', N'usp_DMSMarginReport'
    );
OPEN objs;
FETCH NEXT FROM objs INTO @obj;
WHILE @@FETCH_STATUS = 0
BEGIN
    BEGIN TRY
        SET @sql = N'REVOKE ALL ON ' + @obj + N' FROM margins_app;';
        EXEC (@sql);
    END TRY
    BEGIN CATCH
    END CATCH
    FETCH NEXT FROM objs INTO @obj;
END
CLOSE objs;
DEALLOCATE objs;
GO

-- ---- write: 3 tables only ----
GRANT SELECT, INSERT, UPDATE, DELETE ON dbo.MarginsAppUsers TO margins_app;

-- notes only; key columns so UPDATE ... WHERE works. No SELECT of revenue/cost.
IF COL_LENGTH(N'dbo.IVSProjectMargins', N'notes') IS NOT NULL
   AND COL_LENGTH(N'dbo.IVSProjectMargins', N'row_id') IS NOT NULL
BEGIN
    GRANT SELECT (row_id, notes) ON dbo.IVSProjectMargins TO margins_app;
    GRANT UPDATE (notes)         ON dbo.IVSProjectMargins TO margins_app;
END

IF COL_LENGTH(N'dbo.IVSDistributionMargins', N'notes') IS NOT NULL
BEGIN
    GRANT SELECT (id, period_name, location_name, notes) ON dbo.IVSDistributionMargins TO margins_app;
    GRANT UPDATE (notes) ON dbo.IVSDistributionMargins TO margins_app;
END
GO

-- ---- read-only (no DML) ----
IF OBJECT_ID(N'dbo.vw_IVSMonthlyMargins', N'V') IS NOT NULL
    GRANT SELECT ON dbo.vw_IVSMonthlyMargins TO margins_app;
IF OBJECT_ID(N'dbo.IVSProjectMonthMargins', N'U') IS NOT NULL
    GRANT SELECT ON dbo.IVSProjectMonthMargins TO margins_app;
IF OBJECT_ID(N'dbo.IVSMarginDetail', N'U') IS NOT NULL
    GRANT SELECT ON dbo.IVSMarginDetail TO margins_app;
IF OBJECT_ID(N'dbo.IVSMarginDetailSO', N'U') IS NOT NULL
    GRANT SELECT ON dbo.IVSMarginDetailSO TO margins_app;
IF OBJECT_ID(N'dbo.IVSLocationISTotals', N'U') IS NOT NULL
    GRANT SELECT ON dbo.IVSLocationISTotals TO margins_app;
IF OBJECT_ID(N'dbo.tvf_DMSMarginLines') IS NOT NULL
    GRANT SELECT ON dbo.tvf_DMSMarginLines TO margins_app;
IF OBJECT_ID(N'dbo.usp_DMSMarginReport', N'P') IS NOT NULL
    GRANT EXECUTE ON dbo.usp_DMSMarginReport TO margins_app;
GO
