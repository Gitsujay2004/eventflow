import { useEffect, useMemo, useState } from 'react';
import { Info, Printer, QrCode, Search } from 'lucide-react';
import { api } from '../api.js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Skeleton,
} from './ui.jsx';

export default function QrCards({ eventId, eventName, events = [], onSelectEvent }) {
  const [cards, setCards] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');

  const currentEvent = events?.find((e) => String(e.id) === String(eventId));
  const activeEventName = currentEvent?.name || eventName || 'EventFlow';

  useEffect(() => {
    if (!eventId) return;
    let cancelled = false;
    setCards(null);
    setError('');

    api(`/events/${eventId}/qr-cards`)
      .then((data) => {
        if (cancelled) return;
        if (data.error) setError(data.error);
        else setCards(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!cancelled) {
          // Fallback to legacy endpoint if needed
          api(`/participants/qr-cards?eventId=${eventId}`)
            .then((data) => {
              if (cancelled) return;
              if (data.error) setError(data.error);
              else setCards(Array.isArray(data) ? data : []);
            })
            .catch(() => {
              if (!cancelled) setError('Could not generate QR cards.');
            });
        }
      });

    return () => { cancelled = true; };
  }, [eventId]);

  const filteredCards = useMemo(() => {
    if (!cards) return [];
    const query = filter.trim().toLowerCase();
    if (!query) return cards;
    return cards.filter((c) =>
      String(c.name || '').toLowerCase().includes(query) ||
      String(c.id).includes(query) ||
      String(c.email || '').toLowerCase().includes(query) ||
      String(c.phone || '').includes(query)
    );
  }, [cards, filter]);

  const printDisabled = !cards || filteredCards.length === 0;

  return (
    <div className="qr-cards-page">
      <div className="no-print">
        <PageHeader
          eyebrow="Printable passes"
          title="QR Cards"
          subtitle="Signed event badges with HMAC verification. Print A4 sheets with eight cards per page."
          actions={(
            <Button
              className="qr-print-button qr-print-desktop"
              icon={Printer}
              onClick={() => window.print()}
              disabled={printDisabled}
              aria-label="Print QR cards"
            >
              Print cards
            </Button>
          )}
        />

        {/* Toolbar: Event Selector, Search Filter, and Counts */}
        <div className="qr-toolbar">
          <div className="qr-toolbar-left">
            {events?.length > 1 ? (
              <div style={{ minWidth: 200 }}>
                <Select
                  value={eventId || ''}
                  onChange={(e) => onSelectEvent?.(Number(e.target.value))}
                  aria-label="Select event for QR cards"
                >
                  {events.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.name}
                    </option>
                  ))}
                </Select>
              </div>
            ) : null}

            <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
              <Input
                placeholder="Filter by name, ID, or phone…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                aria-label="Filter QR passes"
                style={{ paddingLeft: 34 }}
              />
              <Search
                size={16}
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--color-text-subtle)',
                  pointerEvents: 'none',
                }}
              />
            </div>
          </div>

          <div className="qr-toolbar-right">
            {cards ? (
              <Badge variant="brand">
                {filter.trim()
                  ? `${filteredCards.length} of ${cards.length} passes`
                  : `${cards.length} pass${cards.length === 1 ? '' : 'es'}`}
              </Badge>
            ) : null}
          </div>
        </div>

        <div className="print-hint">
          <Info size={16} aria-hidden="true" />
          <span>
            Printable A4 sheets hold 8 badges per page. For best results, enable &quot;Background graphics&quot; and set margins to &quot;None&quot; or &quot;Default&quot;.
          </span>
        </div>
      </div>

      <div className="qr-print-bar no-print">
        <Button
          className="qr-print-button"
          icon={Printer}
          onClick={() => window.print()}
          disabled={printDisabled}
          aria-label="Print QR cards"
        >
          Print cards
        </Button>
      </div>

      {error ? <ErrorState title="QR cards unavailable" message={error} className="no-print" /> : null}

      {!cards && !error ? (
        <div className="qr-grid">
          {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((item) => (
            <Skeleton key={item} height="240px" className="skeleton-card no-print" />
          ))}
        </div>
      ) : filteredCards.length ? (
        <div className="qr-grid">
          {filteredCards.map((card) => (
            <article className="qr-card" key={card.id}>
              <div className="qr-card-brand">
                <span className="qr-card-mark"><QrCode size={14} aria-hidden="true" /></span>
                <span>{card.eventName || activeEventName}</span>
              </div>
              <img src={card.qr} alt={`QR pass for ${card.name}`} />
              <strong>{card.name}</strong>
              <small>Pass #{card.id}</small>
              {(card.email || card.phone) ? (
                <div className="qr-card-meta">
                  {card.email ? <span>{card.email}</span> : null}
                  {card.phone ? <span>{card.phone}</span> : null}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      ) : cards?.length ? (
        <Card className="no-print">
          <EmptyState
            icon={Search}
            title="No matching passes"
            description={`No participant matched "${filter}". Try adjusting your search query.`}
            action={<Button variant="secondary" onClick={() => setFilter('')}>Clear filter</Button>}
          />
        </Card>
      ) : (
        <Card className="no-print">
          <EmptyState
            icon={QrCode}
            title="No QR cards yet"
            description="Import participants into this event to generate printable and verifiable QR passes."
          />
        </Card>
      )}
    </div>
  );
}
