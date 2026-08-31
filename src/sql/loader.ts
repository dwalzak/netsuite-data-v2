import fs from 'node:fs';
import { parse } from 'csv-parse/sync';
import { getPool, mssql } from './connection';
import { isSpreadsheetML, spreadsheetMLToCsv } from '../netsuite/spreadsheetml';
import type { Source } from '../types';
import { logLine } from '../logger';

export interface LoadResult {
  total: number;
  inserted: number;
  updated: number;
  columns: number;
  mode: 'merge' | 'replace';
  duplicates: number;
}

interface Col {
  original: string;
  name: string;
}

const LOADED_AT = '_loaded_at';

/**
 * Load a CSV into SQL Server idempotently. We bulk-insert into a staging table,
 * then MERGE into the target on the source's primaryKeys (insert new + update
 * matched). With no primaryKeys we full-replace the target (TRUNCATE + INSERT).
 * Columns are auto-created; new columns appearing later are added (additive drift).
 */
export async function loadCsvToSql(
  filePath: string,
  source: Source,
  opts: { recreate?: boolean } = {},
): Promise<LoadResult> {
  let content = fs.readFileSync(filePath, 'utf8');
  if (isSpreadsheetML(content)) content = spreadsheetMLToCsv(content);
  const grid = parse(content, {
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
  }) as string[][];

  if (grid.length < 1) return { total: 0, inserted: 0, updated: 0, columns: 0, mode: 'replace', duplicates: 0 };
  const headerIdx = findHeaderIdx(grid);
  if (headerIdx > 0) logLine(`Skipped ${headerIdx} preamble row(s) for ${source.name}`);
  const header = grid[headerIdx];
  let dataRows = grid.slice(headerIdx + 1);

  if (source.stripSubtotal && dataRows.length > 0) {
    dataRows = dataRows.slice(0, -1);
    logLine(`Stripped last row (subtotal) for ${source.name}`);
  }

  const used = new Set<string>();
  const cols: Col[] = header.map((h, i) => ({ original: h, name: sanitizeCol(h, i, used) }));
  const colNames = cols.map((c) => c.name);
  const keys = resolveKeys(source, cols);

  if (source.skipNullKeys && keys.length > 0) {
    const keyIdx = keys.map((k) => colNames.indexOf(k));
    const before = dataRows.length;
    dataRows = dataRows.filter((row) => keyIdx.every((i) => (row[i] ?? '').trim() !== ''));
    const skipped = before - dataRows.length;
    if (skipped > 0) logLine(`Skipped ${skipped} row(s) with blank key value(s) for ${source.name}`);
  }

  const { schema, table } = splitTable(source.targetTable);
  const staging = `${table}__stg`;
  const pool = await getPool();

  if (opts.recreate) await dropTable(pool, schema, table);
  await ensureTable(pool, schema, table, colNames, keys);
  await ensureColumns(pool, schema, table, colNames);
  await ensureIndex(pool, schema, table, keys);
  const types = await getColumnTypes(pool, schema, table);

  await dropTable(pool, schema, staging);
  await bulkInsert(pool, schema, staging, colNames, keys, dataRows);
  await ensureIndex(pool, schema, staging, keys);

  const mode: 'merge' | 'replace' = keys.length > 0 ? 'merge' : 'replace';
  logLine(
    `  ${mode === 'merge' ? 'merging' : 'replacing'} ${dataRows.length} rows into ${qual(schema, table)}...`,
  );
  const counts =
    mode === 'merge'
      ? await mergeInto(pool, schema, table, staging, colNames, keys, types)
      : await replaceAll(pool, schema, table, staging, colNames, types, dataRows.length);

  await dropTable(pool, schema, staging);
  const duplicates = mode === 'merge' ? Math.max(0, dataRows.length - (counts.inserted + counts.updated)) : 0;
  return {
    total: dataRows.length,
    inserted: counts.inserted,
    updated: counts.updated,
    columns: colNames.length,
    mode,
    duplicates,
  };
}

export interface KeyCheck {
  totalRows: number;
  distinctKeys: number;
  duplicateRows: number;
  unique: boolean;
  resolvedKeys: string[];
}

