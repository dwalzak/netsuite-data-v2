/** Dump saved search 5815: title, criteria text, and result rows. */
import fs from 'node:fs';
import path from 'node:path';
import { openSession, closeSession } from '../src/netsuite/browser';
import { ensureAuthenticated, switchRole } from '../src/netsuite/session';
import { netsuite, PATHS } from '../src/config';

const ROLE = process.env.NS_ROLE || '1004';
const resultsUrl =
  `${netsuite.baseUrl}/app/common/search/searchresults.nl?searchid=5815`;
const editUrl = `${netsuite.baseUrl}/app/common/search/search.nl?cu=T&e=T&id=5815`;

const session = await openSession({ headless: true });
try {
  await ensureAuthenticated(session.context, session.page);
  await switchRole(session.page, ROLE);

  await session.page.goto(editUrl, { waitUntil: 'domcontentloaded' });
  await session.page.waitForLoadState('networkidle').catch(() => {});
  await session.page.waitForTimeout(2000);
  const edit = await session.page.evaluate(() => {
    const text = (document.body.innerText || '').replace(/\s+/g, ' ').trim();
    const title = document.title;
    const criteria = [...document.querySelectorAll('table, .uir-search-criteria, #criteria')]
      .map((el) => (el as HTMLElement).innerText.replace(/\s+/g, ' ').trim())
      .filter((t) => /system note|new value|closed|project|date/i.test(t))
      .sort((a, b) => a.length - b.length)
      .slice(0, 8);
    return { title, text: text.slice(0, 4000), criteria };
  });
  await session.page.screenshot({ path: path.join(PATHS.data, 'search-5815-edit.png'), fullPage: true }).catch(() => {});

  await session.page.goto(resultsUrl, { waitUntil: 'domcontentloaded' });
  await session.page.waitForLoadState('networkidle').catch(() => {});
  await session.page.waitForTimeout(2500);
  const results = await session.page.evaluate(() => {
    const tables = [...document.querySelectorAll('table')];
    let best: string[][] = [];
    for (const table of tables) {
      const rows: string[][] = [];
      table.querySelectorAll('tr').forEach((tr) => {
        const cells = [...tr.querySelectorAll('th,td')].map((c) =>
          (c.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        );
        if (cells.some((c) => c) && cells.length < 20) rows.push(cells);
      });
      const hdr = (rows[0] || []).join(' ').toLowerCase();
      if (rows.length > best.length && /date|value|project|name|status|note/i.test(hdr) && !/function\(/.test(hdr)) {
        best = rows;
      }
    }
    return {
      title: document.title,
      url: location.href,
      stamp: (document.body.innerText || '').match(/[\d,]+\s+results?/i)?.[0] || '',
      rows: best.slice(0, 25),
    };
  });
  await session.page.screenshot({ path: path.join(PATHS.data, 'search-5815.png'), fullPage: true }).catch(() => {});

  const out = path.join(PATHS.data, 'search-5815.json');
  fs.writeFileSync(out, JSON.stringify({ edit, results }, null, 2));
  console.log(results.title, results.stamp);
  if (results.rows[0]) console.log(results.rows[0].join(' | '));
  for (const r of results.rows.slice(1, 15)) console.log(r.join(' | '));
  console.log('wrote', out);
} finally {
  await closeSession(session);
}
