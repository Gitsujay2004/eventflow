import 'dotenv/config';
import path from 'path';
import fs from 'fs';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import { ZipArchive } from 'archiver';
import multer from 'multer';
import { parse as parseCsv } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import { q, pool, checkDatabase, getDatabaseHealth } from './db.js';
import { validateConfig } from './config.js';
import { sendQr } from './mailer.js';
import { buildQrString, verifyQrString, maskPhone, QR_CORRECTION_LEVEL } from './qr.js';
import {
  enqueueParticipants,
  getEmailRunStatus,
  resumePendingEmails,
  startEmailRun,
} from './mailQueue.js';
import { createEventsRouter } from './routes/events.js';
import {
  HttpError,
  changePasswordSchema,
  loginSchema,
  paginationSchema,
  parse,
  parseEventId,
  participantCreateSchema,
  participantUpdateSchema,
  scanSchema,
  sendQrSchema,
  sendQrTestSchema,
  staffAssignSchema,
  staffCreateSchema,
} from './validation.js';

const config = validateConfig();

await checkDatabase();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);

const corsOptions = config.corsOrigins === '*'
  ? undefined
  : Array.isArray(config.corsOrigins) && config.corsOrigins.length
    ? {
        origin(origin, callback) {
          if (!origin || config.corsOrigins.includes(origin)) return callback(null, true);
          return callback(new HttpError(403, 'Origin not allowed by CORS', 'CORS_FORBIDDEN'));
        },
      }
    : config.isProduction
      ? { origin: false }
      : undefined;

app.use(
  helmet({
    contentSecurityPolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }),
  cors(corsOptions),
  express.json({ limit: '1mb' })
);

app.use((req, res, next) => {
  const incomingId = req.headers['x-request-id'];
  const requestId = typeof incomingId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(incomingId)
    ? incomingId
    : randomUUID();
  req.id = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    if (req.path === '/livez') return;
    if (req.path === '/healthz' && res.statusCode < 400) return;
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    const entry = {
      level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      requestId,
      method: req.method,
      path: req.originalUrl || req.url,
      status: res.statusCode,
      durationMs: Math.round(durationMs * 10) / 10,
    };
    if (config.isProduction) {
      console.log(JSON.stringify(entry));
    } else if (req.originalUrl?.startsWith('/api') || res.statusCode >= 400) {
      console.log(`[${entry.method}] ${entry.path} -> ${entry.status} (${entry.durationMs}ms)`);
    }
  });
  next();
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: Number(process.env.RATE_LIMIT_MAX) || 600,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === '/health',
  message: { error: 'Too many requests. Please slow down and try again.', code: 'RATE_LIMITED' },
});
app.use('/api', apiLimiter);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many failed sign-in attempts. Please wait 15 minutes and try again.', code: 'RATE_LIMITED' },
});

const emailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many email requests. Please wait a few minutes.', code: 'RATE_LIMITED' },
});
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const wrap = (f) => (req, res, next) => f(req, res, next).catch(next);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EVENT_TIMEZONE = process.env.EVENT_TIMEZONE || 'Asia/Kolkata';
const CSV_COLUMNS = new Set(['name', 'email', 'phone', 'date_of_birth', 'dob', 'certificate_eligible']);
const STATUS_LABEL = { draft: 'Draft', active: 'Active', closed: 'Closed' };

const auth = (...roles) => (req, res, next) => {
  try {
    req.user = jwt.verify((req.headers.authorization || '').slice(7), process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Please sign in again.' });
  }
  if (roles.length && !roles.includes(req.user.role)) return res.status(403).json({ error: 'You do not have access to this action.' });
  next();
};
const admin = auth('admin');

const text = (value) => (value === null || value === undefined ? '' : String(value).trim());

function eventIdFrom(req) {
  return parseEventId(req.query?.eventId ?? req.body?.eventId);
}

function requireEventId(req) {
  const eventId = eventIdFrom(req);
  if (!eventId) throw new HttpError(400, 'eventId is required', 'EVENT_REQUIRED');
  return eventId;
}

async function requireEvent(eventId) {
  const event = (await q('select id, name, status from events where id=$1', [eventId])).rows[0];
  if (!event) throw new HttpError(404, 'Event not found', 'EVENT_NOT_FOUND');
  return event;
}

function mailErrorMessage(error) {
  let message = String(error?.message || 'Email send failed');
  const secret = process.env.SMTP_PASS;
  if (secret) message = message.split(secret).join('***');
  return message;
}

async function qrRecipients({ eventId, mode, participantIds }) {
  const params = [];
  const conditions = [];

  if (eventId) {
    params.push(eventId);
    conditions.push(`p.event_id=$${params.length}`);
  }
  if (Array.isArray(participantIds)) {
    if (!participantIds.length) return [];
    params.push(participantIds);
    conditions.push(`p.id = any($${params.length}::int[])`);
  }
  if (mode === 'pending') conditions.push(`p.email_status='pending'`);
  else if (mode === 'failed') conditions.push(`p.email_status='failed'`);

  return (await q(
    `select p.id, p.name, p.email, p.phone, p.qr_token, p.email_status, p.event_id,
            e.name as event_name
     from participants p join events e on e.id = p.event_id
     ${conditions.length ? `where ${conditions.join(' and ')}` : ''}
     order by p.id`,
    params
  )).rows;
}

function currentHHMM(timeZone = EVENT_TIMEZONE) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const hour = parts.find((part) => part.type === 'hour')?.value || '00';
    const minute = parts.find((part) => part.type === 'minute')?.value || '00';
    return `${hour}:${minute}`;
  } catch {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }
}

function outsideWindow(checkpoint) {
  if (!checkpoint.start_time && !checkpoint.end_time) return null;
  const now = currentHHMM();
  const start = checkpoint.start_time ? String(checkpoint.start_time).slice(0, 5) : null;
  const end = checkpoint.end_time ? String(checkpoint.end_time).slice(0, 5) : null;
  if ((start && now < start) || (end && now > end)) {
    return `Scanning window is ${start || '—'} to ${end || '—'} (${EVENT_TIMEZONE}). Current time is ${now}.`;
  }
  return null;
}

const safeFilename = (value = 'eventflow') => (
  String(value).replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'eventflow'
);

function csvBoolean(value, fallback = true) {
  if (value === undefined || value === null || value === '') return fallback;
  return !['false', '0', 'no', 'off'].includes(String(value).trim().toLowerCase());
}

function normalizeDob(value) {
  const raw = text(value);
  if (!raw) return { value: null, invalid: false };
  const parts = raw.split(/[-/]/);
  if (parts.length !== 3 || parts.some((part) => !/^\d+$/.test(part) || part.length < 1 || part.length > 4)) {
    return { value: null, invalid: true };
  }
  let year;
  let month;
  let day;
  if (parts[0].length === 4) {
    [year, month, day] = parts.map(Number);
  } else {
    [day, month, year] = parts.map(Number);
  }
  if (!year || !month || !day || month < 1 || month > 12 || day < 1 || day > 31) {
    return { value: null, invalid: true };
  }
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  const today = new Date().toISOString().slice(0, 10);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso || iso < '1900-01-01' || iso > today) {
    return { value: null, invalid: true };
  }
  return { value: iso, invalid: false };
}

function ageFromDob(dob) {
  if (!dob) return null;
  const birth = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const month = now.getUTCMonth() - birth.getUTCMonth();
  if (month < 0 || (month === 0 && now.getUTCDate() < birth.getUTCDate())) age--;
  return age < 0 ? null : age;
}

// ---------- Health & readiness ----------
app.get('/livez', (req, res) => {
  res.json({ status: 'alive', timestamp: new Date().toISOString() });
});