/** Check, against a CSV, whether the given key column(s) are unique. Powers the app's key check. */
export function checkKeyUniqueness(filePath: string, keyColumns: string[]): KeyCheck {
  let content = fs.readFileSync(filePath, 'utf8');
  if (isSpreadsheetML(content)) content = spreadsheetMLToCsv(content);
  const grid = parse(content, { bom: true, skip_empty_lines: true, relax_column_count: true }) as string[][];
  const headerIdx = findHeaderIdx(grid);
  const header = grid[headerIdx] ?? [];
  const dataRows = grid.slice(headerIdx + 1);
  const used = new Set<string>();
  const cols = header.map((h, i) => ({ original: h, name: sanitizeCol(h, i, used) }));

  const keyIdx: number[] = [];
  const resolvedKeys: string[] = [];
  for (const pk of keyColumns) {
    const norm = pk.trim().toLowerCase();
    const idx = cols.findIndex(
      (c) => c.name.toLowerCase() === norm || c.original.trim().toLowerCase() === norm,
    );
    if (idx === -1) {
      throw new Error(`Key column "${pk}" not found. Available: ${cols.map((c) => c.original).join(', ')}`);
    }
    keyIdx.push(idx);
    resolvedKeys.push(cols[idx].name);
  }

  if (keyIdx.length === 0) {
    return { totalRows: dataRows.length, distinctKeys: dataRows.length, duplicateRows: 0, unique: true, resolvedKeys: [] };
  }

  const seen = new Set<string>();
  for (const row of dataRows) {
    // Join with a delimiter that can't occur in exported cell text so composite keys
    // like ("4761","71") and ("47617","1") don't collide into the same string.
    seen.add(keyIdx.map((i) => row[i] ?? '').join('\u0001'));
  }
  return {
    totalRows: dataRows.length,
    distinctKeys: seen.size,
    duplicateRows: dataRows.length - seen.size,
    unique: seen.size === dataRows.length,
    resolvedKeys,
  };
}

// ── identifier helpers ────────────────────────────────────────────────────────

function qid(id: string): string {
  return `[${id.replace(/]/g, ']]')}]`;
}
function qual(schema: string, name: string): string {
  return `${qid(schema)}.${qid(name)}`;
}
function litStr(s: string): string {
  return s.replace(/'/g, "''");
}

/** Map of lowercased column name -> SQL data type for a target table. */
async function getColumnTypes(
  pool: mssql.ConnectionPool,
  schema: string,
  table: string,
): Promise<Map<string, string>> {
  const r = await pool
    .request()
    .input('s', mssql.NVarChar, schema)
    .input('t', mssql.NVarChar, table)
    .query(
      `SELECT COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @s AND TABLE_NAME = @t`,
    );
  const m = new Map<string, string>();
  for (const row of r.recordset as { COLUMN_NAME: string; DATA_TYPE: string }[]) {
    m.set(row.COLUMN_NAME.toLowerCase(), row.DATA_TYPE.toLowerCase());
  }
  return m;
}

/**
 * SQL expression that converts a staging (text) column S.[col] into the target column's type:
 * text passes through; numbers get $/comma/space stripped then TRY_CONVERT; dates use TRY_CONVERT;
 * bit maps true/false/T/F/Yes/No. Unconvertible values become NULL instead of failing the load.
 */
function srcExpr(col: string, types: Map<string, string>): string {
  const s = `S.${qid(col)}`;
  const t = types.get(col.toLowerCase()) ?? 'nvarchar';
  if (/char|text/.test(t)) return s;
  if (t === 'bit') {
    return (
      `CASE WHEN ${s} IN ('1','T','t','Y','y','Yes','YES','yes','true','TRUE','True') THEN 1 ` +
      `WHEN ${s} IN ('0','F','f','N','n','No','NO','no','false','FALSE','False') THEN 0 ` +
      `ELSE TRY_CONVERT(bit, NULLIF(LTRIM(RTRIM(${s})), '')) END`
    );
  }
  if (/date|time/.test(t)) return `TRY_CONVERT(datetime2, NULLIF(LTRIM(RTRIM(${s})), ''))`;
  return `TRY_CONVERT(decimal(38,10), NULLIF(REPLACE(REPLACE(REPLACE(${s}, '$', ''), ',', ''), ' ', ''), ''))`;
}

/** Like srcExpr but converts integer keys to their exact type so the MERGE can seek the index. */
function keyExpr(col: string, types: Map<string, string>): string {
  const s = `S.${qid(col)}`;
  const t = types.get(col.toLowerCase()) ?? 'nvarchar';
  if (/^(bigint|int|smallint|tinyint)$/.test(t)) {
    return `TRY_CONVERT(${t}, NULLIF(REPLACE(REPLACE(REPLACE(${s}, '$', ''), ',', ''), ' ', ''), ''))`;
  }
  return srcExpr(col, types);
}

function splitTable(t: string): { schema: string; table: string } {
  const clean = t.replace(/[[\]]/g, '');
  const idx = clean.indexOf('.');
  if (idx === -1) return { schema: 'dbo', table: clean };
  return { schema: clean.slice(0, idx), table: clean.slice(idx + 1) };
}

/**
 * NetSuite standard-report exports (e.g. Trial Balance) prepend single-cell
 * preamble rows (company, subsidiary, title, period, options). The real header
 * is the first row with 2+ non-empty cells.
 * ponytail: a genuinely one-column export would defeat this heuristic; none of
 * our sources are — add an explicit skip-rows option if that ever happens.
 */
export function findHeaderIdx(grid: string[][]): number {
  return Math.max(0, grid.findIndex((r) => r.filter((c) => c.trim() !== '').length > 1));
}

function sanitizeCol(name: string, idx: number, used: Set<string>): string {
  let c = (name ?? '').trim().replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '');
  if (!c) c = `col_${idx + 1}`;
  if (/^\d/.test(c)) c = '_' + c;
  c = c.slice(0, 120);
  let final = c;
  let n = 1;
  while (used.has(final.toLowerCase())) final = `${c}_${n++}`;
  used.add(final.toLowerCase());
  return final;
}

