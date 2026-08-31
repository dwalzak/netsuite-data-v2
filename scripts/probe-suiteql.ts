/**
 * One-off SuiteQL probe: paste a query into script 3850, Run, print the results table.
 * Usage: npx tsx scripts/probe-suiteql.ts "SELECT ..."
 */
import fs from 'node:fs';
import path from 'node:path';
import { openSession, closeSession } from '../src/netsuite/browser';
import { ensureAuthenticated, switchRole } from '../src/netsuite/session';
import { netsuite, PATHS } from '../src/config';

const ROLE = process.env.NS_ROLE || '1004';
const TIMEOUT_MS = Number(process.env.PROBE_TIMEOUT_MS) || 180_000;
const argFiles = process.argv.slice(2).filter((p) => fs.existsSync(p));
const argPath = process.argv[2] || '';
const argSql = argFiles.length
  ? ''
  : fs.existsSync(argPath)
    ? fs.readFileSync(argPath, 'utf8')
    : process.argv.slice(2).join(' ').trim();
const JOBS = `'25.24964','26.26433','26.27079','26.27939','26.28242','26.28772',
  '26.29017','26.30702','26.30745','26.31027','26.31367','26.31610',
  '26.31633','26.31706','26.31735','26.31794','26.31998','26.32103',
  '26.32259','26.32543','26.32606','26.32917','26.32940','26.33120',
  '26.33199','26.33451','26.33485','26.33535','26.33595','26.33717',
  '26.37729','26.37862','26.37935','26.38337','26.38456','26.38559'`;

// Monthly: scripts/jobs-monthly-margins.sql. All-time: scripts/aug-jobs-alltime.sql.
// Do not drop: id, project_number, project_name, status, customer, customer_entity,
// customer_name, salesrep_id, salesrep, closed_date, cogs, grni, cost, revenue, margin.
const DISCOVERY: { name: string; sql: string }[] = [
  {
    name: 'jobs-monthly-margins',
    sql: `SELECT
  x.period_name,
  x.id,
  x.project_number,
  x.project_name,
  x.status,
  x.customer,
  x.customer_entity,
  x.customer_name,
  x.salesrep_id,
  x.salesrep,
  CASE WHEN x.status = 'Closed' THEN cls.closed_date ELSE NULL END AS closed_date,
  x.cogs,
  x.grni,
  x.cost,
  x.revenue,
  x.revenue - x.cost AS margin,
  CASE
    WHEN x.revenue = 0 THEN 0
    ELSE (x.revenue - x.cost) / x.revenue
  END AS gp_pct
FROM (
  SELECT
    ap.periodname AS period_name,
    j.id,
    j.entityid AS project_number,
    j.companyname AS project_name,
    CASE
      WHEN j.entitystatus = 1 THEN 'Closed'
      WHEN j.entitystatus = 2 THEN 'In Progress'
      ELSE 'Other'
    END AS status,
    j.customer,
    cust.entityid AS customer_entity,
    cust.companyname AS customer_name,
    cust.salesrep AS salesrep_id,
    (e.firstname || ' ') || e.lastname AS salesrep,
    NVL(SUM(CASE
      WHEN a.acctnumber LIKE '5%' AND a.acctnumber <> '502900' AND t.type <> 'ItemRcpt' THEN tal.amount
      ELSE 0
    END), 0) AS cogs,
    NVL(SUM(CASE WHEN a.acctnumber = '239000' THEN tal.amount ELSE 0 END), 0) AS grni,
    CASE
      WHEN NVL(SUM(CASE
        WHEN a.acctnumber LIKE '5%' AND a.acctnumber <> '502900' AND t.type <> 'ItemRcpt' THEN tal.amount
        ELSE 0
      END), 0) > 0.01
      THEN NVL(SUM(CASE
        WHEN a.acctnumber LIKE '5%' AND a.acctnumber <> '502900' AND t.type <> 'ItemRcpt' THEN tal.amount
        ELSE 0
      END), 0)
      ELSE NVL(SUM(CASE WHEN a.acctnumber = '239000' THEN tal.amount ELSE 0 END), 0)
    END AS cost,
    -NVL(SUM(CASE WHEN a.acctnumber LIKE '4%' THEN tal.amount ELSE 0 END), 0) AS revenue
  FROM transaction t
  INNER JOIN accountingperiod ap ON ap.id = t.postingperiod
  INNER JOIN transactionline tl ON tl.transaction = t.id
  INNER JOIN job j ON j.id = tl.entity
  INNER JOIN transactionaccountingline tal
    ON tal.transaction = t.id
   AND tal.transactionline = tl.id
   AND tal.posting = 'T'
  INNER JOIN account a ON a.id = tal.account
  LEFT JOIN customer cust ON cust.id = j.customer
  LEFT JOIN employee e ON e.id = cust.salesrep
  WHERE ap.periodname = 'Aug 2026'
    AND (
      a.acctnumber LIKE '4%'
      OR (a.acctnumber LIKE '5%' AND a.acctnumber <> '502900' AND t.type <> 'ItemRcpt')
      OR a.acctnumber = '239000'
    )
  GROUP BY
    ap.periodname,
    j.id,
    j.entityid,
    j.companyname,
    j.entitystatus,
    j.customer,
    cust.entityid,
    cust.companyname,
    cust.salesrep,
    e.firstname,
    e.lastname
  HAVING
    SUM(CASE WHEN a.acctnumber LIKE '4%' THEN tal.amount ELSE 0 END) <> 0
    OR SUM(CASE
      WHEN a.acctnumber LIKE '5%' AND a.acctnumber <> '502900' AND t.type <> 'ItemRcpt' THEN tal.amount
      ELSE 0
    END) <> 0
) x
LEFT JOIN (
  SELECT sn.recordid, MAX(sn.date) AS closed_date
  FROM systemnote sn
  WHERE sn.recordtypeid = -9
    AND sn.field = 'CUSTJOB.KENTITYSTATUS'
    AND sn.newvalue = 'PROJECT-Closed'
  GROUP BY sn.recordid
) cls ON cls.recordid = x.id
ORDER BY x.project_number`,
  },
]

