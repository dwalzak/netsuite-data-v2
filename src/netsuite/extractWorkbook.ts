import fs from 'node:fs';
import type { Frame, Locator, Page } from 'playwright';
import { netsuite } from '../config';
import type { Source } from '../types';
import { countCsvRows, type ExtractResult } from './result';
import { isSpreadsheetML, spreadsheetMLToCsv } from './spreadsheetml';
import { logLine } from '../logger';
import { captureDownload, DOWNLOAD_TIMEOUT_MS } from './browser';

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
/** Labeled CSV controls only. Generic "Export" matches the header Export-to-SDF button. */
const WORKBOOK_EXPORT_BUILDERS: ((f: Frame) => Locator)[] = [
  (f) => f.getByRole('button', { name: /export data to (a )?csv/i }),
  (f) => f.locator('button[aria-label*="CSV" i], [aria-label*="Export data to a CSV" i]'),
  (f) => f.getByTitle(/export data to a csv/i),
];

const DATASET_EXPORT_BUILDERS: ((f: Frame) => Locator)[] = [
  (f) => f.getByRole('button', { name: /export data to (a )?csv/i }),
  (f) => f.locator('button[aria-label*="CSV" i]'),
  (f) => f.getByRole('button', { name: /^\s*export\s*$/i }),
  (f) => f.locator('button[aria-label="Export"], button[title="Export"]'),
];

/** Dataset Export is a dropdown — these match the CSV item, never "Export to SDF". */
const CSV_MENU_BUILDERS: ((f: Frame) => Locator)[] = [
  (f) => f.getByRole('menuitem', { name: /export data to csv/i }),
  (f) => f.getByText('Export data to CSV', { exact: true }),
  (f) => f.locator('[role="menuitem"], [role="option"], li, button, a, span, div').filter({
    hasText: /^Export data to CSV$/i,
  }),
  (f) => f.getByRole('menuitem', { name: /^\s*csv\s*$/i }),
];

