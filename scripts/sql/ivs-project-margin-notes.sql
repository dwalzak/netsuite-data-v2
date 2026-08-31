-- Notes live here, not on IVSProjectMargins. Importer never touches this table.
-- Grain: one note per project per posting period (Aug 2026, Sep 2026, ...).
IF OBJECT_ID(N'dbo.IVSProjectMarginNotes', N'U') IS NULL
CREATE TABLE dbo.IVSProjectMarginNotes (
    project_number NVARCHAR(50) NOT NULL,
    period_name NVARCHAR(50) NOT NULL,
    notes NVARCHAR(MAX) NULL,
    updated_at DATETIME2 NULL,
    updated_by NVARCHAR(128) NULL,
    CONSTRAINT PK_IVSProjectMarginNotes PRIMARY KEY (project_number, period_name)
);

-- Importer upserts on id + period_name so months stack.
IF EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_IVSProjectMargins_key'
      AND object_id = OBJECT_ID(N'dbo.IVSProjectMargins')
)
    DROP INDEX IX_IVSProjectMargins_key ON dbo.IVSProjectMargins;

CREATE NONCLUSTERED INDEX IX_IVSProjectMargins_key
    ON dbo.IVSProjectMargins (id, period_name);
