import fs from 'fs';
import pg from 'pg';

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const sql = fs.readFileSync(new URL('./src/migrations/001_multi_event.sql', import.meta.url), 'utf8');
  await client.query(sql);
  await client.query(sql);
  const tables = await client.query(`select table_name from information_schema.tables where table_schema='public' order by table_name`);
  console.log('OK tables:', tables.rows.map((r) => r.table_name).join(', '));
  const constraints = await client.query(`
    select conrelid::regclass as table_name, conname, pg_get_constraintdef(oid) def
    from pg_constraint
    where conrelid in ('participants'::regclass, 'checkpoints'::regclass, 'scan_logs'::regclass)
    order by 1,2`);
  console.log(constraints.rows.map((r) => `${r.table_name}: ${r.def}`).join('\n'));
} finally {
  await client.end();
}
