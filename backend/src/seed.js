import bcrypt from 'bcryptjs';
import { q, pool } from './db.js';
import { runMigrations } from './migrate.js';

await runMigrations({ closePool: false });

const isProduction = process.env.NODE_ENV === 'production';
const forceDemo = String(process.env.SEED_DEMO || '').toLowerCase() === 'true';

if (isProduction && !forceDemo) {
  console.log('Skipping demo sample data in production (set SEED_DEMO=true to seed sample events).');
  await pool.end();
  process.exit(0);
}

const addDays = (date, count) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
};
const today = () => new Date().toISOString().slice(0, 10);

async function ensureEvent(sample) {
  const existing = (await q('select id from events where name=$1 order by id limit 1', [sample.name])).rows[0];
  if (existing) return existing.id;

  const endDate = addDays(sample.startDate, sample.days - 1);
  const event = (await q(
    `insert into events(name,venue,description,start_date,end_date,days,status)
     values($1,$2,$3,$4,$5,$6,$7) returning id`,
    [sample.name, sample.venue, sample.description, sample.startDate, endDate, sample.days, sample.status]
  )).rows[0];

  await q(
    `insert into event_settings(
       event_id,entry_enabled,entry_start_time,entry_end_time,
       food_enabled,meals_per_day,certificate_enabled,certificate_day,kit_enabled
     ) values($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)`,
    [
      event.id,
      true,
      sample.entryStart,
      sample.entryEnd,
      true,
      JSON.stringify(sample.mealsPerDay),
      true,
      sample.certificateDay,
      true,
    ]
  );

  for (let day = 1; day <= sample.days; day++) {
    await q(
      `insert into checkpoints(event_id,name,type,day,start_time,end_time)
       values($1,$2,'entry',$3,$4,$5)`,
      [event.id, `Day ${day} - Entry`, day, sample.entryStart, sample.entryEnd]
    );
    for (const meal of sample.mealsPerDay[day - 1] || []) {
      await q(
        `insert into checkpoints(event_id,name,type,day)
         values($1,$2,'food',$3)`,
        [event.id, `Day ${day} - ${meal}`, day]
      );
    }
  }

  await q(
    `insert into checkpoints(event_id,name,type,day)
     values($1,$2,'certificate',$3)`,
    [event.id, `Day ${sample.certificateDay} - Certificate`, sample.certificateDay]
  );
  await q(
    `insert into checkpoints(event_id,name,type,day)
     values($1,'Gift / Kit','kit',null)`,
    [event.id]
  );
  for (const custom of sample.custom || []) {
    await q(
      `insert into checkpoints(event_id,name,type,day)
       values($1,$2,'custom',$3)`,
      [event.id, custom.name, custom.day ?? null]
    );
  }

  console.log(`Seeded event: ${sample.name}`);
  return event.id;
}

async function ensureParticipant(eventId, person) {
  const existing = (await q(
    `select id from participants
     where event_id=$1 and (phone=$2 or (email is not null and lower(email)=lower($3)))
     order by id limit 1`,
    [eventId, person.phone, person.email]
  )).rows[0];
  if (existing) return existing.id;

  const inserted = (await q(
    `insert into participants(event_id,name,email,phone,certificate_eligible,email_status)
     values($1,$2,$3,$4,$5,'skipped')
     on conflict do nothing
     returning id`,
    [eventId, person.name, person.email, person.phone, person.eligible !== false]
  )).rows[0];
  return inserted?.id;
}

async function ensureStaff({ name, username, password, role = 'volunteer' }) {
  const existing = (await q('select id from staff where username=$1', [username])).rows[0];
  if (existing) return existing.id;
  return (await q(
    `insert into staff(name,username,password_hash,role)
     values($1,$2,$3,$4) returning id`,
    [name, username, await bcrypt.hash(password, 10), role]
  )).rows[0].id;
}

async function assignAllCheckpoints(eventId, staffId) {
  const checkpoints = (await q(
    'select id from checkpoints where event_id=$1 and active order by id',
    [eventId]
  )).rows;
  for (const checkpoint of checkpoints) {
    await q(
      'insert into volunteer_assignments(staff_id,checkpoint_id) values($1,$2) on conflict do nothing',
      [staffId, checkpoint.id]
    );
  }
}

