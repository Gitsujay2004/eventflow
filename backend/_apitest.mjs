import { spawn } from 'child_process';
import pg from 'pg';

const BASE = 'http://localhost:4400';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

const child = spawn(process.execPath, ['src/server.js'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    PORT: '4400',
    DATABASE_URL: process.env.DATABASE_URL,
    JWT_SECRET: 'test-secret',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let output = '';
child.stdout.on('data', (chunk) => { output += chunk; });
child.stderr.on('data', (chunk) => { output += chunk; });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const response = await fetch(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      if (response.status) return;
    } catch {}
    await sleep(250);
  }
  throw new Error(`Server did not start:\n${output}`);
}

let token = '';
async function request(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${BASE}${path}`, { ...options, headers });
  const type = response.headers.get('content-type') || '';
  const body = type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
  return { status: response.status, body, headers: response.headers };
}

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

try {
  await waitForServer();

  const badLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'wrong' }),
  });
  assert(badLogin.status === 401, 'wrong password is rejected');

  const login = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin@123' }),
  });
  assert(login.status === 200 && login.body.token, 'admin login works');
  token = login.body.token;

  const events = await request('/api/events');
  assert(events.status === 200 && Array.isArray(events.body), 'events list works');
  assert(events.body.length >= 2, 'seed created two events');
  const tech = events.body.find((event) => event.name === 'TechFest 2026');
  const design = events.body.find((event) => event.name === 'Design Summit 2026');
  assert(tech && design, 'sample events are present');

  const stats = await request(`/api/stats?eventId=${tech.id}`);
  assert(stats.status === 200 && stats.body.event.id === tech.id, 'stats are event scoped');
  assert(Array.isArray(stats.body.checkpoints) && stats.body.checkpoints.length > 0, 'stats include checkpoints');

  const list = await request(`/api/participants?eventId=${tech.id}&page=1&size=2`);
  assert(list.status === 200 && list.body.rows.length <= 2 && list.body.total >= 4, 'participants paginate per event');

  const csv = [
    'name,email,phone,certificate_eligible',
    'Import One,import1@example.com,9990000001,true',
    'Import Bad,bad-email,9990000002,true',
    'Import DupEmail,import1@example.com,9990000003,true',
    'Import DupPhone,import4@example.com,9990000001,true',
  ].join('\n');
  const form = new FormData();
  form.append('file', new Blob([csv], { type: 'text/csv' }), 'test.csv');
  form.append('eventId', tech.id);
  const imported = await request('/api/participants/import', { method: 'POST', body: form });
  assert(imported.status === 200, `import succeeds (${imported.status})`);
  assert(imported.body.imported === 1, `one row imported, got ${imported.body.imported}`);
  assert(imported.body.skipped === 3, `three rows skipped, got ${imported.body.skipped}`);
  assert(Array.isArray(imported.body.errors) && imported.body.errors.length >= 3, 'import errors are returned');

  const created = await request('/api/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'API Test Event',
      venue: 'Test Hall',
      start_date: new Date().toISOString().slice(0, 10),
      days: 2,
      status: 'active',
      entry: { enabled: true, start_time: '00:00', end_time: '23:59' },
      food: { enabled: true, meals_per_day: [['Lunch'], ['Dinner']] },
      certificate: { enabled: true, day: 2 },
      kit: { enabled: true },
      custom: [{ name: 'T-shirt', day: 1 }],
    }),
  });
  assert(created.status === 201, `event create works (${created.status})`);
  assert(created.body.checkpoints.length === 7, `checkpoint generator created 7, got ${created.body.checkpoints.length}`);
  const apiEvent = created.body;

  const unassigned = await request('/api/staff', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Unassigned Volunteer',
      username: `unassigned.${Date.now()}`,
      password: 'secret1',
      checkpointIds: [],
      eventId: apiEvent.id,
    }),
  });
  assert(unassigned.status === 201, `staff create works (${unassigned.status})`);

  const staffList = await request(`/api/staff?eventId=${apiEvent.id}`);
  assert(staffList.status === 200, 'staff list works');
  const createdStaff = staffList.body.find((member) => member.id === unassigned.body.id);
  assert(createdStaff && createdStaff.role === 'volunteer', 'new unassigned volunteer is visible in the event');

  const deletedUnassigned = await request(`/api/staff/${unassigned.body.id}?eventId=${apiEvent.id}`, { method: 'DELETE' });
  assert(deletedUnassigned.status === 200, `unassigned volunteer can be deleted (${deletedUnassigned.status})`);

  const designParticipant = (await db.query(
    `select p.id, p.qr_token from participants p where p.event_id=$1 order by p.id limit 1`,
    [design.id]
  )).rows[0];
  const techCheckpoint = (await db.query(
    `select id from checkpoints where event_id=$1 and type='entry' order by id limit 1`,
    [tech.id]
  )).rows[0];

  const wrongEvent = await request('/api/scan', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: designParticipant.qr_token, checkpointId: techCheckpoint.id }),
  });
  assert(wrongEvent.status === 200 && wrongEvent.body.status === 'wrong_event', 'cross-event scans return wrong_event');

  const unscanned = (await db.query(
    `select p.id, p.qr_token from participants p
     where p.event_id=$1 and not exists (
       select 1 from scan_logs s where s.participant_id=p.id and s.checkpoint_id=$2
     ) order by p.id limit 1`,
    [tech.id, techCheckpoint.id]
  )).rows[0];
  assert(unscanned, 'found an unscanned tech participant');
  const scan = await request('/api/scan', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: unscanned.qr_token, checkpointId: techCheckpoint.id }),
  });
  assert(scan.status === 200 && scan.body.status === 'ok', 'valid scan succeeds');
  const duplicate = await request('/api/scan', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: unscanned.qr_token, checkpointId: techCheckpoint.id }),
  });
  assert(duplicate.body.status === 'duplicate', 'repeat scan returns duplicate');

  const exportFile = await request(`/api/reports/export?eventId=${tech.id}`);
  assert(exportFile.status === 200, 'excel export succeeds');
  assert(exportFile.body.length > 1000, 'excel export has content');

  const techStaff = (await db.query(
    `select st.id from staff st where st.username='tech.staff'`
  )).rows[0];
  const scansBefore = (await db.query(`select count(*)::int c from scan_logs where staff_id=$1`, [techStaff.id])).rows[0].c;
  assert(scansBefore > 0, 'seeded volunteer has scans');
  const deleteStaff = await request(`/api/staff/${techStaff.id}?eventId=${tech.id}`, { method: 'DELETE' });
  assert(deleteStaff.status === 200, `volunteer with scans can be deleted (${deleteStaff.status})`);
  const nullScans = (await db.query(`select count(*)::int c from scan_logs where staff_id is null`)).rows[0].c;
  assert(nullScans > 0, 'scan history is preserved when staff is deleted');

  const deleteWithScans = await request(`/api/events/${tech.id}`, { method: 'DELETE' });
  assert(deleteWithScans.status === 409, 'event with scans cannot be deleted');

  const deleteClean = await request(`/api/events/${apiEvent.id}`, { method: 'DELETE' });
  assert(deleteClean.status === 200, 'event without scans can be deleted');

  const unknown = await request('/api/definitely-not-a-route');
  assert(unknown.status === 404 && unknown.body.error, 'unknown API routes return JSON 404');

  console.log('API integration tests passed');
} catch (error) {
  console.error(error.message);
  console.error(output);
  process.exitCode = 1;
} finally {
  child.kill();
  await db.end();
  await sleep(300);
}
