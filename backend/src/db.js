import 'dotenv/config';
import pg from 'pg';

let host = 'localhost';
let port = '5432';
let urlHasSslRequire = false;
try {
  const url = new URL(process.env.DATABASE_URL);
  host = url.hostname || host;
  port = url.port || port;
  urlHasSslRequire = ['require', 'verify-ca', 'verify-full'].includes(
    String(url.searchParams.get('sslmode') || '').toLowerCase()
  );
} catch {}

function resolveSslConfig() {
  const flag = String(process.env.DATABASE_SSL || '').trim().toLowerCase();
  if (flag === 'false' || flag === '0') return false;
  if (flag === 'true' || flag === '1' || urlHasSslRequire) {
    return {
      rejectUnauthorized: String(process.env.DATABASE_SSL_STRICT || '').trim().toLowerCase() === 'true',
    };
  }
  return undefined;
}

export const databaseTarget = `${host}:${port}`;
pg.types.setTypeParser(1082, (value) => value);

const ssl = resolveSslConfig();
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.DATABASE_POOL_MAX) || 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  ...(ssl !== undefined ? { ssl } : {}),
});

pool.on('error', (error) => {
  console.error(`[DB] Unexpected idle client error: ${error.message}`);
});

export const q = (text, params) => pool.query(text, params);

export async function getDatabaseHealth() {
  const start = Date.now();
  try {
    await pool.query('select 1');
    return { connected: true, latencyMs: Date.now() - start };
  } catch (error) {
    return { connected: false, latencyMs: Date.now() - start, error: error.message };
  }
}

export async function checkDatabase({ retries = 5, delayMs = 1000 } = {}) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await pool.query('select 1');
      return;
    } catch (error) {
      if (attempt === retries) {
        console.error(`PostgreSQL is not reachable at ${databaseTarget}. Start the database and check DATABASE_URL (${error.message})`);
        process.exit(1);
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
