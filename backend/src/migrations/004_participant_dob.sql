-- EventFlow participant date of birth migration (idempotent)
-- Date of birth is optional and is never included in QR codes or QR emails.

alter table participants add column if not exists date_of_birth date;

alter table participants drop constraint if exists participants_date_of_birth_check;
alter table participants add constraint participants_date_of_birth_check
  check (date_of_birth is null or (date_of_birth >= date '1900-01-01' and date_of_birth <= current_date));

create index if not exists idx_participants_event_dob on participants(event_id, date_of_birth);
