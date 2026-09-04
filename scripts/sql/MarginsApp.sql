-- IVS Margins desktop app: approved users + least-privilege SQL login.
-- The app embeds margins_app's password, so this user can read margins and
-- edit notes and nothing else. Password lives in the app repo's appsettings.
-- Add a user:  INSERT dbo.MarginsAppUsers (upn, display_name) VALUES ('jane@company.com', 'Jane Doe');

IF OBJECT_ID(N'dbo.MarginsAppUsers', N'U') IS NULL
CREATE TABLE dbo.MarginsAppUsers (
    upn          NVARCHAR(256) NOT NULL CONSTRAINT PK_MarginsAppUsers PRIMARY KEY,
    display_name NVARCHAR(200) NULL,
    added_at     DATETIME2     NOT NULL CONSTRAINT DF_MarginsAppUsers_added DEFAULT (SYSUTCDATETIME())
);
GO

-- admins see the Users tab in the app and maintain this list
IF COL_LENGTH(N'dbo.MarginsAppUsers', N'is_admin') IS NULL
    ALTER TABLE dbo.MarginsAppUsers ADD is_admin BIT NOT NULL CONSTRAINT DF_MarginsAppUsers_admin DEFAULT (0);
GO
UPDATE dbo.MarginsAppUsers SET is_admin = 1 WHERE upn = N'dwalzak@indvalve.com';
GO

IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'margins_app')
    CREATE USER margins_app WITH PASSWORD = 'k2Mfptbc1eDFmGAIVzTJ9LQ8';
GO

GRANT SELECT ON dbo.vw_IVSMonthlyMargins   TO margins_app;
GRANT SELECT ON dbo.IVSProjectMonthMargins TO margins_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON dbo.MarginsAppUsers TO margins_app;  -- admin Users tab
GRANT SELECT ON dbo.IVSMarginDetail   TO margins_app;  -- transaction drill-down
GRANT SELECT ON dbo.IVSMarginDetailSO TO margins_app;
GRANT SELECT ON dbo.IVSLocationISTotals TO margins_app;  -- --check ties No Location tab to the IS row
-- notes write-back: UPDATE on notes only; SELECT needed for the WHERE.
GRANT SELECT, UPDATE (notes) ON dbo.IVSProjectMargins      TO margins_app;
GRANT SELECT, UPDATE (notes) ON dbo.IVSDistributionMargins TO margins_app;
GO
