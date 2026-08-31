import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** Source root (one level up from this file), resolved for both ESM (dev) and CJS (bundled exe). */
function computeRoot(): string {
  if (typeof __dirname !== 'undefined') {
    return path.resolve(__dirname, '..');
  }
  try {
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  } catch {
    return process.cwd();
  }
}

export const ROOT = computeRoot();

/** Where config/auth/data live. Project root in dev; the packaged app sets NSDATA_HOME beside the exe. */
function dataHome(): string {
  return process.env.NSDATA_HOME ? path.resolve(process.env.NSDATA_HOME) : ROOT;
}

let envLoaded = false;
function ensureEnv(): void {
  if (envLoaded) return;
  envLoaded = true;
  dotenv.config({ path: path.join(dataHome(), '.env') });
}

export const PATHS = {
  get root(): string {
    return ROOT;
  },
  get config(): string {
    return path.join(dataHome(), 'config');
  },
  get registry(): string {
    return path.join(dataHome(), 'config', 'sources.json');
  },
  get settings(): string {
    return path.join(dataHome(), 'config', 'settings.json');
  },
  get auth(): string {
    return path.join(dataHome(), 'auth');
  },
  get authState(): string {
    return path.join(dataHome(), 'auth', 'state.json');
  },
  get data(): string {
    return path.join(dataHome(), 'data');
  },
  get rawData(): string {
    return path.join(dataHome(), 'data', 'raw');
  },
  get web(): string {
    return process.env.NSWEB_DIR ? path.resolve(process.env.NSWEB_DIR) : path.join(ROOT, 'src', 'web');
  },
};

export function ensureDirs(): void {
  for (const d of [PATHS.config, PATHS.auth, PATHS.data, PATHS.rawData]) {
    fs.mkdirSync(d, { recursive: true });
  }
}

export type SqlAuth = 'sql' | 'ntlm' | 'trusted';

// ── Settings store (config/settings.json), managed from the app's Settings panel ────────────────

export const SettingsSchema = z
  .object({
    netsuite: z
      .object({
        accountId: z.string().default(''),
        email: z.string().default(''),
        password: z.string().default(''),
        browserChannel: z.string().default(''),
        /** Script id of the deployed SuiteQL Query Tool Suitelet (Tim Dietrich's tool by default). */
        suiteqlScriptId: z.string().default('3850'),
        /** Deployment id of the SuiteQL Query Tool Suitelet. */
        suiteqlDeployId: z.string().default('1'),
      })
      .prefault({}),
    sql: z
      .object({
        server: z.string().default(''),
        instance: z.string().default(''),
        port: z.string().default(''),
        database: z.string().default(''),
        auth: z.enum(['sql', 'ntlm', 'trusted']).default('sql'),
        user: z.string().default(''),
        password: z.string().default(''),
        domain: z.string().default(''),
        encrypt: z.boolean().default(false),
        trustServerCertificate: z.boolean().default(true),
      })
      .prefault({}),
    port: z.string().default('4747'),
  })
  .prefault({});
export type Settings = z.infer<typeof SettingsSchema>;

let _settings: Settings | null = null;

function settingsFilePresent(): boolean {
  try {
    return fs.existsSync(PATHS.settings);
  } catch {
    return false;
  }
}

export function getSettings(): Settings {
  if (_settings) return _settings;
  try {
    _settings = SettingsSchema.parse(JSON.parse(fs.readFileSync(PATHS.settings, 'utf8')));
  } catch {
    _settings = SettingsSchema.parse({});
  }
  return _settings;
}

export function saveSettings(input: unknown): Settings {
  const parsed = SettingsSchema.parse(input);
  ensureDirs();
  const tmp = PATHS.settings + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(parsed, null, 2));
  fs.renameSync(tmp, PATHS.settings);
  _settings = parsed;
  return parsed;
}

export function reloadSettings(): void {
  _settings = null;
}

/**
 * The effective configuration the app uses: values from settings.json take precedence, falling
 * back to .env (so existing .env setups keep working), then defaults. Never throws — safe for the
 * Settings UI to read and pre-fill the form.
 */