export async function extractWorkbook(
  page: Page,
  source: Source,
  filePath: string,
): Promise<ExtractResult> {
  const isDataset = source.type === 'dataset';
  const exportBuilders = isDataset ? DATASET_EXPORT_BUILDERS : WORKBOOK_EXPORT_BUILDERS;

  await page.goto(workbookUrl(source.netsuiteId!, source.type === 'workbook' ? 'workbook' : 'dataset'), {
    waitUntil: 'domcontentloaded',
  });
  logLine('  loading workbook page...');

  // Workbook CSV icon can appear after the table paints. Dataset Export is in the header early.
  if (isDataset) {
    const rendered = await waitForFirstVisible(page, exportBuilders, 60_000).catch(() => null);
    if (!rendered) {
      await dumpDebug(page, filePath, '_debug');
      throw new Error(
        `Workbook export: CSV export control not found. Screenshot saved next to the output path. ` +
          `Frames: ${page.frames().map((f) => f.url()).join(' | ')}. ` +
          `Tip: set this source's NetSuite ID to the full workbook/dataset URL.`,
      );
    }
  }

  await dismissOverlays(page);
  await waitForPreviewReady(page, 300_000);
  logLine('  data loaded; exporting to CSV...');
  await dismissOverlays(page);

  const exportBtn = isDataset
    ? await waitForFirstVisible(page, exportBuilders, 20_000).catch(() => null)
    : await firstVisible(page, exportBuilders);

  try {
    await captureDownload(
      page,
      async () => {
        if (isDataset) {
          if (!exportBtn) throw new Error('Dataset Export control not found.');
          await openDatasetCsvMenu(page, exportBtn);
          return;
        }
        logLine('  clicking the table export icon left of UNIQUE_KEY...');
        if (exportBtn) {
          await robustClick(exportBtn);
        } else {
          const via = await clickTableCsvIcon(page, filePath.replace(/\.csv$/i, '_toolbar.json'));
          logLine(via ? `  clicked table export (${via})` : '  table export icon still not found');
        }
        const csvItem = await firstVisible(page, CSV_MENU_BUILDERS);
        if (csvItem) {
          logLine('  export menu opened; choosing CSV');
          await robustClick(csvItem);
        }
      },
      filePath,
      DOWNLOAD_TIMEOUT_MS,
    );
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

const LOADING_TEXT = /loading table|loading summary|preparing (your )?data|loading preview|this might take a minute/i;

/** Wait until the preview spinner is gone. "Total rows" is enough — SuiteAnalytics does not use td/gridcell. */
async function waitForPreviewReady(page: Page, timeoutMs: number): Promise<void> {
  await page.waitForTimeout(1_500); // give a loading indicator a chance to appear first
  const deadline = Date.now() + timeoutMs;
  const started = Date.now();
  while (Date.now() < deadline) {
    const spinner = await isLoadingVisible(page);
    const total = await readTotalRows(page);
    const rows = await previewHasRows(page);
    const csvIcon = await firstVisible(page, WORKBOOK_EXPORT_BUILDERS);
    const header = await uniqueKeyHeaderVisible(page);
    if (!spinner && (rows || total !== null || csvIcon || header)) {
      await page.waitForTimeout(800);
      if (!(await isLoadingVisible(page))) {
        logLine(total !== null ? `  preview ready (${total} rows)` : '  preview ready');
        return;
      }
    }
    const elapsed = Math.round((Date.now() - started) / 1000);
    if (elapsed > 0 && elapsed % 15 === 0) {
      logLine(`  dataset still loading... ${elapsed}s`);
      await dismissOverlays(page);
    }
    await page.waitForTimeout(1_000);
  }
  throw new Error(
    `Workbook still showing a loading indicator after ${Math.round(timeoutMs / 1000)}s. Export aborted so the run cannot hang forever.`,
  );
}

async function isLoadingVisible(page: Page): Promise<boolean> {
  for (const f of page.frames()) {
    try {
      const l = f.getByText(LOADING_TEXT).first();
      if ((await l.count()) === 0 || !(await l.isVisible())) continue;
      const box = await l.boundingBox();
      if (box && box.width * box.height > 80) return true;
    } catch {
      /* frame detached */
    }
  }
  return false;
}

async function uniqueKeyHeaderVisible(page: Page): Promise<boolean> {
  for (const f of page.frames()) {
    try {
      const h = f.getByText(/^UNIQUE_KEY$/i).first();
      if ((await h.count()) > 0 && (await h.isVisible())) return true;
    } catch {
      /* frame detached */
    }
  }
  return false;
}

async function findUniqueKeyHeader(page: Page): Promise<Locator | null> {
  for (const f of page.frames()) {
    const locs = [
      f.getByRole('columnheader', { name: /unique_key/i }),
      f.getByText(/^UNIQUE_KEY$/i),
      f.locator('th, [role="columnheader"], [class*="column-header" i]').filter({ hasText: /^UNIQUE_KEY$/i }),
    ];
    for (const loc of locs) {
      const first = loc.first();
      try {
        if ((await first.count()) > 0 && (await first.isVisible())) return first;
      } catch {
        /* frame detached */
      }
    }
  }
  return null;
}

/** Click the box+arrow icon immediately left of UNIQUE_KEY — same row, not the header Export-to-SDF. */
async function clickTableCsvIcon(page: Page, dumpPath?: string): Promise<string | null> {
  const header = await findUniqueKeyHeader(page);
  if (!header) {
    logLine('  UNIQUE_KEY header not found');
    return null;
  }
  const box = await header.boundingBox();
  if (box) logLine(`  UNIQUE_KEY at ${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)}`);

  const dump = await header
    .evaluate((el) => {
      const hr = el.getBoundingClientRect();
      const items: Record<string, unknown>[] = [];
      let p: Element | null = el;
      for (let i = 0; i < 10 && p; i++) {
        p.querySelectorAll('button, a, [role="button"], oj-button, svg, [class*="export" i], [class*="icon" i]').forEach((n) => {
          const r = n.getBoundingClientRect();
          if (r.width < 6 || r.height < 6 || r.width > 64 || r.height > 64) return;
          if (r.bottom < hr.top - 48 || r.top > hr.bottom + 16) return;
          if (r.x > hr.x + 12) return;
          items.push({
            tag: n.tagName.toLowerCase(),
            aria: n.getAttribute('aria-label'),
            title: n.getAttribute('title'),
            cls: String((n as HTMLElement).className).slice(0, 120),
            x: Math.round(r.x),
            y: Math.round(r.y),
            w: Math.round(r.width),
            h: Math.round(r.height),
          });
        });
        p = p.parentElement;
      }
      return { header: { x: Math.round(hr.x), y: Math.round(hr.y), w: Math.round(hr.width), h: Math.round(hr.height) }, items };
    })
    .catch(() => null);
  if (dumpPath && dump) {
    try {
      fs.writeFileSync(dumpPath, JSON.stringify(dump, null, 2));
    } catch {
      /* debug aid */
    }
  }

  const clicked = await header
    .evaluate((el) => {
      const hr = el.getBoundingClientRect();
      const hits: { el: HTMLElement; x: number; hay: string }[] = [];
      let p: Element | null = el;
      for (let i = 0; i < 10 && p; i++) {
        p.querySelectorAll('button, a, [role="button"], oj-button, svg, [class*="export" i], [class*="icon" i]').forEach((n) => {
          const r = n.getBoundingClientRect();
          if (r.width < 8 || r.height < 8 || r.width > 48 || r.height > 48) return;
          if (r.bottom < hr.top - 40 || r.top > hr.bottom + 8) return;
          if (r.right > hr.left + 4) return;
          const hay = `${n.getAttribute('aria-label') || ''} ${n.getAttribute('title') || ''} ${n.className || ''}`.toLowerCase();
          if (/sdf|share|save|collapse|sidebar/.test(hay)) return;
          hits.push({ el: n as HTMLElement, x: r.x, hay });
        });
        p = p.parentElement;
      }
      hits.sort((a, b) => {
        const as = /export|csv|download/.test(a.hay) ? 1 : 0;
        const bs = /export|csv|download/.test(b.hay) ? 1 : 0;
        return bs - as || b.x - a.x;
      });
      let t = hits[0]?.el;
      if (!t) return null;
      if (t.tagName.toLowerCase() === 'svg') {
        t = (t.closest('button, a, [role="button"], oj-button') as HTMLElement) || t.parentElement || t;
      }
      t.click();
      return t.getAttribute('aria-label') || t.getAttribute('title') || String(t.className).slice(0, 80) || t.tagName;
    })
    .catch(() => null);
  if (clicked) return clicked;

  if (box) {
    await header.click({ position: { x: -22, y: Math.min(12, Math.round(box.height / 2)) }, force: true });
    return `click ${Math.round(box.x - 22)},${Math.round(box.y + Math.min(12, box.height / 2))} left of UNIQUE_KEY`;
  }
  return null;
}

async function previewHasRows(page: Page): Promise<boolean> {
  for (const f of page.frames()) {
    try {
      const ready = await f.evaluate(() => {
        const cells = document.querySelectorAll(
          '[role="gridcell"], [role="cell"], tbody td, oj-table td, [class*="grid-cell" i], [class*="ag-cell"]',
        );
        let n = 0;
        cells.forEach((el) => {
          if ((el.textContent || '').trim()) n++;
        });
        return n >= 4;
      });
      if (ready) return true;
    } catch {
      /* frame detached */
    }
  }
  return false;
}

async function readTotalRows(page: Page): Promise<number | null> {
  for (const f of page.frames()) {
    try {
      const n = await f.evaluate(() => {
        const m = document.body.innerText.match(/Total rows:\s*([\d,]+)/i);
        return m ? parseInt(m[1].replace(/,/g, ''), 10) : null;
      });
      if (n !== null) return n;
    } catch {
      /* frame detached */
    }
  }
  return null;
}

/**
 * SuiteAnalytics help drawers (videos, "Working with Linked Datasets", the blue "i"
 * panel) sit on the right and intercept clicks on Export / Share / Save.
 * Close or remove them. Do not press Escape — that also dismisses the Export menu.
 */
async function dismissOverlays(page: Page): Promise<void> {
  for (const f of page.frames()) {
    const closed = await f
      .evaluate(() => {
        const sels = [
          '[data-automation-id="AnalyticsVideosPopover"]',
          '.n-w-analytics-videos__popover',
          '[data-automation-id*="HelpPanel"]',
          '[data-automation-id*="Education"]',
        ];
        let removed = 0;
        for (const sel of sels) {
          document.querySelectorAll(sel).forEach((el) => {
            el.remove();
            removed++;
          });
        }

        const walk = (root: ParentNode | null, acc: HTMLElement[]) => {
          if (!root) return;
          root.querySelectorAll('*').forEach((el) => {
            acc.push(el as HTMLElement);
            if ((el as HTMLElement).shadowRoot) walk((el as HTMLElement).shadowRoot, acc);
          });
        };
        const els: HTMLElement[] = [];
        walk(document, els);
        const title = els
          .filter((el) => {
            const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
            return (
              t.length > 8 &&
              t.length < 1800 &&
              /working with linked datasets|analytics videos|suiteanalytics workbook/i.test(t) &&
              /linked datasets|calculated measures|data model basics|watch.*video/i.test(t)
            );
          })
          .sort((a, b) => (a.innerText || '').length - (b.innerText || '').length)[0];
        if (!title) return removed;

        let panel: HTMLElement = title;
        for (let i = 0; i < 14 && panel.parentElement; i++) {
          const p = panel.parentElement;
          const tag = p.tagName.toLowerCase();
          if (tag === 'body' || tag === 'html') break;
          panel = p as HTMLElement;
          const role = p.getAttribute('role') || '';
          const cls = `${p.className || ''} ${tag}`;
          if (
            /dialog|complementary|alertdialog/i.test(role) ||
            /popover|drawer|panel|flyout|help|coach|overlay|modal/i.test(cls)
          ) {
            break;
          }
          const r = p.getBoundingClientRect();
          if (r.width > 180 && r.width < 720 && r.height > 180) break;
        }

        const close =
          panel.querySelector<HTMLElement>(
            'button[aria-label*="close" i], [aria-label*="close" i], button[title*="close" i], [data-automation-id*="close" i]',
          ) ||
          [...panel.querySelectorAll('button')].find((b) => {
            const t = (b.innerText || b.getAttribute('aria-label') || '').trim();
            return t === '' || t === '×' || t === 'x' || /^close$/i.test(t);
          });
        if (close) {
          close.click();
          return removed + 1;
        }
        panel.remove();
        return removed + 1;
      })
      .catch(() => 0);
    if (closed) logLine('  dismissed a help overlay that was blocking the toolbar');
  }
}

/** Open the dataset Export dropdown and click Export data to CSV. */
async function openDatasetCsvMenu(page: Page, exportBtn: Locator): Promise<void> {
  // First click often starts the async export (button disables, "Export is in progress").
  // Do not click again after that — retries cancel the wait and look like a menu miss.
  logLine('  opening Export menu...');
  await page.bringToFront().catch(() => {});
  await exportBtn.click({ timeout: 10_000 }).catch(() => exportBtn.click({ timeout: 10_000, force: true }));
  if (await waitAndClickCsv(page, 8_000)) return;

  logLine('  Export menu not visible yet; opening via the toolbar control...');
  await openExportMenuInDom(page);
  if (await waitAndClickCsv(page, 5_000)) return;

  const box = await exportBtn.boundingBox().catch(() => null);
  if (box && !(await exportInProgress(page))) {
    logLine('  clicking Export caret...');
    await page.mouse.click(box.x + box.width - 6, box.y + box.height / 2);
    if (await waitAndClickCsv(page, 5_000)) return;
  }

  const hidden = await findCsvInDom(page, true, true);
  if (hidden) {
    logLine(`  clicked hidden CSV menu item (${hidden})`);
    return;
  }

  if (await exportInProgress(page)) {
    logLine('  Export is in progress — waiting for the file');
    return;
  }

  throw new Error('Clicked Export but the "Export data to CSV" menu item did not appear.');
}

async function waitAndClickCsv(page: Page, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await clickCsvIfPresent(page)) return true;
    if (await exportInProgress(page)) {
      logLine('  Export is in progress — waiting for the file');
      return true;
    }
    await page.waitForTimeout(250);
  }
  return exportInProgress(page);
}

