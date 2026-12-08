import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildQrString,
  verifyQrString,
  maskPhone,
  QR_CORRECTION_LEVEL,
} from '../src/qr.js';

const testSecret = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('QR Utilities (src/qr.js)', () => {
  const sampleEvent = {
    id: 42,
    name: 'TechFest 2026',
  };

  const sampleParticipant = {
    id: 101,
    name: 'Priya Raman',
    email: 'priya@example.com',
    phone: '9876543210',
  };

  it('builds a valid signed QR string and verifies it', () => {
    const qrString = buildQrString(sampleEvent, sampleParticipant, {
      secret: testSecret,
      mode: 'signed',
    });

    assert.ok(typeof qrString === 'string');
    assert.ok(qrString.includes('.'));

    const parts = qrString.split('.');
    assert.equal(parts.length, 2);

    const result = verifyQrString(qrString, { secret: testSecret });
    assert.equal(result.valid, true);
    assert.ok(result.payload);
    assert.equal(result.payload.v, 1);
    assert.equal(result.payload.eid, 42);
    assert.equal(result.payload.en, 'TechFest 2026');
    assert.equal(result.payload.pid, 101);
    assert.equal(result.payload.pn, 'Priya Raman');
    assert.equal(result.payload.em, 'priya@example.com');
    assert.equal(result.payload.ph, '9876543210');
  });

  it('builds and verifies an id-only QR string', () => {
    const qrString = buildQrString(sampleEvent, sampleParticipant, {
      secret: testSecret,
      mode: 'id-only',
    });

    const result = verifyQrString(qrString, { secret: testSecret });
    assert.equal(result.valid, true);
    assert.ok(result.payload);
    assert.equal(result.payload.v, 1);
    assert.equal(result.payload.eid, 42);
    assert.equal(result.payload.pid, 101);
    assert.equal(result.payload.en, undefined);
    assert.equal(result.payload.pn, undefined);
    assert.equal(result.payload.em, undefined);
  });

  it('rejects tampered payload', () => {
    const qrString = buildQrString(sampleEvent, sampleParticipant, {
      secret: testSecret,
    });
    const [b64Payload, sig] = qrString.split('.');

    // Decode and modify payload
    const json = JSON.parse(Buffer.from(b64Payload, 'base64url').toString('utf8'));
    json.pid = 999; // Tampered participant ID
    const tamperedPayload = Buffer.from(JSON.stringify(json), 'utf8').toString('base64url');

    const tamperedQr = `${tamperedPayload}.${sig}`;
    const result = verifyQrString(tamperedQr, { secret: testSecret });

    assert.equal(result.valid, false);
    assert.equal(result.payload, null);
  });

  it('rejects tampered signature', () => {
    const qrString = buildQrString(sampleEvent, sampleParticipant, {
      secret: testSecret,
    });
    const [b64Payload, sig] = qrString.split('.');

    // Tamper with the signature
    const tamperedSig = sig.slice(0, -2) + (sig.endsWith('A') ? 'B' : 'A') + sig.slice(-1);
    const tamperedQr = `${b64Payload}.${tamperedSig}`;
    const result = verifyQrString(tamperedQr, { secret: testSecret });

    assert.equal(result.valid, false);
    assert.equal(result.payload, null);
  });

  it('rejects signature verified with different secret', () => {
    const qrString = buildQrString(sampleEvent, sampleParticipant, {
      secret: testSecret,
    });
    const result = verifyQrString(qrString, { secret: 'different-secret-key-32-chars-xyz' });

    assert.equal(result.valid, false);
    assert.equal(result.payload, null);
  });

  it('handles wrong event identification', () => {
    const qrString = buildQrString(sampleEvent, sampleParticipant, {
      secret: testSecret,
    });
    const result = verifyQrString(qrString, { secret: testSecret });

    assert.equal(result.valid, true);

    const checkpointEventId = 999; // Different event
    const isWrongEvent = result.payload.eid !== checkpointEventId;
    assert.equal(isWrongEvent, true);
  });

  it('rejects malformed strings', () => {
    assert.equal(verifyQrString(null, { secret: testSecret }).valid, false);
    assert.equal(verifyQrString('', { secret: testSecret }).valid, false);
    assert.equal(verifyQrString('no-dot-here', { secret: testSecret }).valid, false);
    assert.equal(verifyQrString('too.many.dots.here', { secret: testSecret }).valid, false);
    assert.equal(verifyQrString('.onlysig', { secret: testSecret }).valid, false);
    assert.equal(verifyQrString('onlypayload.', { secret: testSecret }).valid, false);
  });

  it('masks phone numbers properly', () => {
    assert.equal(maskPhone('9876543210'), '98XXXXX210');
    assert.equal(maskPhone('9812345678'), '98XXXXX678');
    assert.equal(maskPhone('1234'), '1234');
    assert.equal(maskPhone(''), '');
    assert.equal(maskPhone(null), '');
  });

  it('uses error correction level M', () => {
    assert.equal(QR_CORRECTION_LEVEL, 'M');
  });

  it('warns when QR string exceeds 400 characters', () => {
    const longParticipant = {
      id: 1,
      name: 'A'.repeat(250),
      email: 'verylongemailaddress'.repeat(5) + '@example.com',
      phone: '1234567890',
    };

    let warned = false;
    const originalWarn = console.warn;
    console.warn = (msg) => {
      if (typeof msg === 'string' && msg.includes('exceeds 400 characters')) {
        warned = true;
      }
    };

    try {
      buildQrString(sampleEvent, longParticipant, { secret: testSecret });
      assert.equal(warned, true);
    } finally {
      console.warn = originalWarn;
    }
  });
});

