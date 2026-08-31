import fs from 'node:fs';
import type { Frame, Locator, Page } from 'playwright';
import { netsuite } from '../config';
import type { Source } from '../types';
import { countCsvRows, type ExtractResult } from './result';
import { isSpreadsheetML, spreadsheetMLToCsv } from './spreadsheetml';
import { logLine } from '../logger';
import { parse } from 'csv-parse/sync';
import { captureDownload } from './browser';

/**
 * SuiteQL Query Tool Suitelet URL. Query is never put in the URL — a long SuiteQL
 * as `?query=` hits NetSuite's 414 Request-URI Too Large. The extractor pastes into
 * the editor instead.
 */
export function suiteqlUrl(source: Pick<Source, 'scriptId' | 'deployId'>): string {
  const script = source.scriptId || netsuite.suiteqlScriptId;
  const deploy = source.deployId || netsuite.suiteqlDeployId;
  return `${netsuite.baseUrl}/app/site/hosting/scriptlet.nl?script=${encodeURIComponent(
    script,
  )}&deploy=${encodeURIComponent(deploy)}`;
}

/**
 * ponytail: the SuiteQL Query Tool Suitelet (timdietrich.me) renders its "Export Results"
 * control with selectors that vary a bit by version/theme, same situation as the workbook
 * exporter. Ceiling: if these locators stop matching after a tool upgrade, add the new
 * selector text here rather than rewriting the whole flow. Calibrate against a live run.
 */
const RUN_BUILDERS: ((f: Frame) => Locator)[] = [
  (f) => f.locator('#runButton'),
  (f) => f.getByRole('button', { name: /^\s*run\s*$/i }),
];

const EXPORT_BUILDERS: ((f: Frame) => Locator)[] = [
  (f) => f.locator('button:visible').filter({ hasText: /^\s*export\s*$/i }),
  (f) => f.getByRole('button', { name: /export results?/i }),
  (f) => f.getByRole('link', { name: /export results?/i }),
  (f) => f.locator('button[aria-label*="export" i], a[aria-label*="export" i]'),
];

const CSV_CHOICE_BUILDERS: ((f: Frame) => Locator)[] = [
  (f) => f.locator('button:visible').filter({ hasText: /export as csv/i }),
  (f) => f.getByRole('menuitem', { name: /csv/i }),
  (f) => f.getByRole('button', { name: /^\s*csv\s*$/i }),
  (f) => f.getByText(/^\s*csv\s*$/i),
];

/** N/query.runSuiteQL hard-stops at 5k. OFFSET is a no-op in SuiteQL — page by key instead. */
const SUITEQL_PAGE = 5_000;

/**
 * Page by pushing `AND physicalKey > last` into the original WHERE, then FETCH.
 * Do not wrap in `SELECT * FROM (...)` — that still runs the full join every page
 * and the suitelet returns HTML (DOCTYPE / "not valid JSON") after a few pages.
 * SuiteQL ignores OFFSET.
 */
export function inferPhysicalKey(sql: string, alias: string): string | null {
  const esc = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`((?:[\\w]+|"[^"]+")\\.(?:[\\w]+|"[^"]+"))\\s+AS\\s+"?${esc}"?\\b`, 'i');
  return sql.match(re)?.[1] ?? null;
}

/** Nested / grouped SuiteQL already has a WHERE+ORDER BY. Keyset paging appends a second ORDER BY and NetSuite returns "Failed to parse SQL". Those queries are also well under the 5k cap. */
export function shouldPageSuiteQL(sql: string): boolean {
  return (sql.match(/\bSELECT\b/gi)?.length ?? 0) <= 1;
}

function stripTrailingOrderFetch(sql: string): string {
  let s = sql.replace(/;\s*$/, '').trim();
  s = s.replace(/\s+FETCH\s+(?:NEXT|FIRST)\s+\d+\s+ROWS\s+ONLY\s*$/i, '').trim();
  s = s
    .replace(
      /\s+ORDER\s+BY\s+[A-Za-z0-9_."]+(?:\s*\.\s*[A-Za-z0-9_."]+)?(?:\s*,\s*[A-Za-z0-9_."]+(?:\s*\.\s*[A-Za-z0-9_."]+)?)*\s*$/i,
      '',
    )
    .trim();
  return s;
}

