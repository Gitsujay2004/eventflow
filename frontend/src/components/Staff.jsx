import { useEffect, useRef, useState } from 'react';
import {
  CheckCheck,
  Clock3,
  Pencil,
  ScanLine,
  ShieldCheck,
  Trash2,
  UserPlus,
  UserRound,
  Users,
} from 'lucide-react';
import { api } from '../api.js';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Skeleton,
} from './ui.jsx';
import { ConfirmDialog, Drawer } from './Modal.jsx';
import { useToast } from './Toast.jsx';
import { cx, formatDateTime, formatRelative } from '../utils.js';

const TYPE_LABEL = { entry: 'Entry', food: 'Food', certificate: 'Certificate', kit: 'Kit', custom: 'Custom' };

function dayLabel(day) {
  return day ? `Day ${day}` : 'General';
}

function groupCheckpoints(checkpoints) {
  const byDay = new Map();
  for (const checkpoint of checkpoints) {
    const day = checkpoint.day || 0;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(checkpoint);
  }

  return [...byDay.entries()]
    .sort((a, b) => {
      if (a[0] === 0) return 1;
      if (b[0] === 0) return -1;
      return a[0] - b[0];
    })
    .map(([day, items]) => {
      const byType = new Map();
      for (const checkpoint of items) {
        if (!byType.has(checkpoint.type)) byType.set(checkpoint.type, []);
        byType.get(checkpoint.type).push(checkpoint);
      }
      return {
        day,
        label: dayLabel(day),
        ids: items.map((checkpoint) => checkpoint.id),
        types: [...byType.entries()].map(([type, list]) => ({
          type,
          label: TYPE_LABEL[type] || type,
          items: list,
        })),
      };
    });
}

