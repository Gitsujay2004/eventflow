import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Button, Field, Input } from './ui.jsx';
import { Modal } from './Modal.jsx';
import { useToast } from './Toast.jsx';

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function toDisplayDate(value) {
  if (!value) return '';
  const [year, month, day] = String(value).split('-');
  if (!year || !month || !day) return String(value);
  return `${day}/${month}/${year}`;
}

function ageFromDob(dob) {
  if (!dob) return null;
  const birth = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const month = now.getUTCMonth() - birth.getUTCMonth();
  if (month < 0 || (month === 0 && now.getUTCDate() < birth.getUTCDate())) age--;
  return age < 0 ? null : age;
}

function validate(values) {
  const next = {};
  if (!values.name.trim()) next.name = 'Name is required.';
  if (values.phone && !/^\d{10,15}$/.test(values.phone)) next.phone = 'Phone must contain 10 to 15 digits.';
  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) next.email = 'Enter a valid email address.';
  if (values.date_of_birth) {
    const date = new Date(`${values.date_of_birth}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== values.date_of_birth) {
      next.date_of_birth = 'Enter a valid date.';
    } else if (values.date_of_birth > todayIso()) {
      next.date_of_birth = 'Date of birth cannot be in the future.';
    } else if (values.date_of_birth < '1900-01-01') {
      next.date_of_birth = 'Date of birth cannot be before 1900-01-01.';
    }
  }
  return next;
}

export default function ParticipantForm({ open, participant, eventId, onClose, onSaved }) {
  const [values, setValues] = useState({ name: '', phone: '', email: '', date_of_birth: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setValues({
      name: participant?.name || '',
      phone: participant?.phone || '',
      email: participant?.email || '',
      date_of_birth: participant?.date_of_birth || '',
    });
  }, [open, participant]);

  async function submit(event) {
    event.preventDefault();
    const nextErrors = validate(values);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setBusy(true);
    const payload = {
      name: values.name.trim(),
      phone: values.phone.trim() || null,
      email: values.email.trim() || null,
      date_of_birth: values.date_of_birth || null,
      eventId,
    };
    try {
      const result = participant
        ? await api(`/participants/${participant.id}`, { method: 'PUT', body: payload })
        : await api('/participants', { method: 'POST', body: payload });
      if (result.error) {
        setErrors({ form: result.error });
        return;
      }
      toast.success(participant ? 'Participant updated.' : 'Participant created.');
      onSaved(result);
      onClose();
    } catch {
      setErrors({ form: 'Could not save the participant. Check your connection and try again.' });
    } finally {
      setBusy(false);
    }
  }

  const age = ageFromDob(values.date_of_birth);
  const update = (key) => (value) => {
    setValues((current) => ({ ...current, [key]: value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: '' }));
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={participant ? 'Edit participant' : 'Add participant'}
      description={participant ? 'Update contact details and date of birth.' : 'Add a participant to this event.'}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={submit} loading={busy} disabled={busy}>{participant ? 'Save changes' : 'Add participant'}</Button>
        </>
      )}
    >
      <form onSubmit={submit} noValidate>
        <div className="form-grid form-grid-2">
          <Field label="Name" error={errors.name}>
            <Input
              name="name"
              value={values.name}
              onChange={(event) => update('name')(event.target.value)}
              autoComplete="name"
              required
            />
          </Field>
          <Field label="Phone" error={errors.phone}>
            <Input
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={values.phone}
              onChange={(event) => update('phone')(event.target.value)}
              placeholder="9876543210"
            />
          </Field>
          <Field label="Email" error={errors.email}>
            <Input
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={values.email}
              onChange={(event) => update('email')(event.target.value)}
              placeholder="name@example.com"
            />
          </Field>
          <Field label="Date of Birth" error={errors.date_of_birth} hint={age !== null && !errors.date_of_birth ? `Age: ${age} years` : 'Optional'}>
            <Input
              name="date_of_birth"
              type="date"
              autoComplete="bday"
              max={todayIso()}
              min="1900-01-01"
              value={values.date_of_birth}
              onChange={(event) => update('date_of_birth')(event.target.value)}
            />
          </Field>
        </div>
        {values.date_of_birth && !errors.date_of_birth ? (
          <p className="muted" style={{ marginTop: 8 }}>
            {toDisplayDate(values.date_of_birth)} ({ageFromDob(values.date_of_birth)} yrs)
          </p>
        ) : null}
        {errors.form ? <p className="form-error" role="alert" style={{ marginTop: 12 }}>{errors.form}</p> : null}
      </form>
    </Modal>
  );
}