function resolveKeys(source: Source, cols: Col[]): string[] {
  const out: string[] = [];
  for (const pk of source.primaryKeys ?? []) {
    const norm = pk.trim().toLowerCase();
    const match = cols.find(
      (c) => c.name.toLowerCase() === norm || c.original.trim().toLowerCase() === norm,
    );
    if (!match) {
      throw new Error(
        `Primary key "${pk}" not found among columns: ${cols.map((c) => c.original).join(', ')}`,
      );
    }
    out.push(match.name);
  }
  return out;
}

// ── DDL / DML ──────────────────────────────────────────────────────────────────

async function ensureTable(
  pool: mssql.ConnectionPool,
  schema: string,
  table: string,
  colNames: string[],
  keys: string[],
): Promise<void> {
  const keySet = new Set(keys.map((k) => k.toLowerCase()));
  const colDefs = colNames
    .map((c) => `${qid(c)} ${keySet.has(c.toLowerCase()) ? 'NVARCHAR(450)' : 'NVARCHAR(MAX)'} NULL`)
    .join(',\n    ');
  const text = `
IF SCHEMA_ID(N'${litStr(schema)}') IS NULL EXEC('CREATE SCHEMA ${qid(schema)}');
IF OBJECT_ID(N'${litStr(qual(schema, table))}', N'U') IS NULL
CREATE TABLE ${qual(schema, table)} (
    ${colDefs},
    ${qid(LOADED_AT)} DATETIME2 NULL
);`;
  await pool.request().batch(text);
}

async function ensureColumns(
  pool: mssql.ConnectionPool,
  schema: string,
  table: string,
  colNames: string[],
): Promise<void> {
  const r = await pool
    .request()
    .input('s', mssql.NVarChar, schema)
    .input('t', mssql.NVarChar, table)
    .query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @s AND TABLE_NAME = @t`,
    );
  const existing = new Set(r.recordset.map((row: { COLUMN_NAME: string }) => String(row.COLUMN_NAME).toLowerCase()));
  const missing = colNames.filter((c) => !existing.has(c.toLowerCase()));
  for (const c of missing) {
    await pool.request().batch(`ALTER TABLE ${qual(schema, table)} ADD ${qid(c)} NVARCHAR(MAX) NULL;`);
  }
  // The table may have pre-existed without our bookkeeping column — add it if missing.
  if (!existing.has(LOADED_AT.toLowerCase())) {
    await pool.request().batch(`ALTER TABLE ${qual(schema, table)} ADD ${qid(LOADED_AT)} DATETIME2 NULL;`);
  }
}

/** Best-effort nonclustered index on the key columns to make the MERGE join fast. */
async function ensureIndex(
  pool: mssql.ConnectionPool,
  schema: string,
  name: string,
  keys: string[],
): Promise<void> {
  if (keys.length === 0) return;
  const idxName = `IX_${name}_key`.replace(/[^\w]/g, '_').slice(0, 120);
  const cols = keys.map(qid).join(', ');
  const text = `
IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'${litStr(idxName)}' AND object_id = OBJECT_ID(N'${litStr(qual(schema, name))}')
)
CREATE NONCLUSTERED INDEX ${qid(idxName)} ON ${qual(schema, name)} (${cols});`;
  try {
    await pool.request().batch(text);
  } catch (e) {
    logLine(`  (skipped index on ${name}: ${e instanceof Error ? e.message : String(e)})`);
  }
}

async function bulkInsert(
  pool: mssql.ConnectionPool,
  schema: string,
  staging: string,
  colNames: string[],
  keys: string[],
  rows: string[][],
): Promise<void> {
  const keySet = new Set(keys.map((k) => k.toLowerCase()));
  // Key columns are sized so they can be indexed (an NVARCHAR(MAX) column can't be an index key).
  const colType = (c: string) =>
    keySet.has(c.toLowerCase()) ? mssql.NVarChar(450) : mssql.NVarChar(mssql.MAX);

  // Load in batches to bound memory and per-request time on large extracts.
  const BATCH = 50_000;
  let created = false;
  for (let start = 0; start < rows.length || !created; start += BATCH) {
    const slice = rows.slice(start, start + BATCH);
    const tbl = new mssql.Table(qual(schema, staging));
    tbl.create = !created; // create the staging table on the first batch only
    for (const c of colNames) tbl.columns.add(c, colType(c), { nullable: true });
    for (const row of slice) {
      tbl.rows.add(
        ...colNames.map((_, i) => {
          const v = row[i];
          return v === undefined || v === '' ? null : v;
        }),
      );
    }
    await pool.request().bulk(tbl);
    created = true;
    if (rows.length > BATCH) logLine(`  staged ${Math.min(start + BATCH, rows.length)}/${rows.length} rows`);
    if (rows.length === 0) break;
  }
}

async function mergeInto(
  pool: mssql.ConnectionPool,
  schema: string,
  table: string,
  staging: string,
  colNames: string[],
  keys: string[],
  types: Map<string, string>,
): Promise<{ inserted: number; updated: number }> {
  const on = keys.map((k) => `T.${qid(k)} = ${keyExpr(k, types)}`).join(' AND ');
  const colList = colNames.map(qid).join(', ');
  const keyList = keys.map(qid).join(', ');
  // Collapse duplicate-key rows in staging (e.g. an export that repeats identical rows) so the
  // MERGE matches at most one source row per target row.
  const dedupedSource = `(
      SELECT ${colList}
      FROM (
        SELECT ${colList}, ROW_NUMBER() OVER (PARTITION BY ${keyList} ORDER BY (SELECT 1)) AS __rn
        FROM ${qual(schema, staging)}
      ) d
      WHERE d.__rn = 1
    )`;
  // Excel owns notes. SuiteQL extract must never write that column on update or insert.
  const fromExtract = colNames.filter((c) => c.toLowerCase() !== 'notes');
  const updateSet = fromExtract
    .map((c) => `T.${qid(c)} = ${srcExpr(c, types)}`)
    .concat(`T.${qid(LOADED_AT)} = SYSUTCDATETIME()`)
    .join(',\n    ');
  const insertCols = fromExtract.concat(LOADED_AT).map(qid).join(', ');
  const insertVals = fromExtract.map((c) => srcExpr(c, types)).concat('SYSUTCDATETIME()').join(', ');
  const text = `