export function keysetSuiteQL(
  sql: string,
  keyCol: string,
  after: string | null,
  limit = SUITEQL_PAGE,
): string {
  let s = stripTrailingOrderFetch(sql);
  const phys = inferPhysicalKey(s, keyCol);
  const k = phys || sqlIdent(keyCol);
  if (after != null) {
    s += /\bWHERE\b/i.test(s) ? `\nAND ${k} > ${sqlLiteral(after)}` : `\nWHERE ${k} > ${sqlLiteral(after)}`;
  }
  return `${s}\nORDER BY ${k}\nFETCH NEXT ${limit} ROWS ONLY`;
}

export function mergeCsvPages(base: string, next: string): string {
  const rest = next.replace(/^\uFEFF/, '').split(/\r?\n/).slice(1).join('\n').trim();
  if (!rest) return base;
  return `${base.replace(/\s*$/, '')}\n${rest}\n`;
}

export function lastKeyInCsv(csv: string, keyCol: string): string | null {
  const grid = parse(csv, { bom: true, skip_empty_lines: true, relax_column_count: true }) as string[][];
  if (grid.length < 2) return null;
  const idx = grid[0].findIndex((h) => h.trim().toLowerCase() === keyCol.toLowerCase());
  if (idx < 0) return null;
  for (let i = grid.length - 1; i >= 1; i--) {
    const v = (grid[i][idx] ?? '').trim();
    if (v) return v;
  }
  return null;
}

function sqlIdent(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

function sqlLiteral(v: string): string {
  if (/^-?\d+(\.\d+)?$/.test(v)) return v;
  return `'${v.replace(/'/g, "''")}'`;
}

/** SuiteQL has no DECLARE. {{period}} in the query is replaced at run time. */
const PERIOD_RE = /^[A-Z][a-z]{2} \d{4}$/;

export type SuiteQLPart = {
  query: string;
  targetTable: string;
  primaryKeys: string[];
  suffix: string;
};

/** First query is required. extraQuery runs in the same job against extraTargetTable. */
export function suiteqlParts(
  source: Pick<
    Source,
    'query' | 'targetTable' | 'primaryKeys' | 'extraQuery' | 'extraTargetTable' | 'extraPrimaryKeys'
  >,
): SuiteQLPart[] {
  const parts: SuiteQLPart[] = [
    {
      query: source.query ?? '',
      targetTable: source.targetTable,
      primaryKeys: source.primaryKeys ?? [],
      suffix: 'q1',
    },
  ];
  const extra = source.extraQuery?.trim();
  if (!extra) return parts;
  const table = source.extraTargetTable?.trim();
  if (!table) throw new Error('Second SuiteQL query needs a target table.');
  parts.push({
    query: extra,
    targetTable: table,
    primaryKeys: source.extraPrimaryKeys?.length ? source.extraPrimaryKeys : (source.primaryKeys ?? []),
    suffix: 'q2',
  });
  return parts;
}

export function applySuiteQLPeriod(sql: string, period?: string | null): string {
  if (!sql.includes('{{period}}')) return sql;
  const p = period?.trim() ?? '';
  if (!p) throw new Error('This query uses {{period}}. Set the period on the source (example: Aug 2026).');
  if (!PERIOD_RE.test(p)) throw new Error(`Period must look like Aug 2026 (got "${p}").`);
  return sql.split('{{period}}').join(p);
}

function keyColumn(source: Source): string {
  if (source.primaryKeys[0]) return source.primaryKeys[0];
  const m = source.query?.match(/\bAS\s+"?([A-Za-z_][A-Za-z0-9_]*)"?/i);
  return m?.[1] || 'Unique_Key';
}

export async function extractSuiteQL(page: Page, source: Source, filePath: string): Promise<ExtractResult> {
  const url = suiteqlUrl(source);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle').catch(() => {});
  const runCtl = await waitForFirstVisible(page, RUN_BUILDERS, 30_000).catch(() => null);
  if (!runCtl) {
    await dumpDebug(page, filePath, '_run_debug');
    throw new Error('SuiteQL query: Run control not found. Screenshot saved.');
  }

  const query = applySuiteQLPeriod(source.query!, source.period);
  if (source.period) logLine(`  SuiteQL period ${source.period.trim()}`);
  const keyCol = keyColumn(source);
  const keyset = shouldPageSuiteQL(query);
  if (keyset) logLine(`  paging SuiteQL by ${keyCol} in ${SUITEQL_PAGE}-row chunks (not "return all rows")`);
  else logLine('  nested SuiteQL — running as-is (no keyset paging)');

  let after: string | null = null;
  let csv = '';
  let total = 0;
  for (let n = 1; n <= 200; n++) {
    try {
      const sql = keyset ? keysetSuiteQL(query, keyCol, after) : query;
      await pasteQueryIntoEditor(page, sql);
    } catch (e) {
      await dumpDebug(page, filePath, '_editor_debug');
      throw e;
    }
    const pagePath = n === 1 ? filePath : filePath.replace(/\.csv$/i, `_p${n}.csv`);
    if (n > 1) await page.waitForTimeout(3_000);
    await runAndExport(page, pagePath, 180_000);
    const pageCsv = readCsv(pagePath);
    const rows = countCsvRows(pageCsv);
    if (n === 1) csv = pageCsv;
    else {
      csv = mergeCsvPages(csv, pageCsv);
      fs.unlinkSync(pagePath);
    }
    total += rows;
    fs.writeFileSync(filePath, csv);
    logLine(`  page ${n}: ${rows} rows (total ${total})`);
    if (!keyset || rows < SUITEQL_PAGE) break;
    after = lastKeyInCsv(pageCsv, keyCol);
    if (!after) {
      throw new Error(
        `SuiteQL page ${n} was ${rows} rows but ${keyCol} was not in the CSV — cannot fetch the next page.`,
      );
    }
    if (n === 200) throw new Error('SuiteQL pagination stopped after 200 pages.');
  }

  fs.writeFileSync(filePath, csv);
  return { filePath, rowCount: total, format: 'csv' };
}

function readCsv(filePath: string): string {
  let csv = fs.readFileSync(filePath, 'utf8');
  if (isSpreadsheetML(csv)) {
    csv = spreadsheetMLToCsv(csv);
    fs.writeFileSync(filePath, csv);
    logLine('  export was Excel XML; converted to CSV');
  }
  return csv;
}

async function runAndExport(page: Page, filePath: string, resultsTimeoutMs: number): Promise<void> {
  let last: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await runAndExportOnce(page, filePath, resultsTimeoutMs);
      return;
    } catch (e) {
      last = e;
      const msg = e instanceof Error ? e.message : String(e);
      if (!/not valid JSON|unexpected token|DOCTYPE|Query Error|timed out|Timeout/i.test(msg) || attempt === 3) {
        throw e;
      }
      logLine(`  page failed (${msg.slice(0, 100)}); retry ${attempt + 1}/3 in ${attempt * 8}s`);
      await page.waitForTimeout(attempt * 8_000);
    }
  }
  throw last;
}