async function exportInProgress(page: Page): Promise<boolean> {
  for (const f of page.frames()) {
    try {
      const t = f.getByText(/export is in progress/i).first();
      if ((await t.count()) > 0 && (await t.isVisible())) return true;
      const btn = f.getByRole('button', { name: /^\s*export\s*$/i }).first();
      if ((await btn.count()) > 0 && (await btn.isDisabled())) return true;
    } catch {
      /* frame detached */
    }
  }
  return false;
}

async function clickCsvIfPresent(page: Page): Promise<boolean> {
  const csvItem = await firstVisible(page, CSV_MENU_BUILDERS);
  if (csvItem) {
    logLine('  clicking Export data to CSV...');
    await csvItem.click({ timeout: 10_000, force: true }).catch(() => csvItem.dispatchEvent('click'));
    return true;
  }
  const viaDom = await findCsvInDom(page, true);
  if (viaDom) {
    logLine(`  clicked CSV control in the page DOM (${viaDom})`);
    return true;
  }
  return false;
}

async function openExportMenuInDom(page: Page): Promise<void> {
  for (const f of page.frames()) {
    const opened = await f
      .evaluate(() => {
        const walk = (root: ParentNode | null, acc: HTMLElement[]) => {
          if (!root) return;
          root.querySelectorAll('button, [role="button"], oj-menu-button, oj-button, oj-menu-select-many').forEach((el) => {
            acc.push(el as HTMLElement);
            if ((el as HTMLElement).shadowRoot) walk((el as HTMLElement).shadowRoot, acc);
          });
        };
        const buttons: HTMLElement[] = [];
        walk(document, buttons);
        const exp = buttons.find((el) => {
          const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
          if (!/^export$/i.test(t) && !/^export\s*▼?$/i.test(t)) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.top < 280;
        }) as (HTMLElement & { open?: () => void }) | undefined;
        if (!exp) return false;
        if (typeof exp.open === 'function') {
          exp.open();
          return true;
        }
        exp.click();
        return true;
      })
      .catch(() => false);
    if (opened) return;
  }
}

