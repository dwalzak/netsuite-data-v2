import fs from 'node:fs';
import type { Frame, Locator, Page } from 'playwright';
import { netsuite } from '../config';
import type { Source } from '../types';
import { countCsvRows, type ExtractResult } from './result';
import { isSpreadsheetML, spreadsheetMLToCsv } from './spreadsheetml';
import { logLine } from '../logger';
import { captureDownload } from './browser';

/**
 * SuiteAnalytics export. Handles both surfaces:
 *  - Workbook (report.nl?workbook=): a toolbar icon with aria-label "Export data to a CSV file"
 *    that downloads directly (no menu).
 *  - Dataset (dataset.nl?dataset=): an "Export" dropdown that reveals an "Export data to CSV" item.
 *
 * For `netsuiteId`, the full workbook/dataset URL (copied from the address bar) is most reliable.
 */
export function workbookUrl(idOrUrl: string, type: 'dataset' | 'workbook' = 'dataset'): string {
  if (/^https?:\/\//i.test(idOrUrl)) return idOrUrl;
  if (type === 'workbook') {
    return `${netsuite.baseUrl}/app/common/report/report.nl?workbook=${encodeURIComponent(idOrUrl)}`;
  }
  return `${netsuite.baseUrl}/app/common/report/dataset.nl?dataset=${encodeURIComponent(idOrUrl)}`;
}

/**
 * Locators for the CSV export control, tried in order across every frame. Deliberately prefers
 * the explicit "Export ... CSV" control and never matches the "Export to SDF" button.
 */
const EXPORT_BUILDERS: ((f: Frame) => Locator)[] = [
  (f) => f.getByRole('button', { name: /export data to (a )?csv/i }),
  (f) => f.locator('button[aria-label*="CSV" i]'),
  (f) => f.getByRole('button', { name: /^\s*export\s*$/i }),
  (f) => f.locator('button[aria-label="Export"], button[title="Export"]'),
];

export async function extractWorkbook(
  page: Page,
  source: Source,
  filePath: string,
): Promise<ExtractResult> {
  await page.goto(workbookUrl(source.netsuiteId!, source.type === 'workbook' ? 'workbook' : 'dataset'), {
    waitUntil: 'domcontentloaded',
  });
  logLine('  loading workbook page...');

  // Confirm the SuiteAnalytics SPA has rendered (the export control exists in the toolbar early).
  const rendered = await waitForFirstVisible(page, EXPORT_BUILDERS, 60_000).catch(() => null);
  if (!rendered) {
    await dumpDebug(page, filePath, '_debug');
    throw new Error(
      `Workbook export: CSV export control not found. Screenshot saved next to the output path. ` +
        `Frames: ${page.frames().map((f) => f.url()).join(' | ')}. ` +
        `Tip: set this source's NetSuite ID to the full workbook/dataset URL.`,
    );
  }

  // Wait for the grid to finish loading — clicking Export while it still shows "Loading Table"
  // exports nothing. (networkidle never settles for this SPA, so we watch the loading text.)
  await waitForNoLoading(page, 300_000);
  logLine('  data loaded; exporting to CSV...');
  await dismissOverlays(page);

  // Re-resolve a fresh locator after the load re-render, then export.
  const exportBtn = await waitForFirstVisible(page, EXPORT_BUILDERS, 20_000).catch(() => null);
  if (!exportBtn) {
    await dumpDebug(page, filePath, '_debug');
    throw new Error('Workbook export: CSV export control vanished after the grid loaded. Screenshot saved.');
  }

  // Register the download listener BEFORE clicking: the workbook icon downloads immediately,
  // while a dataset first pops an "Export data to CSV" menu. This handles both.
  try {
    await captureDownload(page, async () => {
      await robustClick(exportBtn);
      const csvItem = await waitForFirstVisible(
        page,
        [
          (f) => f.getByText(/export data to csv/i),
          (f) => f.getByText(/^\s*to csv\s*$/i),
          (f) => f.getByRole('menuitem', { name: /csv/i }),
        ],
        15_000,
      ).catch(() => null);
      if (csvItem) {
        await dismissOverlays(page);
        await robustClick(csvItem).catch(() => {});
      }
    }, filePath);
  } catch (e) {
    await dumpDebug(page, filePath, '_export_debug');
    throw new Error(
      `Workbook export: clicked the CSV export control but the download did not start. ` +
        `Screenshot saved. Original error: ${e instanceof Error ? e.message : String(e)}`,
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

/** Wait until no "Loading Table"/"Loading summary" indicator is visible in any frame. */
async function waitForNoLoading(page: Page, timeoutMs: number): Promise<void> {
  await page.waitForTimeout(1_500); // give a loading indicator a chance to appear first
  const deadline = Date.now() + timeoutMs;
  const started = Date.now();
  while (Date.now() < deadline) {
    let loading = false;
    for (const f of page.frames()) {
      try {
        const l = f.getByText(/loading table|loading summary|preparing (your )?data|loading preview/i).first();
        if ((await l.count()) > 0 && (await l.isVisible())) {
          loading = true;
          break;
        }
      } catch {
        /* frame detached */
      }
    }
    if (!loading) {
      await page.waitForTimeout(800);
      return;
    }
    const elapsed = Math.round((Date.now() - started) / 1000);
    if (elapsed > 0 && elapsed % 15 === 0) {
      logLine(`  dataset still loading... ${elapsed}s`);
    }
    await page.waitForTimeout(1_000);
  }
  throw new Error(
    `Workbook still showing a loading indicator after ${Math.round(timeoutMs / 1000)}s. Export aborted so the run cannot hang forever.`,
  );
}

/** Remove NetSuite's "Analytics videos" promo popover that can cover the toolbar. */
async function dismissOverlays(page: Page): Promise<void> {
  for (const f of page.frames()) {
    await f
      .evaluate(() => {
        const sels = ['[data-automation-id="AnalyticsVideosPopover"]', '.n-w-analytics-videos__popover'];
        for (const sel of sels) document.querySelectorAll(sel).forEach((el) => el.remove());
      })
      .catch(() => {});
  }
  await page.keyboard.press('Escape').catch(() => {});
}

/** Click normally; if an overlay still intercepts, dispatch a synthetic click on the element. */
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

/** Return the first visible match for any builder, scanning every frame on the page. */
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