const queries = argFiles.length
  ? argFiles.map((p) => ({ name: path.basename(p), sql: fs.readFileSync(p, 'utf8') }))
  : argSql
    ? [{ name: 'adhoc', sql: argSql }]
    : DISCOVERY;
const url = `${netsuite.baseUrl}/app/site/hosting/scriptlet.nl?script=${netsuite.suiteqlScriptId}&deploy=${netsuite.suiteqlDeployId}`;

async function paste(page: import('playwright').Page, query: string): Promise<void> {
  for (const f of page.frames()) {
    const how = await f
      .evaluate((q) => {
        const w = window as unknown as {
          editor?: { setValue?: (s: string) => void };
          queryEditor?: { setValue?: (s: string) => void };
        };
        if (typeof w.editor?.setValue === 'function') {
          w.editor.setValue(q);
          return 'editor';
        }
        if (typeof w.queryEditor?.setValue === 'function') {
          w.queryEditor.setValue(q);
          return 'queryEditor';
        }
        const cm = document.querySelector('.CodeMirror') as
          | (HTMLElement & { CodeMirror?: { setValue: (s: string) => void } })
          | null;
        if (cm?.CodeMirror) {
          cm.CodeMirror.setValue(q);
          return 'codemirror';
        }
        const ace = document.querySelector('.ace_editor') as
          | (HTMLElement & { env?: { editor?: { setValue: (s: string, c: number) => void } } })
          | null;
        if (ace?.env?.editor) {
          ace.env.editor.setValue(q, -1);
          return 'ace';
        }
        const ta = document.querySelector<HTMLTextAreaElement>(
          'textarea#query, textarea[name="query"], #sqlQuery, textarea',
        );
        if (ta) {
          ta.value = q;
          ta.dispatchEvent(new Event('input', { bubbles: true }));
          return 'textarea';
        }
        return null;
      }, query)
      .catch(() => null);
    if (how) {
      console.log(`pasted via ${how}`);
      return;
    }
  }
  throw new Error('SuiteQL editor not found');
}

