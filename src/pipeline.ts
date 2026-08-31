import { openSession, closeSession, type Session } from './netsuite/browser';
import { ensureAuthenticated, switchRole } from './netsuite/session';
import { extract } from './netsuite/extract';
import { loadCsvToSql } from './sql/loader';
import { getSource, listSources, setLastRun } from './registry';
import { logLine } from './logger';
import type { Source } from './types';

export interface RunOutcome {
  source: Source;
  ok: boolean;
  rowCount?: number;
  inserted?: number;
  updated?: number;
  error?: string;
}

/** Single-flight lock: only one extraction session runs at a time (manual or scheduled). */
let _running = false;
let _loggingIn = false;
let _cancelled = false;
let _activeSession: Session | undefined;

export function isRunning(): boolean {
  return _running;
}
export function isLoggingIn(): boolean {
  return _loggingIn;
}
export function setLoggingIn(v: boolean): void {
  _loggingIn = v;
}

/** Stop the in-flight run by closing the browser. The current source is marked as error. */
export async function cancelRun(): Promise<boolean> {
  if (!_running && !_loggingIn) return false;
  _cancelled = true;
  logLine('Cancel requested — closing the NetSuite session...');
  if (_activeSession) {
    await closeSession(_activeSession).catch(() => {});
    _activeSession = undefined;
  }
  return true;
}

/** Fill {{period}} in a SuiteQL statement from the source's period field. */
function applyPeriod(query: string, period: string | null | undefined, name: string): string {
  if (!query.includes('{{period}}')) return query;
  if (!period) {
    throw new Error(`${name}: the query uses {{period}} but the source has no Period set.`);
  }
  return query.split('{{period}}').join(period.replace(/'/g, "''"));
}

interface QueryJob {
  query?: string;
  targetTable: string;
  primaryKeys: string[];
}

/** The main query plus any extra queries, each paired with its own target table. */
function queryJobs(source: Source): QueryJob[] {
  const jobs: QueryJob[] = [
    { query: source.query, targetTable: source.targetTable, primaryKeys: source.primaryKeys },
  ];
  if (source.type === 'suiteql') {
    for (const eq of source.extraQueries ?? []) {
      jobs.push({ query: eq.query, targetTable: eq.targetTable, primaryKeys: eq.primaryKeys ?? [] });
    }
  }
  return jobs;
}

/**
 * Run a set of sources end to end: open one authenticated browser session, then for
 * each source extract a CSV and load it into SQL. `ids` omitted = all enabled sources.
 * Throws if a run is already in progress.
 */
export async function runSources(
  ids?: string[],
  opts: { headless?: boolean; recreate?: boolean } = {},
): Promise<RunOutcome[]> {
  const targets = listSources().filter((s) => (ids ? ids.includes(s.id) : s.enabled));
  if (targets.length === 0) return [];
  if (_running || _loggingIn) throw new Error('A run or login is already in progress');
  _running = true;
  _cancelled = false;

  let session: Session | undefined;
  const outcomes: RunOutcome[] = [];
  try {
    session = await openSession({ headless: opts.headless ?? true });
    _activeSession = session;
    logLine('Opening NetSuite session...');
    await ensureAuthenticated(session.context, session.page);
    let activeRoleId: string | null = null;
    for (const source of targets) {
      if (_cancelled) {
        const message = 'Cancelled';
        setLastRun(source.id, { at: new Date().toISOString(), status: 'error', message });
        logLine(`[${source.name}] ${message}`);
        outcomes.push({ source, ok: false, error: message });
        continue;
      }
      const started = Date.now();
      setLastRun(source.id, { at: new Date().toISOString(), status: 'running' });
      logLine(`[${source.name}] extracting...`);
      try {
        if (source.roleId && source.roleId !== activeRoleId) {
          logLine(`[${source.name}] switching to NetSuite role ${source.roleId}...`);
          await switchRole(session.page, source.roleId);
          activeRoleId = source.roleId;
        }
        const jobs = queryJobs(source);
        let rowsTotal = 0;
        let insertedTotal = 0;
        let updatedTotal = 0;
        const parts: string[] = [];
        for (const job of jobs) {
          const runSource: Source = {
            ...source,
            query: job.query ? applyPeriod(job.query, source.period, source.name) : job.query,
            targetTable: job.targetTable,
            primaryKeys: job.primaryKeys,
          };
          const ex = await extract(session.page, runSource);
          if (ex.rowCount === 0) {
            parts.push(`${job.targetTable}: 0 rows - left unchanged`);
            continue;
          }
          logLine(`[${source.name}] extracted ${ex.rowCount} rows; loading into ${job.targetTable}`);
          const load = await loadCsvToSql(ex.filePath, runSource, { recreate: opts.recreate });
          rowsTotal += ex.rowCount;
          insertedTotal += load.inserted;
          updatedTotal += load.updated;
          const modeText =
            load.mode === 'merge'
              ? `MERGE (upsert on ${job.primaryKeys.join(', ') || 'key'})`
              : 'REPLACE (full reload)';
          const dupNote = load.duplicates > 0 ? ` (collapsed ${load.duplicates} duplicate-key rows)` : '';
          parts.push(`${job.targetTable}: ${modeText} - inserted ${load.inserted}, updated ${load.updated}${dupNote}`);
        }
        if (rowsTotal === 0) {
          const emptyMsg =
            'Empty export: NetSuite returned 0 rows. SQL table left unchanged — check the dataset/search criteria and filters in NetSuite.';
          setLastRun(source.id, {
            at: new Date().toISOString(),
            status: 'error',
            rowCount: 0,
            durationMs: Date.now() - started,
            message: emptyMsg,
          });
          logLine(`[${source.name}] ${emptyMsg}`);
          outcomes.push({ source, ok: false, error: emptyMsg });
          continue;
        }
        const summary = parts.join(' | ');
        const secs = Math.round((Date.now() - started) / 1000);
        setLastRun(source.id, {
          at: new Date().toISOString(),
          status: 'success',
          rowCount: rowsTotal,
          durationMs: Date.now() - started,
          message: summary,
        });
        logLine(`[${source.name}] ${summary} (${secs}s)`);
        outcomes.push({ source, ok: true, rowCount: rowsTotal, inserted: insertedTotal, updated: updatedTotal });
      } catch (err) {
        const message = _cancelled
          ? 'Cancelled'
          : err instanceof Error
            ? err.message
            : String(err);
        setLastRun(source.id, {
          at: new Date().toISOString(),
          status: 'error',
          durationMs: Date.now() - started,
          message,
        });
        logLine(`[${source.name}] FAILED - ${message}`);
        outcomes.push({ source, ok: false, error: message });
      }
    }
  } finally {
    _activeSession = undefined;
    if (session) await closeSession(session);
    _running = false;
    _cancelled = false;
  }
  return outcomes;
}

export async function runOne(
  id: string,
  opts: { headless?: boolean; recreate?: boolean } = {},
): Promise<RunOutcome> {
  if (!getSource(id)) throw new Error(`Source ${id} not found`);
  const [outcome] = await runSources([id], opts);
  return outcome;
}