export default function Staff({ eventId }) {
  const [staff, setStaff] = useState(null);
  const [checkpoints, setCheckpoints] = useState([]);
  const [selected, setSelected] = useState([]);
  const [editingStaff, setEditingStaff] = useState(null);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmStaff, setConfirmStaff] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const formRef = useRef(null);
  const toast = useToast();

  async function load() {
    try {
      const result = await api(`/staff?eventId=${eventId}`);
      if (result.error) {
        toast.error(result.error);
        setStaff([]);
      } else {
        setStaff(Array.isArray(result) ? result : []);
      }
    } catch {
      toast.error('Could not load staff accounts.');
      setStaff([]);
    }
  }

  useEffect(() => {
    if (!eventId) return;
    setStaff(null);
    setEditingStaff(null);
    setSelected([]);
    setFormError('');
    load();
    api(`/checkpoints?eventId=${eventId}`)
      .then((result) => setCheckpoints(Array.isArray(result) ? result : []))
      .catch(() => setCheckpoints([]));
  }, [eventId]);

  const groups = groupCheckpoints(checkpoints);
  const members = (staff || []).filter((member) => member.role === 'volunteer');
  const checkpointNames = new Map(checkpoints.map((checkpoint) => [checkpoint.id, checkpoint.name]));

  const toggle = (id) => setSelected((current) => (
    current.includes(id) ? current.filter((value) => value !== id) : [...current, id]
  ));

  function toggleDay(ids) {
    setSelected((current) => {
      const allSelected = ids.every((id) => current.includes(id));
      return allSelected
        ? current.filter((id) => !ids.includes(id))
        : [...new Set([...current, ...ids])];
    });
  }

  function resetForm() {
    setEditingStaff(null);
    setSelected([]);
    setFormError('');
    setAssignOpen(false);
    formRef.current?.reset();
  }

  function openAssignment(member) {
    setEditingStaff(member);
    setSelected([...(member.checkpoint_ids || [])]);
    setFormError('');
    setAssignOpen(true);
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setFormError('');
    const formData = new FormData(event.currentTarget);
    try {
      if (editingStaff) {
        const result = await api(`/staff/${editingStaff.id}/checkpoints`, {
          method: 'PUT',
          body: { checkpointIds: selected, eventId },
        });
        if (result.error) {
          setFormError(result.error);
          return;
        }
        toast.success(`Assignments updated for ${editingStaff.name}.`);
        resetForm();
      } else {
        const result = await api('/staff', {
          method: 'POST',
          body: {
            name: formData.get('name'),
            username: formData.get('username'),
            password: formData.get('password'),
            checkpointIds: selected,
            eventId,
          },
        });
        if (result.error) {
          setFormError(result.error);
          return;
        }
        toast.success(`Staff member ${formData.get('name')} created.`);
        resetForm();
      }
      await load();
    } catch {
      setFormError('Could not save the staff member. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function removeStaff() {
    if (!confirmStaff) return;
    setDeleting(true);
    try {
      const result = await api(`/staff/${confirmStaff.id}?eventId=${eventId}`, { method: 'DELETE' });
      if (result.error) {
        toast.error(result.error);
      } else {
        toast.success(`${confirmStaff.name} removed.`);
        if (editingStaff?.id === confirmStaff.id) resetForm();
        await load();
      }
      setConfirmStaff(null);
    } catch {
      toast.error('Could not delete the staff member.');
    } finally {
      setDeleting(false);
    }
  }

  function startEdit(member) {
    openAssignment(member);
  }

  const assignmentBody = (
    <>
      {groups.length === 0 ? (
        <EmptyState icon={ShieldCheck} title="No checkpoints available" description="Add checkpoints to the event before assigning staff." />
      ) : (
        <div className="checkpoint-picker">
          {groups.map((group) => (
            <div className="cp-group" key={group.day}>
              <div className="cp-group-head">
                <div>
                  <strong>{group.label}</strong>
                  <small>{group.ids.length} checkpoint{group.ids.length === 1 ? '' : 's'}</small>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  icon={CheckCheck}
                  onClick={() => toggleDay(group.ids)}
                >
                  {group.ids.every((id) => selected.includes(id)) ? 'Clear day' : 'Select all'}
                </Button>
              </div>
              {group.types.map((typeGroup) => (
                <div className="cp-type" key={typeGroup.type}>
                  <span className="cp-type-label">{typeGroup.label}</span>
                  <div className="check-chips">
                    {typeGroup.items.map((checkpoint) => {
                      const checked = selected.includes(checkpoint.id);
                      return (
                        <label className={cx('check-chip', checked && 'is-checked')} key={checkpoint.id}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggle(checkpoint.id)}
                          />
                          <span>{checkpoint.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {formError ? <p className="form-error" role="alert">{formError}</p> : null}
    </>
  );

  return (
    <>
      <PageHeader
        eyebrow="Access control"
        title="Staff (volunteers)"
        subtitle="Create staff accounts and grant access to the checkpoints they will scan."
        actions={editingStaff ? <Badge variant="brand">Editing {editingStaff.name}</Badge> : null}
      />

      <Card className="volunteer-form-card">
        <CardHeader
          title="New staff account"
          subtitle="Accounts can scan only the checkpoints you select."
          icon={UserPlus}
        />

        <form onSubmit={save} ref={formRef}>
          <div className="form-grid form-grid-3">
            <Field label="Full name">
              <Input name="name" placeholder="e.g. Priya Raman" required autoComplete="name" />
            </Field>
            <Field label="Username">
              <Input name="username" placeholder="e.g. priya.scans" required autoComplete="username" />
            </Field>
            <Field label="Password" hint="Minimum 6 characters">
              <Input name="password" type="password" placeholder="Temporary password" minLength={6} required autoComplete="new-password" />
            </Field>
          </div>

          <div className="form-actions">
            <Button type="submit" loading={busy} icon={UserPlus}>
              {busy ? 'Creating…' : 'Create staff account'}
            </Button>
          </div>
          <p className="muted" style={{ marginTop: 8, fontSize: 14 }}>
            After creating an account, use Assign on their card to choose checkpoints.
          </p>
        </form>
      </Card>

      <Card className="volunteer-list-card">
        <CardHeader
          title="Staff team"
          subtitle={`${members.length} account${members.length === 1 ? '' : 's'} assigned to this event`}
          icon={Users}
        />
        {staff === null ? (
          <div className="volunteer-grid">
            {[0, 1, 2].map((item) => <Skeleton key={item} height="152px" className="skeleton-card" />)}
          </div>
        ) : members.length === 0 ? (
          <EmptyState icon={UserRound} title="No staff yet" description="Create the first staff account using the form above." />
        ) : (
          <div className="volunteer-grid">
            {members.map((member) => (
              <article className="volunteer-card" key={member.id}>
                <div className="volunteer-card-head">
                  <Avatar name={member.name} />
                  <div>
                    <strong>{member.name}</strong>
                    <small>@{member.username}</small>
                  </div>
                  <Badge variant="neutral">Staff</Badge>
                </div>
                {(member.checkpoint_ids || []).length ? (
                  <div className="volunteer-checkpoint-pills" aria-label="Assigned checkpoints">
                    {(member.checkpoint_ids || []).slice(0, 8).map((id) => (
                      <span className="badge badge-brand" key={id}>{checkpointNames.get(id) || `Checkpoint ${id}`}</span>
                    ))}
                    {(member.checkpoint_ids || []).length > 8 ? (
                      <span className="badge badge-neutral">+{(member.checkpoint_ids || []).length - 8} more</span>
                    ) : null}
                  </div>
                ) : (
                  <p className="muted" style={{ fontSize: 14, margin: 0 }}>No checkpoints assigned yet.</p>
                )}
                <div className="volunteer-metrics">
                  <span>
                    <ShieldCheck size={15} aria-hidden="true" />
                    <strong>{(member.checkpoint_ids || []).length}</strong>
                    <small>checkpoints</small>
                  </span>
                  <span>
                    <ScanLine size={15} aria-hidden="true" />
                    <strong>{Number(member.scans || 0).toLocaleString()}</strong>
                    <small>scans</small>
                  </span>
                </div>
                <p className="staff-last-active" title={formatDateTime(member.last_active, 'Never')}>
                  <Clock3 size={14} aria-hidden="true" />
                  Last active: {member.last_active ? formatRelative(member.last_active) : 'Never'}
                </p>
                <div className="volunteer-actions">
                  <Button variant="secondary" size="sm" icon={Pencil} onClick={() => startEdit(member)}>Assign</Button>
                  <IconButton label={`Delete ${member.name}`} icon={Trash2} variant="danger" onClick={() => setConfirmStaff(member)} />
                </div>
              </article>
            ))}
          </div>
        )}
      </Card>

      <Drawer
        open={assignOpen}
        onClose={() => { if (!busy) { setAssignOpen(false); setEditingStaff(null); setSelected([]); setFormError(''); } }}
        title={editingStaff ? `Assign checkpoints for ${editingStaff.name}` : 'Assign checkpoints'}
        subtitle="Changes apply immediately to the scanner workspace."
        width="lg"
      >
        {assignmentBody}
        <div className="form-actions">
          <Button variant="secondary" onClick={() => { setAssignOpen(false); setEditingStaff(null); setSelected([]); setFormError(''); }}>Cancel</Button>
          <Button loading={busy} icon={ShieldCheck} onClick={() => { if (editingStaff) { const fake = { currentTarget: { preventDefault: () => {} } }; save(fake); } }}>Save assignments</Button>
        </div>
      </Drawer>

      <ConfirmDialog
        open={Boolean(confirmStaff)}
        title="Delete staff account?"
        message={confirmStaff ? `Remove ${confirmStaff.name}? Their scan history stays attached to the event, but they will lose access immediately.` : ''}
        confirmLabel="Delete staff"
        danger
        loading={deleting}
        onCancel={() => setConfirmStaff(null)}
        onConfirm={removeStaff}
      />
    </>
  );
}
