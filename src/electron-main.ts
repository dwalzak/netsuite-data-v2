import { app, BrowserWindow, dialog } from 'electron';
import path from 'node:path';
import fs from 'node:fs';

let win: BrowserWindow | null = null;

/** Append a startup diagnostic line to <data>/startup.log (console isn't visible in a packaged app). */
function slog(stage: string, msg: string): void {
  try {
    const dir = process.env.NSDATA_HOME || path.dirname(app.getPath('exe'));
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'startup.log'), `${new Date().toISOString()} [${stage}] ${msg}\n`);
  } catch {
    /* ignore */
  }
}

process.on('uncaughtException', (e) => slog('uncaughtException', (e as Error)?.stack || String(e)));
process.on('unhandledRejection', (e) => slog('unhandledRejection', String((e as Error)?.stack ?? e)));

slog('init', 'main module loaded');

function configureEnv(): void {
  if (!process.env.NSDATA_HOME) {
    process.env.NSDATA_HOME = app.isPackaged
      ? app.getPath('userData')
      : path.resolve(__dirname, '..');
  }
  process.env.NSWEB_DIR = path.join(__dirname, 'web');
  if (!process.env.BROWSER_CHANNEL) process.env.BROWSER_CHANNEL = 'msedge';
}

async function boot(): Promise<void> {
  try {
    configureEnv();
    slog('boot', `env ready (data=${process.env.NSDATA_HOME}, web=${process.env.NSWEB_DIR})`);
    // Load the server lazily so any failure requiring a dependency is captured below.
    const { startServer } = await import('./server');
    slog('boot', 'server module loaded; starting...');
    const port = await startServer();
    slog('boot', `server listening on ${port}`);
    win = new BrowserWindow({
      width: 1280,
      height: 860,
      title: 'NetSuite Data v2',
      autoHideMenuBar: true,
    });
    await win.loadURL(`http://localhost:${port}`);
    slog('boot', 'window loaded ok');
  } catch (e) {
    const detail = (e as Error)?.stack || String(e);
    slog('boot-error', detail);
    try {
      dialog.showErrorBox('NetSuite Data failed to start', detail);
    } catch {
      /* ignore */
    }
    app.quit();
  }
}

app.whenReady().then(boot).catch((e) => slog('whenReady-catch', (e as Error)?.stack || String(e)));

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) void boot();
});