async function handleHealth(req, res) {
  const db = await getDatabaseHealth();
  const status = db.connected ? 'ok' : 'degraded';
  res.status(db.connected ? 200 : 503).json({
    status,
    uptimeSeconds: Math.floor(process.uptime()),
    database: db.connected ? 'connected' : 'disconnected',
    databaseLatencyMs: db.latencyMs,
    emailQueue: getEmailRunStatus(),
    timestamp: new Date().toISOString(),
  });
}

app.get('/healthz', wrap(handleHealth));
app.get('/api/health', wrap(handleHealth));

// ---------- Events & checkpoints ----------
app.use('/api', createEventsRouter({ auth, admin }));

// ---------- Auth ----------
app.post('/api/auth/login', loginLimiter, wrap(async (req, res) => {
  const { username, password } = parse(loginSchema, req.body);

  if (!username && !password) {
    if (String(process.env.ALLOW_GUEST_LOGIN ?? 'true').toLowerCase() === 'false') {
      return res.status(400).json({ error: 'Username and password are required.' });
    }
    const adminUser = (await q(
      `select id, name, role from staff where role='admin' order by id limit 1`
    )).rows[0];
    if (!adminUser) {
      return res.status(401).json({ error: 'No admin account is configured.' });
    }
    const token = jwt.sign(
      { id: adminUser.id, role: adminUser.role, name: adminUser.name },
      process.env.JWT_SECRET,
      { expiresIn: '12h' }
    );
    return res.json({ token, user: { id: adminUser.id, name: adminUser.name, role: adminUser.role } });
  }

  const u = (await q('select * from staff where username=$1', [username])).rows[0];
  if (!u || !(await bcrypt.compare(password || '', u.password_hash))) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }
  const token = jwt.sign({ id: u.id, role: u.role, name: u.name }, process.env.JWT_SECRET, { expiresIn: '12h' });
  res.json({ token, user: { id: u.id, name: u.name, role: u.role } });
}));

app.get('/api/auth/me', auth(), wrap(async (req, res) => {
  const user = (await q('select id, name, username, role from staff where id=$1', [req.user.id])).rows[0];
  if (!user) return res.status(401).json({ error: 'Please sign in again.' });
  res.json(user);
}));

app.post('/api/auth/change-password', auth(), wrap(async (req, res) => {
  const { currentPassword, newPassword } = parse(changePasswordSchema, req.body);
  const user = (await q('select id, password_hash from staff where id=$1', [req.user.id])).rows[0];
  if (!user) return res.status(401).json({ error: 'Please sign in again.' });

  const matches = await bcrypt.compare(currentPassword, user.password_hash);
  if (!matches) {
    return res.status(400).json({ error: 'Current password is incorrect.', code: 'INVALID_PASSWORD' });
  }

  await q('update staff set password_hash=$1 where id=$2', [await bcrypt.hash(newPassword, 10), user.id]);
  res.json({ ok: true, message: 'Password updated successfully.' });
}));

// ---------- Scan (core) ----------
app.post('/api/scan', auth(), wrap(async (req, res) => {
  const { token, checkpointId } = parse(scanSchema, req.body);
  const cp = (await q(
    `select c.*, e.status as event_status, e.id as event_id, e.name as event_name
     from checkpoints c join events e on e.id = c.event_id
     where c.id = $1 and c.active`,
    [checkpointId]
  )).rows[0];

  if (!cp) return res.status(404).json({ status: 'error', message: 'Checkpoint not found.' });
  if (cp.event_status !== 'active') {
    return res.status(400).json({ status: 'error', message: 'This event is not active. Scanning is not allowed.' });
  }

  if (req.user.role !== 'admin') {
    const ok = await q(
      'select 1 from volunteer_assignments where staff_id=$1 and checkpoint_id=$2',
      [req.user.id, cp.id]
    );
    if (!ok.rowCount) return res.status(403).json({ status: 'error', message: 'This checkpoint is not assigned to you.' });
  }

  const trimmedToken = text(token);
  let participant = null;

  // 1. Verify signed QR string
  const verified = verifyQrString(trimmedToken);

  if (verified.valid) {
    const payload = verified.payload;

    // NEVER trust QR claims: always load participant from DB
    const pRow = (await q(
      `select p.id, p.name, p.phone, p.certificate_eligible, p.event_id, e.name as event_name
       from participants p
       join events e on e.id = p.event_id
       where p.id = $1`,
      [payload.pid]
    )).rows[0];

    if (!pRow) {
      return res.status(404).json({
        status: 'not_found',
        eventName: cp.event_name,
        event: cp.event_name,
        checkpointName: cp.name,
        checkpoint: cp.name,
        message: 'Participant record not found in system.',
      });
    }

    // Check if participant or payload event matches checkpoint event
    if (pRow.event_id !== cp.event_id || payload.eid !== cp.event_id) {
      return res.json({
        status: 'wrong_event',
        eventName: cp.event_name,
        event: cp.event_name,
        participantId: pRow.id,
        name: pRow.name,
        phone: maskPhone(pRow.phone),
        checkpointName: cp.name,
        checkpoint: cp.name,
        participantEvent: pRow.event_name,
        message: `This participant is registered for "${pRow.event_name}". Scans at this checkpoint are only valid for "${cp.event_name}".`,
      });
    }

    participant = pRow;
  } else {
    // 2. Legacy fallback if enabled
    const acceptLegacy = (process.env.QR_ACCEPT_LEGACY ?? 'true').toLowerCase() === 'true';
    if (acceptLegacy) {
      const legacyRow = (await q(
        `select p.id, p.name, p.phone, p.certificate_eligible, p.event_id, e.name as event_name
         from participants p
         join events e on e.id = p.event_id
         where p.qr_token = $1`,
        [trimmedToken]
      )).rows[0];

      if (legacyRow) {
        if (legacyRow.event_id !== cp.event_id) {
          return res.json({
            status: 'wrong_event',
            eventName: cp.event_name,
            event: cp.event_name,
            participantId: legacyRow.id,
            name: legacyRow.name,
            phone: maskPhone(legacyRow.phone),
            checkpointName: cp.name,
            checkpoint: cp.name,
            participantEvent: legacyRow.event_name,
            message: `This participant is registered for "${legacyRow.event_name}". Scans at this checkpoint are only valid for "${cp.event_name}".`,
          });
        }
        participant = legacyRow;
      } else {
        return res.status(400).json({
          status: 'invalid_qr',
          eventName: cp.event_name,
          event: cp.event_name,
          checkpointName: cp.name,
          checkpoint: cp.name,
          message: 'Invalid QR code. Could not verify signature or find legacy token.',
        });
      }
    } else {
      return res.status(400).json({
        status: 'invalid_qr',
        eventName: cp.event_name,
        event: cp.event_name,
        checkpointName: cp.name,
        checkpoint: cp.name,
        message: 'Invalid QR code signature.',
      });
    }
  }

  const windowError = outsideWindow(cp);
  if (windowError) {
    return res.json({
      status: 'outside_time',
      eventName: cp.event_name,
      event: cp.event_name,
      participantId: participant.id,
      name: participant.name,
      phone: maskPhone(participant.phone),
      checkpointName: cp.name,
      checkpoint: cp.name,
      message: windowError,
    });
  }

  if (cp.type === 'certificate' && !participant.certificate_eligible) {
    return res.json({
      status: 'not_eligible',
      eventName: cp.event_name,
      event: cp.event_name,
      participantId: participant.id,
      name: participant.name,
      phone: maskPhone(participant.phone),
      checkpointName: cp.name,
      checkpoint: cp.name,
      message: 'This participant is not eligible for a certificate.',
    });
  }

  const ins = await q(
    'insert into scan_logs(participant_id,checkpoint_id,staff_id) values($1,$2,$3) on conflict do nothing returning scanned_at',
    [participant.id, cp.id, req.user.id]
  );
  if (ins.rowCount) {
    return res.json({
      status: 'ok',
      eventName: cp.event_name,
      event: cp.event_name,
      participantId: participant.id,
      name: participant.name,
      phone: maskPhone(participant.phone),
      checkpointName: cp.name,
      checkpoint: cp.name,
      at: ins.rows[0].scanned_at,
      message: 'Success',
    });
  }
  const prev = (await q(
    'select scanned_at from scan_logs where participant_id=$1 and checkpoint_id=$2',
    [participant.id, cp.id]
  )).rows[0];
  res.json({
    status: 'duplicate',
    eventName: cp.event_name,
    event: cp.event_name,
    participantId: participant.id,
    name: participant.name,
    phone: maskPhone(participant.phone),
    checkpointName: cp.name,
    checkpoint: cp.name,
    at: prev?.scanned_at,
    message: 'Already scanned.',
  });
}));

