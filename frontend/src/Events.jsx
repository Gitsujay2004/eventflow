import { useMemo, useState } from 'react';
import {
  Archive,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Pencil,
  Play,
  Plus,
  ScanLine,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api } from './api.js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Select,
  Switch,
  Skeleton,
  Textarea,
} from './components/ui.jsx';
import { ConfirmDialog } from './components/Modal.jsx';
import { useToast } from './components/Toast.jsx';
import { cx } from './utils.js';

const STATUS_LABEL = { draft: 'Draft', active: 'Active', closed: 'Closed' };
const STATUS_CHIPS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'draft', label: 'Draft' },
  { id: 'closed', label: 'Closed' },
];
const STEPS = ['Basics', 'Entry', 'Food', 'Certificate', 'Kit / Other', 'Review'];
const DEFAULT_MEALS = ['Breakfast', 'Lunch', 'Dinner'];

const today = () => new Date().toISOString().slice(0, 10);

function addDays(date, count) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
}

function defaultMeals(days) {
  return Array.from({ length: days }, () => [...DEFAULT_MEALS]);
}

function deriveMeals(initial, days) {
  const raw = initial?.meals_per_day;
  if (Array.isArray(raw) && raw.length) {
    return Array.from({ length: days }, (_, index) => (
      Array.isArray(raw[index]) && raw[index].length ? raw[index].map(String) : [...DEFAULT_MEALS]
    ));
  }

  const fromCheckpoints = Array.from({ length: days }, () => []);
  for (const checkpoint of initial?.checkpoints || []) {
    const day = Number(checkpoint.day);
    if (checkpoint.type === 'food' && day >= 1 && day <= days) {
      const prefix = new RegExp(`^Day\\s+${day}\\s*-\\s*`, 'i');
      fromCheckpoints[day - 1].push(String(checkpoint.name).replace(prefix, ''));
    }
  }
  if (fromCheckpoints.some((list) => list.length)) {
    return fromCheckpoints.map((list) => (list.length ? list : [...DEFAULT_MEALS]));
  }
  return defaultMeals(days);
}

function sameMealsAcross(meals) {
  if (!meals.length) return true;
  const first = JSON.stringify(meals[0]);
  return meals.every((list) => JSON.stringify(list) === first);
}

function initialForm(initial) {
  const days = initial?.days || 3;
  const mealsPerDay = deriveMeals(initial, days);
  return {
    name: initial?.name || '',
    venue: initial?.venue || '',
    description: initial?.description || '',
    start_date: initial?.start_date || today(),
    days,
    status: initial?.status || 'draft',
    entry_enabled: initial ? Boolean(initial.entry_enabled) : true,
    entry_start_time: initial?.entry_start_time || '',
    entry_end_time: initial?.entry_end_time || '',
    food_enabled: initial ? Boolean(initial.food_enabled) : true,
    sameMeals: sameMealsAcross(mealsPerDay),
    meals: [...mealsPerDay[0]],
    mealsPerDay,
    certificate_enabled: initial ? Boolean(initial.certificate_enabled) : true,
    certificate_day: initial?.certificate_day ? String(initial.certificate_day) : '',
    kit_enabled: initial ? Boolean(initial.kit_enabled) : true,
    custom: initial
      ? (initial.checkpoints || [])
        .filter((checkpoint) => checkpoint.type === 'custom' && checkpoint.active)
        .map((checkpoint) => ({ name: checkpoint.name, day: checkpoint.day ? String(checkpoint.day) : '' }))
      : [],
  };
}