async function scrape(page: import('playwright').Page): Promise<{ error?: string; rows: string[][]; stamp: string }> {
  for (const f of page.frames()) {
    const data = await f
      .evaluate(() => {
        const body = document.body.innerText || '';
        const err = body.match(
          /Query Error[\s\S]{0,1200}?Ready|Query Error[:\s][^\n]{0,800}|SSS_[A-Z0-9_]+[^\n]{0,300}|Search error[^\n]{0,300}|Invalid[^\n]{0,200}|Unknown identifier[^\n]{0,200}/i,
        );
        const stamp = body.match(/retrieved\s+[\d,]+\s+rows[^\n]{0,48}/i)?.[0] || '';
        const jsonTab = [...document.querySelectorAll('button, a, [role="tab"]')].find((el) =>
          /^\s*json\s*$/i.test((el.textContent || '').trim()),
        ) as HTMLElement | undefined;
        if (jsonTab) jsonTab.click();
        const pres = [...document.querySelectorAll('pre, textarea, code')].map((el) => (el.textContent || '').trim());
        const jsonTxt = pres.find((t) => t.startsWith('[') || t.startsWith('{')) || '';
        const rows: string[][] = [];
        if (jsonTxt) {
          try {
            const parsed = JSON.parse(jsonTxt);
            const arr = Array.isArray(parsed) ? parsed : parsed.items || parsed.results || [];
            if (arr[0] && typeof arr[0] === 'object') {
              const keys = Object.keys(arr[0]);
              rows.push(keys);
              for (const item of arr) rows.push(keys.map((k) => String((item as Record<string, unknown>)[k] ?? '')));
            }
          } catch {
            /* ignore */
          }
        }
        if (rows.length < 2) {
          for (const table of document.querySelectorAll('table')) {
            const r: string[][] = [];
            table.querySelectorAll('tr').forEach((tr) => {
              const cells = [...tr.querySelectorAll('th,td')].map((c) =>
                (c.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
              );
              if (cells.some((c) => c) && cells.length < 30) r.push(cells);
            });
            const hdr = (r[0] || []).join(' ').toLowerCase();
            if (r.length >= 2 && /id|entity|status|name|amount/.test(hdr) && !/function\(/.test(hdr)) {
              rows.push(...r);
              break;
            }
          }
        }
        const extra =
          body.match(/\]:[^\n]{0,300}near:[^\n]{0,200}/i)?.[0] ||
          body.match(/syntax error[^\n]{0,300}/i)?.[0] ||
          body.match(/Invalid or unsupported[^\n]{0,200}/i)?.[0] ||
          body.match(/Failed to parse[\s\S]{0,200}/i)?.[0] ||
          err?.[0];
        return { error: extra, rows, stamp };
      })
      .catch(() => null);
    if (data && (data.stamp || data.error || data.rows.length > 1)) return data;
  }
  return { rows: [], stamp: '' };
}

async function main(): Promise<void> {
  const session = await openSession({ headless: true });
  try {
    await ensureAuthenticated(session.context, session.page);
    await switchRole(session.page, ROLE);
    await session.page.goto(url, { waitUntil: 'domcontentloaded' });
    await session.page.waitForLoadState('networkidle').catch(() => {});
    await session.page.waitForTimeout(1500);
    const run = session.page.locator('#runButton').first();
    if ((await run.count()) === 0) throw new Error('Run button not found');
    const all: { name: string; sql: string; stamp: string; error?: string; rows: string[][] }[] = [];
    for (const q of queries) {
      console.log(`\n=== ${q.name} ===`);
      await paste(session.page, q.sql);
      const before = (await scrape(session.page)).stamp;
      await run.click({ timeout: TIMEOUT_MS });
      const started = Date.now();
      let last = { rows: [] as string[][], stamp: '', error: undefined as string | undefined };
      while (Date.now() - started < TIMEOUT_MS) {
        last = await scrape(session.page);
        const running = await run.isDisabled().catch(() => false);
        if (last.error && !running && Date.now() - started > 800) break;
        if (last.stamp && last.stamp !== before && !running) {
          await session.page.waitForTimeout(500);
          last = await scrape(session.page);
          break;
        }
        await session.page.waitForTimeout(400);
      }
      all.push({ name: q.name, sql: q.sql, ...last });
      if (last.error) console.error('ERROR:', last.error);
      if (last.stamp) console.log(last.stamp);
      if (last.rows.length) {
        console.log(last.rows[0].join(' | '));
        for (const r of last.rows.slice(1, 200)) console.log(r.join(' | '));
        if (last.rows.length > 201) console.log(`... ${last.rows.length - 201} more rows`);
      } else console.log('no result rows');
    }
    const out = path.join(PATHS.data, 'suiteql-probe.json');
    fs.writeFileSync(out, JSON.stringify(all, null, 2));
    await session.page.screenshot({ path: path.join(PATHS.data, 'suiteql-probe.png'), fullPage: true }).catch(() => {});
    console.log(`\nwrote ${out}`);
  } finally {
    await closeSession(session);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
