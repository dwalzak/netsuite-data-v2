import fs from 'node:fs';
import type { Frame, Page } from 'playwright';
import { netsuite } from '../config';
import type { Source } from '../types';
import { countCsvRows, type ExtractResult } from './result';

/**
 * Accept either a bare search id ("5721", "customsearch_x") or a full NetSuite
 * results URL pasted from the browser, and return just the search id. This mirrors
 * how the workbook source accepts a pasted URL.
 */
export function parseSearchId(input: string): string {
  const raw = (input ?? '').trim();
  if (/searchid=/i.test(raw)) {
    const m = raw.match(/[?&]searchid=([^&#]+)/i);
    if (m) return decodeURIComponent(m[1]);
  }
  return raw;
}

export function resultsUrl(searchId: string): string {
  return `${netsuite.baseUrl}/app/common/search/searchresults.nl?searchid=${encodeURIComponent(
    parseSearchId(searchId),
  )}&saverun=T&whence=`;
}

/**
 * Run a saved search and capture its CSV export. NetSuite's results page exposes a
 * `footer_actions_form` plus an `appendFormDataToURL` helper; we use them to build the
 * `csv=Export` URL and fetch it from inside the authenticated page (same-origin cookies).
 * This mirrors NetSuite's own Export button. The numeric internal search id is expected.
 */
export async function extractSavedSearch(
  page: Page,
  source: Source,
  filePath: string,
): Promise<ExtractResult> {
  await page.goto(resultsUrl(source.netsuiteId!), { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle').catch(() => {});

  const frame = await findResultsFrame(page);
  if (!frame) {
    throw new Error(
      `Couldn't find the results export form for saved search "${parseSearchId(source.netsuiteId!)}". ` +
        `Use the numeric internal search id (or paste the full results URL) and confirm your role can run + export this search.`,
    );
  }

  const csv = await frame.evaluate(async () => {
    const form = document.getElementById('footer_actions_form') as HTMLFormElement | null;
    if (!form) throw new Error('footer_actions_form not found');
    const action = form.getAttribute('action') || '';
    const w = window as unknown as { appendFormDataToURL?: (u: string) => string };
    let url = typeof w.appendFormDataToURL === 'function' ? w.appendFormDataToURL(action) : action;
    url = url.replace('csv=HTML', 'csv=Export').replace('OfficeXML=T', 'OfficeXML=F');
    if (!/[?&]csv=Export\b/.test(url)) url += (url.includes('?') ? '&' : '?') + 'csv=Export';
    const res = await fetch(url, { credentials: 'include', signal: AbortSignal.timeout(15 * 60 * 1000) });
    if (!res.ok) throw new Error('CSV export request failed with HTTP ' + res.status);
    return res.text();
  });

  fs.writeFileSync(filePath, csv, 'utf8');
  return { filePath, rowCount: countCsvRows(csv), format: 'csv' };
}

async function findResultsFrame(page: Page): Promise<Frame | null> {
  for (const f of page.frames()) {
    const el = await f.$('#footer_actions_form').catch(() => null);
    if (el) return f;
  }
  return null;
}
