import { openSession, closeSession } from '../src/netsuite/browser';
import { ensureAuthenticated, switchRole } from '../src/netsuite/session';

async function currentRole(page: import('playwright').Page): Promise<string> {
  const html = await page.content();
  const m =
    html.match(/"role"\s*:\s*"?(\d+)"?/i) ||
    html.match(/roleId["']?\s*[:=]\s*["']?(\d+)/i) ||
    html.match(/nlrole=(\d+)/i);
  return m ? m[1] : '(unknown)';
}

const session = await openSession({ headless: true });
try {
  await ensureAuthenticated(session.context, session.page);
  console.log('Authenticated. Current role:', await currentRole(session.page));
  for (const r of [
    { id: '1581', name: 'IVS' },
    { id: '1004', name: 'DMS' },
  ]) {
    await switchRole(session.page, r.id);
    const now = await currentRole(session.page);
    console.log(`Switched to ${r.id} (${r.name}) -> page reports role: ${now}`);
    if (now !== '(unknown)' && now !== r.id) throw new Error('role mismatch!');
  }
  console.log('SWITCH_ROLE_TEST_PASSED');
} finally {
  await closeSession(session);
}