function validateStep(form, step) {
  if (step === 0) {
    if (!form.name.trim()) return 'Event name is required';
    if (!Number.isInteger(Number(form.days)) || Number(form.days) < 1 || Number(form.days) > 30) {
      return 'Days must be a whole number between 1 and 30';
    }
  }

  if (step === 1 && form.entry_enabled && (form.entry_start_time || form.entry_end_time)) {
    if (!form.entry_start_time || !form.entry_end_time) return 'Provide both entry times, or leave both empty';
    if (form.entry_end_time <= form.entry_start_time) return 'Entry end time must be after the start time';
  }

  if (step === 2 && form.food_enabled) {
    const days = form.sameMeals ? [form.meals] : form.mealsPerDay.slice(0, Number(form.days));
    if (!days.flat().some((meal) => meal.trim())) return 'Add at least one meal';
    if (days.some((list) => list.some((meal) => !meal.trim()))) return 'Meal names cannot be empty';
  }

  if (step === 3 && form.certificate_enabled) {
    const day = Number(form.certificate_day) || Number(form.days);
    if (day < 1 || day > Number(form.days)) return 'Certificate day must be within the event days';
  }

  if (step === 4) {
    if (form.custom.some((item) => !item.name.trim())) return 'Custom checkpoint name cannot be empty';
    if (form.custom.some((item) => item.day && (Number(item.day) < 1 || Number(item.day) > Number(form.days)))) {
      return 'Custom checkpoint day must be within the event days';
    }
  }

  return '';
}

function groupPreview(items) {
  const groups = [];
  const index = new Map();
  for (const item of items) {
    if (!index.has(item.group)) {
      index.set(item.group, groups.length);
      groups.push({ label: item.group, items: [] });
    }
    groups[index.get(item.group)].items.push(item);
  }
  return groups;
}

