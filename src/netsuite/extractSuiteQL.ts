import fs from 'node:fs';
import type { Frame, Locator, Page } from 'playwright';
import { netsuite } from '../config';
import type { Source } from '../types';
import { countCsvRows, type ExtractResult } from './result';
import { isSpreadsheetML, spreadsheetMLToCsv } from './spreadsheetml';
import { logLine } from '../logger';
import { captureDownload } from './browser';

/**
 * Build the SuiteQL Query Tool Suitelet URL for a source. The query is passed as a URL
 * parameter (same mechanism as NetSuite's own "Share query" link), then the extractor
 * clicks Run because this deployed tool version only populates the editor from the URL.
 */
export function suiteqlUrl(source: Pick<Source, 'query' | 'scriptId' | 'deployId'>): string {
  const script = source.scriptId || netsuite.suiteqlScriptId;
  const deploy = source.deployId || netsuite.suiteqlDeployId;
  const q = encodeURIComponent(source.query!);
  return `${netsuite.baseUrl}/app/site/hosting/scriptlet.nl?script=${encodeURIComponent(
    script,
  )}&deploy=${encodeURIComponent(deploy)}&query=${q}`;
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

export async function extractSuiteQL(page: Page, source: Source, filePath: string): Promise<ExtractResult> {
  const url = suiteqlUrl(source);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle').catch(() => {});
  const runCtl = await waitForFirstVisible(page, RUN_BUILDERS, 30_000).catch(() => null);
  if (!runCtl) {
    await dumpDebug(page, filePath, '_run_debug');
    throw new Error('SuiteQL query: Run control not found. Screenshot saved.');
  }
  logLine('  running SuiteQL query...');
  await robustClick(runCtl);

  const exportCtl = await waitForFirstVisible(page, EXPORT_BUILDERS, 150_000).catch(() => null);
  const errorText = await findErrorText(page);
  if (errorText) {
    throw new Error(`SuiteQL query failed in NetSuite: ${errorText}`);
  }
  if (!exportCtl) {
    await dumpDebug(page, filePath, '_debug');
    throw new Error(
      `SuiteQL export: couldn't find the "Export Results" control after the query ran. Screenshot saved. ` +
        `Confirm role ${source.roleId || '(current)'} can run this query and that script/deploy ids are correct.`,
    );
  }

  try {
    await captureDownload(page, async () => {
      await robustClick(exportCtl);
      const csvChoice = await waitForFirstVisible(page, CSV_CHOICE_BUILDERS, 15_000).catch(() => null);
      if (csvChoice) {
        await robustClick(csvChoice).catch(() => {});
      }
    }, filePath);
  } catch (e) {
    await dumpDebug(page, filePath, '_export_debug');
    throw new Error(
      `SuiteQL export: clicked Export but no CSV download started. Screenshot saved. ` +
        `Original error: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  logLine('  CSV downloaded');

  let csv = fs.readFileSync(filePath, 'utf8');
  if (isSpreadsheetML(csv)) {
    csv = spreadsheetMLToCsv(csv);
    fs.writeFileSync(filePath, csv);
    logLine('  export was Excel XML; converted to CSV');
  }
  return { filePath, rowCount: countCsvRows(csv), format: 'csv' };
}

/** Look for an inline SuiteQL/permission error the Suitelet renders instead of results. */
async function findErrorText(page: Page): Promise<string | null> {
  for (const f of page.frames()) {
    const el = f.getByText(/SSS_|error occurred|invalid|insufficient permission/i).first();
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
