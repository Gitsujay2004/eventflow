import 'dotenv/config';
import nodemailer from 'nodemailer';
import QRCode from 'qrcode';
import { buildQrString, QR_CORRECTION_LEVEL } from './qr.js';

const port = Number(process.env.SMTP_PORT) || 587;
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port,
  secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
  auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  connectionTimeout: 15000,
  greetingTimeout: 15000,
  socketTimeout: 30000,
});

const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

const safeFilename = (name) => {
  const cleaned = String(name || 'participant')
    .trim()
    .replace(/[^a-z0-9._-]+/gi, '-')
    .replace(/^-+|-+$/g, '');
  return (cleaned || 'participant').slice(0, 60);
};

function buildHtml({ name, eventName, cid, filename }) {
  const safeName = escapeHtml(name);
  const safeEvent = escapeHtml(eventName);
  const safeAttachment = escapeHtml(filename);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Your QR Pass</title>
  <style>
    @media only screen and (max-width: 600px) {
      .container { width: 100% !important; }
      .px { padding-left: 20px !important; padding-right: 20px !important; }
      .qr { width: 240px !important; height: 240px !important; }
      .h1 { font-size: 22px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#f4f5fa;font-family:Arial,Helvetica,sans-serif;color:#1b1b2f;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your QR pass for ${safeEvent} is ready.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5fa;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.06);">
        <tr><td style="background:#4f46e5;padding:28px 32px;color:#ffffff;">
          <div style="font-size:13px;letter-spacing:.12em;text-transform:uppercase;opacity:.85;">Event Pass</div>
          <div class="h1" style="font-size:28px;font-weight:700;line-height:1.25;margin-top:6px;">${safeEvent}</div>
        </td></tr>
        <tr><td class="px" style="padding:32px;">
          <p style="margin:0 0 12px;font-size:16px;">Hello <strong>${safeName}</strong>,</p>
          <p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#4b5563;">Your personal QR pass for <strong>${safeEvent}</strong> is ready. Present the code below at the event.</p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px;background:#f8fafc;border:1px solid #e5e7eb;border-radius:12px;">
            <img class="qr" src="cid:${cid}" width="260" height="260" alt="QR code for ${safeName}" style="display:block;width:260px;height:260px;max-width:100%;height:auto;background:#ffffff;" />
            <p style="margin:14px 0 0;font-size:13px;color:#6b7280;">This QR code is uniquely generated for you.</p>
          </td></tr></table>
          <div style="margin:24px 0 0;padding:16px 18px;background:#eef2ff;border-left:4px solid #4f46e5;border-radius:8px;">
            <p style="margin:0;font-size:14px;line-height:1.6;color:#3730a3;"><strong>How to use it:</strong> Show this QR at entry, food counters, certificate and kit desks. Save it on your phone or print it.</p>
          </div>
          <p style="margin:20px 0 0;font-size:14px;line-height:1.6;color:#374151;">Do not share it with anyone. If the QR image does not appear, open the attached <strong>${safeAttachment}</strong> file.</p>
        </td></tr>
        <tr><td style="padding:18px 32px;background:#f9fafb;border-top:1px solid #e5e7eb;font-size:12px;line-height:1.5;color:#6b7280;text-align:center;">You are receiving this email because you registered for ${safeEvent}.</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

function buildText({ name, eventName, safeName }) {
  return `Hello ${name},

Your personal QR pass for ${eventName} is attached to this email.

Show this QR at entry, food counters, certificate and kit desks. Save it on your phone or print it. Do not share it with anyone.

If the QR does not display in this email, open the attached ${safeName}-qr.png file.`;
}

export async function sendQr(participant) {
  const { id, name = 'Participant', email } = participant || {};

  if (!process.env.SMTP_HOST) {
    const error = new Error('SMTP is not configured (SMTP_HOST is missing)');
    error.code = 'SMTP_NOT_CONFIGURED';
    throw error;
  }

  const from = process.env.MAIL_FROM || process.env.SMTP_USER;
  if (!from) {
    const error = new Error('MAIL_FROM is not configured');
    error.code = 'SMTP_NOT_CONFIGURED';
    throw error;
  }

  if (!email) throw new Error('Participant has no email address');

  const eventName = participant.eventName || participant.event_name || process.env.EVENT_NAME || 'EventFlow';
  const eventId = participant.eventId || participant.event_id || 1;
  const event = { id: eventId, name: eventName };

  const qrString = participant.qrString || buildQrString(event, participant);
  const subject = `Your QR Pass for ${String(eventName).replace(/[\r\n]+/g, ' ')}`;
  const qrBuffer = await QRCode.toBuffer(qrString, {
    type: 'png',
    width: 400,
    margin: 2,
    errorCorrectionLevel: QR_CORRECTION_LEVEL,
  });

  const filename = `${safeFilename(name)}-qr.png`;
  const cid = `qr-${id || 'pass'}@eventflow`;

  return transporter.sendMail({
    from,
    to: email,
    subject,
    text: buildText({ name, eventName, safeName: safeFilename(name) }),
    html: buildHtml({ name, eventName, cid, filename }),
    attachments: [
      { filename, content: qrBuffer, contentType: 'image/png', cid },
      { filename, content: qrBuffer, contentType: 'image/png' },
    ],
  });
}

// Backwards-compatible alias for older imports.
export const sendQrEmail = sendQr;
