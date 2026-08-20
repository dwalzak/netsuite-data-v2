import { netsuite, ensureDirs } from './config';
import { openSession, saveStorageState, closeSession } from './netsuite/browser';
import { isLoggedIn } from './netsuite/session';
import { logLine } from './logger';

/**
 * Interactive login. Opens a real browser window (reusing any saved session / "trust this device"
 * cookie) so you can enter credentials + 2FA, then auto-detects success and saves the session.
 * No console interaction required, so it works from both the CLI and the desktop app's Log in button.
 */
export async function login(): Promise<void> {
  ensureDirs();
  const url = netsuite.baseUrl; // throws a friendly error if the account id is unset
  logLine('Login: opening a browser window — sign in, and tick "trust this device".');

  const session = await openSession({ headless: false });
  try {
    await session.page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {});

    // Pre-fill the email field if present.
    if (netsuite.email) {
      for (const sel of ['#email', 'input[name="email"]', '#userName', 'input[type="email"]']) {
        const el = session.page.locator(sel).first();
        if (await el.count().catch(() => 0)) {
          await el.fill(netsuite.email).catch(() => {});
          break;
        }
      }
    }

    // Wait (up to 5 minutes) for you to finish signing in.
    const deadline = Date.now() + 300_000;
    let ok = false;
    while (Date.now() < deadline) {
      if (await isLoggedIn(session.page).catch(() => false)) {
        ok = true;
        break;
      }
      await session.page.waitForTimeout(1500);
    }
    if (!ok) throw new Error('Login timed out after 5 minutes. Please try again.');

    await saveStorageState(session.context);
    logLine('Login: session saved. You can run extractions now.');
  } finally {
    await closeSession(session);
  }
}