app.get('/api/scans/mine', auth(), wrap(async (req, res) => {
  const checkpointId = parseEventId(req.query.checkpointId);
  if (!checkpointId) return res.status(400).json({ error: 'checkpointId is required' });
  const cp = (await q('select id from checkpoints where id=$1', [checkpointId])).rows[0];
  if (!cp) return res.status(404).json({ error: 'Checkpoint not found' });
  if (req.user.role !== 'admin') {
    const ok = await q(
      'select 1 from volunteer_assignments where staff_id=$1 and checkpoint_id=$2',
      [req.user.id, checkpointId]
    );
    if (!ok.rowCount) return res.status(403).json({ error: 'This checkpoint is not assigned to you.' });
  }
  const rows = (await q(
    `select s.id, p.name participant, p.name name, c.name checkpoint, 'ok' status, s.scanned_at, s.scanned_at at
     from scan_logs s
     join participants p on p.id=s.participant_id
     join checkpoints c on c.id=s.checkpoint_id
     where s.staff_id=$1 and s.checkpoint_id=$2
     order by s.scanned_at desc
     limit 50`,
    [req.user.id, checkpointId]
  )).rows;
  res.json(rows);
}));

// ---------- Participants (attendees) ----------
app.post('/api/participants/import', admin, upload.single('file'), wrap(async (req, res) => {
  const eventId = requireEventId(req);
  const event = await requireEvent(eventId);
  if (!req.file) return res.status(400).json({ error: 'A CSV file is required.' });

  let records;
  try {
    records = parseCsv(req.file.buffer, { skip_empty_lines: true, trim: true, bom: true });
  } catch (error) {
    return res.status(400).json({ error: 'Could not parse the CSV file.', errors: [{ message: error.message }] });
  }
  if (!records.length) return res.status(400).json({ error: 'The CSV file is empty.', errors: [] });

  const headers = records[0].map((header) => text(header).toLowerCase());
  const unknown = headers.filter((header) => header && !CSV_COLUMNS.has(header));
  if (!headers.includes('name')) {
    return res.status(400).json({
      error: 'CSV must include a name column.',
      errors: [{ row: 1, field: 'name', message: 'Missing required column: name' }],
    });
  }
  if (unknown.length) {
    return res.status(400).json({
      error: `Unexpected CSV columns: ${unknown.join(', ')}`,
      errors: unknown.map((column) => ({ row: 1, field: column, message: `Unknown column: ${column}` })),
    });
  }

  const column = (name) => headers.indexOf(name);
  const dataRows = records.slice(1);
  const existing = (await q(
    'select lower(email) email, phone from participants where event_id=$1',
    [eventId]
  )).rows;
  const seenEmails = new Set(existing.map((row) => row.email).filter(Boolean));
  const seenPhones = new Set(existing.map((row) => row.phone).filter(Boolean));

  const errors = [];
  const prepared = [];
  let skipped = 0;
  let skippedDob = 0;

  dataRows.forEach((row, index) => {
    const rowNumber = index + 2;
    const name = text(row[column('name')]);
    const emailRaw = text(row[column('email')]);
    const phoneRaw = text(row[column('phone')]).replace(/[\s()-]+/g, '');
    const dob = normalizeDob(row[column('date_of_birth')] ?? row[column('dob')]);
    const email = emailRaw ? emailRaw.toLowerCase() : null;
    const phone = phoneRaw || null;

    if (!name) {
      skipped++;
      errors.push({ row: rowNumber, field: 'name', code: 'VALIDATION', message: 'Name is required' });
      return;
    }
    if (email && !EMAIL_RE.test(email)) {
      skipped++;
      errors.push({ row: rowNumber, field: 'email', code: 'VALIDATION', message: `Invalid email: ${email}` });
      return;
    }
    if (email && seenEmails.has(email)) {
      skipped++;
      errors.push({ row: rowNumber, field: 'email', code: 'DUPLICATE', message: `Duplicate email in this event: ${email}` });
      return;
    }
    if (phone && seenPhones.has(phone)) {
      skipped++;
      errors.push({ row: rowNumber, field: 'phone', code: 'DUPLICATE', message: `Duplicate phone in this event: ${phone}` });
      return;
    }

    if (email) seenEmails.add(email);
    if (phone) seenPhones.add(phone);
    if (dob.invalid) {
      skippedDob++;
      skipped++;
      errors.push({ row: rowNumber, field: 'date_of_birth', code: 'VALIDATION', message: 'Invalid date of birth; row imported without DOB' });
    }
    prepared.push({
      name,
      email,
      phone,
      date_of_birth: dob.value,
      eligible: csvBoolean(row[column('certificate_eligible')], true),
      emailStatus: email ? 'pending' : 'skipped',
    });
  });

  const inserted = prepared.length ? (await q(
    `insert into participants(event_id,name,email,phone,date_of_birth,certificate_eligible,email_status)
     select $1::int, * from unnest($2::text[],$3::text[],$4::text[],$5::date[],$6::boolean[],$7::text[])
     on conflict do nothing
     returning id,name,email,qr_token,email_status`,
    [
      eventId,
      prepared.map((row) => row.name),
      prepared.map((row) => row.email),
      prepared.map((row) => row.phone),
      prepared.map((row) => row.date_of_birth),
      prepared.map((row) => row.eligible),
      prepared.map((row) => row.emailStatus),
    ]
  )).rows : [];

  const conflicted = prepared.length - inserted.length;
  if (conflicted) {
    skipped += conflicted;
    errors.push({ code: 'DUPLICATE', message: `${conflicted} row(s) conflicted with existing participants.` });
  }

  const queued = inserted
    .filter((participant) => participant.email_status === 'pending' && participant.email)
    .map((participant) => ({ ...participant, event_name: event.name }));
  const emailsQueued = queued.length;
  res.json({ imported: inserted.length, skipped, skippedDob, errors, emailsQueued, total: dataRows.length });
  enqueueParticipants(queued);
}));

// ---------- QR emails ----------
app.post('/api/participants/send-qr', admin, emailLimiter, wrap(async (req, res) => {
  const { mode, participantIds, eventId } = parse(sendQrSchema, req.body);
  const scopedEventId = eventId ?? eventIdFrom(req);
  const recipients = await qrRecipients({ eventId: scopedEventId, mode, participantIds });

  if (!recipients.length) return res.json({ queued: 0 });

  try {
    const queued = startEmailRun(recipients);
    res.json({ queued });
  } catch (error) {
    if (error.code === 'EMAIL_RUNNING') {
      return res.status(409).json({
        error: 'An email run is already in progress. Wait for it to finish and try again.',
        code: 'EMAIL_RUNNING',
      });
    }
    throw error;
  }
}));

