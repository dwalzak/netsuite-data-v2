import cron from 'node-cron';
import type { ScheduledTask } from 'node-cron';
import { listSources } from './registry';
import { runOne } from './pipeline';

const tasks = new Map<string, ScheduledTask>();

/**
 * (Re)build cron jobs from the current registry. Called on server start and after any
 * change to a source. Only runs while the server (`npm run serve`) is alive — for runs
 * that survive reboots/logoff, use Windows Task Scheduler against scripts/run-all.ps1.
 */
export function reloadSchedules(): void {
  for (const t of tasks.values()) {
    try {
      void t.destroy();
    } catch {
      /* ignore */
    }
  }
  tasks.clear();

  let count = 0;
  for (const s of listSources()) {
    if (!s.enabled || !s.schedule) continue;
    if (!cron.validate(s.schedule)) {
      console.warn(`[cron] invalid expression for "${s.name}": ${s.schedule}`);
      continue;
    }
    const task = cron.schedule(
      s.schedule,
      async () => {
        console.log(`[cron] ${new Date().toISOString()} running "${s.name}"`);
        try {
          const o = await runOne(s.id, { headless: true });
          console.log(`[cron] "${s.name}": ${o.ok ? `ok (${o.rowCount} rows)` : 'failed - ' + o.error}`);
        } catch (e) {
          console.log(`[cron] "${s.name}" skipped: ${e instanceof Error ? e.message : String(e)}`);
        }
      },
      { name: `src:${s.id}`, noOverlap: true },
    );
    tasks.set(s.id, task);
    count++;
  }
  console.log(`[cron] ${count} scheduled source(s) active.`);
}
