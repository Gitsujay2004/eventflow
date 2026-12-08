import { Router } from 'express';
import { q, pool } from '../db.js';
import { eventConfigSchema } from '../validation.js';

const STATUSES = new Set(['draft', 'active', 'closed']);
const TYPES = new Set(['entry', 'food', 'certificate', 'kit', 'custom']);
const DEFAULT_MEALS = ['Breakfast', 'Lunch', 'Dinner'];
const MAX_DAYS = 30;

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const text = (value) => (value === null || value === undefined ? '' : String(value).trim());
const has = (obj, key) => obj != null && Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined;
const toInt = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : NaN;
};
const bool = (value, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  return ['true', '1', 'yes', 'on'].includes(String(value).toLowerCase());
};

function parseEventId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function normalizeStatus(value) {
  const status = text(value);
  return status === 'completed' ? 'closed' : status;
}

function timeValue(value) {
  if (value === undefined) return undefined;
  const raw = text(value);
  if (!raw) return null;
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(raw);
  if (!match) return 'invalid';
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return 'invalid';
  return `${String(hours).padStart(2, '0')}:${match[2]}`;
}

function dateValue(value) {
  if (value === undefined) return undefined;
  const raw = text(value);
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return 'invalid';
  const date = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) return 'invalid';
  return raw;
}

function addDays(date, count) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
}

function defaultMealsForDays(days) {
  return Array.from({ length: days }, () => [...DEFAULT_MEALS]);
}

function adjustMeals(meals, days) {
  const current = Array.isArray(meals) ? meals.map((day) => (Array.isArray(day) ? day.map(text) : [])) : [];
  const fallback = current[current.length - 1] || current[0] || [...DEFAULT_MEALS];
  return Array.from({ length: days }, (_, index) => (current[index] ? [...current[index]] : [...fallback]));
}

function normalizeMeals(input, days) {
  if (input === null || input === undefined) return null;
  let perDay;

  if (Array.isArray(input) && input.every((item) => typeof item === 'string')) {
    perDay = Array.from({ length: days }, () => input.map(text));
  } else if (Array.isArray(input)) {
    perDay = Array.from({ length: days }, (_, index) => (Array.isArray(input[index]) ? input[index].map(text) : []));
  } else if (typeof input === 'object') {
    perDay = Array.from({ length: days }, (_, index) => {
      const day = input[index + 1] ?? input[String(index + 1)] ?? input[index];
      return Array.isArray(day) ? day.map(text) : [];
    });
  } else {
    return 'invalid';
  }

  for (const meals of perDay) {
    const seen = new Set();
    for (const meal of meals) {
      if (!meal) return 'empty';
      if (meal.length > 60) return 'long';
      const key = meal.toLowerCase();
      if (seen.has(key)) return 'duplicate';
      seen.add(key);
    }
  }
  return perDay;
}

function normalizeCustom(input, days) {
  if (input === undefined) return undefined;
  if (!Array.isArray(input)) return 'invalid';

  const out = [];
  const seen = new Set();
  for (const item of input) {
    let name;
    let day = null;
    let startTime;
    let endTime;

    if (typeof item === 'string') {
      name = text(item);
    } else if (item && typeof item === 'object') {
      name = text(item.name);
      const parsedDay = toInt(item.day);
      day = parsedDay === null || Number.isNaN(parsedDay) ? null : parsedDay;
      startTime = timeValue(item.start_time);
      endTime = timeValue(item.end_time);
    } else {
      return 'invalid';
    }

    if (!name) return 'empty';
    if (name.length > 80) return 'long';
    if (day !== null && (day < 1 || day > days)) return 'day';
    if (startTime === 'invalid' || endTime === 'invalid') return 'time';
    if ((startTime && !endTime) || (!startTime && endTime)) return 'timepair';
    if (startTime && endTime && endTime <= startTime) return 'timeorder';

    const key = `${day ?? ''}|${name.toLowerCase()}`;
    if (seen.has(key)) return 'duplicate';
    seen.add(key);
    out.push({ name, day, start_time: startTime || null, end_time: endTime || null });
  }
  return out;
}