async function findCsvInDom(page: Page, click: boolean, allowHidden = false): Promise<string | null> {
  for (const f of page.frames()) {
    try {
      const found = await f.evaluate(
        ({ shouldClick, hiddenOk }) => {
          const walk = (root: ParentNode | null, acc: Element[]) => {
            if (!root) return;
            root.querySelectorAll('*').forEach((el) => {
              acc.push(el);
              const sr = (el as HTMLElement).shadowRoot;
              if (sr) walk(sr, acc);
            });
          };
          const els: Element[] = [];
          walk(document, els);
          const matches = els.filter((el) => {
            const t = ((el as HTMLElement).innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
            if (t.length > 48 || /sdf/i.test(t) || !/export (data )?to csv/i.test(t)) return false;
            if (hiddenOk) return true;
            const r = el.getBoundingClientRect();
            const st = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
          }) as HTMLElement[];
          matches.sort((a, b) => {
            const ta = (a.innerText || a.textContent || '').length;
            const tb = (b.innerText || b.textContent || '').length;
            return ta - tb;
          });
          const match = matches[0];
          if (!match) return null;
          if (shouldClick) match.click();
          return (match.innerText || match.textContent || '').replace(/\s+/g, ' ').trim();
        },
        { shouldClick: click, hiddenOk: allowHidden },
      );
      if (found) return found;
    } catch {
      /* frame detached */
    }
  }
  return null;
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
  const jsonPath = filePath.replace(/\.csv$/i, `${suffix}.json`);
  const dump: unknown[] = [];
  for (const f of page.frames()) {
    try {
      const items = await f.evaluate(() => {
        const res: Record<string, unknown>[] = [];
        document.querySelectorAll('button, a, [role="button"], [role="menuitem"], [aria-label], [title], oj-menu-button, oj-option, oj-menu').forEach((el) => {
          const text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
          const r = (el as HTMLElement).getBoundingClientRect();
          const hay = `${text} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''} ${el.tagName}`.toLowerCase();
          const tinyToolbar = r.width > 8 && r.width < 42 && r.height > 8 && r.height < 42 && r.top > 180 && r.top < 420;
          if (!tinyToolbar && !/export|csv|share|save|create new workbook/.test(hay)) return;
          res.push({
            tag: el.tagName.toLowerCase(),
            text,
            aria: el.getAttribute('aria-label'),
            expanded: el.getAttribute('aria-expanded'),
            disabled: (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled'),
            x: Math.round(r.x),
            y: Math.round(r.y),
            w: Math.round(r.width),
            h: Math.round(r.height),
          });
        });
        return res;
      });
      dump.push({ frame: f.url().slice(0, 80), items });
    } catch {
      /* frame detached */
    }
  }
  try {
    fs.writeFileSync(jsonPath, JSON.stringify(dump, null, 2));
  } catch {
    /* debug aid only */
  }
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