app.get('/api/participants/send-qr/status', admin, wrap(async (req, res) => {
  res.json(getEmailRunStatus());
}));

app.post('/api/participants/send-qr/test', admin, emailLimiter, wrap(async (req, res) => {
  const { to } = parse(sendQrTestSchema, req.body);
  const sample = {
    id: 'test',
    name: 'Test Participant',
    email: to,
    qr_token: `EVENTFLOW-TEST-${randomUUID()}`,
    event_name: process.env.EVENT_NAME || 'EventFlow',
  };

  try {
    await sendQr(sample);
  } catch (error) {
    throw new HttpError(502, `Test email failed: ${mailErrorMessage(error)}`, 'EMAIL_SEND_FAILED');
  }

  res.json({ ok: true, to });
}));

app.post('/api/participants/:id/send-qr', admin, wrap(async (req, res) => {
  const participantId = parseEventId(req.params.id);
  if (!participantId) throw new HttpError(400, 'Invalid participant id', 'VALIDATION_ERROR');
  const eventId = eventIdFrom(req);

  const participant = (await q(
    `select p.id, p.name, p.email, p.qr_token, p.email_status, e.name as event_name
     from participants p join events e on e.id = p.event_id
     where p.id=$1 and ($2::int is null or p.event_id=$2)`,
    [participantId, eventId]
  )).rows[0];

  if (!participant) return res.status(404).json({ error: 'Participant not found.' });
  if (!participant.email || !EMAIL_RE.test(participant.email)) {
    await q(
      `update participants set email_status='failed', email_error='no email' where id=$1`,
      [participant.id]
    );
    return res.status(400).json({ error: 'This participant does not have a valid email address.', code: 'NO_EMAIL' });
  }

  const queued = enqueueParticipants([participant]);
  res.json({ queued });
}));

app.get('/api/participants', admin, wrap(async (req, res) => {
  const eventId = requireEventId(req);
  const { page, size } = parse(paginationSchema, req.query);
  const search = text(req.query.search).toLowerCase();
  const sort = text(req.query.sort).toLowerCase();
  const orderBy = sort === 'age-youngest'
    ? 'date_of_birth asc nulls last, id'
    : sort === 'age-oldest'
      ? 'date_of_birth desc nulls last, id'
      : 'id';

  const params = [eventId];
  const conditions = ['p.event_id=$1'];
  if (search) {
    params.push(`%${search}%`);
    const index = params.length;
    conditions.push(`(
      lower(p.name) like $${index}
      or coalesce(p.phone,'') like $${index}
      or lower(coalesce(p.email,'')) like $${index}
    )`);
  }

  const baseSql = `
    select p.id, p.name, p.phone, p.email, to_char(p.date_of_birth,'YYYY-MM-DD') date_of_birth, p.certificate_eligible,
           p.email_status, p.email_sent_at, p.email_error, p.created_at,
           exists(
             select 1 from scan_logs s
             join checkpoints c on c.id=s.checkpoint_id
             where s.participant_id=p.id and c.event_id=p.event_id and c.type='entry'
           ) as entry_done,
           (
             select count(*)::int from scan_logs s
             join checkpoints c on c.id=s.checkpoint_id
             where s.participant_id=p.id and c.event_id=p.event_id and c.type='food'
           ) as food_scanned,
           (
             select count(*)::int from checkpoints c
             where c.event_id=p.event_id and c.type='food' and c.active
           ) as food_total,
           exists(
             select 1 from scan_logs s
             join checkpoints c on c.id=s.checkpoint_id
             where s.participant_id=p.id and c.event_id=p.event_id and c.type='certificate'
           ) as certificate_done,
           exists(
             select 1 from scan_logs s
             join checkpoints c on c.id=s.checkpoint_id
             where s.participant_id=p.id and c.event_id=p.event_id and c.type='kit'
           ) as kit_done
    from participants p
    where ${conditions.join(' and ')}
  `;

  const outer = [];
  const filterValue = (key) => text(req.query[key]).toLowerCase();
  if (filterValue('entry') === 'done') outer.push('entry_done = true');
  if (filterValue('entry') === 'pending') outer.push('entry_done = false');
  if (filterValue('food') === 'done') outer.push('food_total > 0 and food_scanned >= food_total');
  if (filterValue('food') === 'pending') outer.push('food_total > 0 and food_scanned < food_total');
  if (filterValue('certificate') === 'done') outer.push('certificate_done = true');
  if (filterValue('certificate') === 'pending') outer.push('certificate_done = false');
  if (filterValue('kit') === 'done') outer.push('kit_done = true');
  if (filterValue('kit') === 'pending') outer.push('kit_done = false');
  if (filterValue('eligible') === 'true') outer.push('certificate_eligible = true');
  if (filterValue('eligible') === 'false') outer.push('certificate_eligible = false');
  if (filterValue('email_status') && filterValue('email_status') !== 'all') {
    params.push(filterValue('email_status'));
    outer.push(`email_status = $${params.length}`);
  }

  const outerWhere = outer.length ? `where ${outer.join(' and ')}` : '';
  const offset = (page - 1) * size;
  const rows = (await q(
    `with base as (${baseSql})
     select * from base ${outerWhere}
     order by ${orderBy}
     limit $${params.length + 1} offset $${params.length + 2}`,
    [...params, size, offset]
  )).rows;
  const total = (await q(
    `select count(*)::int c from (${baseSql}) base ${outerWhere}`,
    params
  )).rows[0].c;

  res.json({ rows, total, page, size });
}));

app.post('/api/participants', admin, wrap(async (req, res) => {
  const { name, phone, email, date_of_birth, eventId } = parse(participantCreateSchema, req.body);
  const cleanPhone = phone || null;
  const cleanEmail = email?.toLowerCase();
  const cleanDob = date_of_birth || null;

  const row = (await q(
    `insert into participants(event_id,name,email,phone,date_of_birth,certificate_eligible,email_status)
     values ($1,$2,$3,$4,$5,true,$6)
     returning id,name,email,phone,to_char(date_of_birth,'YYYY-MM-DD') date_of_birth,certificate_eligible,email_status,created_at`,
    [eventId, name, cleanEmail || null, cleanPhone, cleanDob, cleanEmail ? 'pending' : 'skipped']
  )).rows[0];

  if (cleanEmail) enqueueParticipants([{ ...row, email: cleanEmail, event_name: (await requireEvent(eventId)).name }]);
  res.status(201).json(row);
}));

app.put('/api/participants/:id', admin, wrap(async (req, res) => {
  const { name, phone, email, date_of_birth, eventId } = parse(participantUpdateSchema, req.body);
  const participantId = parseEventId(req.params.id);
  if (!participantId) throw new HttpError(400, 'Invalid participant id', 'VALIDATION_ERROR');
  const scoped = eventId || eventIdFrom(req);

  const existing = (await q(
    `select id from participants where id=$1 and ($2::int is null or event_id=$2)`,
    [participantId, scoped]
  )).rows[0];
  if (!existing) return res.status(404).json({ error: 'Participant not found.' });

  const row = (await q(
    `update participants
     set name=$1, phone=$2, email=$3, date_of_birth=$4
     where id=$5
     returning id,name,email,phone,to_char(date_of_birth,'YYYY-MM-DD') date_of_birth,certificate_eligible,email_status,created_at`,
    [name, phone || null, email?.toLowerCase() || null, date_of_birth || null, participantId]
  )).rows[0];

  res.json(row);
}));

