import { openSession, forceCloseSession, type Session } from './netsuite/browser';
import { ensureAuthenticated, switchRole } from './netsuite/session';
import { extract } from './netsuite/extract';
import { suiteqlParts } from './netsuite/extractSuiteQL';
import { loadCsvToSql } from './sql/loader';
import { closePool } from './sql/connection';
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
let _epoch = 0;
let _activeSession: Session | undefined;

export function isRunning(): boolean {
  return _running && !_cancelled;
}
export function isLoggingIn(): boolean {
  return _loggingIn && !_cancelled;
}
export function isCancelling(): boolean {
  return false;
}
export function setLoggingIn(v: boolean): void {
  _loggingIn = v;
}

function markRunningSourcesCancelled(): void {
  const at = new Date().toISOString();
  for (const s of listSources()) {
    if (s.lastRun?.status === 'running') {
      setLastRun(s.id, { at, status: 'error', message: 'Cancelled' });
    }
  }
}

/**
 * Stop the in-flight run immediately. Clears the busy flag first so the UI cannot
 * stay stuck on "A run is in progress" while Playwright/SQL wind down.
 */
export async function cancelRun(): Promise<boolean> {
  const hadWork = _running || _loggingIn;
  _cancelled = true;
  _epoch += 1;
  _running = false;
  _loggingIn = false;
  markRunningSourcesCancelled();
  const session = _activeSession;
  _activeSession = undefined;
  logLine(hadWork ? 'Cancel requested — stopping the run...' : 'Cancel requested — clearing stuck busy state...');
  void forceCloseSession(session).catch(() => {});
  void closePool().catch(() => {});
  return true;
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
  const epoch = _epoch;
  _running = true;
  _cancelled = false;

  let session: Session | undefined;
  const outcomes: RunOutcome[] = [];
  try {
    const needsVisibleBrowser = targets.some((s) =>
      s.type === 'dataset' || s.type === 'workbook' || s.type === 'report' || s.type === 'suiteql',
    );
    const headless = opts.headless ?? !needsVisibleBrowser;
    if (!headless) logLine('Opening a visible browser — dataset/workbook Export menus need a real window.');
    session = await openSession({ headless });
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
        const parts =
          source.type === 'suiteql'
            ? suiteqlParts(source)
            : [
                {
                  query: source.query ?? '',
                  targetTable: source.targetTable,
                  primaryKeys: source.primaryKeys,
                  suffix: '',
                },
              ];
        let totalRows = 0;
        let totalInserted = 0;
        let totalUpdated = 0;
        const summaries: string[] = [];
        for (const part of parts) {
          const src: Source = {
            ...source,
            query: part.query,
            targetTable: part.targetTable,
            primaryKeys: part.primaryKeys,
          };
          const ex = await extract(session.page, src, part.suffix ? { suffix: part.suffix } : undefined);
          if (_cancelled) throw new Error('Cancelled');
          if (ex.rowCount === 0) {
            throw new Error(
              `Empty export for ${part.targetTable}: NetSuite returned 0 rows. SQL table left unchanged — check the query and filters.`,
            );
          }
          logLine(`[${source.name}] extracted ${ex.rowCount} rows; loading into ${part.targetTable}`);
          const load = await loadCsvToSql(ex.filePath, src, { recreate: opts.recreate });
          const modeText =
            load.mode === 'merge'
              ? `MERGE (upsert on ${part.primaryKeys.join(', ') || 'key'})`
              : 'REPLACE (full reload)';
          const dupNote = load.duplicates > 0 ? ` (collapsed ${load.duplicates} duplicate-key rows)` : '';
          summaries.push(
            `${part.targetTable}: ${modeText} - inserted ${load.inserted}, updated ${load.updated}${dupNote}`,
          );
          totalRows += ex.rowCount;
          totalInserted += load.inserted;
          totalUpdated += load.updated;
        }
        const summary = summaries.join(' | ');
        const secs = Math.round((Date.now() - started) / 1000);
        setLastRun(source.id, {
          at: new Date().toISOString(),
          status: 'success',
          rowCount: totalRows,
          durationMs: Date.now() - started,
          message: summary,
        });
        logLine(`[${source.name}] ${summary} (${secs}s)`);
        outcomes.push({
          source,
          ok: true,
          rowCount: totalRows,
          inserted: totalInserted,
          updated: totalUpdated,
        });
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
    void forceCloseSession(session).catch(() => {});
    if (_epoch === epoch) {
      _running = false;
      _cancelled = false;
    }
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
