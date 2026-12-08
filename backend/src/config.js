import 'dotenv/config';

const INSECURE_SECRETS = new Set([
  'change-this',
  'zaqwsxcdewsxzaq',
  'change-this-to-a-long-random-secret-key-at-least-32-chars',
  'replace-with-a-random-64-char-hex-secret',
  'replace-with-another-random-64-char-hex-secret',
  'dev-fallback-qr-secret-key-at-least-32-chars-long',
  'secret',
  'test-secret',
  'jwt-secret',
  'qr-secret',
]);

export function parseCorsOrigins(raw = '') {
  const value = String(raw || '').trim();
  if (!value) return [];
  if (value === '*') return '*';
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function parseTrustProxy(raw, isProduction = false) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return isProduction ? 1 : false;
  }
  const value = String(raw).trim().toLowerCase();
  if (value === 'true') return true;
  if (value === 'false') return false;
  const numeric = Number(value);
  if (Number.isInteger(numeric) && numeric >= 0) return numeric;
  return raw;
}

export function isWeakSecret(secret) {
  const value = String(secret || '').trim();
  if (!value || value.length < 16) return true;
  return INSECURE_SECRETS.has(value.toLowerCase()) || INSECURE_SECRETS.has(value);
}

export function validateConfig(env = process.env) {
  const isProduction = env.NODE_ENV === 'production';
  const errors = [];

  if (!String(env.DATABASE_URL || '').trim()) {
    errors.push('DATABASE_URL environment variable is required.');
  }

  if (isProduction) {
    if (isWeakSecret(env.JWT_SECRET)) {
      errors.push('JWT_SECRET must be set to a strong secret (at least 16 characters, not a placeholder) in production.');
    }
    if (isWeakSecret(env.QR_SECRET)) {
      errors.push('QR_SECRET must be set to a strong secret (at least 16 characters, not a placeholder) in production.');
    }
  } else if (!String(env.JWT_SECRET || '').trim()) {
    errors.push('JWT_SECRET environment variable is required.');
  }

  if (errors.length) {
    const error = new Error(`Invalid server configuration:\n- ${errors.join('\n- ')}`);
    error.code = 'CONFIG_INVALID';
    throw error;
  }

  return {
    isProduction,
    port: Number(env.PORT) || 4000,
    eventTimezone: env.EVENT_TIMEZONE || 'Asia/Kolkata',
    corsOrigins: parseCorsOrigins(env.CORS_ORIGIN),
    trustProxy: parseTrustProxy(env.TRUST_PROXY, isProduction),
    seedDemo: String(env.SEED_DEMO || '').toLowerCase() === 'true',
  };
}
