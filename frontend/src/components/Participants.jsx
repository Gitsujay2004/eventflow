import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  DoorOpen,
  Download,
  FileSpreadsheet,
  Gift,
  Pencil,
  Plus,
  QrCode,
  Search,
  Send,
  UploadCloud,
  Users,
  Utensils,
} from 'lucide-react';
import { api } from '../api.js';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Progress,
  Select,
  Skeleton,
} from './ui.jsx';
import { ConfirmDialog, Drawer } from './Modal.jsx';
import ParticipantForm from './ParticipantForm.jsx';
import { useToast } from './Toast.jsx';
import { formatDateTime, formatRelative, safeFilename } from '../utils.js';

const PAGE_SIZE = 50;
const FILTERS = [
  { key: 'entry', label: 'Entry', options: ['all', 'done', 'pending'] },
  { key: 'food', label: 'Food', options: ['all', 'done', 'pending'] },
  { key: 'certificate', label: 'Certificate', options: ['all', 'done', 'pending'] },
  { key: 'kit', label: 'Kit', options: ['all', 'done', 'pending'] },
];
const DEFAULT_FILTERS = {
  entry: 'all',
  food: 'all',
  certificate: 'all',
  kit: 'all',
};
const SEND_MODES = [
  { value: 'pending', label: 'Pending only', action: 'Send to pending', countKey: 'pending', countLabel: 'pending', recommended: true },
  { value: 'failed', label: 'Retry failed', action: 'Retry failed', countKey: 'failed', countLabel: 'failed' },
  { value: 'all', label: 'Resend to all', action: 'Resend to all', countKey: 'all', countLabel: 'total' },
];

function doneBadge(done, doneLabel = 'Done', pendingLabel = 'Pending') {
  return <Badge variant={done ? 'success' : 'warning'} dot>{done ? doneLabel : pendingLabel}</Badge>;
}

function foodBadge(row) {
  if (!Number(row.food_total)) return <Badge variant="neutral">—</Badge>;
  const complete = Number(row.food_scanned) >= Number(row.food_total);
  return (
    <Badge variant={complete ? 'success' : Number(row.food_scanned) > 0 ? 'warning' : 'neutral'} dot>
      {row.food_scanned}/{row.food_total}
    </Badge>
  );
}

function summaryUrl(eventId, search, page, filters, sort = 'default') {
  const params = new URLSearchParams({ eventId, search, page: String(page), size: String(PAGE_SIZE) });
  for (const [key, value] of Object.entries(filters)) {
    if (value !== 'all') params.set(key, value);
  }
  if (sort && sort !== 'default') params.set('sort', sort);
  return `/participants?${params.toString()}`;
}

