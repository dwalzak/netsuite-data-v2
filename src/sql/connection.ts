import mssql from 'mssql';
import { sql as cfg } from '../config';

let pool: mssql.ConnectionPool | null = null;

function buildConfig(): mssql.config {
  const options: NonNullable<mssql.config['options']> = {
    encrypt: cfg.encrypt,
    trustServerCertificate: cfg.trustServerCertificate,
  };
  if (cfg.instance) options.instanceName = cfg.instance;

  const config: mssql.config = {
    server: cfg.server,
    database: cfg.database,
    options,
    pool: { max: 5, min: 0, idleTimeoutMillis: 30_000 },
    requestTimeout: 30 * 60 * 1000, // 30 minutes — large MERGE loads can take a while, but must not hang forever
  };
  // A named instance is resolved by SQL Browser, so port is omitted in that case.
  if (!cfg.instance && cfg.port) config.port = cfg.port;

  switch (cfg.auth) {
    case 'sql':
      config.user = cfg.user;
      config.password = cfg.password;
      break;
    case 'ntlm':
      config.authentication = {
        type: 'ntlm',
        options: { domain: cfg.domain, userName: cfg.user, password: cfg.password },
      } as NonNullable<mssql.config['authentication']>;
      break;
    case 'trusted':
      throw new Error(
        'SQL_AUTH=trusted needs the msnodesqlv8 driver. Install it (npm i msnodesqlv8) or use SQL_AUTH=sql or ntlm.',
      );
  }
  return config;
}

/** Lazily create and reuse a single connection pool. */
export async function getPool(): Promise<mssql.ConnectionPool> {
  if (pool && pool.connected) {
    try {
      await pool.request().query('SELECT 1');
      return pool;
    } catch {
      // ponytail: Azure 8645 / ECONNRESET leaves pool.connected true. Ceiling: ping every checkout; upgrade is on-error only.
      await closePool();
    }
  }
  pool = await new mssql.ConnectionPool(buildConfig()).connect();
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.close().catch(() => {});
    pool = null;
  }
}

export { mssql };
