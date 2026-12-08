-- EventFlow email queue migration (idempotent)
-- Adds per-participant delivery tracking for the "Send QR emails" feature.

alter table participants add column if not exists email_status text default 'pending';
alter table participants add column if not exists email_sent_at timestamptz;
alter table participants add column if not exists email_error text;
alter table participants add column if not exists email_attempts int not null default 0;

-- Normalize legacy values so the queue can always reason about a known status.
update participants set email_status = 'pending' where email_status is null;
update participants set email_status = 'pending'
where email_status not in ('pending', 'sent', 'failed', 'skipped');
update participants set email_attempts = 0 where email_attempts is null;

alter table participants alter column email_status set default 'pending';
alter table participants alter column email_attempts set default 0;

-- "skipped" is kept for rows imported without an email before this feature.
alter table participants drop constraint if exists participants_email_status_check;
alter table participants add constraint participants_email_status_check
  check (email_status in ('pending', 'sent', 'failed', 'skipped'));

create index if not exists idx_participants_event_email_status
  on participants(event_id, email_status);