app.get('/api/participants/email-stats', admin, wrap(async (req, res) => {
  const eventId = requireEventId(req);
  const rows = (await q(
    `select email_status status, count(*)::int c from participants where event_id=$1 group by email_status`,
    [eventId]
  )).rows;
  const stats = { sent: 0, pending: 0, failed: 0, skipped: 0 };
  for (const row of rows) if (row.status in stats) stats[row.status] = row.c;
  res.json(stats);
}));

app.post('/api/participants/resend-failed', admin, wrap(async (req, res) => {
  const eventId = requireEventId(req);
  const rows = (await q(
    `select p.id, p.name, p.email, p.qr_token, e.name as event_name
     from participants p join events e on e.id = p.event_id
     where p.event_id=$1 and p.email_status in ('failed','pending')
       and p.email is not null and p.email <> ''`,
    [eventId]
  )).rows;
  if (rows.length) {
    await q(
      `update participants set email_status='pending', email_error=null where id = any($1::int[])`,
      [rows.map((row) => row.id)]
    );
  }
  const queued = enqueueParticipants(rows);
  res.json({ queued });
}));

app.post('/api/participants/:id/resend-qr', admin, wrap(async (req, res) => {
  const eventId = requireEventId(req);
  const participant = (await q(
    `select p.id, p.name, p.email, p.qr_token, e.name as event_name
     from participants p join events e on e.id = p.event_id
     where p.id=$1 and p.event_id=$2`,
    [req.params.id, eventId]
  )).rows[0];
  if (!participant) return res.status(404).json({ error: 'Participant not found for this event.' });
  if (!participant.email) return res.status(400).json({ error: 'This participant does not have an email address.' });

  await q(
    `update participants set email_status='pending', email_error=null where id=$1 and event_id=$2`,
    [participant.id, eventId]
  );
  enqueueParticipants([{ ...participant, email_status: 'pending' }]);
  res.json({ queued: 1 });
}));

// ---------- QR Generation & Cards (signed payload) ----------
app.get('/api/events/:eventId/participants/:id/qr.png', admin, wrap(async (req, res) => {
  const eventId = parseEventId(req.params.eventId);
  const participantId = parseEventId(req.params.id);
  if (!eventId || !participantId) return res.status(400).json({ error: 'Valid eventId and participant id required' });

  const row = (await q(
    `select p.id, p.name, p.email, p.phone, p.qr_token, e.id as event_id, e.name as event_name
     from participants p join events e on e.id = p.event_id
     where p.id = $1 and p.event_id = $2`,
    [participantId, eventId]
  )).rows[0];

  if (!row) return res.status(404).json({ error: 'Participant not found for this event' });

  const qrString = buildQrString({ id: row.event_id, name: row.event_name }, row);
  const pngBuffer = await QRCode.toBuffer(qrString, {
    errorCorrectionLevel: QR_CORRECTION_LEVEL,
    margin: 2,
    width: 400,
  });

  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Content-Disposition', `inline; filename="${row.id}-${safeFilename(row.name)}-qr.png"`);
  res.send(pngBuffer);
}));

app.get('/api/events/:eventId/qr-cards', admin, wrap(async (req, res) => {
  const eventId = parseEventId(req.params.eventId);
  if (!eventId) return res.status(400).json({ error: 'Valid eventId is required' });

  await requireEvent(eventId);
  const search = text(req.query.search).toLowerCase();

  const params = [eventId];
  let searchClause = '';
  if (search) {
    params.push(`%${search}%`);
    searchClause = `and (lower(p.name) like $2 or cast(p.id as text) like $2 or lower(coalesce(p.email,'')) like $2 or coalesce(p.phone,'') like $2)`;
  }

  const rows = (await q(
    `select p.id, p.name, p.email, p.phone, p.qr_token, e.id as event_id, e.name as event_name
     from participants p join events e on e.id = p.event_id
     where p.event_id = $1 ${searchClause}
     order by p.id`,
    params
  )).rows;

  const cards = await Promise.all(rows.map(async (row) => {
    const qrString = buildQrString({ id: row.event_id, name: row.event_name }, row);
    const qr = await QRCode.toDataURL(qrString, {
      errorCorrectionLevel: QR_CORRECTION_LEVEL,
      margin: 1,
      width: 240,
    });
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      eventId: row.event_id,
      eventName: row.event_name,
      qr,
    };
  }));

  res.json(cards);
}));

app.get('/api/events/:eventId/qr-cards.pdf', admin, wrap(async (req, res) => {
  const eventId = parseEventId(req.params.eventId);
  if (!eventId) return res.status(400).json({ error: 'Valid eventId is required' });

  const event = await requireEvent(eventId);
  const participants = (await q(
    `select p.id, p.name, p.email, p.phone, p.qr_token, e.id as event_id, e.name as event_name
     from participants p join events e on e.id = p.event_id
     where p.event_id = $1 order by p.id`,
    [eventId]
  )).rows;

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${safeFilename(event.name)}-qr-cards.pdf"`);

  const doc = new PDFDocument({ size: 'A4', margin: 20 });
  doc.pipe(res);

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const marginX = 20;
  const marginY = 24;
  const gapX = 15;
  const gapY = 12;
  const cols = 2;
  const rows = 4;
  const cardWidth = (pageWidth - (marginX * 2) - gapX) / cols;
  const cardHeight = (pageHeight - (marginY * 2) - (gapY * 3)) / rows;

  for (let i = 0; i < participants.length; i++) {
    if (i > 0 && i % 8 === 0) {
      doc.addPage({ size: 'A4', margin: 20 });
    }

    const p = participants[i];
    const col = (i % 8) % cols;
    const row = Math.floor((i % 8) / cols);
    const x = marginX + col * (cardWidth + gapX);
    const y = marginY + row * (cardHeight + gapY);

    // Card border
    doc.roundedRect(x, y, cardWidth, cardHeight, 6).lineWidth(1).strokeColor('#E2E8F0').stroke();

    // Top subtle bar
    doc.rect(x + 1, y + 1, cardWidth - 2, 28).fillColor('#F8FAFC').fill();

    // Event name
    doc.fillColor('#4F46E5').font('Helvetica-Bold').fontSize(8)
      .text(event.name.toUpperCase(), x + 10, y + 10, { width: cardWidth - 75, height: 12, ellipsis: true });

    // ID Badge
    doc.roundedRect(x + cardWidth - 62, y + 6, 52, 16, 4).fillColor('#EEF2FF').fill();
    doc.fillColor('#4338CA').font('Helvetica-Bold').fontSize(8)
      .text(`#${p.id}`, x + cardWidth - 62, y + 10, { width: 52, align: 'center' });

    // Participant Name
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(12)
      .text(p.name, x + 10, y + 36, { width: cardWidth - 20, height: 16, ellipsis: true });

    // QR Code image
    const qrString = buildQrString(event, p);
    const qrBuffer = await QRCode.toBuffer(qrString, {
      margin: 1,
      width: 220,
      errorCorrectionLevel: QR_CORRECTION_LEVEL,
    });
    const qrSize = 100;
    doc.image(qrBuffer, x + cardWidth - qrSize - 12, y + 62, { width: qrSize, height: qrSize });

    // Left info (Email, Phone, Note)
    const infoWidth = cardWidth - qrSize - 30;
    doc.fillColor('#64748B').font('Helvetica').fontSize(7.5)
      .text('EMAIL', x + 10, y + 66, { width: infoWidth })
      .fillColor('#334155').font('Helvetica-Bold').fontSize(8.5)
      .text(p.email || '—', x + 10, y + 76, { width: infoWidth, height: 12, ellipsis: true })
      .fillColor('#64748B').font('Helvetica').fontSize(7.5)
      .text('PHONE', x + 10, y + 96, { width: infoWidth })
      .fillColor('#334155').font('Helvetica-Bold').fontSize(8.5)
      .text(p.phone || '—', x + 10, y + 106, { width: infoWidth, height: 12, ellipsis: true })
      .fillColor('#94A3B8').font('Helvetica').fontSize(7)
      .text('Official Event Pass · Scan at checkpoints', x + 10, y + 140, { width: infoWidth });
  }

  doc.end();
}));