function formatDob(dob) {
  if (!dob) return '—';
  const parts = String(dob).split('-');
  if (parts.length !== 3) return String(dob);
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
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

function dobLabel(dob) {
  const age = ageFromDob(dob);
  return age === null ? formatDob(dob) : `${formatDob(dob)} (${age} yrs)`;
}

export default function Participants({ eventId }) {
  const [data, setData] = useState({ rows: [], total: 0 });
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('default');
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyRow, setBusyRow] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  const [fileName, setFileName] = useState('');
  const [importSummary, setImportSummary] = useState(null);
  const [drawer, setDrawer] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [sendConfirm, setSendConfirm] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingParticipant, setEditingParticipant] = useState(null);
  const [sending, setSending] = useState(false);
  const [sendMode, setSendMode] = useState('pending');
  const [emailRun, setEmailRun] = useState({ running: false, total: 0, sent: 0, failed: 0, pending: 0 });
  const [emailStats, setEmailStats] = useState(null);
  const [statusUnavailable, setStatusUnavailable] = useState(false);
  const [statusStuck, setStatusStuck] = useState(false);
  const [statusRefreshKey, setStatusRefreshKey] = useState(0);
  const wasRunningRef = useRef(false);
  const refreshRef = useRef(null);
  const lastProgressRef = useRef({ key: '', at: Date.now() });
  const toast = useToast();

  const filterKey = useMemo(() => JSON.stringify(filters), [filters]);

  useEffect(() => {
    setPage(1);
    setSort('default');
    setFilters(DEFAULT_FILTERS);
    setSearch('');
    setImportSummary(null);
    setSendMode('pending');
    setEmailStats(null);
    setStatusUnavailable(false);
    setStatusStuck(false);
    lastProgressRef.current = { key: '', at: Date.now() };
  }, [eventId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api(summaryUrl(eventId, search, page, filters, sort))
      .then((result) => {
        if (cancelled) return;
        if (result.error) setError(result.error);
        else {
          setData(result);
          setError('');
        }
      })
      .catch(() => { if (!cancelled) setError('Could not load participants.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [eventId, search, page, filterKey, sort]);

  async function refreshAll() {
    const list = await api(summaryUrl(eventId, search, page, filters, sort));
    if (!list.error) setData(list);
  }

  async function participantSaved(saved) {
    setData((current) => {
      const exists = current.rows.some((row) => row.id === saved.id);
      return {
        ...current,
        total: current.total + (exists ? 0 : 1),
        rows: exists
          ? current.rows.map((row) => (row.id === saved.id ? { ...row, ...saved } : row))
          : [saved, ...current.rows],
      };
    });
  }

  useEffect(() => {
    refreshRef.current = refreshAll;
  });

  useEffect(() => {
    let cancelled = false;
    let timer;

    const poll = async () => {
      let runResult;
      let statsResult;

      try {
        runResult = await api('/participants/send-qr/status');
      } catch {
        runResult = { error: true };
      }

      try {
        statsResult = await api(`/participants/email-stats?eventId=${eventId}`);
      } catch {
        statsResult = { error: true };
      }

      if (!cancelled) {
        const runFailed = !runResult || Boolean(runResult.error);
        const statsFailed = !statsResult || Boolean(statsResult.error);
        setStatusUnavailable(runFailed || statsFailed);

        if (!runFailed) {
          setEmailRun(runResult);
          const progressKey = [runResult.total, runResult.sent, runResult.failed, runResult.pending].join(':');

          if (!runResult.running) {
            lastProgressRef.current = { key: progressKey, at: Date.now() };
            setStatusStuck(false);
          } else if (progressKey !== lastProgressRef.current.key) {
            lastProgressRef.current = { key: progressKey, at: Date.now() };
            setStatusStuck(false);
          } else if (Date.now() - lastProgressRef.current.at >= 60000) {
            setStatusStuck(true);
          }

          if (wasRunningRef.current && !runResult.running) {
            await refreshRef.current?.();
          }
          wasRunningRef.current = Boolean(runResult.running);
        }

        if (!statsFailed) setEmailStats(statsResult);
      }

      if (!cancelled) timer = setTimeout(poll, 2000);
    };

    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [eventId, statusRefreshKey]);

  async function upload(file) {
    if (!file || busy) return;
    setDragActive(false);
    setFileName(file.name);
    setBusy(true);
    setImportSummary(null);
    const form = new FormData();
    form.append('file', file);
    form.append('eventId', eventId);
    try {
      const result = await api('/participants/import', { method: 'POST', body: form });
      if (result.error) {
        toast.error(result.error);
        setImportSummary({ imported: 0, skipped: 0, errors: result.errors || [{ message: result.error }] });
      } else {
        setImportSummary(result);
        toast.success(`Imported ${result.imported} · skipped ${result.skipped} · ${result.emailsQueued || 0} emails queued`);
        await refreshAll();
      }
    } catch {
      toast.error('Import failed. Check the CSV and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function downloadQr(participant) {
    if (busyRow) return;
    setBusyRow(participant.id);
    try {
      const result = await api(`/participants/${participant.id}/qr?eventId=${eventId}`);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      const link = document.createElement('a');
      link.href = result.qr;
      link.download = `${safeFilename(participant.name)}-qr.png`;
      link.click();
    } catch {
      toast.error('Could not download the QR code.');
    } finally {
      setBusyRow(null);
    }
  }

  function requestSend() {
    if (emailRun.running || sending) return;
    if (countsKnown && selectedCount === 0) {
      toast.info('Nothing to send.');
      return;
    }
    setSendConfirm({ mode: sendMode, count: selectedCount, countKnown: countsKnown });
  }

  async function confirmSend() {
    if (!sendConfirm || sending) return;
    setSending(true);
    try {
      const result = await api('/participants/send-qr', {
        method: 'POST',
        body: { mode: sendConfirm.mode, eventId },
      });
      if (result.error) {
        toast.error(result.error);
      } else {
        const queued = Number(result.queued) || 0;
        toast.success(`${queued} QR email${queued === 1 ? '' : 's'} queued.`);
        setEmailRun({ running: queued > 0, total: queued, sent: 0, failed: 0, pending: queued });
        wasRunningRef.current = queued > 0;
        await refreshAll();
      }
    } catch {
      toast.error('Could not start sending QR emails.');
    } finally {
      setSending(false);
      setSendConfirm(null);
    }
  }

  function openAdd() {
    setEditingParticipant(null);
    setFormOpen(true);
  }

  function openEdit(participant) {
    setEditingParticipant(participant);
    setFormOpen(true);
  }

  async function openDrawer(participant) {
    setDrawer(participant);
    setHistory(null);
    setHistoryLoading(true);
    try {
      const rows = await api(`/participants/${participant.id}/history?eventId=${eventId}`);
      if (rows.error) {
        toast.error(rows.error);
        setHistory([]);
      } else {
        setHistory(Array.isArray(rows) ? rows : []);
      }
    } catch {
      toast.error('Could not load scan history.');
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }

  const start = data.total ? (page - 1) * PAGE_SIZE + 1 : 0;
  const end = Math.min(page * PAGE_SIZE, data.total);
  const totalPages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  const hasFilters = search || Object.values(filters).some((value) => value !== 'all');
  const quickChips = [
    { key: 'all', label: 'All' },
    { key: 'entry-pending', label: 'Entry pending' },
    { key: 'food-pending', label: 'Food pending' },
    { key: 'cert-pending', label: 'Certificate pending' },
    { key: 'kit-pending', label: 'Kit pending' },
  ];
  const activeChip = quickChips.find((chip) => {
    if (chip.key === 'all') return !hasFilters;
    if (chip.key === 'entry-pending') return filters.entry === 'pending' && !search && filters.food === 'all' && filters.certificate === 'all' && filters.kit === 'all';
    if (chip.key === 'food-pending') return filters.food === 'pending' && !search && filters.entry === 'all' && filters.certificate === 'all' && filters.kit === 'all';
    if (chip.key === 'cert-pending') return filters.certificate === 'pending' && !search && filters.entry === 'all' && filters.food === 'all' && filters.kit === 'all';
    if (chip.key === 'kit-pending') return filters.kit === 'pending' && !search && filters.entry === 'all' && filters.food === 'all' && filters.certificate === 'all';
    return false;
  })?.key || 'all';

  function applyChip(key) {
    if (key === 'all') setFilters(DEFAULT_FILTERS);
    if (key === 'entry-pending') setFilters({ ...DEFAULT_FILTERS, entry: 'pending' });
    if (key === 'food-pending') setFilters({ ...DEFAULT_FILTERS, food: 'pending' });
    if (key === 'cert-pending') setFilters({ ...DEFAULT_FILTERS, certificate: 'pending' });
    if (key === 'kit-pending') setFilters({ ...DEFAULT_FILTERS, kit: 'pending' });
    setPage(1);
  }

  const emailCounts = {
    pending: Number(emailStats?.pending) || 0,
    failed: Number(emailStats?.failed) || 0,
    all: (Number(emailStats?.sent) || 0)
      + (Number(emailStats?.pending) || 0)
      + (Number(emailStats?.failed) || 0)
      + (Number(emailStats?.skipped) || 0),
  };
  const countsKnown = Boolean(emailStats);
  const selectedMode = SEND_MODES.find((mode) => mode.value === sendMode) || SEND_MODES[0];
  const selectedCount = emailCounts[selectedMode.countKey];
  const sendDisabled = emailRun.running || (countsKnown && selectedCount === 0);
  const sendButtonLabel = countsKnown
    ? `${selectedMode.action} (${selectedCount})`
    : selectedMode.action;

  return (
    <>
      <PageHeader
        eyebrow="Attendee list"
        title="Participants (attendees)"
        subtitle="Import attendees and review every checkpoint scan."
        actions={<Button icon={Plus} onClick={openAdd}>Add participant</Button>}
      />

      <div className="participant-layout">
        <Card className="email-send-card">
          <div className="email-send-body">
            <div className="email-send-intro">
              <h2>Send QR emails</h2>
              <p>Choose who should receive a QR pass email for this event.</p>
              {statusUnavailable ? (
                <p className="email-send-warning" role="status">Status unavailable</p>
              ) : null}
            </div>

            <div className="email-send-controls">
              <div
                className={`email-mode-group${emailRun.running ? ' is-disabled' : ''}`}
                role="radiogroup"
                aria-label="QR email recipients"
              >
                {SEND_MODES.map((mode) => (
                  <label
                    key={mode.value}
                    className={`email-mode-option${sendMode === mode.value ? ' is-selected' : ''}`}
                  >
                    <input
                      type="radio"
                      name="qr-email-mode"
                      value={mode.value}
                      checked={sendMode === mode.value}
                      onChange={() => setSendMode(mode.value)}
                      disabled={emailRun.running}
                    />
                    <span className="email-mode-content">
                      <span className="email-mode-label">
                        {mode.label}
                        {mode.recommended ? <span className="email-mode-badge">Recommended</span> : null}
                      </span>
                      <span className="email-mode-count">
                        {countsKnown ? `${emailCounts[mode.countKey]} ${mode.countLabel}` : '—'}
                      </span>
                    </span>
                  </label>
                ))}
              </div>

              <div className="email-send-action">
                <Button
                  icon={Send}
                  loading={sending}
                  disabled={sendDisabled}
                  onClick={requestSend}
                >
                  {sendButtonLabel}
                </Button>
                {countsKnown && selectedCount === 0 ? (
                  <span className="email-send-helper">Nothing to send</span>
                ) : null}
              </div>
            </div>
          </div>

          {emailRun.running || emailRun.total > 0 ? (
            <div className="email-run">
              <div className="email-run-head">
                <div className="email-run-copy">
                  <strong>{emailRun.running ? 'Sending QR emails…' : 'QR email run finished'}</strong>
                  <p>{emailRun.sent} sent · {emailRun.failed} failed · {emailRun.pending} pending of {emailRun.total}</p>
                </div>
                <div className="email-run-actions">
                  <div className="email-run-badges">
                    <Badge variant="success" dot>{emailRun.sent} sent</Badge>
                    <Badge variant="danger" dot>{emailRun.failed} failed</Badge>
                    <Badge variant="neutral" dot>{emailRun.pending} pending</Badge>
                  </div>
                  {emailRun.running && statusStuck ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setStatusStuck(false);
                        lastProgressRef.current = { key: lastProgressRef.current.key, at: Date.now() };
                        setStatusRefreshKey((key) => key + 1);
                      }}
                    >
                      Reset status
                    </Button>
                  ) : null}
                </div>
              </div>
              <Progress
                value={emailRun.total ? ((emailRun.sent + emailRun.failed) / emailRun.total) * 100 : 0}
                label="QR email progress"
                tone={emailRun.failed ? 'warning' : 'brand'}
              />
            </div>
          ) : null}
        </Card>

        <Card className="import-card">
          <CardHeader
            title="Import participants"
            subtitle="CSV columns: name, email, phone, date_of_birth"
            icon={FileSpreadsheet}
          />
          <div
            className={`dropzone${dragActive ? ' is-dragging' : ''}${busy ? ' is-busy' : ''}`}
            onDragOver={(event) => { event.preventDefault(); setDragActive(true); }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(event) => {
              event.preventDefault();
              upload(event.dataTransfer.files?.[0]);
            }}
          >
            <span className="dropzone-icon"><UploadCloud size={24} aria-hidden="true" /></span>
            <div>
              <strong>Drop a CSV here</strong>
              <p>or choose a file from your computer</p>
              <label className="btn btn-secondary btn-sm">
                Choose CSV
                <input
                  type="file"
                  accept=".csv,text/csv"
                  hidden
                  disabled={busy}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    upload(file);
                  }}
                />
              </label>
            </div>
            {fileName ? (
              <div className="upload-progress">
                <div className="upload-file">
                  <FileSpreadsheet size={15} aria-hidden="true" />
                  <span>{fileName}</span>
                </div>
                <Progress indeterminate={busy} value={busy ? 0 : 100} tone="success" label="Import progress" />
              </div>
            ) : null}
          </div>
          {importSummary ? (
            <div className="import-summary" role="status">
              <strong>Imported {importSummary.imported} · skipped {importSummary.skipped}{Number(importSummary.skippedDob) ? ` · skipped DOB ${importSummary.skippedDob}` : ''}</strong>
              {importSummary.errors?.length ? (
                <ul>
                  {importSummary.errors.slice(0, 8).map((item, index) => (
                    <li key={`${item.row || 'row'}-${item.field || 'field'}-${index}`}>
                      {item.row ? `Row ${item.row}: ` : ''}{item.message}
                    </li>
                  ))}
                </ul>
              ) : <p>All rows were imported successfully.</p>}
            </div>
          ) : null}
        </Card>

        <Card className="participant-table-card">
          <div className="participant-toolbar">
            <div className="search-field">
              <Search size={18} aria-hidden="true" />
              <Input
                className="search-input"
                type="search"
                inputMode="search"
                autoComplete="off"
                value={search}
                onChange={(event) => { setSearch(event.target.value); setPage(1); }}
                placeholder="Search name, phone or email"
                aria-label="Search participants"
              />
              <label className="sort-field">
                <span>Sort</span>
                <Select
                  value={sort}
                  onChange={(event) => { setSort(event.target.value); setPage(1); }}
                  aria-label="Sort participants"
                >
                  <option value="default">Default</option>
                  <option value="age-youngest">Age: youngest first</option>
                  <option value="age-oldest">Age: oldest first</option>
                </Select>
              </label>
            </div>
            <div className="filter-chips-row" aria-label="Quick participant filters">
              {quickChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  className={`chip filter-chip${activeChip === chip.key ? ' is-active' : ''}`}
                  onClick={() => applyChip(chip.key)}
                  aria-pressed={activeChip === chip.key}
                >
                  {chip.label}
                </button>
              ))}
            </div>
            <div className="participant-filters">
              {FILTERS.map((filter) => (
                <label key={filter.key}>
                  <span>{filter.label}</span>
                  <Select
                    value={filters[filter.key]}
                    onChange={(event) => {
                      setFilters((current) => ({ ...current, [filter.key]: event.target.value }));
                      setPage(1);
                    }}
                    aria-label={`Filter by ${filter.label.toLowerCase()}`}
                  >
                    {filter.options.map((option) => (
                      <option key={option} value={option}>
                        {option === 'all' ? 'All' : option === 'true' ? 'Yes' : option === 'false' ? 'No' : option[0].toUpperCase() + option.slice(1)}
                      </option>
                    ))}
                  </Select>
                </label>
              ))}
            </div>
          </div>

          {error ? <ErrorState title="Participants unavailable" message={error} className="inline-state" /> : null}

          {loading ? (
            <ParticipantSkeleton />
          ) : data.rows.length === 0 ? (
            <EmptyState
              icon={Users}
              title={hasFilters ? 'No matching participants' : 'No participants yet'}
              description={hasFilters ? 'Try a different search or status filter.' : 'Import a CSV to generate QR passes automatically.'}
            />
          ) : (
            <>
              <div className="desktop-table">
                <div className="table-wrap">
                  <table className="table participant-table">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Phone</th>
                        <th>Email</th>
                        <th>Date of Birth</th>
                        <th className="align-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.rows.map((participant) => (
                        <tr key={participant.id} onClick={() => openDrawer(participant)} className="clickable-row">
                          <td>
                            <div className="table-person">
                              <Avatar name={participant.name} size="sm" />
                              <div>
                                <strong>{participant.name}</strong>
                                <small>#{participant.id}</small>
                              </div>
                            </div>
                          </td>
                          <td>{participant.phone || '—'}</td>
                          <td><span className="email-cell">{participant.email || '—'}</span></td>
                          <td>{dobLabel(participant.date_of_birth)}</td>
                          <td>
                            <div className="table-actions">
                              <Button
                                variant="ghost"
                                size="sm"
                                icon={Pencil}
                                onClick={(event) => { event.stopPropagation(); openEdit(participant); }}
                              >
                                Edit
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                icon={QrCode}
                                onClick={(event) => { event.stopPropagation(); openDrawer(participant); }}
                              >
                                History
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                icon={Download}
                                loading={busyRow === participant.id}
                                onClick={(event) => { event.stopPropagation(); downloadQr(participant); }}
                              >
                                QR
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="participant-cards">
                {data.rows.map((participant) => (
                  <article className="participant-card" key={participant.id}>
                    <div className="participant-card-head">
                      <Avatar name={participant.name} />
                      <div>
                        <strong>{participant.name}</strong>
                        <small>#{participant.id}</small>
                      </div>
                    </div>
                    <p className="participant-contact">
                      {participant.phone || 'No phone'} · {participant.email || 'No email'}
                    </p>
                    <p className="participant-dob">
                      <CalendarDays size={14} aria-hidden="true" />
                      <span>{dobLabel(participant.date_of_birth)}</span>
                    </p>
                    <div className="participant-status-grid">
                      <span><DoorOpen size={14} /> Entry {doneBadge(participant.entry_done)}</span>
                      <span><Utensils size={14} /> Food {foodBadge(participant)}</span>
                      <span><Award size={14} /> Certificate {doneBadge(participant.certificate_done)}</span>
                      <span><Gift size={14} /> Kit {doneBadge(participant.kit_done)}</span>
                    </div>
                    <div className="participant-card-actions">
                      <Button variant="secondary" size="sm" icon={Pencil} onClick={() => openEdit(participant)}>Edit</Button>
                      <Button variant="secondary" size="sm" icon={QrCode} onClick={() => openDrawer(participant)}>History</Button>
                      <Button variant="ghost" size="sm" icon={Download} loading={busyRow === participant.id} onClick={() => downloadQr(participant)}>QR</Button>
                    </div>
                  </article>
                ))}
              </div>

              <div className="pagination pagination-fixed">
                <span className="pagination-count">Showing {start}–{end} of {data.total.toLocaleString()}</span>
                <div className="pagination-actions">
                  <button
                    type="button"
                    className="pager-btn"
                    disabled={page < 2}
                    onClick={() => setPage((current) => Math.max(1, current - 1))}
                    aria-label="Previous page"
                  >
                    <ChevronLeft size={18} aria-hidden="true" />
                    <span>Previous</span>
                  </button>
                  <span className="page-pill page-label" aria-live="polite">Page {page} of {totalPages}</span>
                  <button
                    type="button"
                    className="pager-btn"
                    disabled={page >= totalPages}
                    onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                    aria-label="Next page"
                  >
                    <span>Next</span>
                    <ChevronRight size={18} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </>
          )}
        </Card>
      </div>

      <Drawer
        open={Boolean(drawer)}
        onClose={() => setDrawer(null)}
        title={drawer?.name || 'Participant'}
        subtitle={drawer ? [drawer.phone, drawer.email].filter(Boolean).join(' · ') || 'Attendee activity' : ''}
        width="lg"
      >
        {drawer ? (
          <>
            <div className="drawer-dob">
              <span className="drawer-dob-label">Date of Birth</span>
              <span>{dobLabel(drawer.date_of_birth)}</span>
            </div>
            <div className="drawer-status-grid">
              <span><small>Entry</small>{doneBadge(drawer.entry_done)}</span>
              <span><small>Food</small>{foodBadge(drawer)}</span>
              <span><small>Certificate</small>{doneBadge(drawer.certificate_done)}</span>
              <span><small>Kit</small>{doneBadge(drawer.kit_done)}</span>
            </div>
            <div className="drawer-actions">
              <Button variant="secondary" icon={Pencil} onClick={() => openEdit(drawer)}>Edit participant</Button>
              <Button variant="secondary" icon={Download} loading={busyRow === drawer.id} onClick={() => downloadQr(drawer)}>Download QR</Button>
            </div>
            <div className="drawer-section-title">
              <h3>Activity timeline</h3>
              <span>{history?.length || 0} scan{history?.length === 1 ? '' : 's'}</span>
            </div>
            {historyLoading ? (
              <div className="timeline">
                {[0, 1, 2].map((item) => (
                  <div className="timeline-item" key={item}>
                    <Skeleton circle width="32px" height="32px" />
                    <div>
                      <Skeleton width="180px" height="14px" />
                      <Skeleton width="130px" height="12px" className="skeleton-gap" />
                    </div>
                  </div>
                ))}
              </div>
            ) : history?.length ? (
              <div className="timeline">
                {history.map((row, index) => (
                  <div className="timeline-item" key={`${row.checkpoint}-${row.scanned_at}-${index}`}>
                    <span className="timeline-dot"><CheckCircle2 size={15} aria-hidden="true" /></span>
                    <div className="timeline-copy">
                      <strong>{row.checkpoint}</strong>
                      <small>{formatDateTime(row.scanned_at)} · {row.staff || 'Staff'}</small>
                    </div>
                    <span className="timeline-relative">{formatRelative(row.scanned_at)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState icon={Clock3} title="No scans yet" description="This participant has not checked in at any checkpoint." />
            )}
          </>
        ) : null}
      </Drawer>

      <ParticipantForm
        open={formOpen}
        participant={editingParticipant}
        eventId={eventId}
        onClose={() => { setFormOpen(false); setEditingParticipant(null); }}
        onSaved={participantSaved}
      />

      <ConfirmDialog
        open={Boolean(sendConfirm)}
        title={sendConfirm?.mode === 'all' ? 'Resend to all participants' : 'Send QR emails'}
        message={sendConfirm
          ? sendConfirm.mode === 'all'
            ? sendConfirm.countKnown
              ? `This will email all ${sendConfirm.count} participants again, including those who already received their QR. Continue?`
              : 'This will email all participants again, including those who already received their QR. Continue?'
            : `This will send ${sendConfirm.countKnown ? `${sendConfirm.count} ` : ''}QR email${sendConfirm.count === 1 ? '' : 's'} to ${sendConfirm.mode === 'failed' ? 'participants whose last email failed' : 'participants still pending'}. The queue runs in the background and cannot be undone.`
          : ''}
        confirmLabel={sendConfirm?.mode === 'all' ? 'Resend to all' : 'Start sending'}
        danger={sendConfirm?.mode === 'all'}
        loading={sending}
        onConfirm={confirmSend}
        onCancel={() => { if (!sending) setSendConfirm(null); }}
      />
    </>
  );
}

function ParticipantSkeleton() {
  return (
    <div className="participant-skeleton" aria-label="Loading participants">
      {[0, 1, 2, 3, 4].map((item) => (
        <div className="skeleton-row" key={item}>
          <Skeleton circle width="34px" height="34px" />
          <Skeleton width="22%" height="14px" />
          <Skeleton width="28%" height="14px" />
          <Skeleton width="80px" height="24px" className="skeleton-pill" />
        </div>
      ))}
    </div>
  );
}
