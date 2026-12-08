import fs from 'fs';
import pg from 'pg';

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query('drop schema public cascade; create schema public;');

  await client.query(`
    create extension if not exists pgcrypto;

    create table events (
      id serial primary key,
      name text not null,
      created_at timestamptz not null default now(),
      status text not null default 'completed'
    );
    insert into events(name, status) values ('Legacy Event', 'completed');

    create table users (
      id serial primary key,
      name text not null,
      username text unique not null,
      password_hash text not null,
      role text not null check (role in ('admin', 'volunteer')),
      created_at timestamptz not null default now()
    );
    insert into users(name, username, password_hash, role)
    values ('Admin', 'admin', 'hash', 'admin'), ('Volunteer', 'vol', 'hash', 'volunteer');

    create table participants (
      id serial primary key,
      name text not null,
      email text unique,
      phone text unique,
      qr_token text unique not null default gen_random_uuid()::text,
      certificate_eligible boolean not null default true,
      email_status text default 'pending',
      email_sent_at timestamptz,
      email_error text,
      created_at timestamptz not null default now()
    );
    insert into participants(name, email, phone)
    values ('Legacy One', 'one@example.com', '9000000001'),
           ('Legacy Two', 'two@example.com', '9000000002');

    create table checkpoints (
      id serial primary key,
      name text unique not null,
      type text not null default 'custom',
      day int,
      start_time time,
      end_time time
    );
    insert into checkpoints(name, type, day)
    values ('Day 1 - Entry', 'entry', 1), ('Day 1 - Lunch', 'food', 1);

    create table user_checkpoints (
      user_id int not null references users(id) on delete cascade,
      checkpoint_id int not null references checkpoints(id) on delete cascade,
      primary key (user_id, checkpoint_id)
    );
    insert into user_checkpoints(user_id, checkpoint_id)
    select 2, id from checkpoints;

    create table scan_logs (
      id serial primary key,
      participant_id int not null references participants(id) on delete cascade,
      checkpoint_id int not null references checkpoints(id) on delete cascade,
      user_id int references users(id),
      scanned_at timestamptz not null default now()
    );
    insert into scan_logs(participant_id, checkpoint_id, user_id)
    values (1, 1, 2), (1, 1, 2);
  `);

  const sql = fs.readFileSync(new URL('./src/migrations/001_multi_event.sql', import.meta.url), 'utf8');
  await client.query(sql);
  await client.query(sql);

  const events = await client.query('select id,name,status,days from events order by id');
  console.log('events:', events.rows);

  const participants = await client.query('select id,name,event_id,email,phone from participants order by id');
  console.log('participants:', participants.rows);

  const checkpoints = await client.query('select id,name,event_id,type,active from checkpoints order by id');
  console.log('checkpoints:', checkpoints.rows);

  const assignments = await client.query('select * from volunteer_assignments order by staff_id, checkpoint_id');
  console.log('assignments:', assignments.rows);

  const scans = await client.query('select id,participant_id,checkpoint_id,staff_id from scan_logs order by id');
  console.log('scans:', scans.rows);

  const tables = await client.query(`select table_name from information_schema.tables where table_schema='public' order by table_name`);
  console.log('tables:', tables.rows.map((r) => r.table_name).join(', '));

  const constraints = await client.query(`
    select conrelid::regclass as table_name, conname, pg_get_constraintdef(oid) def
    from pg_constraint
    where conrelid in ('participants'::regclass, 'checkpoints'::regclass, 'scan_logs'::regclass)
    order by 1,2`);
  console.log(constraints.rows.map((r) => `${r.table_name}: ${r.def}`).join('\n'));
} finally {
  await client.end();
}