export default function Events({ events = [], eventId, onSelect, onRefresh }) {
  const [mode, setMode] = useState('list');
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const toast = useToast();

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return events.filter((event) => {
      const matchesSearch =
        !query ||
        String(event.name || '').toLowerCase().includes(query) ||
        String(event.venue || '').toLowerCase().includes(query);
      const matchesStatus =
        statusFilter === 'all' || event.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [events, search, statusFilter]);

  async function startEdit(id) {
    setBusy(true);
    try {
      const event = await api(`/events/${id}`);
      if (event.error) {
        toast.error(event.error);
        return;
      }
      setEditing(event);
      setMode('edit');
    } catch {
      toast.error('Could not load the event. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function updateStatus(event, status) {
    setBusy(true);
    try {
      const result = status === 'closed'
        ? await api(`/events/${event.id}/close`, { method: 'POST' })
        : await api(`/events/${event.id}`, {
          method: 'PUT',
          body: { status, end_date: event.end_date },
        });
      if (result.error) toast.error(result.error);
      else {
        toast.success(`Event marked ${STATUS_LABEL[status].toLowerCase()}.`);
        await onRefresh();
      }
    } catch {
      toast.error('Could not update the event status.');
    } finally {
      setBusy(false);
    }
  }

  async function duplicate(event) {
    setBusy(true);
    try {
      const copy = await api(`/events/${event.id}/duplicate`, { method: 'POST' });
      if (copy.error) {
        toast.error(copy.error);
        return;
      }
      toast.success(`Duplicated as "${copy.name}".`);
      await onRefresh();
      onSelect(copy.id);
    } catch {
      toast.error('Could not duplicate the event.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmAction() {
    if (!confirm) return;
    const { event, close } = confirm;
    setBusy(true);
    try {
      const result = close
        ? await api(`/events/${event.id}/close`, { method: 'POST' })
        : await api(`/events/${event.id}`, { method: 'DELETE' });
      if (result.error) toast.error(result.error);
      else {
        toast.success(close ? 'Event closed. Scan history is preserved.' : 'Event deleted.');
        await onRefresh();
      }
      setConfirm(null);
    } catch {
      toast.error(close ? 'Could not close the event.' : 'Could not delete the event.');
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'create' || mode === 'edit') {
    return (
      <EventWizard
        initial={mode === 'edit' ? editing : null}
        editing={mode === 'edit'}
        onCancel={() => { setMode('list'); setEditing(null); }}
        onSaved={async (event) => {
          const wasEditing = mode === 'edit';
          setMode('list');
          setEditing(null);
          toast.success(wasEditing ? 'Event updated.' : 'Event created.');
          await onRefresh();
          onSelect(event.id);
        }}
      />
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Event workspace"
        title="Events"
        subtitle="Create events, generate checkpoints and activate the event your team is scanning."
        actions={<Button icon={CalendarPlus} onClick={() => setMode('create')} disabled={busy}>Create event</Button>}
      />

      {filtered.length === 0 ? (
        <Card style={{ marginBottom: 20 }}>
          <EmptyState
            icon={CalendarPlus}
            title={events.length ? 'No matching events' : 'No events yet'}
            description={
              events.length
                ? 'Try a different search or status filter.'
                : 'Create an event, then import participants and assign staff.'
            }
            action={<Button icon={CalendarPlus} onClick={() => setMode('create')}>Create your first event</Button>}
          />
        </Card>
      ) : (
        <>
          <div className="events-toolbar">
            <div className="search-field">
              <Search size={18} aria-hidden="true" />
              <Input
                className="search-input"
                type="search"
                inputMode="search"
                autoComplete="off"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search events"
                aria-label="Search events"
              />
              {search ? (
                <button
                  type="button"
                  className="search-clear"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <div className="filter-chips-row" role="group" aria-label="Filter events by status">
              {STATUS_CHIPS.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  className={cx('chip', 'filter-chip', statusFilter === chip.id && 'is-active')}
                  onClick={() => setStatusFilter(chip.id)}
                  aria-pressed={statusFilter === chip.id}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>

          <div className="event-grid">
            {filtered.map((event) => {
              const selected = event.id === eventId;
              const hasScans = Number(event.scan_count) > 0;
              return (
                <article className={cx('event-card', selected && 'is-selected')} key={event.id}>
                  <div className="event-card-head">
                    <span className={cx('event-mark', `event-mark-${event.status}`)}><CalendarDays size={20} aria-hidden="true" /></span>
                    <div className="event-card-title">
                      <div>
                        <h2>{event.name}</h2>
                        {selected ? <Badge variant="brand">Active</Badge> : null}
                      </div>
                      <p>{event.venue ? `${event.venue} · ` : ''}{event.start_date || 'No date'} → {event.end_date || 'No end date'} · {event.days} day{event.days === 1 ? '' : 's'}</p>
                    </div>
                    <Badge variant={event.status} dot>{STATUS_LABEL[event.status] || event.status}</Badge>
                  </div>

                  <div className="event-metrics">
                    <span><Users size={15} aria-hidden="true" /><strong>{Number(event.participant_count).toLocaleString()}</strong> participants</span>
                    <span><CalendarDays size={15} aria-hidden="true" /><strong>{event.checkpoint_count}</strong> checkpoints</span>
                    <span><ScanLine size={15} aria-hidden="true" /><strong>{Number(event.scan_count).toLocaleString()}</strong> scans</span>
                  </div>

                  <div className="event-actions">
                    <Button
                      size="sm"
                      icon={Play}
                      onClick={() => onSelect(event.id)}
                      disabled={selected || busy}
                    >
                      {selected ? 'Open' : 'Open'}
                    </Button>
                    <Button size="sm" variant="secondary" icon={Pencil} disabled={busy} onClick={() => startEdit(event.id)}>Edit</Button>
                    {event.status !== 'active' ? (
                      <Button size="sm" icon={Play} disabled={busy} onClick={() => updateStatus(event, 'active')}>Activate</Button>
                    ) : (
                      <Button size="sm" variant="secondary" icon={Check} disabled={busy} onClick={() => updateStatus(event, 'closed')}>Close</Button>
                    )}
                    <Button size="sm" variant="ghost" icon={Copy} disabled={busy} onClick={() => duplicate(event)}>Duplicate</Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={hasScans ? Archive : Trash2}
                      disabled={busy}
                      onClick={() => setConfirm({ event, close: hasScans })}
                      className={hasScans ? '' : 'btn-danger-text'}
                    >
                      {hasScans ? 'Close' : 'Delete'}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.close ? 'Close event?' : 'Delete event?'}
        message={confirm?.close
          ? `"${confirm.event.name}" already has scans and cannot be deleted. Close it to keep its history?`
          : confirm ? `Delete "${confirm.event.name}"? Its participants, checkpoints and QR cards will also be removed.` : ''}
        confirmLabel={confirm?.close ? 'Close event' : 'Delete event'}
        danger={!confirm?.close}
        loading={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={confirmAction}
      />
    </>
  );
}

function EventWizard({ initial, editing, onCancel, onSaved }) {
  const [step, setStep] = useState(0);
  const [form, setForm] = useState(() => initialForm(initial));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const patch = (values) => setForm((prev) => ({ ...prev, ...values }));
  const days = Math.max(1, Number(form.days) || 1);
  const endDate = form.start_date ? addDays(form.start_date, days - 1) : '—';

  function changeDays(value) {
    const nextDays = Math.min(30, Math.max(1, Number(value) || 1));
    setForm((prev) => {
      const fallback = prev.sameMeals
        ? prev.meals
        : (prev.mealsPerDay[prev.mealsPerDay.length - 1] || prev.meals);
      const mealsPerDay = Array.from({ length: nextDays }, (_, index) => (
        prev.mealsPerDay[index] ? [...prev.mealsPerDay[index]] : [...fallback]
      ));
      return {
        ...prev,
        days: nextDays,
        mealsPerDay,
        certificate_day: prev.certificate_day && Number(prev.certificate_day) > nextDays
          ? String(nextDays)
          : prev.certificate_day,
      };
    });
  }

  function setSameMeals(checked) {
    setForm((prev) => (
      checked
        ? {
          ...prev,
          sameMeals: true,
          mealsPerDay: Array.from({ length: prev.days }, () => [...prev.meals]),
        }
        : { ...prev, sameMeals: false }
    ));
  }

  function updateMeal(dayIndex, mealIndex, value) {
    setForm((prev) => {
      if (prev.sameMeals) {
        const meals = prev.meals.map((meal, index) => (index === mealIndex ? value : meal));
        return {
          ...prev,
          meals,
          mealsPerDay: Array.from({ length: prev.days }, () => [...meals]),
        };
      }
      const mealsPerDay = prev.mealsPerDay.map((list, index) => (
        index === dayIndex ? list.map((meal, mealIdx) => (mealIdx === mealIndex ? value : meal)) : list
      ));
      return { ...prev, mealsPerDay };
    });
  }

  function addMeal(dayIndex) {
    setForm((prev) => {
      if (prev.sameMeals) {
        const meals = [...prev.meals, ''];
        return {
          ...prev,
          meals,
          mealsPerDay: Array.from({ length: prev.days }, () => [...meals]),
        };
      }
      const mealsPerDay = prev.mealsPerDay.map((list, index) => (index === dayIndex ? [...list, ''] : list));
      return { ...prev, mealsPerDay };
    });
  }

  function removeMeal(dayIndex, mealIndex) {
    setForm((prev) => {
      if (prev.sameMeals) {
        const meals = prev.meals.filter((_, index) => index !== mealIndex);
        return {
          ...prev,
          meals,
          mealsPerDay: Array.from({ length: prev.days }, () => [...meals]),
        };
      }
      const mealsPerDay = prev.mealsPerDay.map((list, index) => (
        index === dayIndex ? list.filter((_, mealIdx) => mealIdx !== mealIndex) : list
      ));
      return { ...prev, mealsPerDay };
    });
  }

  function addCustom() {
    setForm((prev) => ({ ...prev, custom: [...prev.custom, { name: '', day: '' }] }));
  }

  function updateCustom(index, key, value) {
    setForm((prev) => ({
      ...prev,
      custom: prev.custom.map((item, itemIndex) => (itemIndex === index ? { ...item, [key]: value } : item)),
    }));
  }

  function removeCustom(index) {
    setForm((prev) => ({ ...prev, custom: prev.custom.filter((_, itemIndex) => itemIndex !== index) }));
  }

  const preview = useMemo(() => {
    const items = [];
    for (let day = 1; day <= days; day++) {
      if (form.entry_enabled) {
        items.push({
          group: `Day ${day}`,
          label: `Day ${day} - Entry`,
          type: 'Entry',
          meta: form.entry_start_time && form.entry_end_time
            ? `${form.entry_start_time}–${form.entry_end_time}`
            : '',
        });
      }
      if (form.food_enabled) {
        const meals = form.sameMeals ? form.meals : (form.mealsPerDay[day - 1] || []);
        for (const meal of meals.filter((item) => item.trim())) {
          items.push({ group: `Day ${day}`, label: `Day ${day} - ${meal.trim()}`, type: 'Food', meta: '' });
        }
      }
    }
    if (form.certificate_enabled) {
      const day = Number(form.certificate_day) || days;
      items.push({ group: `Day ${day}`, label: `Day ${day} - Certificate`, type: 'Certificate', meta: '' });
    }
    if (form.kit_enabled) {
      items.push({ group: 'General', label: 'Gift / Kit', type: 'Kit', meta: '' });
    }
    for (const item of form.custom) {
      if (!item.name.trim()) continue;
      const day = item.day ? Number(item.day) : null;
      items.push({
        group: day ? `Day ${day}` : 'General',
        label: item.name.trim(),
        type: 'Custom',
        meta: '',
      });
    }
    return items;
  }, [form, days]);

  function next() {
    const error = validateStep(form, step);
    if (error) return setErr(error);
    setErr('');
    setStep((current) => Math.min(current + 1, STEPS.length - 1));
  }

  function buildPayload() {
    const mealsPerDay = form.sameMeals
      ? Array.from({ length: days }, () => form.meals.map((meal) => meal.trim()))
      : form.mealsPerDay.map((list) => list.map((meal) => meal.trim()));

    return {
      name: form.name.trim(),
      venue: form.venue.trim(),
      description: form.description.trim(),
      start_date: form.start_date || null,
      days,
      ...(editing ? { status: form.status } : {}),
      entry: {
        enabled: Boolean(form.entry_enabled),
        start_time: form.entry_enabled ? (form.entry_start_time || null) : null,
        end_time: form.entry_enabled ? (form.entry_end_time || null) : null,
      },
      food: { enabled: Boolean(form.food_enabled), meals_per_day: mealsPerDay },
      certificate: {
        enabled: Boolean(form.certificate_enabled),
        day: form.certificate_enabled ? (Number(form.certificate_day) || days) : null,
      },
      kit: { enabled: Boolean(form.kit_enabled) },
      custom: form.custom
        .filter((item) => item.name.trim())
        .map((item) => ({ name: item.name.trim(), day: item.day ? Number(item.day) : null })),
    };
  }

  async function submit() {
    for (let index = 0; index < STEPS.length - 1; index++) {
      const error = validateStep(form, index);
      if (error) {
        setStep(index);
        return setErr(error);
      }
    }

    setBusy(true);
    setErr('');
    try {
      const result = await api(editing ? `/events/${initial.id}` : '/events', {
        method: editing ? 'PUT' : 'POST',
        body: buildPayload(),
      });
      if (result.error) return setErr(result.error);
      await onSaved(result);
    } catch {
      setErr('Could not save the event. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  const mealEditor = (list, dayIndex) => (
    <div className="meal-list">
      {list.map((meal, mealIndex) => (
        <div className="meal-chip" key={mealIndex}>
          <Input
            value={meal}
            onChange={(event) => updateMeal(dayIndex, mealIndex, event.target.value)}
            placeholder="Meal name"
            aria-label={`Meal ${mealIndex + 1}`}
          />
          <IconButton
            label={`Remove meal ${mealIndex + 1}`}
            icon={X}
            size="sm"
            variant="danger"
            onClick={() => removeMeal(dayIndex, mealIndex)}
          />
        </div>
      ))}
      <Button variant="ghost" size="sm" icon={Plus} onClick={() => addMeal(dayIndex)}>Add meal</Button>
    </div>
  );

  return (
    <Card className="wizard">
      <div className="wizard-head">
        <div>
          <span className="eyebrow">{editing ? 'Edit configuration' : 'New event'}</span>
          <h1>{editing ? 'Edit Event' : 'Create Event'}</h1>
          <p>{editing ? 'Update the schedule and checkpoints. Scanned checkpoints are preserved.' : 'Set up the schedule, meals and checkpoints in six quick steps.'}</p>
        </div>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
      </div>

      <ol className="stepper" aria-label="Event setup steps">
        {STEPS.map((label, index) => (
          <li
            key={label}
            className={cx('step', index === step && 'is-current', index < step && 'is-done')}
            aria-current={index === step ? 'step' : undefined}
          >
            <span className="step-number">{index < step ? <Check size={14} aria-hidden="true" /> : index + 1}</span>
            <span>{label}</span>
          </li>
        ))}
      </ol>

      {err ? <p className="form-error" role="alert">{err}</p> : null}

      <div className="wizard-body">
        {step === 0 ? (
          <div className="wizard-section">
            <Field label="Event name">
              <Input value={form.name} onChange={(event) => patch({ name: event.target.value })} placeholder="Tech Fest 2026" autoFocus />
            </Field>
            <Field label="Venue" hint="Optional location shown on the event card.">
              <Input value={form.venue} onChange={(event) => patch({ venue: event.target.value })} placeholder="Chennai Trade Centre" />
            </Field>
            <Field label="Description" hint="Optional details shown to your team.">
              <Textarea
                value={form.description}
                onChange={(event) => patch({ description: event.target.value })}
                placeholder="Optional details about the event"
                rows={3}
              />
            </Field>
            <div className="form-grid form-grid-3">
              <Field label="Start date">
                <Input type="date" value={form.start_date} onChange={(event) => patch({ start_date: event.target.value })} />
              </Field>
              <Field label="Number of days">
                <Input type="number" min="1" max="30" value={form.days} onChange={(event) => changeDays(event.target.value)} />
              </Field>
              <Field label="End date (auto)">
                <Input value={endDate} readOnly aria-readonly="true" />
              </Field>
            </div>
            {editing ? (
              <Field label="Status">
                <Select value={form.status} onChange={(event) => patch({ status: event.target.value })}>
                  <option value="draft">Draft</option>
                  <option value="active">Active</option>
                  <option value="closed">Closed</option>
                </Select>
              </Field>
            ) : null}
          </div>
        ) : null}

        {step === 1 ? (
          <div className="wizard-section">
            <Switch
              checked={form.entry_enabled}
              onChange={(checked) => patch({ entry_enabled: checked })}
              label="Allow entry check-in"
              description="Creates one entry checkpoint for every event day."
            />
            <div className="form-grid form-grid-2">
              <Field label="Entry start" hint="Optional window applied to every day.">
                <Input
                  type="time"
                  value={form.entry_start_time}
                  disabled={!form.entry_enabled}
                  onChange={(event) => patch({ entry_start_time: event.target.value })}
                />
              </Field>
              <Field label="Entry end">
                <Input
                  type="time"
                  value={form.entry_end_time}
                  disabled={!form.entry_enabled}
                  onChange={(event) => patch({ entry_end_time: event.target.value })}
                />
              </Field>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="wizard-section">
            <Switch
              checked={form.food_enabled}
              onChange={(checked) => patch({ food_enabled: checked })}
              label="Food distribution"
              description="Create meal checkpoints for each day."
            />
            <Switch
              checked={form.sameMeals}
              onChange={setSameMeals}
              label="Same meals for all days"
              description="Turn this off to customise meals per day."
            />
            {form.sameMeals ? (
              <Field label="Meals">
                {mealEditor(form.meals, null)}
              </Field>
            ) : (
              <div className="meal-days">
                {form.mealsPerDay.slice(0, days).map((list, dayIndex) => (
                  <div className="meal-day" key={dayIndex}>
                    <strong>Day {dayIndex + 1}</strong>
                    {mealEditor(list, dayIndex)}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {step === 3 ? (
          <div className="wizard-section">
            <Switch
              checked={form.certificate_enabled}
              onChange={(checked) => patch({ certificate_enabled: checked })}
              label="Certificate distribution"
              description="Participants can collect their certificate once."
            />
            <Field label="Certificate day">
              <Select
                value={form.certificate_day || String(days)}
                disabled={!form.certificate_enabled}
                onChange={(event) => patch({ certificate_day: event.target.value })}
              >
                {Array.from({ length: days }, (_, index) => (
                  <option value={String(index + 1)} key={index}>
                    Day {index + 1}{index + 1 === days ? ' (last day)' : ''}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        ) : null}

        {step === 4 ? (
          <div className="wizard-section">
            <Switch
              checked={form.kit_enabled}
              onChange={(checked) => patch({ kit_enabled: checked })}
              label="Kit distribution"
              description="Adds a general Gift / Kit checkpoint."
            />

            <div className="section-heading">
              <div>
                <h2>Custom checkpoints</h2>
                <p>Add extras such as T-shirts, parking or swag.</p>
              </div>
              <Button variant="secondary" size="sm" icon={Plus} onClick={addCustom}>Add checkpoint</Button>
            </div>

            {form.custom.length === 0 ? (
              <p className="muted">No custom checkpoints.</p>
            ) : (
              <div className="custom-list">
                {form.custom.map((item, index) => (
                  <div className="custom-row" key={index}>
                    <Input
                      value={item.name}
                      onChange={(event) => updateCustom(index, 'name', event.target.value)}
                      placeholder="Name (e.g. T-shirt)"
                      aria-label={`Custom checkpoint ${index + 1} name`}
                    />
                    <Select value={item.day} onChange={(event) => updateCustom(index, 'day', event.target.value)} aria-label={`Custom checkpoint ${index + 1} day`}>
                      <option value="">Any day</option>
                      {Array.from({ length: days }, (_, dayIndex) => (
                        <option value={String(dayIndex + 1)} key={dayIndex}>Day {dayIndex + 1}</option>
                      ))}
                    </Select>
                    <IconButton label="Remove custom checkpoint" icon={Trash2} variant="danger" onClick={() => removeCustom(index)} />
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {step === 5 ? (
          <div className="wizard-section">
            <div className="review-box">
              <div className="review-head">
                <div>
                  <h2>{form.name || 'Untitled event'}</h2>
                  <p>{form.start_date || 'No date'} → {endDate} · {days} day{days === 1 ? '' : 's'}</p>
                </div>
                <Badge variant={form.status} dot>{STATUS_LABEL[form.status]}</Badge>
              </div>
              <p>{form.description || 'No description'}</p>
            </div>

            <div className="section-heading">
              <div>
                <h2>Checkpoint preview</h2>
                <p>{preview.length} checkpoint{preview.length === 1 ? '' : 's'} will be generated.</p>
              </div>
            </div>

            {preview.length === 0 ? (
              <p className="muted">No checkpoints will be created.</p>
            ) : (
              <div className="preview-list">
                {groupPreview(preview).map((group) => (
                  <div className="preview-group" key={group.label}>
                    <strong>{group.label}</strong>
                    <ul>
                      {group.items.map((item, index) => (
                        <li key={index}>
                          <span className={cx('type-dot', item.type.toLowerCase())} />
                          <span>{item.label}</span>
                          {item.meta ? <small>{item.meta}</small> : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}

            {editing ? (
              <p className="muted">
                Checkpoints that already have scans are kept and deactivated instead of being deleted.
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="wizard-footer">
        <Button
          variant="secondary"
          icon={ChevronLeft}
          disabled={step === 0 || busy}
          onClick={() => { setErr(''); setStep((current) => Math.max(0, current - 1)); }}
        >
          Back
        </Button>
        <span className="wizard-step-count">Step {step + 1} of {STEPS.length}</span>
        {step < STEPS.length - 1 ? (
          <Button onClick={next}>Next<ChevronRight size={16} aria-hidden="true" /></Button>
        ) : (
          <Button loading={busy} onClick={submit}>
            {editing ? 'Save changes' : 'Create event'}
          </Button>
        )}
      </div>
    </Card>
  );
}