export function effectiveSettings(): Settings {
  ensureEnv();
  const s = getSettings();
  const filePresent = settingsFilePresent();
  const env = process.env;
  return {
    netsuite: {
      accountId: s.netsuite.accountId || env.NETSUITE_ACCOUNT_ID || '',
      email: s.netsuite.email || env.NETSUITE_EMAIL || '',
      password: s.netsuite.password || env.NETSUITE_PASSWORD || '',
      browserChannel: s.netsuite.browserChannel || env.BROWSER_CHANNEL || '',
      suiteqlScriptId: s.netsuite.suiteqlScriptId || env.SUITEQL_SCRIPT_ID || '3850',
      suiteqlDeployId: s.netsuite.suiteqlDeployId || env.SUITEQL_DEPLOY_ID || '1',
    },
    sql: {
      server: s.sql.server || env.SQL_SERVER || '',
      instance: s.sql.instance || env.SQL_INSTANCE || '',
      port: s.sql.port || env.SQL_PORT || '',
      database: s.sql.database || env.SQL_DATABASE || '',
      auth: (filePresent ? s.sql.auth : (env.SQL_AUTH as SqlAuth)) || 'sql',
      user: s.sql.user || env.SQL_USER || '',
      password: s.sql.password || env.SQL_PASSWORD || '',
      domain: s.sql.domain || env.SQL_DOMAIN || '',
      encrypt: filePresent ? s.sql.encrypt : env.SQL_ENCRYPT === 'true',
      trustServerCertificate: filePresent
        ? s.sql.trustServerCertificate
        : env.SQL_TRUST_SERVER_CERT !== 'false',
    },
    port: s.port || env.PORT || '4747',
  };
}

// ── Typed accessors used across the app ─────────────────────────────────────────────────────────

export const netsuite = {
  get accountId(): string {
    const v = effectiveSettings().netsuite.accountId;
    if (!v) throw new Error('NetSuite Account ID is not set — open Settings in the app and enter it.');
    return v;
  },
  get email(): string {
    return effectiveSettings().netsuite.email;
  },
  get password(): string {
    return effectiveSettings().netsuite.password;
  },
  /** Playwright browser channel. Packaged app defaults to "chrome". Empty = bundled Chromium. */
  get browserChannel(): string {
    return effectiveSettings().netsuite.browserChannel;
  },
  get suiteqlScriptId(): string {
    return effectiveSettings().netsuite.suiteqlScriptId;
  },
  get suiteqlDeployId(): string {
    return effectiveSettings().netsuite.suiteqlDeployId;
  },
  get host(): string {
    return `${this.accountId.toLowerCase().replace(/_/g, '-')}.app.netsuite.com`;
  },
  get baseUrl(): string {
    return `https://${this.host}`;
  },
};

export const sql = {
  get server(): string {
    const v = effectiveSettings().sql.server;
    if (!v) throw new Error('SQL Server is not set — open Settings in the app and enter it.');
    return v;
  },
  get instance(): string {
    return effectiveSettings().sql.instance;
  },
  get port(): number | undefined {
    const p = effectiveSettings().sql.port;
    return p ? parseInt(p, 10) : undefined;
  },
  get database(): string {
    const v = effectiveSettings().sql.database;
    if (!v) throw new Error('SQL Database is not set — open Settings in the app and enter it.');
    return v;
  },
  get auth(): SqlAuth {
    return effectiveSettings().sql.auth;
  },
  get user(): string {
    return effectiveSettings().sql.user;
  },
  get password(): string {
    return effectiveSettings().sql.password;
  },
  get domain(): string {
    return effectiveSettings().sql.domain;
  },
  get encrypt(): boolean {
    return effectiveSettings().sql.encrypt;
  },
  get trustServerCertificate(): boolean {
    return effectiveSettings().sql.trustServerCertificate;
  },
};

export const webServer = {
  get port(): number {
    return parseInt(effectiveSettings().port || '4747', 10);
  },
};
