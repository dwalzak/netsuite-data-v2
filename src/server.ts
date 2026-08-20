import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { PATHS, webServer, effectiveSettings, saveSettings } from './config';
import { listSources, getSource, addSource, updateSource, removeSource, markInterruptedRuns } from './registry';
import { SourceInputSchema, SourceUpdateSchema } from './types';
import { runOne, runSources, isRunning, isLoggingIn, setLoggingIn, cancelRun } from './pipeline';
import { reloadSchedules } from './scheduler';
import { getLogs, logLine } from './logger';
import { sourceUrl } from './netsuite/extract';
import { login } from './login';
import { getPool, closePool } from './sql/connection';
import { checkKeyUniqueness } from './sql/loader';

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Most recent downloaded CSV for a source (filename starts with the source id). */
function latestCsvForSource(sourceId: string): string | null {
  const dir = PATHS.rawData;
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith(sourceId + '_') && f.toLowerCase().endsWith('.csv'))
    .sort();
  return files.length ? path.join(dir, files[files.length - 1]) : null;
}

/** Build the Express app (API + static management page). */
export function createApp() {
  const app = express();
  app.use(express.json());

  app.get('/api/sources', (_req, res) => {
    res.json(listSources().map((s) => ({ ...s, url: sourceUrl(s) })));
  });

  app.post('/api/sources', (req, res) => {
    try {
      const input = SourceInputSchema.parse(req.body);
      const created = addSource(input);
      reloadSchedules();
      res.status(201).json(created);
    } catch (e) {
      res.status(400).json({ error: msg(e) });
    }
  });

  app.put('/api/sources/:id', (req, res) => {
    try {
      const input = SourceUpdateSchema.parse(req.body);
      const updated = updateSource(req.params.id, input);
      reloadSchedules();
      res.json(updated);
    } catch (e) {
      res.status(400).json({ error: msg(e) });
    }
  });

  app.delete('/api/sources/:id', (req, res) => {
    try {
      removeSource(req.params.id);
      reloadSchedules();
      res.status(204).end();
    } catch (e) {
      res.status(404).json({ error: msg(e) });
    }
  });

  app.post('/api/sources/:id/run', (req, res) => {
    const s = getSource(req.params.id);
    if (!s) {
      res.status(404).json({ error: 'Source not found' });
      return;
    }
    if (isRunning() || isLoggingIn()) {
      res.status(409).json({ error: 'Busy: a run or login is already in progress' });
      return;
    }
    runOne(s.id, { headless: true }).catch(() => {});
    res.status(202).json({ started: true });
  });

  app.post('/api/sources/:id/check-key', (req, res) => {
    try {
      const s = getSource(req.params.id);
      if (!s) {
        res.status(404).json({ error: 'Source not found' });
        return;
      }
      const keys = Array.isArray(req.body?.primaryKeys) ? (req.body.primaryKeys as string[]) : s.primaryKeys;
      const csv = latestCsvForSource(s.id);
      if (!csv) {
        res.json({ hasCsv: false });
        return;
      }
      res.json({ hasCsv: true, csvFile: path.basename(csv), ...checkKeyUniqueness(csv, keys) });
    } catch (e) {
      res.status(400).json({ error: msg(e) });
    }
  });

  app.post('/api/run-all', (_req, res) => {
    if (isRunning() || isLoggingIn()) {
      res.status(409).json({ error: 'Busy: a run or login is already in progress' });
      return;
    }
    runSources(undefined, { headless: true }).catch(() => {});
    res.status(202).json({ started: true });
  });

  app.post('/api/cancel', async (_req, res) => {
    const cancelled = await cancelRun();
    res.json({ cancelled });
  });

  app.get('/api/status', (_req, res) => {
    res.json({ running: isRunning(), loggingIn: isLoggingIn() });
  });

  app.post('/api/login', (_req, res) => {
    if (isRunning() || isLoggingIn()) {
      res.status(409).json({ error: 'Busy: a run or login is already in progress' });
      return;
    }
    setLoggingIn(true);
    login()
      .catch((e) => logLine('Login failed: ' + (e instanceof Error ? e.message : String(e))))
      .finally(() => setLoggingIn(false));
    res.status(202).json({ started: true });
  });

  app.get('/api/logs', (_req, res) => {
    res.json(getLogs());
  });

  app.get('/api/health', async (_req, res) => {
    const sessionSaved = fs.existsSync(PATHS.authState);
    let sqlOk = false;
    let sqlError: string | undefined;
    try {
      const pool = await getPool();
      await pool.request().query('SELECT 1');
      sqlOk = true;
    } catch (e) {
      sqlError = msg(e);
    }
    res.json({ sessionSaved, sql: sqlOk, sqlError });
  });

  app.get('/api/settings', (_req, res) => {
    res.json(effectiveSettings());
  });

   app.put('/api/settings', async (req, res) => {
     try {
       const saved = saveSettings(req.body);
       await closePool().catch(() => {}); // reconnect SQL with the new settings on next use
       res.json(saved);
     } catch (e) {
       res.status(400).json({ error: msg(e) });
     }
   });

   app.post('/api/settings/test-sql', async (_req, res) => {
     try {
       const pool = await getPool();
       await pool.request().query('SELECT 1');
       res.json({ ok: true });
     } catch (e) {
       res.json({ ok: false, error: msg(e) });
     }
   });

   app.post('/api/backup', (_req, res) => {
     try {
       const backupDir = path.join(PATHS.data, 'backups');
       fs.mkdirSync(backupDir, { recursive: true });
       const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
       const backupFile = path.join(backupDir, `backup-${timestamp}.json`);
       const backup = {
         timestamp: new Date().toISOString(),
         sources: fs.existsSync(PATHS.registry) ? JSON.parse(fs.readFileSync(PATHS.registry, 'utf8')) : { sources: [] },
         settings: fs.existsSync(PATHS.settings) ? JSON.parse(fs.readFileSync(PATHS.settings, 'utf8')) : {},
       };
       fs.writeFileSync(backupFile, JSON.stringify(backup, null, 2));
       res.json({ success: true, backupFile: path.basename(backupFile), timestamp: backup.timestamp });
     } catch (e) {
       res.status(500).json({ error: msg(e) });
     }
   });

   app.get('/api/backups', (_req, res) => {
     try {
       const backupDir = path.join(PATHS.data, 'backups');
       if (!fs.existsSync(backupDir)) {
         res.json({ backups: [] });
         return;
       }
       const files = fs
         .readdirSync(backupDir)
         .filter((f) => f.startsWith('backup-') && f.endsWith('.json'))
         .sort()
         .reverse();
       const backups = files.map((file) => {
         try {
           const content = JSON.parse(fs.readFileSync(path.join(backupDir, file), 'utf8'));
           return {
             file,
             timestamp: content.timestamp,
             sourceCount: content.sources?.sources?.length ?? 0,
           };
         } catch {
           return null;
         }
       }).filter((b) => b !== null);
       res.json({ backups });
     } catch (e) {
       res.status(500).json({ error: msg(e) });
     }
   });

    app.post('/api/restore/:backupFile', (req, res) => {
      try {
        const backupDir = path.join(PATHS.data, 'backups');
        const backupPath = path.join(backupDir, req.params.backupFile);
        if (!backupPath.startsWith(backupDir) || !fs.existsSync(backupPath)) {
          res.status(404).json({ error: 'Backup file not found' });
          return;
        }
        const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
        if (backup.sources) {
          fs.writeFileSync(PATHS.registry, JSON.stringify(backup.sources, null, 2));
        }
        if (backup.settings) {
          fs.writeFileSync(PATHS.settings, JSON.stringify(backup.settings, null, 2));
        }
        res.json({ success: true, message: `Restored from ${req.params.backupFile}` });
      } catch (e) {
        res.status(500).json({ error: msg(e) });
      }
    });

  app.use('/', express.static(PATHS.web));
  return app;
}

/** Start the management server and the scheduler. Returns the bound port. */
export async function startServer(port = webServer.port): Promise<number> {
  const app = createApp();
  const interrupted = markInterruptedRuns();
  if (interrupted) logLine(`Cleared ${interrupted} leftover running import(s) from a previous session.`);
  await new Promise<void>((resolve, reject) => {
    // Bind to loopback only so Windows Firewall doesn't prompt (the UI is local-only anyway).
    const server = app.listen(port, '127.0.0.1', () => resolve());
    server.on('error', reject);
  });
  reloadSchedules();
  console.log(`NetSuite Data manager: http://localhost:${port}`);
  return port;
}