async function runAndExportOnce(page: Page, filePath: string, resultsTimeoutMs: number): Promise<void> {
  const before = await resultsStamp(page);
  const runCtl = await waitForFirstVisible(page, RUN_BUILDERS, 30_000);
  logLine('  running SuiteQL query...');
  await robustClick(runCtl);
  await waitForThisRun(page, before, resultsTimeoutMs);

  const exportCtl = await firstVisible(page, EXPORT_BUILDERS);
  if (!exportCtl) {
    await dumpDebug(page, filePath, '_debug');
    throw new Error(
      `SuiteQL export: couldn't find the "Export Results" control after the query ran. Screenshot saved.`,
    );
  }

  try {
    await captureDownload(page, async () => {
      await robustClick(exportCtl);
      const csvChoice = await waitForFirstVisible(page, CSV_CHOICE_BUILDERS, 15_000).catch(() => null);
      if (csvChoice) await robustClick(csvChoice).catch(() => {});
    }, filePath);
  } catch (e) {
    await dumpDebug(page, filePath, '_export_debug');
    throw new Error(
      `SuiteQL export: clicked Export but no CSV download started. Screenshot saved. ` +
        `Original error: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

/** Wait for this Run to finish. Do not treat a leftover Export button as success. */
async function waitForThisRun(page: Page, beforeStamp: string, timeoutMs: number): Promise<void> {
  const started = Date.now();
  let sawRunning = false;
  while (Date.now() - started < timeoutMs) {
    const err = await findErrorText(page);
    if (err) throw new Error(`SuiteQL query failed in NetSuite: ${err}`);
    if (await isQueryRunning(page)) {
      sawRunning = true;
      await page.waitForTimeout(400);
      continue;
    }
    const stamp = await resultsStamp(page);
    const finished = sawRunning || stamp !== beforeStamp || Date.now() - started > 8_000;
    if (finished && (await firstVisible(page, EXPORT_BUILDERS))) return;
    await page.waitForTimeout(400);
  }
  const err = await findErrorText(page);
  throw new Error(err ? `SuiteQL query failed in NetSuite: ${err}` : 'SuiteQL run timed out waiting for results.');
}

async function isQueryRunning(page: Page): Promise<boolean> {
  for (const f of page.frames()) {
    try {
      const run = f.locator('#runButton').first();
      if ((await run.count()) > 0 && (await run.isDisabled())) return true;
      const t = f.getByText(/^\s*(running|executing|please wait)/i).first();
      if ((await t.count()) > 0 && (await t.isVisible())) return true;
    } catch {
      /* frame detached */
    }
  }
  return false;
}

async function resultsStamp(page: Page): Promise<string> {
  for (const f of page.frames()) {
    try {
      const t = await f.evaluate(() => {
        const m = document.body.innerText.match(/retrieved\s+[\d,]+\s+rows[^\n]{0,48}/i);
        return m ? m[0] : '';
      });
      if (t) return t;
    } catch {
      /* frame detached */
    }
  }
  return '';
}

/** Put the SQL into CodeMirror / Ace / the query textarea. Never via the URL. */
async function pasteQueryIntoEditor(page: Page, query: string): Promise<void> {
  for (const f of page.frames()) {
    const how = await f
      .evaluate((sql) => {
        const w = window as unknown as {
          editor?: { setValue?: (s: string) => void };
          queryEditor?: { setValue?: (s: string) => void };
        };
        if (typeof w.editor?.setValue === 'function') {
          w.editor.setValue(sql);
          return 'window.editor';
        }
        if (typeof w.queryEditor?.setValue === 'function') {
          w.queryEditor.setValue(sql);
          return 'window.queryEditor';
        }
        const cmHost = document.querySelector('.CodeMirror') as
          | (HTMLElement & { CodeMirror?: { setValue: (s: string) => void } })
          | null;
        if (cmHost?.CodeMirror) {
          cmHost.CodeMirror.setValue(sql);
          return 'codemirror';
        }
        const aceEl = document.querySelector('.ace_editor') as
          | (HTMLElement & { env?: { editor?: { setValue: (s: string, c: number) => void } } })
          | null;
        if (aceEl?.env?.editor) {
          aceEl.env.editor.setValue(sql, -1);
          return 'ace';
        }
        const named = document.querySelector<HTMLTextAreaElement>(
          'textarea#query, textarea[name="query"], #sqlQuery',
        );
        const areas = named ? [named] : [...document.querySelectorAll('textarea')];
        const ta = areas.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
        if (ta) {
          ta.focus();
          ta.value = sql;
          ta.dispatchEvent(new Event('input', { bubbles: true }));
          ta.dispatchEvent(new Event('change', { bubbles: true }));
          return 'textarea';
        }
        return null;
      }, query)
      .catch(() => null);
    if (how) {
      logLine(`  pasted query into SuiteQL editor (${how}, ${query.length} chars)`);
      return;
    }
  }
  throw new Error(
    'SuiteQL editor not found. Opened the Query Tool but could not paste the query. Screenshot saved.',
  );
}

/** Look for an inline SuiteQL/permission error the Suitelet renders instead of results. */
async function findErrorText(page: Page): Promise<string | null> {
  for (const f of page.frames()) {
    const el = f
      .getByText(/SSS_|Query Error|error occurred|insufficient permission|unexpected token|not valid JSON|DOCTYPE/i)
      .first();
    try {
      if ((await el.count()) > 0 && (await el.isVisible())) {
        return (await el.textContent())?.trim().slice(0, 400) || 'unknown error';
      }
    } catch {
      /* frame navigated */
    }
  }
  return null;
}

async function firstVisible(page: Page, builders: ((f: Frame) => Locator)[]): Promise<Locator | null> {
  for (const f of page.frames()) {
    for (const build of builders) {
      const loc = build(f).first();
      try {
        if ((await loc.count()) > 0 && (await loc.isVisible())) return loc;
      } catch {
        /* frame navigated/detached mid-scan */
      }
    }
  }
  return null;
}

async function waitForFirstVisible(
  page: Page,
  builders: ((f: Frame) => Locator)[],
  timeoutMs: number,
): Promise<Locator> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const loc = await firstVisible(page, builders);
    if (loc) return loc;
    if (Date.now() > deadline) throw new Error('locator not found within timeout');
    await page.waitForTimeout(300);
  }
}

async function robustClick(loc: Locator): Promise<void> {
  try {
    await loc.click({ timeout: 10_000 });
  } catch {
    await loc.dispatchEvent('click');
  }
}

async function dumpDebug(page: Page, filePath: string, suffix: string): Promise<void> {
  const shot = filePath.replace(/\.csv$/i, `${suffix}.png`);
  await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
}