app.get('/api/events/:eventId/qr-cards.zip', admin, wrap(async (req, res) => {
  const eventId = parseEventId(req.params.eventId);
  if (!eventId) return res.status(400).json({ error: 'Valid eventId is required' });

  const event = await requireEvent(eventId);
  const participants = (await q(
    `select p.id, p.name, p.email, p.phone, p.qr_token, e.id as event_id, e.name as event_name
     from participants p join events e on e.id = p.event_id
     where p.event_id = $1 order by p.id`,
    [eventId]
  )).rows;

  const zip = new ZipArchive({ zlib: { level: 9 } });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${safeFilename(event.name)}-qr-cards.zip"`);
  zip.pipe(res);

  for (const p of participants) {
    const qrString = buildQrString(event, p);
    const pngBuffer = await QRCode.toBuffer(qrString, {
      margin: 2,
      width: 400,
      errorCorrectionLevel: QR_CORRECTION_LEVEL,
    });
    const filename = `${p.id}-${safeFilename(p.name)}.png`;
    zip.append(pngBuffer, { name: filename });
  }

  await zip.finalize();
}));

app.post('/api/events/:eventId/qr/regenerate', admin, wrap(async (req, res) => {
  const eventId = parseEventId(req.params.eventId);
  if (!eventId) return res.status(400).json({ error: 'Valid eventId is required' });

  const participantId = parseEventId(req.body.participantId || req.body.id);
  if (!participantId) return res.status(400).json({ error: 'Valid participantId is required' });
  const reason = text(req.body.reason) || 'Participant details updated / admin re-issue';

  const event = await requireEvent(eventId);
  const participant = (await q(
    `select id, name, email, phone, qr_token, event_id
     from participants
     where id = $1 and event_id = $2`,
    [participantId, eventId]
  )).rows[0];

  if (!participant) return res.status(404).json({ error: 'Participant not found for this event' });

  const oldQrToken = participant.qr_token;
  const newQrToken = randomUUID();

  // Update participant token
  await q('update participants set qr_token = $1 where id = $2', [newQrToken, participant.id]);

  // Record in qr_audit_logs
  await q(
    `insert into qr_audit_logs(event_id, participant_id, staff_id, old_qr_token, new_qr_token, reason)
     values($1, $2, $3, $4, $5, $6)`,
    [eventId, participant.id, req.user?.id || null, oldQrToken, newQrToken, reason]
  );

  const updatedParticipant = { ...participant, qr_token: newQrToken };
  const qrString = buildQrString(event, updatedParticipant);
  const qr = await QRCode.toDataURL(qrString, {
    errorCorrectionLevel: QR_CORRECTION_LEVEL,
    margin: 1,
    width: 320,
  });

  res.json({
    ok: true,
    participantId: participant.id,
    qrToken: newQrToken,
    qrString,
    qr,
    message: 'QR code regenerated and logged to audit trail.',
  });
}));

app.get('/api/participants/qr-cards', admin, wrap(async (req, res) => {
  const eventId = requireEventId(req);
  const rows = (await q(
    `select p.id, p.name, p.email, p.phone, p.qr_token, e.id as event_id, e.name as event_name
     from participants p join events e on e.id = p.event_id
     where p.event_id = $1 order by p.id`,
    [eventId]
  )).rows;
  res.json(await Promise.all(rows.map(async (row) => {
    const qrString = buildQrString({ id: row.event_id, name: row.event_name }, row);
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      eventId: row.event_id,
      eventName: row.event_name,
      qr: await QRCode.toDataURL(qrString, { errorCorrectionLevel: QR_CORRECTION_LEVEL, margin: 1, width: 240 }),
    };
  })));
}));

app.get('/api/participants/:id/qr', admin, wrap(async (req, res) => {
  const eventId = requireEventId(req);
  const participant = (await q(
    `select p.id, p.name, p.email, p.phone, p.qr_token, e.id as event_id, e.name as event_name
     from participants p join events e on e.id = p.event_id
     where p.id=$1 and p.event_id=$2`,
    [req.params.id, eventId]
  )).rows[0];
  if (!participant) return res.status(404).json({ error: 'Participant not found for this event.' });
  const qrString = buildQrString({ id: participant.event_id, name: participant.event_name }, participant);
  res.json({
    id: participant.id,
    name: participant.name,
    email: participant.email,
    phone: participant.phone,
    eventId: participant.event_id,
    eventName: participant.event_name,
    qr: await QRCode.toDataURL(qrString, { errorCorrectionLevel: QR_CORRECTION_LEVEL, margin: 1, width: 320 }),
  });
}));

app.get('/api/participants/:id/history', admin, wrap(async (req, res) => {
  const eventId = requireEventId(req);
  const participant = (await q(
    'select id from participants where id=$1 and event_id=$2',
    [req.params.id, eventId]
  )).rows[0];
  if (!participant) return res.status(404).json({ error: 'Participant not found for this event.' });
  const rows = (await q(
    `select c.name checkpoint, c.type, c.day, s.scanned_at, st.name staff
     from scan_logs s
     join checkpoints c on c.id=s.checkpoint_id
     left join staff st on st.id=s.staff_id
     where s.participant_id=$1 and c.event_id=$2
     order by s.scanned_at`,
    [req.params.id, eventId]
  )).rows;
  res.json(rows);
}));

app.delete('/api/participants/:id', admin, wrap(async (req, res) => {
  const eventId = requireEventId(req);
  await q('delete from participants where id=$1 and event_id=$2', [req.params.id, eventId]);
  res.json({ ok: true });
}));

// ---------- Staff (volunteers) ----------
app.get('/api/staff', admin, wrap(async (req, res) => {
  const eventId = requireEventId(req);
  const rows = (await q(
    `select st.id, st.name, st.username, st.role, st.created_at,
       coalesce((
         select array_agg(va.checkpoint_id order by va.checkpoint_id)
         from volunteer_assignments va
         join checkpoints c on c.id=va.checkpoint_id
         where va.staff_id=st.id and c.event_id=$1
       ), '{}') checkpoint_ids,
       (
         select count(*)::int from scan_logs s
         join checkpoints c on c.id=s.checkpoint_id
         where s.staff_id=st.id and c.event_id=$1
       ) scans,
       (
         select max(s.scanned_at) from scan_logs s
         join checkpoints c on c.id=s.checkpoint_id
         where s.staff_id=st.id and c.event_id=$1
       ) last_active
     from staff st
     where exists (
       select 1 from volunteer_assignments va
       join checkpoints c on c.id=va.checkpoint_id
       where va.staff_id=st.id and c.event_id=$1
     ) or not exists (
       select 1 from volunteer_assignments va where va.staff_id=st.id
     )
     order by st.id`,
    [eventId]
  )).rows;
  res.json(rows);
}));

