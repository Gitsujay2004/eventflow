import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  ChevronDown,
  Download,
  DoorOpen,
  Gift,
  RefreshCw,
  Tag,
  Utensils,
  Users,
} from 'lucide-react';
import { api, download } from '../api.js';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  PageHeader,
  Progress,
  Skeleton,
  StatCard,
} from './ui.jsx';
import { Drawer } from './Modal.jsx';
import { useToast } from './Toast.jsx';
import { cx, percent, safeFilename } from '../utils.js';

const TYPE_LABEL = { entry: 'Entry', food: 'Food', certificate: 'Certificate', kit: 'Kit', custom: 'Custom' };
const TYPE_ICON = { entry: DoorOpen, food: Utensils, certificate: Award, kit: Gift, custom: Tag };
const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'entry', label: 'Entry' },
  { id: 'food', label: 'Food' },
  { id: 'certificate', label: 'Certificate' },
  { id: 'kit', label: 'Kit' },
];

function formatClock(date) {
  if (!date) return '—';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function sumByType(checkpoints, type) {
  return checkpoints
    .filter((checkpoint) => checkpoint.type === type)
    .reduce((sum, checkpoint) => sum + Number(checkpoint.scanned || 0), 0);
}

function completionStatus(completion) {
  if (completion <= 0) return { label: 'Not started', variant: 'neutral', tone: 'muted' };
  if (completion < 100) return { label: 'In progress', variant: 'warning', tone: 'warning' };
  return { label: 'Completed', variant: 'success', tone: 'success' };
}

export default function Dashboard({ eventId, onNavigate }) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('default');
  const [selected, setSelected] = useState(null);
  const [collapsed, setCollapsed] = useState({});
  const toast = useToast();

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const data = await api(`/stats?eventId=${eventId}`);
      if (data.error) {
        setError(data.error);
        if (!silent) toast.error(data.error);
      } else {
        setError('');
        setStats(data);
        setLastUpdated(new Date());
      }
    } catch {
      const message = 'Could not load dashboard stats. Check your connection and try again.';
      setError(message);
      if (!silent) toast.error(message);
    } finally {
      setLoading(false);
    }
  }, [eventId, toast]);

  useEffect(() => {
    setFilter('all');
    setSort('default');
    setStats(null);
    setLastUpdated(null);
    load();
  }, [eventId, load]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') load({ silent: true });
    }, 15000);
    return () => clearInterval(timer);
  }, [load]);

  const total = Number(stats?.total || 0);
  const entryScans = stats ? sumByType(stats.checkpoints, 'entry') : 0;
  const foodScans = stats ? sumByType(stats.checkpoints, 'food') : 0;
  const certificateScans = stats ? sumByType(stats.checkpoints, 'certificate') : 0;
  const kitScans = stats ? sumByType(stats.checkpoints, 'kit') : 0;

  const grouped = useMemo(() => {
    if (!stats) return [];
    const filtered = filter === 'all'
      ? stats.checkpoints
      : stats.checkpoints.filter((checkpoint) => checkpoint.type === filter);

    const byDay = new Map();
    for (const checkpoint of filtered) {
      const day = checkpoint.day || 0;
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(checkpoint);
    }

    let groups = [...byDay.entries()].sort((a, b) => {
      if (a[0] === 0) return 1;
      if (b[0] === 0) return -1;
      return a[0] - b[0];
    });

    groups = groups.map(([day, checkpoints]) => {
      const sorted = sort === 'lowest'
        ? [...checkpoints].sort((a, b) => percent(a.scanned, total) - percent(b.scanned, total) || a.id - b.id)
        : [...checkpoints].sort((a, b) => a.id - b.id);
      const scanned = checkpoints.reduce((sum, checkpoint) => sum + Number(checkpoint.scanned || 0), 0);
      const capacity = checkpoints.length * total;
      return { day, checkpoints: sorted, scanned, capacity, completion: percent(scanned, capacity) };
    });

    if (sort === 'lowest') {
      groups.sort((a, b) => a.completion - b.completion);
    }

    return groups;
  }, [filter, sort, stats, total]);

  async function exportReport() {
    if (!stats) return;
    setExporting(true);
    try {
      const safeName = safeFilename(stats.event.name);
      await download(`/reports/export?eventId=${eventId}`, `${safeName || 'eventflow'}-report.xlsx`);
      toast.success('Excel report downloaded.');
    } catch {
      toast.error('Could not export the report. Try again.');
    } finally {
      setExporting(false);
    }
  }

  const toggleDay = (day) => setCollapsed((current) => ({ ...current, [day]: !current[day] }));

  if (!stats && loading) return <DashboardSkeleton />;

  if (!stats && error) {
    return (
      <>
        <PageHeader
          eyebrow="Dashboard"
          title="Overview"
          subtitle="Could not load your event summary."
          actions={(
            <Button variant="secondary" icon={RefreshCw} onClick={() => load()} aria-label="Refresh dashboard">
              Refresh
            </Button>
          )}
        />
        <ErrorState title="Dashboard unavailable" message={error} onRetry={() => load()} />
      </>
    );
  }

  if (!stats) return <DashboardSkeleton />;

  const subtitle = [
    stats.event.start_date || 'No start date',
    stats.event.end_date ? `– ${stats.event.end_date}` : '',
    `${stats.event.days} day${stats.event.days === 1 ? '' : 's'}`,
    `Last updated ${formatClock(lastUpdated)}`,
  ].filter(Boolean).join(' · ');
  const safeName = safeFilename(stats.event.name);

  return (
    <>
      <PageHeader
        eyebrow="Dashboard"
        title={stats.event.name}
        subtitle={subtitle}
        actions={(
          <>
            <Badge variant={stats.event.status} dot>{stats.event.status === 'active' ? 'Active' : stats.event.status === 'closed' ? 'Closed' : 'Draft'}</Badge>
            <Button variant="secondary" icon={RefreshCw} onClick={() => load()} loading={loading} aria-label="Refresh dashboard">
              Refresh
            </Button>
            <Button variant="secondary" icon={Download} loading={exporting} onClick={exportReport}>
              Export Excel
            </Button>
          </>
        )}
      />

      {total === 0 ? (
        <Card style={{ marginBottom: 20 }}>
          <EmptyState
            icon={Users}
            title="No participants yet"
            description="Import participants to start tracking checkpoints. Once people are added, progress will appear here."
            action={onNavigate ? <Button onClick={() => onNavigate('Participants')}>Go to Participants</Button> : null}
          />
        </Card>
      ) : null}

      <div className="kpi-grid dashboard-summary-grid">
        <StatCard label="Total participants" value={total.toLocaleString()} icon={Users} tone="brand" ofTotal="registered" />
        <StatCard
          label="Entry"
          value={entryScans.toLocaleString()}
          icon={DoorOpen}
          tone="success"
          progress={percent(entryScans, total)}
          progressLabel="Entry completion"
          ofTotal={`${entryScans.toLocaleString()} of ${total.toLocaleString()}`}
          sub="Entry"
        />
        <StatCard
          label="Food"
          value={foodScans.toLocaleString()}
          icon={Utensils}
          tone="warning"
          progress={percent(foodScans, total)}
          progressLabel="Food completion"
          ofTotal={`${foodScans.toLocaleString()} of ${total.toLocaleString()}`}
          sub="Food"
        />
        <StatCard
          label="Certificate"
          value={certificateScans.toLocaleString()}
          icon={Award}
          tone="info"
          progress={percent(certificateScans, total)}
          progressLabel="Certificate completion"
          ofTotal={`${certificateScans.toLocaleString()} of ${total.toLocaleString()}`}
          sub="Certificates"
        />
        <StatCard
          label="Kit"
          value={kitScans.toLocaleString()}
          icon={Gift}
          tone="brand"
          progress={percent(kitScans, total)}
          progressLabel="Kit completion"
          ofTotal={`${kitScans.toLocaleString()} of ${total.toLocaleString()}`}
          sub="Kits"
        />
      </div>

      <Card className="checkpoint-progress-card">
        <CardHeader
          title="Checkpoint progress"
          subtitle={`${stats.checkpoints.length} checkpoints · ${total.toLocaleString()} participants`}
          icon={Tag}
        />
        <div className="dashboard-controls">
          <div className="segmented-control" role="group" aria-label="Filter checkpoints by type">
            {FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={cx('segmented-button', filter === item.id && 'is-active')}
                onClick={() => setFilter(item.id)}
                aria-pressed={filter === item.id}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="sort-control">
            <label htmlFor="checkpoint-sort">Sort</label>
            <select
              id="checkpoint-sort"
              className="select sort-select"
              value={sort}
              onChange={(event) => setSort(event.target.value)}
              aria-label="Sort checkpoints"
            >
              <option value="default">Default order</option>
              <option value="lowest">Lowest completion first</option>
            </select>
          </div>
        </div>

        {grouped.length === 0 ? (
          <EmptyState
            icon={Tag}
            title="No checkpoints yet"
            description={filter === 'all' ? 'Add checkpoints to your event, then progress will appear here.' : 'No checkpoints match this filter.'}
            action={onNavigate ? <Button onClick={() => onNavigate('Participants')}>Go to Participants</Button> : null}
          />
        ) : (
          <div className="day-groups">
            {grouped.map((group) => {
              const isCollapsed = collapsed[group.day];
              return (
                <section className="day-group" key={group.day}>
                  <button
                    type="button"
                    className="day-heading day-heading-sticky"
                    onClick={() => toggleDay(group.day)}
                    aria-expanded={!isCollapsed}
                  >
                    <span className="day-heading-copy">
                      <strong>{group.day ? `Day ${group.day}` : 'Other'}</strong>
                      <small>{group.checkpoints.length} checkpoint{group.checkpoints.length === 1 ? '' : 's'} · {group.completion}% complete</small>
                    </span>
                    <span className="day-heading-summary">{group.completion}%</span>
                    <ChevronDown size={18} className={cx('chevron', isCollapsed && 'is-rotated')} aria-hidden="true" />
                  </button>
                  {!isCollapsed ? (
                    <div className="checkpoint-cards-grid">
                      {group.checkpoints.map((checkpoint) => {
                        const scanned = Number(checkpoint.scanned || 0);
                        const completion = percent(scanned, total);
                        const remaining = Math.max(0, total - scanned);
                        const status = completionStatus(completion);
                        const Icon = TYPE_ICON[checkpoint.type] || Tag;
                        return (
                          <button
                            type="button"
                            className="checkpoint-card"
                            key={checkpoint.id}
                            onClick={() => setSelected(checkpoint)}
                            aria-label={`View ${checkpoint.name} details`}
                          >
                            <span className={cx('checkpoint-type-icon', `type-${checkpoint.type}`)}>
                              <Icon size={18} aria-hidden="true" />
                            </span>
                            <span className="checkpoint-card-main">
                              <span className="checkpoint-card-top">
                                <strong>{String(checkpoint.name).replace(/^Day\s+\d+\s*-\s*/i, '')}</strong>
                                <Badge variant={status.variant} dot>{status.label}</Badge>
                              </span>
                              <span className="checkpoint-card-meta">
                                <span>{TYPE_LABEL[checkpoint.type] || checkpoint.type}</span>
                                {checkpoint.start_time ? <span>{checkpoint.start_time}–{checkpoint.end_time || ''}</span> : null}
                              </span>
                              <span className="checkpoint-progress">
                                <span
                                  className={cx('checkpoint-bar', `checkpoint-bar-${status.tone}`)}
                                  role="progressbar"
                                  aria-valuemin={0}
                                  aria-valuemax={100}
                                  aria-valuenow={completion}
                                  aria-label={`${checkpoint.name} completion`}
                                >
                                  <span className="checkpoint-bar-fill" style={{ width: `${completion}%` }} />
                                </span>
                                <span>{completion}%</span>
                              </span>
                              <span className="checkpoint-card-counts">
                                <span><strong>{scanned.toLocaleString()}</strong> scanned</span>
                                <span>{remaining.toLocaleString()} remaining</span>
                                <span>{scanned.toLocaleString()} / {total.toLocaleString()}</span>
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>
        )}
      </Card>

      <Drawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? String(selected.name).replace(/^Day\s+\d+\s*-\s*/i, '') : 'Checkpoint'}
        subtitle={selected ? `${TYPE_LABEL[selected.type] || selected.type}${selected.day ? ` · Day ${selected.day}` : ''}${selected.start_time ? ` · ${selected.start_time}–${selected.end_time || ''}` : ''}` : ''}
        width="lg"
      >
        {selected ? (
          <CheckpointDetail
            checkpoint={selected}
            total={total}
            onClose={() => setSelected(null)}
            safeName={safeName}
          />
        ) : null}
      </Drawer>
    </>
  );
}

function CheckpointDetail({ checkpoint, total, onClose, safeName }) {
  const scanned = Number(checkpoint.scanned || 0);
  const remaining = Math.max(0, total - scanned);
  const completion = percent(scanned, total);
  const status = completionStatus(completion);
  const Icon = TYPE_ICON[checkpoint.type] || Tag;

  return (
    <>
      <div className="drawer-status-grid">
        <span><small>Status</small><Badge variant={status.variant} dot>{status.label}</Badge></span>
        <span><small>Scanned</small><strong>{scanned.toLocaleString()}</strong></span>
        <span><small>Remaining</small><strong>{remaining.toLocaleString()}</strong></span>
        <span><small>Completion</small><strong>{completion}%</strong></span>
      </div>

      <div className="detail-progress">
        <div className="checkpoint-card-top">
          <span className="checkpoint-type-icon"><Icon size={18} aria-hidden="true" /></span>
          <strong>{checkpoint.name}</strong>
          <Badge variant={status.variant} dot>{status.label}</Badge>
        </div>
        <span
          className={cx('checkpoint-bar', `checkpoint-bar-${status.tone}`)}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={completion}
          aria-label={`${checkpoint.name} completion`}
        >
          <span className="checkpoint-bar-fill" style={{ width: `${completion}%` }} />
        </span>
        <div className="detail-progress-meta">
          <span>{scanned.toLocaleString()} of {total.toLocaleString()}</span>
          <span>{completion}%</span>
        </div>
      </div>

      <p className="muted" style={{ marginTop: 16 }}>
        {total === 0 ? 'No participants are registered for this event yet.' : remaining === 0 ? 'Everyone has completed this checkpoint.' : `${remaining.toLocaleString()} participant${remaining === 1 ? '' : 's'} still need to ${checkpoint.type === 'entry' ? 'check in' : 'complete this step'}.`}
      </p>

      <div className="drawer-actions" style={{ marginTop: 20 }}>
        <Button variant="secondary" onClick={onClose}>Close</Button>
        <Button disabled title="Coming soon">
          View pending participants · Coming soon
        </Button>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        {safeName || 'EventFlow'} · Checkpoint #{checkpoint.id}
      </p>
    </>
  );
}

function DashboardSkeleton() {
  return (
    <>
      <div className="page-header">
        <div className="page-header-copy">
          <Skeleton width="96px" height="12px" />
          <Skeleton width="260px" height="30px" className="skeleton-gap" />
          <Skeleton width="340px" height="14px" className="skeleton-gap" />
        </div>
      </div>
      <div className="kpi-grid dashboard-summary-grid">
        {[0, 1, 2, 3, 4].map((item) => <Skeleton key={item} height="150px" className="skeleton-card" />)}
      </div>
      <Skeleton height="420px" className="skeleton-card" />
    </>
  );
}
