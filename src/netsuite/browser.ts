import fs from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { netsuite, PATHS } from '../config';
import { logLine } from '../logger';

export interface Session {
  browser: Browser;
  context: BrowserContext;
  page: Page;
}

/** Launch a browser and a context seeded with the saved login session (if any). */
export async function openSession(opts: { headless?: boolean } = {}): Promise<Session> {
  const headless = opts.headless ?? true;
  const channel = netsuite.browserChannel || undefined;
  logLine(channel ? `Using ${channel} for NetSuite` : 'Using bundled Chromium for NetSuite');
  const browser = await chromium.launch({ 
    headless, 
    channel,
    // window-position: Edge's new-headless mode can still flash a blank black window
    // on Windows — park it off-screen so the user never sees it.
    args: headless
      ? ['--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage']
      : ['--start-maximized']
  });
  const storageState = fs.existsSync(PATHS.authState) ? PATHS.authState : undefined;
  const context = await browser.newContext({
    acceptDownloads: true,
    storageState,
    viewport: headless ? undefined : null,
  });
  const page = await context.newPage();
  return { browser, context, page };
}

/** Persist the current cookies/localStorage back to auth/state.json. */
export async function saveStorageState(context: BrowserContext): Promise<void> {
  await context.storageState({ path: PATHS.authState });
}

export async function closeSession(session: Session): Promise<void> {
  await forceCloseSession(session);
}

/**
 * Close the Playwright session quickly. A normal context.close() can hang forever
 * while a CSV download is pending — that's what left Cancel looking like a no-op.
 */
export async function forceCloseSession(session?: Session): Promise<void> {
  if (!session) return;
  const proc = (session.browser as unknown as { process?: () => { pid?: number } | null }).process?.();
  const pid = proc?.pid;
  await Promise.race([
    (async () => {
      await session.context.close().catch(() => {});
      await session.browser.close().catch(() => {});
    })(),
    new Promise<void>((resolve) => setTimeout(resolve, 2000)),
  ]);
  if (pid) {
    try {
      process.kill(pid);
    } catch {
      /* already gone */
    }
  }
}

/** How long we wait for a NetSuite CSV download to start, and then to finish saving. */
export const DOWNLOAD_TIMEOUT_MS = 15 * 60 * 1000;

async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Run `trigger` (e.g. a button click) and capture the resulting browser download,
 * saving it to `savePath`. Downloads are deleted when the context closes, so we
 * must saveAs immediately. Always uses a finite timeout — `timeout: 0` waits forever
 * and is what made imports look locked up when NetSuite never started a download.
 */
export async function captureDownload(
  page: Page,
  trigger: () => Promise<void>,
  savePath: string,
  timeoutMs = DOWNLOAD_TIMEOUT_MS,
): Promise<void> {
  const started = Date.now();
  const secs = () => Math.round((Date.now() - started) / 1000);
  logLine(`  waiting for CSV download (up to ${Math.round(timeoutMs / 1000)}s)...`);
  const heartbeat = setInterval(() => {
    logLine(`  still waiting for download... ${secs()}s`);
  }, 15_000);

  try {
    const downloadPromise = page
      .context()
      .waitForEvent('download', { timeout: timeoutMs })
      .then(async (download) => {
        logLine(`  download started after ${secs()}s; saving file...`);
        await withTimeout(
          download.saveAs(savePath),
          timeoutMs,
          `Timed out after ${Math.round(timeoutMs / 1000)}s while saving the downloaded CSV.`,
        );
      });
    const responsePromise = page
      .waitForResponse((res) => {
        const ct = (res.headers()['content-type'] || '').toLowerCase();
        const cd = (res.headers()['content-disposition'] || '').toLowerCase();
        if (!res.ok() || !cd.includes('attachment')) return false;
        return cd.includes('csv') || ct.includes('csv') || ct.includes('octet-stream') || ct.includes('spreadsheet');
      }, { timeout: timeoutMs })
      .then(async (res) => {
        logLine(`  export response after ${secs()}s; saving file...`);
        const body = await res.body();
        if (body.length < 8) throw new Error('Export response was empty');
        fs.writeFileSync(savePath, body);
      });
    try {
      await trigger();
      const inProg = await page.getByText(/export is in progress/i).first().isVisible().catch(() => false);
      if (inProg) logLine('  Export is in progress — NetSuite is building the file');
    } catch (e) {
      const inProgress = await page
        .getByText(/export is in progress/i)
        .first()
        .isVisible()
        .catch(() => false);
      if (!inProgress) throw e;
      logLine('  Export is in progress — waiting for the file instead of retrying the menu');
    }

    let stopNotify = false;
    const notify = (async () => {
      while (!stopNotify) {
        await clickExportReadyIfPresent(page);
        await page.waitForTimeout(1_000);
      }
    })();
    try {
      await Promise.race([downloadPromise, responsePromise]);
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      throw new Error(
        `CSV download did not start within ${Math.round(timeoutMs / 1000)}s after clicking Export. ` +
          `NetSuite may still be preparing the file, or the export click did not trigger a download. ${detail}`,
      );
    } finally {
      stopNotify = true;
      await notify.catch(() => {});
    }
  } finally {
    clearInterval(heartbeat);
  }
}

/** SuiteAnalytics posts a "file is ready" toast/notification with a Download link. */
async function clickExportReadyIfPresent(page: Page): Promise<void> {
  for (const f of page.frames()) {
    try {
      const ready = f.getByText(/your (csv )?(file|export) is ready|export is ready|ready to download/i).first();
      if ((await ready.count()) === 0 || !(await ready.isVisible())) continue;
      const link = f.getByRole('link', { name: /download/i }).or(f.getByRole('button', { name: /download/i })).first();
      logLine('  export-ready notification — clicking download');
      if ((await link.count()) > 0) await link.click({ timeout: 5_000 }).catch(() => ready.click());
      else await ready.click();
      return;
    } catch {
      /* frame detached */
    }
  }
}