app.post('/api/staff', admin, wrap(async (req, res) => {
  const { name, username, password, checkpointIds, eventId } = parse(staffCreateSchema, req.body);
  await requireEvent(eventId);

  if (checkpointIds.length) {
    const allowed = (await q(
      'select count(*)::int c from checkpoints where event_id=$1 and id = any($2::int[])',
      [eventId, checkpointIds]
    )).rows[0].c;
    if (allowed !== checkpointIds.length) {
      return res.status(400).json({ error: 'All checkpoints must belong to the selected event.' });
    }
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    const created = (await client.query(
      `insert into staff(name,username,password_hash,role)
       values($1,$2,$3,'volunteer') returning id`,
      [name, username, await bcrypt.hash(password, 10)]
    )).rows[0];
    for (const checkpointId of checkpointIds) {
      await client.query(
        'insert into volunteer_assignments(staff_id,checkpoint_id) values($1,$2) on conflict do nothing',
        [created.id, checkpointId]
      );
    }
    await client.query('commit');
    res.status(201).json({ id: created.id });
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}));

app.put('/api/staff/:id/checkpoints', admin, wrap(async (req, res) => {
  const { checkpointIds, eventId } = parse(staffAssignSchema, req.body);
  const staffId = parseEventId(req.params.id);
  if (!staffId) return res.status(400).json({ error: 'Invalid staff id' });
  await requireEvent(eventId);

  const member = (await q('select id, role from staff where id=$1', [staffId])).rows[0];
  if (!member || member.role !== 'volunteer') {
    return res.status(404).json({ error: 'Volunteer not found.' });
  }

  if (checkpointIds.length) {
    const allowed = (await q(
      'select count(*)::int c from checkpoints where event_id=$1 and id = any($2::int[])',
      [eventId, checkpointIds]
    )).rows[0].c;
    if (allowed !== checkpointIds.length) {
      return res.status(400).json({ error: 'All checkpoints must belong to the selected event.' });
    }
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `delete from volunteer_assignments
       where staff_id=$1 and checkpoint_id in (select id from checkpoints where event_id=$2)`,
      [staffId, eventId]
    );
    for (const checkpointId of checkpointIds) {
      await client.query(
        'insert into volunteer_assignments(staff_id,checkpoint_id) values($1,$2) on conflict do nothing',
        [staffId, checkpointId]
      );
    }
    await client.query('commit');
    res.json({ ok: true });
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}));

app.delete('/api/staff/:id', admin, wrap(async (req, res) => {
  const eventId = requireEventId(req);
  const staffId = parseEventId(req.params.id);
  if (!staffId) return res.status(400).json({ error: 'Invalid staff id' });

  const member = (await q(
    `select id, role from staff where id=$1`,
    [staffId]
  )).rows[0];
  if (!member || member.role !== 'volunteer') {
    return res.status(404).json({ error: 'Volunteer not found.' });
  }

  const otherEvents = (await q(
    `select count(*)::int c from volunteer_assignments va
     join checkpoints c on c.id=va.checkpoint_id
     where va.staff_id=$1 and c.event_id<>$2`,
    [staffId, eventId]
  )).rows[0].c;
  if (otherEvents > 0) {
    return res.status(409).json({ error: 'This staff member is assigned to other events. Remove those assignments first.' });
  }

  await q('update scan_logs set staff_id=null where staff_id=$1', [staffId]);
  await q(`delete from staff where id=$1 and role='volunteer'`, [staffId]);
  res.json({ ok: true });
}));

// ---------- Dashboard & Reports ----------
app.get('/api/stats', admin, wrap(async (req, res) => {
  const eventId = requireEventId(req);

  const event = (await q(
    `select e.id, e.name, e.venue, e.description,
            to_char(e.start_date,'YYYY-MM-DD') start_date,
            to_char(e.end_date,'YYYY-MM-DD') end_date,
            e.days, e.status, e.created_at
     from events e where e.id=$1`,
    [eventId]
  )).rows[0];
  if (!event) return res.status(404).json({ error: 'Event not found' });

  const total = (await q('select count(*)::int c from participants where event_id=$1', [eventId])).rows[0].c;
  const checkedIn = (await q(
    `select count(distinct s.participant_id)::int c
     from scan_logs s
     join checkpoints c on c.id=s.checkpoint_id
     where c.event_id=$1 and c.type='entry'`,
    [eventId]
  )).rows[0].c;
  const emailPending = (await q(
    `select count(*)::int c from participants where event_id=$1 and email_status='pending'`,
    [eventId]
  )).rows[0].c;

  const checkpoints = (await q(
    `select c.id, c.name, c.type, c.day, c.active,
            to_char(c.start_time,'HH24:MI') start_time,
            to_char(c.end_time,'HH24:MI') end_time,
            count(s.id)::int scanned
     from checkpoints c
     left join scan_logs s on s.checkpoint_id=c.id
     where c.event_id=$1 and c.active
     group by c.id order by c.day nulls last, c.id`,
    [eventId]
  )).rows;
  const recent = (await q(
    `select p.name participant, c.name checkpoint, st.name staff, s.scanned_at
     from scan_logs s
     join participants p on p.id=s.participant_id
     join checkpoints c on c.id=s.checkpoint_id
     left join staff st on st.id=s.staff_id
     where c.event_id=$1 order by s.scanned_at desc limit 15`,
    [eventId]
  )).rows;

  res.json({
    event,
    total,
    checkedIn,
    pending: Math.max(0, total - checkedIn),
    emailPending,
    checkpoints,
    recent,
  });
}));

app.get('/api/reports/export', admin, wrap(async (req, res) => {
  const eventId = requireEventId(req);

  const event = (await q(
    `select id,name,venue,to_char(start_date,'YYYY-MM-DD') start_date,
            to_char(end_date,'YYYY-MM-DD') end_date,status,days
     from events where id=$1`,
    [eventId]
  )).rows[0];
  if (!event) return res.status(404).json({ error: 'Event not found' });

  const total = (await q('select count(*)::int c from participants where event_id=$1', [eventId])).rows[0].c;
  const checkedIn = (await q(
    `select count(distinct s.participant_id)::int c from scan_logs s
     join checkpoints c on c.id=s.checkpoint_id
     where c.event_id=$1 and c.type='entry'`,
    [eventId]
  )).rows[0].c;
  const checkpointRows = (await q(
    `select c.name, c.type, c.day, count(s.id)::int scanned
     from checkpoints c left join scan_logs s on s.checkpoint_id=c.id
     where c.event_id=$1
     group by c.id order by c.day nulls last, c.id`,
    [eventId]
  )).rows;
  const totalScans = checkpointRows.reduce((sum, row) => sum + Number(row.scanned || 0), 0);

  const wb = new ExcelJS.Workbook();

  const summary = wb.addWorksheet('Summary');
  summary.columns = [
    { header: 'Section', key: 'section', width: 18 },
    { header: 'Item', key: 'item', width: 34 },
    { header: 'Value', key: 'value', width: 42 },
  ];
  const summaryRows = [
    ['Event', 'Name', event.name],
    ['Event', 'Venue', event.venue || '—'],
    ['Event', 'Dates', `${event.start_date || '—'} to ${event.end_date || '—'}`],
    ['Event', 'Days', event.days],
    ['Event', 'Status', STATUS_LABEL[event.status] || event.status],
    ['Participants', 'Total participants', total],
    ['Participants', 'Checked in', checkedIn],
    ['Participants', 'Pending entry', Math.max(0, total - checkedIn)],
    ['Scans', 'Total scans', totalScans],
    ['Scans', 'Checkpoints', checkpointRows.length],
  ];
  summaryRows.forEach(([section, item, value]) => summary.addRow({ section, item, value }));
  summary.addRow({});
  summary.addRow({ section: 'Checkpoint', item: 'Name', value: 'Scanned' });
  checkpointRows.forEach((row) => summary.addRow({
    section: row.type,
    item: row.day ? `Day ${row.day} · ${row.name}` : row.name,
    value: row.scanned,
  }));

  const participants = wb.addWorksheet('Participants');
  participants.columns = [
    { header: 'Name', key: 'name', width: 28 },
    { header: 'Phone', key: 'phone', width: 18 },
    { header: 'Email', key: 'email', width: 32 },
    { header: 'Date of Birth', key: 'dob', width: 16 },
    { header: 'Age', key: 'age', width: 10 },
    { header: 'Eligible', key: 'eligible', width: 10 },
    { header: 'Entry', key: 'entry', width: 10 },
    { header: 'Food', key: 'food', width: 12 },
    { header: 'Certificate', key: 'certificate', width: 12 },
    { header: 'Kit', key: 'kit', width: 8 },
    { header: 'Email status', key: 'email_status', width: 14 },
  ];
  (await q(
    `select p.name, p.phone, p.email, to_char(p.date_of_birth,'YYYY-MM-DD') date_of_birth, p.certificate_eligible, p.email_status,
       exists(select 1 from scan_logs s join checkpoints c on c.id=s.checkpoint_id
              where s.participant_id=p.id and c.event_id=p.event_id and c.type='entry') entry_done,
       (select count(*)::int from scan_logs s join checkpoints c on c.id=s.checkpoint_id
        where s.participant_id=p.id and c.event_id=p.event_id and c.type='food') food_scanned,
       (select count(*)::int from checkpoints c where c.event_id=p.event_id and c.type='food' and c.active) food_total,
       exists(select 1 from scan_logs s join checkpoints c on c.id=s.checkpoint_id
              where s.participant_id=p.id and c.event_id=p.event_id and c.type='certificate') certificate_done,
       exists(select 1 from scan_logs s join checkpoints c on c.id=s.checkpoint_id
              where s.participant_id=p.id and c.event_id=p.event_id and c.type='kit') kit_done
     from participants p where p.event_id=$1 order by p.id`,
    [eventId]
  )).rows.forEach((row) => participants.addRow({
     name: row.name,
    phone: row.phone,
    email: row.email,
    dob: row.date_of_birth || '—',
    age: ageFromDob(row.date_of_birth) ?? '—',
    eligible: row.certificate_eligible ? 'Yes' : 'No',
    entry: row.entry_done ? 'Done' : 'Pending',
    food: row.food_total ? `${row.food_scanned}/${row.food_total}` : '—',
    certificate: row.certificate_done ? 'Done' : 'Pending',
    kit: row.kit_done ? 'Done' : 'Pending',
    email_status: row.email_status || 'pending',
  }));

  const scans = wb.addWorksheet('Scan Logs');
  scans.columns = [
    { header: 'Participant', key: 'participant', width: 28 },
    { header: 'Phone', key: 'phone', width: 18 },
    { header: 'Checkpoint', key: 'checkpoint', width: 30 },
    { header: 'Type', key: 'type', width: 14 },
    { header: 'Day', key: 'day', width: 8 },
    { header: 'Staff', key: 'staff', width: 22 },
    { header: 'Scanned at', key: 'scanned_at', width: 24 },
  ];
  (await q(
    `select p.name participant, p.phone, c.name checkpoint, c.type, c.day,
            st.name staff, s.scanned_at
     from scan_logs s
     join participants p on p.id=s.participant_id
     join checkpoints c on c.id=s.checkpoint_id
     left join staff st on st.id=s.staff_id
     where c.event_id=$1 order by s.scanned_at`,
    [eventId]
  )).rows.forEach((row) => scans.addRow({
    participant: row.participant,
    phone: row.phone,
    checkpoint: row.checkpoint,
    type: row.type,
    day: row.day,
    staff: row.staff || '—',
    scanned_at: row.scanned_at ? new Date(row.scanned_at).toLocaleString() : '—',
  }));

  const staffSheet = wb.addWorksheet('Volunteer Activity');
  staffSheet.columns = [
    { header: 'Staff name', key: 'name', width: 28 },
    { header: 'Username', key: 'username', width: 22 },
    { header: 'Assigned checkpoints', key: 'assigned', width: 20 },
    { header: 'Scans', key: 'scans', width: 10 },
    { header: 'Last active', key: 'last_active', width: 24 },
  ];
  (await q(
    `select st.name, st.username,
       (select count(*)::int from volunteer_assignments va
        join checkpoints c on c.id=va.checkpoint_id
        where va.staff_id=st.id and c.event_id=$1) assigned,
       (select count(*)::int from scan_logs s
        join checkpoints c on c.id=s.checkpoint_id
        where s.staff_id=st.id and c.event_id=$1) scans,
       (select max(s.scanned_at) from scan_logs s
        join checkpoints c on c.id=s.checkpoint_id
        where s.staff_id=st.id and c.event_id=$1) last_active
     from staff st
     where exists (select 1 from volunteer_assignments va
                   join checkpoints c on c.id=va.checkpoint_id
                   where va.staff_id=st.id and c.event_id=$1)
     order by st.name`,
    [eventId]
  )).rows.forEach((row) => staffSheet.addRow({
    name: row.name,
    username: row.username,
    assigned: row.assigned,
    scans: row.scans,
    last_active: row.last_active ? new Date(row.last_active).toLocaleString() : 'Never',
  }));

  [summary, participants, scans, staffSheet].forEach((worksheet) => {
    worksheet.getRow(1).font = { bold: true };
    worksheet.views = [{ state: 'frozen', ySplit: 1 }];
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename=${safeFilename(event.name)}-report.xlsx`);
  await wb.xlsx.write(res);
  res.end();
}));

// ---------- Unknown API route (never fall through to the SPA) ----------
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API route not found', code: 'NOT_FOUND' });
});

// ---------- Serve frontend build ----------
const dist = path.join(__dirname, '../../frontend/dist');
if (fs.existsSync(dist)) {
  const assetsDir = path.join(dist, 'assets');
  if (fs.existsSync(assetsDir)) {
    app.use('/assets', express.static(assetsDir, { maxAge: '1y', immutable: true }));
  }
  app.use(
    express.static(dist, {
      maxAge: 0,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );
  app.get('*', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(dist, 'index.html'));
  });
}

// ---------- Centralized error handler ----------
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Uploaded file is too large (maximum 5 MB).', code: 'FILE_TOO_LARGE' });
    }
    return res.status(400).json({ error: err.message, code: 'UPLOAD_ERROR' });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON request body.', code: 'INVALID_JSON' });
  }
  if (err?.code === '23505') {
    return res.status(409).json({ error: 'This record already exists.', code: 'DUPLICATE' });
  }
  if (err?.code === '23503') {
    return res.status(409).json({ error: 'This record is still referenced and cannot be changed.', code: 'REFERENCED' });
  }
  console.error(`[${req.id || 'no-req-id'}]`, err);
  res.status(500).json({ error: 'Server error', requestId: req.id });
});

const server = app.listen(config.port, () => {
  console.log(`EventFlow API listening on port ${config.port} (${config.isProduction ? 'production' : 'development'})`);
  resumePendingEmails().catch((err) => console.error(`Could not resume pending emails: ${err.message}`));
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; closing HTTP server and database pool...`);

  const forceTimer = setTimeout(() => {
    console.error('Graceful shutdown timed out; forcing exit.');
    process.exit(1);
  }, 10000);
  if (forceTimer.unref) forceTimer.unref();

  server.close(async (closeErr) => {
    if (closeErr) console.error('Error closing HTTP server:', closeErr.message);
    try {
      await pool.end();
    } catch (poolErr) {
      console.error('Error closing database pool:', poolErr.message);
    }
    process.exit(closeErr ? 1 : 0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
