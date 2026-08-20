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
  const browser = await chromium.launch({ 
    headless, 
    channel,
    // window-position: Edge's new-headless mode can still flash a blank black window
    // on Windows — park it off-screen so the user never sees it.
    args: headless
      ? ['--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--window-position=-32000,-32000']
      : []
  });
  const storageState = fs.existsSync(PATHS.authState) ? PATHS.authState : undefined;
  const context = await browser.newContext({ acceptDownloads: true, storageState });
  const page = await context.newPage();
  return { browser, context, page };
}

/** Persist the current cookies/localStorage back to auth/state.json. */
export async function saveStorageState(context: BrowserContext): Promise<void> {
  await context.storageState({ path: PATHS.authState });
}

export async function closeSession(session: Session): Promise<void> {
  await session.context.close().catch(() => {});
  await session.browser.close().catch(() => {});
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
    const downloadPromise = page.waitForEvent('download', { timeout: timeoutMs });
    await trigger();
    let download;
    try {
      download = await downloadPromise;
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      throw new Error(
        `CSV download did not start within ${Math.round(timeoutMs / 1000)}s after clicking Export. ` +
          `NetSuite may still be preparing the file, or the export click did not trigger a download. ${detail}`,
      );
    }
    logLine(`  download started after ${secs()}s; saving file...`);
    await withTimeout(
      download.saveAs(savePath),
      timeoutMs,
      `Timed out after ${Math.round(timeoutMs / 1000)}s while saving the downloaded CSV.`,
    );
  } finally {
    clearInterval(heartbeat);
  }
}