function readConfig(body = {}, base = null) {
  const entry = body.entry && typeof body.entry === 'object' ? body.entry : {};
  const food = body.food && typeof body.food === 'object' ? body.food : {};
  const certificate = body.certificate && typeof body.certificate === 'object' ? body.certificate : {};
  const kit = body.kit && typeof body.kit === 'object' ? body.kit : {};

  const name = has(body, 'name') ? text(body.name) : base?.name;
  if (!name) return { error: 'Event name is required' };
  if (name.length > 120) return { error: 'Event name must be 120 characters or less' };

  const venue = has(body, 'venue') ? text(body.venue) || null : base?.venue ?? null;
  if (venue && venue.length > 160) return { error: 'Venue must be 160 characters or less' };

  const days = has(body, 'days') ? toInt(body.days) : base?.days ?? 1;
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
    return { error: `Days must be a whole number between 1 and ${MAX_DAYS}` };
  }

  let startDate = has(body, 'start_date') ? dateValue(body.start_date) : base?.start_date ?? null;
  if (startDate === 'invalid') return { error: 'start_date must be in YYYY-MM-DD format' };

  let endDate = has(body, 'end_date') ? dateValue(body.end_date) : undefined;
  if (endDate === 'invalid') return { error: 'end_date must be in YYYY-MM-DD format' };
  if (endDate === undefined) endDate = startDate ? addDays(startDate, days - 1) : base?.end_date ?? null;
  if (startDate && endDate && endDate < startDate) return { error: 'end_date must be on or after start_date' };

  const status = has(body, 'status') ? normalizeStatus(body.status) : base?.status ?? 'draft';
  if (!STATUSES.has(status)) return { error: 'status must be draft, active, or closed' };

  const entryEnabled = has(entry, 'enabled')
    ? bool(entry.enabled)
    : has(body, 'entry_enabled')
      ? bool(body.entry_enabled)
      : base?.entry_enabled ?? false;

  let entryStart = has(entry, 'start_time')
    ? timeValue(entry.start_time)
    : has(body, 'entry_start_time')
      ? timeValue(body.entry_start_time)
      : base?.entry_start_time ?? null;
  let entryEnd = has(entry, 'end_time')
    ? timeValue(entry.end_time)
    : has(body, 'entry_end_time')
      ? timeValue(body.entry_end_time)
      : base?.entry_end_time ?? null;

  if (entryStart === 'invalid' || entryEnd === 'invalid') return { error: 'Entry times must use HH:mm format' };
  if (entryStart === undefined) entryStart = null;
  if (entryEnd === undefined) entryEnd = null;
  if ((entryStart && !entryEnd) || (!entryStart && entryEnd)) {
    return { error: 'Provide both entry start and end time, or leave both empty' };
  }
  if (entryStart && entryEnd && entryEnd <= entryStart) {
    return { error: 'Entry end time must be after the start time' };
  }

  const foodEnabled = has(food, 'enabled')
    ? bool(food.enabled)
    : has(body, 'food_enabled')
      ? bool(body.food_enabled)
      : base?.food_enabled ?? false;

  let mealsInput;
  if (has(food, 'meals_per_day')) mealsInput = food.meals_per_day;
  else if (has(food, 'meals')) mealsInput = food.meals;
  else if (has(body, 'meals_per_day')) mealsInput = body.meals_per_day;
  else if (has(body, 'meals')) mealsInput = body.meals;

  let meals;
  if (mealsInput !== undefined) {
    meals = normalizeMeals(mealsInput, days);
    if (meals === 'invalid') return { error: 'meals_per_day must be a list of meal names' };
    if (meals === 'empty') return { error: 'Meal names cannot be empty' };
    if (meals === 'long') return { error: 'Meal names must be 60 characters or less' };
    if (meals === 'duplicate') return { error: 'Meal names must be unique for each day' };
  } else if (base?.meals_per_day) {
    meals = adjustMeals(base.meals_per_day, days);
  } else {
    meals = defaultMealsForDays(days);
  }
  if (foodEnabled && !meals.some((dayMeals) => dayMeals.length)) {
    return { error: 'Add at least one meal when food distribution is enabled' };
  }

  const certificateEnabled = has(certificate, 'enabled')
    ? bool(certificate.enabled)
    : has(body, 'certificate_enabled')
      ? bool(body.certificate_enabled)
      : base?.certificate_enabled ?? false;

  const certificateProvided = has(certificate, 'day') || has(body, 'certificate_day');
  let certificateDay = has(certificate, 'day')
    ? toInt(certificate.day)
    : has(body, 'certificate_day')
      ? toInt(body.certificate_day)
      : base?.certificate_day ?? null;

  if (certificateDay === undefined) certificateDay = null;
  if (certificateDay !== null && Number.isNaN(certificateDay)) {
    return { error: 'certificate_day must be a day number' };
  }
  if (certificateDay !== null && (certificateDay < 1 || certificateDay > days)) {
    if (certificateProvided) return { error: `certificate_day must be between 1 and ${days}` };
    certificateDay = null;
  }
  if (certificateEnabled && certificateDay === null) certificateDay = days;

  const kitEnabled = has(kit, 'enabled')
    ? bool(kit.enabled)
    : has(body, 'kit_enabled')
      ? bool(body.kit_enabled)
      : base?.kit_enabled ?? false;

  const customInput = has(body, 'custom') ? body.custom : base?.custom;
  let custom = [];
  if (customInput !== undefined) {
    const parsed = normalizeCustom(customInput, days);
    if (parsed === 'invalid') return { error: 'custom must be a list of checkpoints' };
    if (parsed === 'empty') return { error: 'Custom checkpoint name cannot be empty' };
    if (parsed === 'long') return { error: 'Custom checkpoint name must be 80 characters or less' };
    if (parsed === 'day') return { error: 'Custom checkpoint day must be within the event days' };
    if (parsed === 'duplicate') return { error: 'Custom checkpoints must be unique for each day' };
    if (parsed === 'time') return { error: 'Custom checkpoint times must use HH:mm format' };
    if (parsed === 'timepair') return { error: 'Provide both start and end time for a custom checkpoint, or leave both empty' };
    if (parsed === 'timeorder') return { error: 'Custom checkpoint end time must be after the start time' };
    custom = parsed;
  }

  const description = has(body, 'description') ? text(body.description) || null : base?.description ?? null;
  if (description && description.length > 2000) return { error: 'Description must be 2000 characters or less' };

  const config = {
    name,
    venue,
    description,
    start_date: startDate || null,
    end_date: endDate || null,
    days,
    status,
    entry_enabled: entryEnabled,
    entry_start_time: entryStart || null,
    entry_end_time: entryEnd || null,
    food_enabled: foodEnabled,
    meals_per_day: meals,
    certificate_enabled: certificateEnabled,
    certificate_day: certificateDay,
    kit_enabled: kitEnabled,
    custom,
  };

  const validated = eventConfigSchema.safeParse(config);
  if (!validated.success) {
    return { error: validated.error.issues.map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`).join('; ') };
  }
  return { config: validated.data };
}

function desiredCheckpoints(config) {
  const list = [];

  for (let day = 1; day <= config.days; day++) {
    if (config.entry_enabled) {
      list.push({
        name: `Day ${day} - Entry`,
        type: 'entry',
        day,
        start_time: config.entry_start_time,
        end_time: config.entry_end_time,
      });
    }
    if (config.food_enabled) {
      for (const meal of config.meals_per_day[day - 1] || []) {
        list.push({ name: `Day ${day} - ${meal}`, type: 'food', day, start_time: null, end_time: null });
      }
    }
  }

  if (config.certificate_enabled) {
    const day = config.certificate_day || config.days;
    list.push({ name: `Day ${day} - Certificate`, type: 'certificate', day, start_time: null, end_time: null });
  }
  if (config.kit_enabled) {
    list.push({ name: 'Gift / Kit', type: 'kit', day: null, start_time: null, end_time: null });
  }
  for (const custom of config.custom || []) {
    list.push({
      name: custom.name,
      type: 'custom',
      day: custom.day ?? null,
      start_time: custom.start_time ?? null,
      end_time: custom.end_time ?? null,
    });
  }

  return list;
}

const CHECKPOINT_KEY = (checkpoint) =>
  `${checkpoint.type}|${checkpoint.day ?? ''}|${String(checkpoint.name).toLowerCase()}`;

async function saveSettings(client, eventId, config) {
  await client.query(
    `insert into event_settings(
       event_id, entry_enabled, entry_start_time, entry_end_time,
       food_enabled, meals_per_day, certificate_enabled, certificate_day, kit_enabled
     ) values($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)
     on conflict (event_id) do update set
       entry_enabled = excluded.entry_enabled,
       entry_start_time = excluded.entry_start_time,
       entry_end_time = excluded.entry_end_time,
       food_enabled = excluded.food_enabled,
       meals_per_day = excluded.meals_per_day,
       certificate_enabled = excluded.certificate_enabled,
       certificate_day = excluded.certificate_day,
       kit_enabled = excluded.kit_enabled`,
    [
      eventId,
      config.entry_enabled,
      config.entry_start_time,
      config.entry_end_time,
      config.food_enabled,
      JSON.stringify(config.meals_per_day),
      config.certificate_enabled,
      config.certificate_day,
      config.kit_enabled,
    ]
  );
}

async function insertCheckpoints(client, eventId, config) {
  for (const checkpoint of desiredCheckpoints(config)) {
    await client.query(
      `insert into checkpoints(event_id,name,type,day,start_time,end_time)
       values($1,$2,$3,$4,$5,$6)`,
      [eventId, checkpoint.name, checkpoint.type, checkpoint.day, checkpoint.start_time, checkpoint.end_time]
    );
  }
}

async function reconcileCheckpoints(client, eventId, config) {
  const existing = (await client.query(
    `select c.*, (select count(*) from scan_logs s where s.checkpoint_id = c.id)::int scans
     from checkpoints c where c.event_id = $1 order by c.id`,
    [eventId]
  )).rows;

  const byKey = new Map();
  for (const checkpoint of existing) {
    const key = CHECKPOINT_KEY({
      type: checkpoint.type,
      day: checkpoint.day,
      name: checkpoint.name,
    });
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(checkpoint);
  }

  const matched = new Set();
  for (const checkpoint of desiredCheckpoints(config)) {
    const key = CHECKPOINT_KEY(checkpoint);
    const candidates = byKey.get(key) || [];
    const found = candidates.find((candidate) => !matched.has(candidate.id));

    if (found) {
      matched.add(found.id);
      await client.query(
        `update checkpoints set active = true, start_time = $2, end_time = $3 where id = $1`,
        [found.id, checkpoint.start_time, checkpoint.end_time]
      );
    } else {
      await client.query(
        `insert into checkpoints(event_id,name,type,day,start_time,end_time)
         values($1,$2,$3,$4,$5,$6)`,
        [eventId, checkpoint.name, checkpoint.type, checkpoint.day, checkpoint.start_time, checkpoint.end_time]
      );
    }
  }

  for (const checkpoint of existing) {
    if (matched.has(checkpoint.id)) continue;
    if (checkpoint.scans > 0) {
      await client.query('update checkpoints set active = false where id = $1', [checkpoint.id]);
    } else {
      await client.query('delete from checkpoints where id = $1', [checkpoint.id]);
    }
  }
}

const EVENT_FIELDS = `
  e.id, e.name, e.venue, e.description,
  to_char(e.start_date, 'YYYY-MM-DD') as start_date,
  to_char(e.end_date, 'YYYY-MM-DD') as end_date,
  e.days, e.status, e.created_at,
  coalesce(s.entry_enabled, false) as entry_enabled,
  to_char(s.entry_start_time, 'HH24:MI') as entry_start_time,
  to_char(s.entry_end_time, 'HH24:MI') as entry_end_time,
  coalesce(s.food_enabled, false) as food_enabled,
  coalesce(s.meals_per_day, '[]'::jsonb) as meals_per_day,
  coalesce(s.certificate_enabled, false) as certificate_enabled,
  s.certificate_day,
  coalesce(s.kit_enabled, false) as kit_enabled
`;

const EVENT_COUNTS = `
  (select count(*)::int from participants p where p.event_id = e.id) as participant_count,
  (select count(*)::int from checkpoints c where c.event_id = e.id and c.active) as checkpoint_count,
  (select count(*)::int from scan_logs sl
     join checkpoints c on c.id = sl.checkpoint_id
     where c.event_id = e.id) as scan_count
`;

async function eventDetail(id) {
  const event = (await q(
    `select ${EVENT_FIELDS}, ${EVENT_COUNTS}
     from events e left join event_settings s on s.event_id = e.id
     where e.id = $1`,
    [id]
  )).rows[0];

  if (!event) return null;

  event.checkpoints = (await q(
    `select c.id, c.event_id, c.name, c.type, c.day, c.active,
            to_char(c.start_time, 'HH24:MI') as start_time,
            to_char(c.end_time, 'HH24:MI') as end_time,
            (select count(*)::int from scan_logs s where s.checkpoint_id = c.id) as scanned
     from checkpoints c where c.event_id = $1
     order by c.day nulls last, c.id`,
    [id]
  )).rows;

  return event;
}

async function activeCustomCheckpoints(client, eventId) {
  return (await client.query(
    `select name, day,
            to_char(start_time, 'HH24:MI') as start_time,
            to_char(end_time, 'HH24:MI') as end_time
     from checkpoints
     where event_id = $1 and type = 'custom' and active
     order by id`,
    [eventId]
  )).rows;
}

function checkpointTimes(body, current = {}) {
  let start = has(body, 'start_time')
    ? timeValue(body.start_time)
    : current.start_time
      ? String(current.start_time).slice(0, 5)
      : null;
  let end = has(body, 'end_time')
    ? timeValue(body.end_time)
    : current.end_time
      ? String(current.end_time).slice(0, 5)
      : null;

  if (start === 'invalid' || end === 'invalid') return { error: 'Times must use HH:mm format' };
  if (start === undefined) start = null;
  if (end === undefined) end = null;
  if ((start && !end) || (!start && end)) return { error: 'Provide both start and end time, or leave both empty' };
  if (start && end && end <= start) return { error: 'End time must be after the start time' };
  return { start_time: start || null, end_time: end || null };
}

export function createEventsRouter({ auth, admin }) {
  const router = Router();

  router.get('/events', admin, wrap(async (req, res) => {
    const rows = (await q(
      `select ${EVENT_FIELDS}, ${EVENT_COUNTS}
       from events e left join event_settings s on s.event_id = e.id
       order by e.created_at desc, e.id desc`
    )).rows;
    res.json(rows);
  }));

  router.get('/events/:id', admin, wrap(async (req, res) => {
    const id = parseEventId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid event id' });
    const event = await eventDetail(id);
    if (!event) return res.status(404).json({ error: 'Event not found' });
    res.json(event);
  }));

  router.post('/events', admin, wrap(async (req, res) => {
    const result = readConfig(req.body || {}, null);
    if (result.error) return res.status(400).json({ error: result.error });
    const config = result.config;

    const client = await pool.connect();
    try {
      await client.query('begin');
      const event = (await client.query(
        `insert into events(name,venue,description,start_date,end_date,days,status)
         values($1,$2,$3,$4,$5,$6,$7) returning id`,
        [config.name, config.venue, config.description, config.start_date, config.end_date, config.days, config.status]
      )).rows[0];

      await saveSettings(client, event.id, config);
      await insertCheckpoints(client, event.id, config);
      await client.query('commit');
      res.status(201).json(await eventDetail(event.id));
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }));

  router.put('/events/:id', admin, wrap(async (req, res) => {
    const id = parseEventId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid event id' });

    const client = await pool.connect();
    try {
      await client.query('begin');
      const existing = (await client.query(
        `select ${EVENT_FIELDS}
         from events e left join event_settings s on s.event_id = e.id
         where e.id = $1 for update of e`,
        [id]
      )).rows[0];

      if (!existing) {
        await client.query('rollback');
        return res.status(404).json({ error: 'Event not found' });
      }

      existing.custom = await activeCustomCheckpoints(client, id);
      const result = readConfig(req.body || {}, existing);
      if (result.error) {
        await client.query('rollback');
        return res.status(400).json({ error: result.error });
      }
      const config = result.config;

      await client.query(
        `update events set name = $2, venue = $3, description = $4, start_date = $5, end_date = $6, days = $7, status = $8
         where id = $1`,
        [id, config.name, config.venue, config.description, config.start_date, config.end_date, config.days, config.status]
      );
      await saveSettings(client, id, config);
      await reconcileCheckpoints(client, id, config);
      await client.query('commit');
      res.json(await eventDetail(id));
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }));

  router.post('/events/:id/close', admin, wrap(async (req, res) => {
    const id = parseEventId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid event id' });
    const updated = await q(
      `update events set status = 'closed' where id = $1 returning id`,
      [id]
    );
    if (!updated.rowCount) return res.status(404).json({ error: 'Event not found' });
    res.json(await eventDetail(id));
  }));

  router.delete('/events/:id', admin, wrap(async (req, res) => {
    const id = parseEventId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid event id' });

    const scans = (await q(
      `select count(*)::int c from scan_logs s
       join checkpoints c on c.id = s.checkpoint_id where c.event_id = $1`,
      [id]
    )).rows[0].c;
    if (scans > 0) {
      return res.status(409).json({
        error: 'This event has scans and cannot be deleted. Close it instead.',
        code: 'HAS_SCANS',
      });
    }

    const deleted = await q('delete from events where id = $1', [id]);
    if (!deleted.rowCount) return res.status(404).json({ error: 'Event not found' });
    res.json({ ok: true });
  }));

  router.post('/events/:id/duplicate', admin, wrap(async (req, res) => {
    const id = parseEventId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid event id' });

    const source = (await q(
      `select ${EVENT_FIELDS}
       from events e left join event_settings s on s.event_id = e.id
       where e.id = $1`,
      [id]
    )).rows[0];
    if (!source) return res.status(404).json({ error: 'Event not found' });

    source.custom = (await q(
      `select name, day, to_char(start_time, 'HH24:MI') as start_time, to_char(end_time, 'HH24:MI') as end_time
       from checkpoints where event_id = $1 and type = 'custom' and active order by id`,
      [id]
    )).rows;

    const result = readConfig(
      { name: `${source.name} (Copy)`.slice(0, 120), status: 'draft' },
      source
    );
    if (result.error) return res.status(400).json({ error: result.error });
    const config = result.config;

    const client = await pool.connect();
    try {
      await client.query('begin');
      const event = (await client.query(
        `insert into events(name,venue,description,start_date,end_date,days,status)
         values($1,$2,$3,$4,$5,$6,$7) returning id`,
        [config.name, config.venue, config.description, config.start_date, config.end_date, config.days, config.status]
      )).rows[0];
      await saveSettings(client, event.id, config);
      await insertCheckpoints(client, event.id, config);
      await client.query('commit');
      res.status(201).json(await eventDetail(event.id));
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }));

  router.post('/events/:id/checkpoints', admin, wrap(async (req, res) => {
    const id = parseEventId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid event id' });

    const event = (await q('select id, days from events where id = $1', [id])).rows[0];
    if (!event) return res.status(404).json({ error: 'Event not found' });

    const name = text(req.body?.name);
    if (!name) return res.status(400).json({ error: 'Checkpoint name is required' });
    if (name.length > 80) return res.status(400).json({ error: 'Checkpoint name must be 80 characters or less' });

    const type = text(req.body?.type) || 'custom';
    if (!TYPES.has(type)) return res.status(400).json({ error: 'Invalid checkpoint type' });

    const day = toInt(req.body?.day);
    if (day !== null && (Number.isNaN(day) || day < 1 || day > event.days)) {
      return res.status(400).json({ error: `Checkpoint day must be between 1 and ${event.days}` });
    }

    const times = checkpointTimes(req.body || {});
    if (times.error) return res.status(400).json({ error: times.error });

    const active = has(req.body || {}, 'active') ? bool(req.body.active) : true;
    const checkpoint = (await q(
      `insert into checkpoints(event_id,name,type,day,start_time,end_time,active)
       values($1,$2,$3,$4,$5,$6,$7)
       returning id, event_id, name, type, day, active,
         to_char(start_time, 'HH24:MI') as start_time,
         to_char(end_time, 'HH24:MI') as end_time`,
      [id, name, type, day, times.start_time, times.end_time, active]
    )).rows[0];

    res.status(201).json(checkpoint);
  }));

  router.put('/checkpoints/:id', admin, wrap(async (req, res) => {
    const id = parseEventId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid checkpoint id' });
    const eventId = parseEventId(req.query.eventId ?? req.body?.eventId);
    if (!eventId) return res.status(400).json({ error: 'eventId is required' });

    const checkpoint = (await q('select * from checkpoints where id = $1 and event_id = $2', [id, eventId])).rows[0];
    if (!checkpoint) return res.status(404).json({ error: 'Checkpoint not found for this event' });

    const event = (await q('select days from events where id = $1', [checkpoint.event_id])).rows[0];

    const name = has(req.body || {}, 'name') ? text(req.body.name) : checkpoint.name;
    if (!name) return res.status(400).json({ error: 'Checkpoint name is required' });
    if (name.length > 80) return res.status(400).json({ error: 'Checkpoint name must be 80 characters or less' });

    const type = has(req.body || {}, 'type') ? text(req.body.type) : checkpoint.type;
    if (!TYPES.has(type)) return res.status(400).json({ error: 'Invalid checkpoint type' });

    const day = has(req.body || {}, 'day') ? toInt(req.body.day) : checkpoint.day;
    if (day !== null && (Number.isNaN(day) || day < 1 || day > event.days)) {
      return res.status(400).json({ error: `Checkpoint day must be between 1 and ${event.days}` });
    }

    const times = checkpointTimes(req.body || {}, checkpoint);
    if (times.error) return res.status(400).json({ error: times.error });

    const active = has(req.body || {}, 'active') ? bool(req.body.active) : checkpoint.active;
    const updated = (await q(
      `update checkpoints set name = $2, type = $3, day = $4, start_time = $5, end_time = $6, active = $7
       where id = $1 and event_id = $8
       returning id, event_id, name, type, day, active,
         to_char(start_time, 'HH24:MI') as start_time,
         to_char(end_time, 'HH24:MI') as end_time`,
      [id, name, type, day, times.start_time, times.end_time, active, eventId]
    )).rows[0];

    res.json(updated);
  }));

  router.delete('/checkpoints/:id', admin, wrap(async (req, res) => {
    const id = parseEventId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid checkpoint id' });
    const eventId = parseEventId(req.query.eventId ?? req.body?.eventId);
    if (!eventId) return res.status(400).json({ error: 'eventId is required' });

    const checkpoint = (await q('select id from checkpoints where id = $1 and event_id = $2', [id, eventId])).rows[0];
    if (!checkpoint) return res.status(404).json({ error: 'Checkpoint not found for this event' });

    const scans = (await q('select count(*)::int c from scan_logs where checkpoint_id = $1', [id])).rows[0].c;
    if (scans > 0) {
      return res.status(409).json({
        error: 'This checkpoint has scans and cannot be deleted. Deactivate it instead.',
        code: 'HAS_SCANS',
      });
    }

    await q('delete from checkpoints where id = $1 and event_id = $2', [id, eventId]);
    res.json({ ok: true });
  }));

  router.get('/checkpoints', auth(), wrap(async (req, res) => {
    if (req.user.role === 'admin') {
      const eventId = parseEventId(req.query.eventId);
      if (!eventId) return res.status(400).json({ error: 'eventId is required' });
      const includeInactive = String(req.query.includeInactive || '') === '1';
      const rows = (await q(
        `select c.id, c.event_id, c.name, c.type, c.day, c.active,
                e.name as event_name, e.status as event_status,
                to_char(c.start_time, 'HH24:MI') as start_time,
                to_char(c.end_time, 'HH24:MI') as end_time
         from checkpoints c join events e on e.id = c.event_id
         where c.event_id = $1 ${includeInactive ? '' : 'and c.active'}
         order by c.day nulls last, c.id`,
        [eventId]
      )).rows;
      return res.json(rows);
    }

    const rows = (await q(
      `select c.id, c.event_id, c.name, c.type, c.day, c.active,
              e.name as event_name, e.status as event_status,
              to_char(c.start_time, 'HH24:MI') as start_time,
              to_char(c.end_time, 'HH24:MI') as end_time
       from checkpoints c
       join events e on e.id = c.event_id
       join volunteer_assignments va on va.checkpoint_id = c.id
       where va.staff_id = $1 and c.active and e.status = 'active'
       order by e.name, c.day nulls last, c.id`,
      [req.user.id]
    )).rows;
    res.json(rows);
  }));

  return router;
}