DECLARE @acts TABLE(act NVARCHAR(10));
MERGE ${qual(schema, table)} WITH (HOLDLOCK) AS T
USING ${dedupedSource} AS S
  ON ${on}
WHEN MATCHED THEN UPDATE SET
    ${updateSet}
WHEN NOT MATCHED BY TARGET THEN INSERT (${insertCols}) VALUES (${insertVals})
OUTPUT $action INTO @acts;
SELECT
  SUM(CASE WHEN act = 'INSERT' THEN 1 ELSE 0 END) AS inserted,
  SUM(CASE WHEN act = 'UPDATE' THEN 1 ELSE 0 END) AS updated
FROM @acts;`;
  let res: mssql.IResult<{ inserted: number; updated: number }>;
  try {
    res = await pool.request().batch(text);
  } catch (e) {
    if (e && typeof e === 'object' && (e as { number?: number }).number === 8672) {
      throw new Error(
        `Upsert failed: primary key [${keys.join(', ')}] has duplicate values in this data, so rows can't be ` +
          `matched one-to-one. Pick column(s) that are unique per row, or clear the primary key to load every ` +
          `row with a full replace instead.`,
      );
    }
    throw e;
  }
  const row = (res.recordset?.[0] as { inserted: number; updated: number }) ?? { inserted: 0, updated: 0 };
  return { inserted: Number(row.inserted) || 0, updated: Number(row.updated) || 0 };
}

async function replaceAll(
  pool: mssql.ConnectionPool,
  schema: string,
  table: string,
  staging: string,
  colNames: string[],
  types: Map<string, string>,
  count: number,
): Promise<{ inserted: number; updated: number }> {
  const colList = colNames.concat(LOADED_AT).map(qid).join(', ');
  const selList = colNames.map((c) => srcExpr(c, types)).concat('SYSUTCDATETIME()').join(', ');
  const text = `
TRUNCATE TABLE ${qual(schema, table)};
INSERT INTO ${qual(schema, table)} (${colList})
SELECT ${selList} FROM ${qual(schema, staging)} AS S;`;
  await pool.request().batch(text);
  return { inserted: count, updated: 0 };
}

async function dropTable(pool: mssql.ConnectionPool, schema: string, name: string): Promise<void> {
  await pool
    .request()
    .batch(
      `IF OBJECT_ID(N'${litStr(qual(schema, name))}', N'U') IS NOT NULL DROP TABLE ${qual(schema, name)};`,
    );
}