async function ensureScan(participantId, checkpointId, staffId) {
  if (!participantId || !checkpointId) return;
  await q(
    `insert into scan_logs(participant_id,checkpoint_id,staff_id)
     values($1,$2,$3) on conflict do nothing`,
    [participantId, checkpointId, staffId]
  );
}

const techEventId = await ensureEvent({
  name: 'TechFest 2026',
  venue: 'Chennai Trade Centre',
  description: 'Two-day technology festival with entry, meals, kit and certificates.',
  startDate: today(),
  days: 2,
  status: 'active',
  entryStart: '08:00',
  entryEnd: '11:00',
  mealsPerDay: [
    ['Breakfast', 'Lunch', 'Dinner'],
    ['Breakfast', 'Lunch'],
  ],
  certificateDay: 2,
  custom: [{ name: 'T-shirt', day: 1 }],
});

const designEventId = await ensureEvent({
  name: 'Design Summit 2026',
  venue: 'Bengaluru Convention Hall',
  description: 'Single-day design conference with lunch, snacks, kit and certificate.',
  startDate: addDays(today(), 30),
  days: 1,
  status: 'draft',
  entryStart: '09:00',
  entryEnd: '10:00',
  mealsPerDay: [['Lunch', 'Snacks']],
  certificateDay: 1,
  custom: [{ name: 'Swag Bag', day: 1 }],
});

const techPeople = [
  { name: 'Aarthi Raman', email: 'aarthi@example.com', phone: '9000000101', eligible: true },
  { name: 'Karthik Iyer', email: 'karthik@example.com', phone: '9000000102', eligible: true },
  { name: 'Meera Nair', email: 'meera@example.com', phone: '9000000103', eligible: false },
  { name: 'Rahul Das', email: 'rahul@example.com', phone: '9000000104', eligible: true },
];
const designPeople = [
  { name: 'Divya Menon', email: 'divya@example.com', phone: '9000000201', eligible: true },
  { name: 'Arjun Rao', email: 'arjun@example.com', phone: '9000000202', eligible: true },
  { name: 'Nisha Patel', email: 'nisha@example.com', phone: '9000000203', eligible: true },
];

const techParticipantIds = [];
for (const person of techPeople) {
  const id = await ensureParticipant(techEventId, person);
  if (id) techParticipantIds.push(id);
}
for (const person of designPeople) {
  await ensureParticipant(designEventId, person);
}

const techStaffId = await ensureStaff({
  name: 'Tech Volunteer',
  username: 'tech.staff',
  password: 'volunteer@123',
});
const designStaffId = await ensureStaff({
  name: 'Design Volunteer',
  username: 'design.staff',
  password: 'volunteer@123',
});

await assignAllCheckpoints(techEventId, techStaffId);
await assignAllCheckpoints(designEventId, designStaffId);

const techCheckpoints = (await q(
  'select id,type,day,name from checkpoints where event_id=$1 order by id',
  [techEventId]
)).rows;
const entryDay1 = techCheckpoints.find((checkpoint) => checkpoint.type === 'entry' && checkpoint.day === 1);
const breakfastDay1 = techCheckpoints.find((checkpoint) => checkpoint.type === 'food' && checkpoint.day === 1 && /breakfast/i.test(checkpoint.name));
const certificate = techCheckpoints.find((checkpoint) => checkpoint.type === 'certificate');

await ensureScan(techParticipantIds[0], entryDay1?.id, techStaffId);
await ensureScan(techParticipantIds[0], breakfastDay1?.id, techStaffId);
await ensureScan(techParticipantIds[0], certificate?.id, techStaffId);
await ensureScan(techParticipantIds[1], entryDay1?.id, techStaffId);

console.log('Database ready.');
console.log('Sample logins: admin / ADMIN_PASSWORD, tech.staff / volunteer@123, design.staff / volunteer@123');
await pool.end();
