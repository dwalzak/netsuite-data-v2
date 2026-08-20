import fs from 'node:fs';
import path from 'node:path';
import { openSession, closeSession } from './netsuite/browser';
import { ensureAuthenticated } from './netsuite/session';
import { getSource } from './registry';
import { PATHS } from './config';
import { sourceUrl } from './netsuite/extract';

/**
 * Diagnostic: open a source's page (or any URL) and dump every export/CSV/download-related
 * element (across all frames) with its tag, text, aria-label, title, id, classes, and position
 * to data/inspect.json, plus a full-page screenshot to data/inspect.png. Used to find the exact
 * selector for the SuiteQL Query Tool's "Export Results" control without guessing.
 */
export async function inspect(idOrUrl: string): Promise<void> {
  const src = getSource(idOrUrl);
  const url = src ? sourceUrl(src) : idOrUrl;
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('Pass a source id, or a full URL directly.');
  }

  const session = await openSession({ headless: true });
  try {
    await ensureAuthenticated(session.context, session.page);
    await session.page.goto(url, { waitUntil: 'domcontentloaded' });
    await session.page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => {});
    await session.page.waitForTimeout(4000);

    const all: unknown[] = [];
    for (const f of session.page.frames()) {
      const items = await f
        .evaluate(() => {
          const res: Record<string, unknown>[] = [];
          const els = document.querySelectorAll(
            'button, a, [role="button"], [data-widget="Button"], [aria-label], [title], [data-automation-id]',
          );
          els.forEach((el) => {
            const text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
            const aria = el.getAttribute('aria-label') || '';
            const title = el.getAttribute('title') || '';
            const cls = el.getAttribute('class') || '';
            const dataAuto = el.getAttribute('data-automation-id') || '';
            const id = el.getAttribute('id') || '';
            const hay = `${text} ${aria} ${title} ${cls} ${dataAuto} ${id}`.toLowerCase();
            if (/export|csv|download|\.xls|spreadsheet/.test(hay)) {
              const r = (el as HTMLElement).getBoundingClientRect();
              res.push({
                tag: el.tagName.toLowerCase(),
                text,
                aria,
                title,
                id,
                dataAuto,
                cls: cls.slice(0, 110),
                x: Math.round(r.x),
                y: Math.round(r.y),
                w: Math.round(r.width),
                h: Math.round(r.height),
                visible: r.width > 0 && r.height > 0,
              });
            }
          });
          return res;
        })
        .catch(() => [] as Record<string, unknown>[]);
      for (const it of items) all.push({ frame: f.url().slice(0, 70), ...it });
    }

    fs.writeFileSync(path.join(PATHS.data, 'inspect.json'), JSON.stringify(all, null, 2));
    await session.page.screenshot({ path: path.join(PATHS.data, 'inspect.png'), fullPage: true }).catch(() => {});
    console.log(`Wrote ${all.length} export-related candidate(s) to data/inspect.json (+ data/inspect.png).`);
  } finally {
    await closeSession(session);
  }
}
