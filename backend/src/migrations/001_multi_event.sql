-- EventFlow multi-event migration (idempotent)
-- Existing data is preserved and attached to a "Default Event" when needed.
-- Safe to run more than once. Fresh databases get the final schema directly.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Events
-- ---------------------------------------------------------------------------
create table if not exists events (
  id serial primary key,
  name text not null,
  venue text,
  description text,
  start_date date,
  end_date date,
  days int not null default 1,
  status text not null default 'draft',
  created_at timestamptz not null default now()
);

alter table events add column if not exists venue text;
alter table events add column if not exists description text;
alter table events add column if not exists start_date date;
alter table events add column if not exists end_date date;
alter table events add column if not exists days int not null default 1;
alter table events add column if not exists status text not null default 'draft';
alter table events add column if not exists created_at timestamptz not null default now();

-- Older releases used "completed"; the public status set is now draft/active/closed.
update events set status = 'closed' where status = 'completed';
update events set status = 'draft'
where status is null or status not in ('draft', 'active', 'closed');

alter table events drop constraint if exists events_status_check;
alter table events add constraint events_status_check
  check (status in ('draft', 'active', 'closed'));

create table if not exists event_settings (
  event_id int primary key references events(id) on delete cascade,
  entry_enabled boolean not null default false,
  entry_start_time time,
  entry_end_time time,
  food_enabled boolean not null default false,
  meals_per_day jsonb not null default '[]'::jsonb,
  certificate_enabled boolean not null default false,
  certificate_day int,
  kit_enabled boolean not null default false
);

-- ---------------------------------------------------------------------------
-- Participants (attendees only)
-- ---------------------------------------------------------------------------
create table if not exists participants (
  id serial primary key,
  event_id int references events(id) on delete cascade,
  name text not null,
  email text,
  phone text,
  qr_token text unique not null default gen_random_uuid()::text,
  certificate_eligible boolean not null default true,
  email_status text default 'pending',
  email_sent_at timestamptz,
  email_error text,
  created_at timestamptz not null default now()
);

alter table participants add column if not exists event_id int references events(id) on delete cascade;
alter table participants add column if not exists email_status text default 'pending';
alter table participants add column if not exists email_sent_at timestamptz;
alter table participants add column if not exists email_error text;
alter table participants add column if not exists certificate_eligible boolean not null default true;
alter table participants add column if not exists created_at timestamptz not null default now();
alter table participants add column if not exists qr_token text;

update participants set qr_token = gen_random_uuid()::text where qr_token is null;
alter table participants alter column qr_token set default gen_random_uuid()::text;
alter table participants alter column qr_token set not null;
create unique index if not exists participants_qr_token_key on participants(qr_token);

-- ---------------------------------------------------------------------------
-- Checkpoints
-- ---------------------------------------------------------------------------
create table if not exists checkpoints (
  id serial primary key,
  event_id int references events(id) on delete cascade,
  name text not null,
  type text not null default 'custom',
  day int,
  start_time time,
  end_time time,
  active boolean not null default true
);

alter table checkpoints add column if not exists event_id int references events(id) on delete cascade;
alter table checkpoints add column if not exists start_time time;
alter table checkpoints add column if not exists end_time time;
alter table checkpoints add column if not exists active boolean not null default true;

alter table checkpoints drop constraint if exists checkpoints_type_check;
alter table checkpoints add constraint checkpoints_type_check
  check (type in ('entry', 'food', 'certificate', 'kit', 'custom'));

-- ---------------------------------------------------------------------------
-- Backfill legacy rows into one Default Event
-- ---------------------------------------------------------------------------
do $$
declare
  default_event_id int;
  legacy_days int;
begin
  if exists (select 1 from participants where event_id is null)
     or exists (select 1 from checkpoints where event_id is null) then
    select id into default_event_id
    from events
    where name = 'Default Event'
    order by id
    limit 1;

    if default_event_id is null then
      select greatest(1, coalesce(max(day), 1)) into legacy_days from checkpoints;
      insert into events(name, venue, description, start_date, end_date, days, status)
      values (
        'Default Event',
        null,
        'Automatically created while migrating legacy participants and checkpoints.',
        current_date,
        current_date + (legacy_days - 1),
        legacy_days,
        'active'
      )
      returning id into default_event_id;
    end if;

    update participants set event_id = default_event_id where event_id is null;
    update checkpoints set event_id = default_event_id where event_id is null;
  end if;

  if default_event_id is not null then
    insert into event_settings(event_id) values (default_event_id)
    on conflict (event_id) do nothing;
  end if;
end $$;

alter table participants alter column event_id set not null;
alter table checkpoints alter column event_id set not null;

-- Every event has exactly one settings row, including events created outside
-- the admin UI (for example by an earlier version of this migration).
insert into event_settings(event_id)
select id from events
on conflict (event_id) do nothing;

-- ---------------------------------------------------------------------------
-- Remove legacy global uniqueness
-- ---------------------------------------------------------------------------
-- Old schemas made participant email/phone unique across the whole database.
-- Those constraints must go before per-event uniqueness can be introduced.
do $$
declare
  con record;
  idx record;
begin
  for con in
    select conname, pg_get_constraintdef(oid) as def
    from pg_constraint
    where conrelid = 'participants'::regclass and contype = 'u'
  loop
    if (con.def ilike '%email%' or con.def ilike '%phone%')
       and con.def not ilike '%event_id%' then
      execute format('alter table participants drop constraint %I', con.conname);
    end if;
  end loop;

  for idx in
    select indexname, indexdef
    from pg_indexes
    where schemaname = 'public' and tablename = 'participants'
      and indexdef like 'CREATE UNIQUE INDEX%'
  loop
    if (idx.indexdef ilike '%(email)%' or idx.indexdef ilike '%(phone)%')
       and idx.indexdef not ilike '%event_id%' then
      execute format('drop index if exists %I', idx.indexname);
    end if;
  end loop;
