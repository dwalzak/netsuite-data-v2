import fs from 'node:fs';
import type { Page } from 'playwright';
import { netsuite } from '../config';
import type { Source } from '../types';
import { countCsvRows, type ExtractResult } from './result';
import { isSpreadsheetML, spreadsheetMLToCsv } from './spreadsheetml';
import { logLine } from '../logger';
import { captureDownload } from './browser';

export function reportUrl(idOrUrl: string): string {
  if (/^https?:\/\//i.test(idOrUrl)) return idOrUrl;
  if (/^\d+$/.test(idOrUrl)) {
    return `${netsuite.baseUrl}/app/reporting/reportrunner.nl?cr=${encodeURIComponent(idOrUrl)}`;
  }
  return `${netsuite.baseUrl}/app/accounting/transaction/report.nl?report=${encodeURIComponent(idOrUrl)}`;
}

export async function extractStandardReport(
  page: Page,
  source: Source,
  filePath: string,
): Promise<ExtractResult> {
  const url = reportUrl(source.netsuiteId!);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  logLine('  loading report page...');

  await page.waitForTimeout(4000);

  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(500);

  let exportButton = null;

  const selectors = [
    'button:has-text("Export")',
    '[id*="export"]',
    'button[title*="export" i]',
    'button[aria-label*="export" i]',
    'a[title*="export" i]',
    'a[aria-label*="export" i]',
    '[id*="EXPORT"]',
    'button[class*="export" i]',
  ];

  for (const selector of selectors) {
    const elements = await page.locator(selector).all().catch(() => []);
    for (const el of elements) {
      const visible = await el.isVisible().catch(() => false);
      if (visible) {
        exportButton = el;
        logLine(`  found export button: ${selector}`);
        break;
      }
    }
    if (exportButton) break;
  }

  if (!exportButton) {
    const allButtons = await page.locator('button, a[role="button"]').all().catch(() => []);
    let buttonInfo = `Found ${allButtons.length} total buttons. Info:\n`;
    
    for (let i = 0; i < Math.min(allButtons.length, 10); i++) {
      const btn = allButtons[i];
      const text = (await btn.textContent().catch(() => '')) ?? '';
      const id = await btn.getAttribute('id').catch(() => '');
      const title = await btn.getAttribute('title').catch(() => '');
      const ariaLabel = await btn.getAttribute('aria-label').catch(() => '');
      buttonInfo += `  [${i}] text="${text.trim()}" id="${id}" title="${title}" aria-label="${ariaLabel}"\n`;
    }

    const screenshot = filePath.replace(/\.csv$/i, '_buttons_debug.png');
    await page.screenshot({ path: screenshot, fullPage: true }).catch(() => {});
    
    const htmlDump = filePath.replace(/\.csv$/i, '_buttons_debug.html');
    const pageHtml = await page.content().catch(() => '');
    fs.writeFileSync(htmlDump, pageHtml);

    throw new Error(
      `Standard report: export control not found. ${buttonInfo}\n` +
      `Screenshots saved. The export button may have a different structure. ` +
      `Try manually exporting the report in NetSuite first to verify it works.`
    );
  }

  await page.waitForTimeout(1500);

  try {
    await captureDownload(page, async () => {
      try {
        await exportButton.click({ timeout: 10_000 });
      } catch {
        await exportButton.dispatchEvent('click');
      }

      await page.waitForTimeout(1000);

      const csvSelectors = [
        'text=/CSV|csv/',
        'button:has-text("CSV")',
        'a:has-text("CSV")',
        '[id*="csv"]',
        '[title*="CSV"]',
      ];

      for (const selector of csvSelectors) {
        const csvItem = page.locator(selector).first();
        const visible = await csvItem.isVisible().catch(() => false);
        if (visible) {
          await page.waitForTimeout(300);
          try {
            await csvItem.click({ timeout: 5_000 });
          } catch {
            await csvItem.dispatchEvent('click');
          }
          break;
        }
      }
    }, filePath);
  } catch (e) {
    const screenshot = filePath.replace(/\.csv$/i, '_export_debug.png');
    await page.screenshot({ path: screenshot, fullPage: true }).catch(() => {});
    throw new Error(
      `Standard report: clicked export but download did not start. ` +
      `Error: ${e instanceof Error ? e.message : String(e)}`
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


