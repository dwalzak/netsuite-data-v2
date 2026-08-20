import type { BrowserContext, Page } from 'playwright';
import { netsuite } from '../config';
import { saveStorageState } from './browser';

/**
 * Make sure the context is logged in to NetSuite. If the saved session is still
 * valid we return immediately. Otherwise, if NETSUITE_PASSWORD is set, we re-login
 * with email+password (2FA is skipped by the saved "trust this device" cookie).
 * If no password is configured, we throw and ask the user to run `npm run login`.
 */
export async function ensureAuthenticated(context: BrowserContext, page: Page): Promise<void> {
  await page.goto(netsuite.baseUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
  if (await isLoggedIn(page)) return;

  if (!netsuite.password) {
    throw new Error(
      'NetSuite session is expired or missing. Run `npm run login` to sign in again ' +
        '(or set NETSUITE_PASSWORD in .env to enable automatic re-login).',
    );
  }

  await performLogin(page);

  if (!(await isLoggedIn(page))) {
    throw new Error(
      'Automatic re-login failed. The "trust this device" window may have expired and 2FA is ' +
        'being required again — run `npm run login` to re-establish the session.',
    );
  }
  await saveStorageState(context);
}

/**
 * Switch the session to a different NetSuite role (roles are subsidiary-scoped,
 * so this is how one login pulls data for multiple subsidiaries).
 */
export async function switchRole(page: Page, roleId: string): Promise<void> {
  const base = netsuite.baseUrl.replace(/\/+$/, '');
  // changerole.nl wants a composite id (account~user~role~N), so read the real
  // link out of the home page's role menu instead of guessing it.
  await page.goto(`${base}/app/center/card.nl?sc=-29`, { waitUntil: 'domcontentloaded' });
  // The role menu (and its changerole links) is injected asynchronously — poll for it.
  let urls: string[] = [];
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const html = await page.content();
    urls = html.match(/\/app\/login\/secure\/changerole\.nl\?id=[^"'\s\\]+/gi) || [];
    if (urls.length > 0) break;
    await page.waitForTimeout(1_000);
  }
  const target = urls
    .map((u) => u.replace(/&amp;/g, '&'))
    .find((u) => decodeURIComponent(u).includes(`~${roleId}~`));
  if (!target) {
    const found = [...new Set(urls.map((u) => decodeURIComponent(u)))].join(', ') || 'none';
    throw new Error(
      `Role ${roleId} not found in this login's Change Roles menu (available: ${found}).`,
    );
  }
  await page.goto(base + target, { waitUntil: 'domcontentloaded' });
  await page.waitForURL(/\.netsuite\.com\/app\//i, { timeout: 60_000 }).catch(() => {});
  if (!(await isLoggedIn(page)) || /changerole\.nl/i.test(page.url())) {
    throw new Error(`Failed to switch to role ${roleId} — NetSuite did not complete the role change.`);
  }
}

export async function isLoggedIn(page: Page): Promise<boolean> {
  const url = page.url();
  if (/login|loginchallenge/i.test(url)) return false;
  const pw = page.locator('input[type="password"]').first();
  if ((await pw.count().catch(() => 0)) > 0 && (await pw.isVisible().catch(() => false))) return false;
  return /\.netsuite\.com\/app\//i.test(url) || /app\.netsuite\.com/i.test(url);
}

async function performLogin(page: Page): Promise<void> {
  await fillFirst(
    page,
    ['#email', 'input[name="email"]', '#userName', 'input[type="email"]'],
    netsuite.email,
  );
  await fillFirst(
    page,
    ['#password', 'input[name="password"]', 'input[type="password"]'],
    netsuite.password,
  );
  await clickFirst(page, [
    '#login-submit',
    'button[type="submit"]',
    'input[type="submit"]',
    '#submitButton',
    'button:has-text("Log In")',
  ]);
  await page.waitForURL(/\.netsuite\.com\/app\//i, { timeout: 60_000 }).catch(() => {});
}

async function fillFirst(page: Page, selectors: string[], value: string): Promise<void> {
  for (const sel of selectors) {
    const el = page.locator(sel).first();
    if ((await el.count().catch(() => 0)) > 0) {
      await el.fill(value).catch(() => {});
      return;
    }
  }
  throw new Error(
    `Login: no input matched ${selectors.join(', ')} — these selectors may need adjusting for your tenant.`,
  );
}

async function clickFirst(page: Page, selectors: string[]): Promise<void> {
  for (const sel of selectors) {
    const el = page.locator(sel).first();
    if ((await el.count().catch(() => 0)) > 0) {
      await el.click().catch(() => {});
      return;
    }
  }
  throw new Error(`Login: no submit control matched ${selectors.join(', ')}.`);
}
