-- EventFlow QR data model & audit log migration (idempotent)
-- Adds qr_audit_logs table and ensures per-event unique constraints.

create extension if not exists pgcrypto;

-- 1. Ensure events table exists with required columns
create table if not exists events (
  id serial primary key,
  name text not null,
  venue text,
  start_date date,
  end_date date,
  status text not null default 'draft'
);

alter table events add column if not exists venue text;
alter table events add column if not exists start_date date;
alter table events add column if not exists end_date date;
alter table events add column if not exists status text not null default 'draft';

-- 2. Ensure event_id exists on participants and checkpoints
alter table participants add column if not exists event_id int references events(id) on delete cascade;
alter table checkpoints add column if not exists event_id int references events(id) on delete cascade;

-- Backfill any unassigned participants or checkpoints to a default event
do $$
declare
  default_event_id int;
begin
  if exists (select 1 from participants where event_id is null)
     or exists (select 1 from checkpoints where event_id is null) then
    select id into default_event_id
    from events
    where name = 'Default Event'
    order by id
    limit 1;

    if default_event_id is null then
      insert into events(name, venue, start_date, end_date, status)
      values ('Default Event', null, current_date, current_date, 'active')
      returning id into default_event_id;
    end if;

    update participants set event_id = default_event_id where event_id is null;
    update checkpoints set event_id = default_event_id where event_id is null;
  end if;
end $$;

-- 3. Ensure UNIQUE(event_id, phone) and UNIQUE(event_id, email) where not null
update participants set phone = null where phone is not null and btrim(phone) = '';
update participants set email = null where email is not null and btrim(email) = '';

-- Normalize duplicates before adding unique indexes
with ranked as (
  select id,
         row_number() over (partition by event_id, phone order by id) as rn
  from participants
  where phone is not null
)
update participants p
set phone = null
from ranked r
where p.id = r.id and r.rn > 1;

alter table participants drop constraint if exists participants_event_id_phone_key;
alter table participants add constraint participants_event_id_phone_key
  unique (event_id, phone);

with ranked as (
  select id,
         row_number() over (partition by event_id, lower(email) order by id) as rn
  from participants
  where email is not null and btrim(email) <> ''
)
update participants p
set email = null
from ranked r
where p.id = r.id and r.rn > 1;

create unique index if not exists idx_participants_event_email
  on participants(event_id, email) where email is not null;

create unique index if not exists idx_participants_event_email_lower
  on participants(event_id, lower(email)) where email is not null;

-- 4. Audit table for QR regenerations
create table if not exists qr_audit_logs (
  id bigserial primary key,
  event_id int not null references events(id) on delete cascade,
  participant_id int not null references participants(id) on delete cascade,
  staff_id int references staff(id) on delete set null,
  old_qr_token text,
  new_qr_token text,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists idx_qr_audit_event on qr_audit_logs(event_id);
create index if not exists idx_qr_audit_participant on qr_audit_logs(participant_id);
create index if not exists idx_qr_audit_created_at on qr_audit_logs(created_at desc);

