import crypto from 'crypto';

export const QR_CORRECTION_LEVEL = 'M';

export function getQrSecret() {
  const secret = process.env.QR_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('QR_SECRET environment variable is required in production.');
    }
    return 'dev-fallback-qr-secret-key-at-least-32-chars-long';
  }
  return secret;
}

export function maskPhone(phone) {
  if (!phone) return '';
  const digits = String(phone).trim();
  if (digits.length <= 4) return digits;
  if (digits.length <= 6) {
    return digits.slice(0, 1) + 'X'.repeat(digits.length - 2) + digits.slice(-1);
  }
  const prefixLen = 2;
  const suffixLen = Math.min(3, digits.length - prefixLen - 1);
  const maskLen = digits.length - prefixLen - suffixLen;
  return digits.slice(0, prefixLen) + 'X'.repeat(maskLen) + digits.slice(-suffixLen);
}

/**
 * Builds a compact, signed QR string for an event participant.
 * Format: base64url(payload) + "." + base64url(signature)
 */
export function buildQrString(event, participant, options = {}) {
  const secret = options.secret || getQrSecret();
  const mode = options.mode || process.env.QR_MODE || 'signed';

  if (!event || (!event.id && !event.eid)) {
    throw new Error('Event with id is required to generate QR code');
  }
  if (!participant || (!participant.id && !participant.pid)) {
    throw new Error('Participant with id is required to generate QR code');
  }

  const eid = Number(event.id ?? event.eid);
  const pid = Number(participant.id ?? participant.pid);

  let payload;
  if (mode === 'id-only') {
    payload = {
      v: 1,
      eid,
      pid,
    };
  } else {
    payload = {
      v: 1,
      eid,
      en: String(event.name ?? event.en ?? event.eventName ?? ''),
      pid,
      pn: String(participant.name ?? participant.pn ?? ''),
      em: participant.email ?? participant.em ?? '',
      ph: participant.phone ?? participant.ph ?? '',
    };
  }

  const payloadJson = JSON.stringify(payload);
  const b64Payload = Buffer.from(payloadJson, 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(b64Payload)
    .digest('base64url');

  const qrString = `${b64Payload}.${signature}`;

  if (qrString.length > 400) {
    console.warn(`[QR] Warning: QR string length (${qrString.length}) exceeds 400 characters. Scanning may be slower.`);
  }

  return qrString;
}

/**
 * Verifies a QR string using HMAC-SHA256 and timing-safe comparison.
 * Returns { valid: boolean, payload: object | null }
 */
export function verifyQrString(str, options = {}) {
  const secret = options.secret || getQrSecret();

  if (!str || typeof str !== 'string') {
    return { valid: false, payload: null };
  }

  const trimmed = str.trim();
  const dotIndex = trimmed.indexOf('.');
  if (dotIndex === -1 || trimmed.lastIndexOf('.') !== dotIndex) {
    return { valid: false, payload: null };
  }

  const b64Payload = trimmed.slice(0, dotIndex);
  const b64Sig = trimmed.slice(dotIndex + 1);

  if (!b64Payload || !b64Sig) {
    return { valid: false, payload: null };
  }

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(b64Payload)
    .digest('base64url');

  const sigBuf = Buffer.from(b64Sig);
  const expBuf = Buffer.from(expectedSig);

  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, payload: null };
  }

  try {
    const jsonStr = Buffer.from(b64Payload, 'base64url').toString('utf8');
    const payload = JSON.parse(jsonStr);

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { valid: false, payload: null };
    }
    if (payload.v !== 1 || payload.eid == null || payload.pid == null) {
      return { valid: false, payload: null };
    }

    return { valid: true, payload };
  } catch {
    return { valid: false, payload: null };
  }
}

