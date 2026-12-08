import { useEffect, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import { api } from './api.js';
import Events from './Events.jsx';
import Dashboard from './components/Dashboard.jsx';
import Participants from './components/Participants.jsx';
import Staff from './components/Staff.jsx';
import QrCards from './components/QrCards.jsx';
import { AdminLayout } from './components/Sidebar.jsx';
import { Button, Card, EmptyState, ErrorState, Skeleton } from './components/ui.jsx';
import { useToast } from './components/Toast.jsx';

const SELECTED_EVENT = 'ef_event_id';

export default function Admin({ user, onLogout }) {
  const [tab, setTab] = useState('Events');
  const [events, setEvents] = useState(null);
  const [eventId, setEventId] = useState(() => Number(localStorage.getItem(SELECTED_EVENT)) || null);
  const [error, setError] = useState('');
  const toast = useToast();

  async function refresh() {
    try {
      const list = await api('/events');
      if (!Array.isArray(list)) {
        const message = list.error || 'Could not load events.';
        setEvents((current) => current || []);
        setError(message);
        toast.error(message);
        return;
      }
      setError('');
      setEvents(list);
      setEventId((previous) => {
        if (previous && list.some((event) => event.id === previous)) return previous;
        const next = list.find((event) => event.status === 'active')?.id ?? list[0]?.id ?? null;
        if (next) localStorage.setItem(SELECTED_EVENT, String(next));
        else localStorage.removeItem(SELECTED_EVENT);
        return next;
      });
    } catch {
      const message = 'Could not reach the server. Check your connection and try again.';
      setEvents((current) => current || []);
      setError(message);
      toast.error(message);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  useEffect(() => {
    if (eventId) localStorage.setItem(SELECTED_EVENT, String(eventId));
  }, [eventId]);

  const selected = events?.find((event) => event.id === eventId) || null;
  const chooseEvent = (id) => setEventId(Number(id) || null);

  let content = null;

  if (events === null) {
    content = (
      <div className="admin-loading">
        <Skeleton width="230px" height="28px" />
        <Skeleton width="420px" height="14px" className="skeleton-gap" />
        <div className="kpi-grid skeleton-kpis">
          {[0, 1, 2, 3].map((item) => <Skeleton key={item} height="138px" className="skeleton-card" />)}
        </div>
        <Skeleton height="300px" className="skeleton-card" />
      </div>
    );
  } else if (error && !events.length) {
    content = <ErrorState title="Events unavailable" message={error} onRetry={refresh} />;
  } else if (tab === 'Events') {
    content = (
      <Events
        events={events}
        eventId={eventId}
        onSelect={(id) => { chooseEvent(id); setTab('Dashboard'); }}
        onRefresh={refresh}
      />
    );
  } else if (!events.length) {
    content = (
      <Card>
        <EmptyState
          icon={CalendarPlus}
          title="No events yet"
          description="Create your first event to start importing participants and assigning staff."
          action={<Button icon={CalendarPlus} onClick={() => setTab('Events')}>Create your first event</Button>}
        />
      </Card>
    );
  } else if (!eventId) {
    content = (
      <Card>
        <EmptyState
          icon={CalendarPlus}
          title="Select an event"
          description="Choose an event from the sidebar to continue."
          action={<Button onClick={() => setTab('Events')}>Open events</Button>}
        />
      </Card>
    );
  } else if (tab === 'Dashboard') {
    content = <Dashboard eventId={eventId} onNavigate={setTab} />;
  } else if (tab === 'Participants') {
    content = <Participants eventId={eventId} />;
  } else if (tab === 'Staff') {
    content = <Staff eventId={eventId} />;
  } else if (tab === 'QR Cards') {
    content = <QrCards eventId={eventId} eventName={selected?.name} events={events} onSelectEvent={chooseEvent} />;
  }

  return (
    <AdminLayout
      user={user}
      onLogout={onLogout}
      events={events}
      eventId={eventId}
      activeTab={tab}
      onTabChange={setTab}
    >
      {content}
    </AdminLayout>
  );
}
