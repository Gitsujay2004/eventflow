import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isWeakSecret,
  parseCorsOrigins,
  parseTrustProxy,
  validateConfig,
} from '../src/config.js';
import {
  changePasswordSchema,
  loginSchema,
  parse,
  scanSchema,
} from '../src/validation.js';

describe('Production Configuration (src/config.js)', () => {
  it('flags weak or placeholder secrets', () => {
    assert.equal(isWeakSecret(''), true);
    assert.equal(isWeakSecret('short'), true);
    assert.equal(isWeakSecret('change-this'), true);
    assert.equal(isWeakSecret('zaqwsxcdewsxzaq'), true);
    assert.equal(isWeakSecret('0123456789abcdef0123456789abcdef'), false);
  });

  it('rejects missing or weak secrets in production', () => {
    assert.throws(
      () =>
        validateConfig({
          NODE_ENV: 'production',
          DATABASE_URL: 'postgres://user:pass@host:5432/db',
          JWT_SECRET: 'change-this',
          QR_SECRET: '0123456789abcdef0123456789abcdef',
        }),
      /JWT_SECRET/
    );

    assert.throws(
      () =>
        validateConfig({
          NODE_ENV: 'production',
          DATABASE_URL: 'postgres://user:pass@host:5432/db',
          JWT_SECRET: '0123456789abcdef0123456789abcdef',
          QR_SECRET: '',
        }),
      /QR_SECRET/
    );
  });

  it('accepts valid production configuration', () => {
    const cfg = validateConfig({
      NODE_ENV: 'production',
      PORT: '8080',
      DATABASE_URL: 'postgres://user:pass@host:5432/db',
      JWT_SECRET: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
      QR_SECRET: 'f0e1d2c3b4a5968778695a4b3c2d1e0f',
      CORS_ORIGIN: 'https://app.example.com, https://admin.example.com',
    });

    assert.equal(cfg.isProduction, true);
    assert.equal(cfg.port, 8080);
    assert.equal(cfg.trustProxy, 1);
    assert.deepEqual(cfg.corsOrigins, ['https://app.example.com', 'https://admin.example.com']);
  });

  it('parses CORS origins and trust proxy settings', () => {
    assert.deepEqual(parseCorsOrigins(''), []);
    assert.equal(parseCorsOrigins('*'), '*');
    assert.deepEqual(parseCorsOrigins('https://a.com,https://b.com'), ['https://a.com', 'https://b.com']);
    assert.equal(parseTrustProxy(undefined, true), 1);
    assert.equal(parseTrustProxy(undefined, false), false);
    assert.equal(parseTrustProxy('2', true), 2);
    assert.equal(parseTrustProxy('true', false), true);
  });
});

describe('Validation Schemas (src/validation.js)', () => {
  it('validates password changes with minimum length 8', () => {
    assert.throws(
      () => parse(changePasswordSchema, { currentPassword: 'old', newPassword: '123' }),
      /at least 8 characters/
    );

    const parsed = parse(changePasswordSchema, {
      currentPassword: 'old-password',
      newPassword: 'new-strong-password',
    });
    assert.equal(parsed.newPassword, 'new-strong-password');
  });

  it('validates login and scan inputs', () => {
    const emptyLogin = parse(loginSchema, { username: '', password: '' });
    assert.equal(emptyLogin.username, '');
    assert.equal(emptyLogin.password, '');
    assert.throws(() => parse(loginSchema, { username: '', password: 'abc' }), /Username is required/);
    assert.throws(() => parse(loginSchema, { username: 'admin', password: '' }), /Password is required/);
    const scan = parse(scanSchema, { token: 'abc.def', checkpointId: '5' });
    assert.equal(scan.checkpointId, 5);
  });
});