end $$;

-- Old schemas also made checkpoint names globally unique, which would block
-- using the same meal/entry checkpoint name in more than one event.
do $$
declare
  con record;
  idx record;
begin
  for con in
    select conname, pg_get_constraintdef(oid) as def
    from pg_constraint
    where conrelid = 'checkpoints'::regclass and contype = 'u'
  loop
    if con.def ilike '%name%' and con.def not ilike '%event_id%' then
      execute format('alter table checkpoints drop constraint %I', con.conname);
    end if;
  end loop;

  for idx in
    select indexname, indexdef
    from pg_indexes
    where schemaname = 'public' and tablename = 'checkpoints'
      and indexdef like 'CREATE UNIQUE INDEX%'
  loop
    if idx.indexdef ilike '%(name)%' and idx.indexdef not ilike '%event_id%' then
      execute format('drop index if exists %I', idx.indexname);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Staff accounts (formerly users)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'users'
  ) and not exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'staff'
  ) then
    alter table users rename to staff;
  end if;
end $$;

create table if not exists staff (
  id serial primary key,
  name text not null,
  username text unique not null,
  password_hash text not null,
  role text not null check (role in ('admin', 'volunteer')),
  created_at timestamptz not null default now()
);

-- If both tables existed in an unusual partial migration, copy missing rows.
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'users'
  ) and exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'staff'
  ) then
    insert into staff(id, name, username, password_hash, role, created_at)
    select id, name, username, password_hash, role, created_at from users
    on conflict (username) do nothing;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Volunteer assignments (formerly user_checkpoints)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'user_checkpoints'
  ) and not exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'volunteer_assignments'
  ) then
    alter table user_checkpoints rename to volunteer_assignments;
  end if;
end $$;

create table if not exists volunteer_assignments (
  staff_id int not null references staff(id) on delete cascade,
  checkpoint_id int not null references checkpoints(id) on delete cascade,
  primary key (staff_id, checkpoint_id)
);

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'volunteer_assignments' and column_name = 'user_id'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'volunteer_assignments' and column_name = 'staff_id'
  ) then
    alter table volunteer_assignments rename column user_id to staff_id;
  end if;
end $$;

-- If an older user_checkpoints table still exists alongside the new table, copy it.
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'user_checkpoints'
  ) and exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'volunteer_assignments'
  ) then
    insert into volunteer_assignments(staff_id, checkpoint_id)
    select user_id, checkpoint_id from user_checkpoints
    on conflict do nothing;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Scan logs
-- ---------------------------------------------------------------------------
create table if not exists scan_logs (
  id bigserial primary key,
  participant_id int not null references participants(id) on delete cascade,
  checkpoint_id int not null references checkpoints(id) on delete cascade,
  staff_id int references staff(id),
  scanned_at timestamptz not null default now(),
  unique (participant_id, checkpoint_id)
);

alter table scan_logs add column if not exists staff_id int;
alter table scan_logs add column if not exists scanned_at timestamptz not null default now();

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'scan_logs' and column_name = 'user_id'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'scan_logs' and column_name = 'staff_id'
  ) then
    alter table scan_logs rename column user_id to staff_id;
  end if;
end $$;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'scan_logs' and column_name = 'user_id'
  ) and exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'scan_logs' and column_name = 'staff_id'
  ) then
    update scan_logs set staff_id = user_id where staff_id is null;
  end if;
end $$;

-- Keep one log per participant/checkpoint, then guarantee the duplicate-scan
-- rule even when the table came from an older schema without the constraint.
delete from scan_logs a
using scan_logs b
where a.id > b.id
  and a.participant_id = b.participant_id
  and a.checkpoint_id = b.checkpoint_id;

alter table scan_logs drop constraint if exists scan_logs_participant_id_checkpoint_id_key;
alter table scan_logs add constraint scan_logs_participant_id_checkpoint_id_key
  unique (participant_id, checkpoint_id);

-- Deleting a staff account must keep scan history, so detach the actor.
do $$
declare
  con record;
begin
  for con in
    select conname
    from pg_constraint
    where conrelid = 'scan_logs'::regclass and contype = 'f'
      and pg_get_constraintdef(oid) ilike '%references staff(id)%'
  loop
    execute format('alter table scan_logs drop constraint %I', con.conname);
  end loop;
end $$;

alter table scan_logs add constraint scan_logs_staff_id_fkey
  foreign key (staff_id) references staff(id) on delete set null;

-- ---------------------------------------------------------------------------
-- Per-event duplicate prevention
-- ---------------------------------------------------------------------------
update participants set phone = null where phone is not null and btrim(phone) = '';
update participants set email = null where email is not null and btrim(email) = '';

-- Keep the earliest participant for a duplicated phone; clear later duplicates
-- so the unique index can be created without deleting attendee records.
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

-- Duplicate emails are also cleared (case-insensitively) before adding the
-- per-event email index so an old database cannot block the migration.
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

drop index if exists idx_participants_email_lower;
create unique index if not exists idx_participants_event_email_lower
  on participants(event_id, lower(email)) where email is not null;

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------
create index if not exists idx_scan_cp on scan_logs(checkpoint_id);
create index if not exists idx_scan_participant on scan_logs(participant_id);
create index if not exists idx_scan_staff on scan_logs(staff_id);
create index if not exists idx_part_name on participants(lower(name));
create index if not exists idx_checkpoints_event on checkpoints(event_id);
create index if not exists idx_participants_event on participants(event_id);
create index if not exists idx_events_status on events(status);
create index if not exists idx_volunteer_assignments_cp on volunteer_assignments(checkpoint_id);
