import { q } from './db.js';
import { sendQr } from './mailer.js';

const CONCURRENCY = Math.min(5, Math.max(1, Number(process.env.EMAIL_CONCURRENCY) || 3));
const SEND_DELAY_MS = Math.max(0, Number(process.env.EMAIL_DELAY_MS) || 300);
const MAX_RETRIES = 3;
const RETRY_BASE_MS = Math.max(100, Number(process.env.EMAIL_RETRY_BASE_MS) || 1000);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const TRANSIENT_CODES = new Set([
  'ECONNECTION',
  'ETIMEDOUT',
  'ESOCKET',
  'EDNS',
  'EAI_AGAIN',
  'ECONNRESET',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

const queue = [];
const queuedIds = new Set();
let active = 0;
let pumpTimer = null;

const run = {
  running: false,
  total: 0,
  sent: 0,
  failed: 0,
  pending: 0,
  startedAt: null,
  finishedAt: null,
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function safeErrorMessage(error) {
  let message = String(error?.message || 'Email send failed');
  const secret = process.env.SMTP_PASS;
  if (secret) message = message.split(secret).join('***');
  return message.slice(0, 1000);
}

function isTemporaryError(error) {
  if (!error) return false;
  if (error.code === 'SMTP_NOT_CONFIGURED') return false;
  if (['EAUTH', 'EENVELOPE', 'EMESSAGE', 'EACCES'].includes(error.code)) return false;
  if (TRANSIENT_CODES.has(error.code)) return true;

  const responseCode = Number(error.responseCode);
  if (Number.isFinite(responseCode) && responseCode > 0) {
    return responseCode >= 400 && responseCode < 500;
  }

  // Unknown SMTP/network failures are treated as temporary so they get retried.
  return true;
}

function beginRun() {
  run.running = true;
  run.total = 0;
  run.sent = 0;
  run.failed = 0;
  run.pending = 0;
  run.startedAt = Date.now();
  run.finishedAt = null;
}

function recordResult(ok) {
  if (!run.running) return;
  if (ok) run.sent++;
  else run.failed++;
  run.pending = Math.max(0, run.total - run.sent - run.failed);
}

function maybeFinish() {
  if (!run.running) return;
  if (active > 0 || queue.length > 0 || pumpTimer) return;
  run.running = false;
  run.pending = 0;
  run.finishedAt = Date.now();
}

function schedulePump(delay = SEND_DELAY_MS) {
  if (pumpTimer) return;
  pumpTimer = setTimeout(() => {
    pumpTimer = null;
    pump();
  }, delay);
  if (pumpTimer.unref) pumpTimer.unref();
}

async function markSent(participantId, attempts) {
  await q(
    `update participants
     set email_status='sent', email_sent_at=now(), email_error=null,
         email_attempts=coalesce(email_attempts,0)+$2
     where id=$1`,
    [participantId, attempts]
  );
}

async function markFailed(participantId, message, attempts) {
  await q(
    `update participants
     set email_status='failed', email_error=$2,
         email_attempts=coalesce(email_attempts,0)+$3
     where id=$1`,
    [participantId, message, attempts]
  );
}

async function processOne(participant) {
  const email = String(participant?.email || '').trim();

  if (!EMAIL_RE.test(email)) {
    try {
      await markFailed(participant.id, 'no email', 0);
    } catch (error) {
      console.error(`Could not update email status for participant ${participant.id}: ${error.message}`);
    }
    recordResult(false);
    return false;
  }

  let attempts = 0;
  let lastError;

  for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
    attempts = attempt;
    try {
      await sendQr({ ...participant, email });
    } catch (error) {
      lastError = error;
      if (!isTemporaryError(error) || attempt > MAX_RETRIES) break;
      await sleep(RETRY_BASE_MS * (2 ** (attempt - 1)));
      continue;
    }

    try {
      await markSent(participant.id, attempts);
    } catch (error) {
      console.error(`QR email sent but status update failed for participant ${participant.id}: ${error.message}`);
    }
    recordResult(true);
    return true;
  }

  const message = safeErrorMessage(lastError);
  console.error(`QR email failed for participant ${participant.id}: ${message}`);

  try {
    await markFailed(participant.id, message, attempts);
  } catch (error) {
    console.error(`Could not update email status for participant ${participant.id}: ${error.message}`);
  }
  recordResult(false);
  return false;
}

function pump() {
  if (!queue.length || active >= CONCURRENCY) {
    maybeFinish();
    return;
  }

  const participant = queue.shift();
  active++;

  processOne(participant)
    .catch((error) => console.error(`Email queue error: ${error.message}`))
    .finally(() => {
      active--;
      queuedIds.delete(participant.id);
      if (queue.length) schedulePump(SEND_DELAY_MS);
      else maybeFinish();
    });

  if (queue.length && active < CONCURRENCY) schedulePump(SEND_DELAY_MS);
  else maybeFinish();
}

export function enqueueParticipants(participants = []) {
  let added = 0;

  for (const participant of participants) {
    if (!participant?.id || queuedIds.has(participant.id)) continue;
    queuedIds.add(participant.id);
    queue.push(participant);
    added++;
  }

  if (!added) return 0;
  if (!run.running) beginRun();

  run.total += added;
  run.pending += added;
  schedulePump(0);
  return added;
}

export function startEmailRun(participants = []) {
  if (run.running) {
    const error = new Error('An email run is already in progress.');
    error.code = 'EMAIL_RUNNING';
    throw error;
  }
  return enqueueParticipants(participants);
}

export function getEmailRunStatus() {
  return {
    running: run.running,
    total: run.total,
    sent: run.sent,
    failed: run.failed,
    pending: run.pending,
  };
}

export async function resumePendingEmails() {
  const rows = (await q(
    `select p.id, p.name, p.email, p.phone, p.qr_token, p.email_status, p.event_id, e.name as event_name
     from participants p join events e on e.id = p.event_id
     where p.email_status='pending'
       and p.email is not null and btrim(p.email) <> ''
     order by p.id`
  )).rows;
  const queued = enqueueParticipants(rows);
  if (queued) console.log(`Resuming ${queued} pending QR email(s).`);
  return queued;
}
