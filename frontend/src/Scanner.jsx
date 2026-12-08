import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  AlertTriangle,
  Ban,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock3,
  Flashlight,
  FlashlightOff,
  History,
  Keyboard,
  LogOut,
  QrCode,
  ScanLine,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { api } from './api.js';
import { Avatar, Badge, Button, Input, Select, Spinner } from './components/ui.jsx';
import { formatDateTime, formatRelative } from './utils.js';
import { useToast } from './components/Toast.jsx';

const STATUS_LABEL = {
  ok: 'Success',
  duplicate: 'Duplicate',
  not_eligible: 'Not eligible',
  outside_time: 'Outside time',
  wrong_event: 'Wrong event',
  invalid_qr: 'Invalid QR code',
  invalid: 'Invalid QR code',
  not_found: 'Participant not found',
  error: 'Scan error',
};

const STATUS_VARIANT = {
  ok: 'success',
  duplicate: 'warning',
  not_eligible: 'warning',
  outside_time: 'warning',
  wrong_event: 'danger',
  invalid_qr: 'danger',
  invalid: 'danger',
  not_found: 'danger',
  error: 'danger',
};

const RESULT_META = {
  ok: { icon: CheckCircle2, title: 'Check-in successful', tone: 'success' },
  duplicate: { icon: AlertTriangle, title: 'Already scanned', tone: 'warning' },
  not_eligible: { icon: Ban, title: 'Not eligible', tone: 'warning' },
  outside_time: { icon: Clock3, title: 'Outside allowed time', tone: 'warning' },
  wrong_event: { icon: AlertTriangle, title: 'Wrong Event Detected', tone: 'danger' },
  invalid_qr: { icon: XCircle, title: 'Invalid QR Code', tone: 'danger' },
  invalid: { icon: XCircle, title: 'Invalid QR Code', tone: 'danger' },
  not_found: { icon: XCircle, title: 'Participant Not Found', tone: 'danger' },
  error: { icon: AlertTriangle, title: 'Scan Failed', tone: 'danger' },
};

function checkpointLabel(checkpoint) {
  const baseName = String(checkpoint.name || '').replace(/^Day\s+\d+\s*-\s*/i, '');
  return [
    checkpoint.event_name,
    checkpoint.day ? `Day ${checkpoint.day}` : null,
    baseName,
  ].filter(Boolean).join(' · ');
}

function beep(freq, durationMs = 90, volume = 0.24) {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    if (!beep.ctx) beep.ctx = new AudioContext();
    const ctx = beep.ctx;
    if (ctx.state === 'suspended') ctx.resume();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = freq;
    gain.gain.value = volume;
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start();
    oscillator.stop(ctx.currentTime + durationMs / 1000);
  } catch {
    // Audio feedback is optional and must never break scanning.
  }
}

export default function Scanner({ checkpoints, user, onLogout }) {
  const [cp, setCp] = useState(checkpoints[0]?.id ?? '');
  const [res, setRes] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [scans, setScans] = useState([]);
  const [loadingScans, setLoadingScans] = useState(false);
  const [autoDismiss, setAutoDismiss] = useState(true);
  const [soundOn, setSoundOn] = useState(true);
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [sessionScans, setSessionScans] = useState(0);
  const cpRef = useRef(cp);
  cpRef.current = cp;
  const busy = useRef(false);
  const handled = useRef(false);
  const starting = useRef(false);
  const scannerRef = useRef(null);
  const mounted = useRef(true);
  const toast = useToast();

  async function release(s) {
    if (!s) return;
    try { await s.stop(); } catch { /* scanner was not running */ }
    try { s.clear(); } catch { /* reader already cleared */ }
  }

  async function stopCamera(update = true) {
    const s = scannerRef.current;
    scannerRef.current = null;
    await release(s);
    if (update && mounted.current) setScanning(false);
  }

  async function setTorch(on) {
    const s = scannerRef.current;
    if (!s) return;
    try {
      await s.applyVideoConstraints({ advanced: [{ torch: Boolean(on) }] });
      setTorchOn(Boolean(on));
    } catch {
      setTorchSupported(false);
      toast.info('Flashlight is not available on this device.');
    }
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopCamera(false);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setScans([]);
    setLoadingScans(true);
    api('/scans/mine?checkpointId=' + encodeURIComponent(cp))
      .then((data) => { if (!cancelled) setScans(Array.isArray(data) ? data : []); })
      .catch(() => { if (!cancelled) setScans([]); })
      .finally(() => { if (!cancelled) setLoadingScans(false); });
    return () => { cancelled = true; };
  }, [cp]);

  useEffect(() => {
    if (!res || !autoDismiss) return undefined;
    const timer = setTimeout(() => setRes(null), 2000);
    return () => clearTimeout(timer);
  }, [res, autoDismiss]);

  function addScan(data) {
    const cpName = data.checkpoint || checkpoints.find((checkpoint) => String(checkpoint.id) === String(cpRef.current))?.name || '';
    const entry = {
      id: 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2),
      participant: data.name || 'Unknown',
      checkpoint: cpName,
      status: data.status,
      scanned_at: data.status === 'ok' && data.at ? data.at : new Date().toISOString(),
    };
    setScans((prev) => [entry, ...prev].slice(0, 50));
    setSessionScans((count) => count + 1);
  }

  async function submit(token) {
    const clean = String(token || '').trim();
    if (!clean || busy.current) return;
    if (!cpRef.current) {
      setRes({ status: 'error', message: 'Select a checkpoint before scanning.' });
      return;
    }
    busy.current = true;
    setSubmitting(true);
    try {
      const data = await api('/scan', { method: 'POST', body: { token: clean, checkpointId: +cpRef.current } });
      if (!mounted.current) return;
      setRes(data);
      navigator.vibrate?.(data.status === 'ok' ? 80 : [200, 100, 200]);
      if (soundOn) {
        if (data.status === 'ok') beep(880, 110, 0.22);
        else if (data.status === 'duplicate' || data.status === 'not_eligible' || data.status === 'outside_time') beep(520, 140, 0.2);
        else beep(240, 200, 0.22);
      }
      if (data.status === 'ok' || data.status === 'duplicate' || data.status === 'not_eligible') addScan(data);
    } catch {
      if (mounted.current) setRes({ status: 'error', message: 'Network error. Check your connection and try again.' });
    } finally {
      busy.current = false;
      if (mounted.current) setSubmitting(false);
    }
  }

  async function onDecoded(text) {
    if (handled.current) return;
    handled.current = true;
    await stopCamera();
    await submit(text);
  }

  async function startScan() {
    if (starting.current || scanning || busy.current || !cpRef.current) return;
    starting.current = true;
    handled.current = false;
    setRes(null);
    if (scannerRef.current) await stopCamera();
    setScanning(true);
    const s = new Html5Qrcode('reader');
    scannerRef.current = s;
    try {
      await s.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: 240 },
        onDecoded,
        () => {}
      );
      if (!mounted.current || scannerRef.current !== s) await release(s);

      try {
        const track = s.getRunningTrackSettings?.();
        setTorchSupported(Boolean(track && (track.torch !== undefined || track.advancedTorch !== undefined)));
      } catch {
        setTorchSupported(false);
      }
    } catch {
      if (scannerRef.current === s) await stopCamera();
      else await release(s);
      if (mounted.current) setRes({ status: 'error', message: 'Allow camera access to scan. Camera requires a secure HTTPS connection.' });
    } finally {
      starting.current = false;
    }
  }

  async function cancelScan() {
    handled.current = true;
    await stopCamera();
  }

  async function scanNext() {
    setRes(null);
    await startScan();
  }

  const selected = checkpoints.find((checkpoint) => String(checkpoint.id) === String(cp));
  const eventName = selected?.event_name || checkpoints[0]?.event_name || 'EventFlow';
  const active = scanning || submitting;
  const ResultIcon = res ? (RESULT_META[res.status]?.icon || AlertTriangle) : null;
  const resultMeta = res ? (RESULT_META[res.status] || RESULT_META.error) : null;

  return (
    <div className="scanner-shell">
      <header className="scanner-topbar">
        <div className="scanner-brand">
          <span className="brand-mark"><QrCode size={18} aria-hidden="true" /></span>
          <div>
            <strong>{eventName}</strong>
            <small>{user.name} · {selected?.day ? `Day ${selected.day}` : 'Volunteer scanner'}</small>
          </div>
        </div>
        <div className="scanner-topbar-actions">
          <button
            type="button"
            className={`flashlight-toggle${soundOn ? ' is-on' : ''}`}
            aria-pressed={soundOn}
            aria-label={soundOn ? 'Turn scan sound off' : 'Turn scan sound on'}
            onClick={() => setSoundOn((on) => !on)}
          >
            {soundOn ? <Volume2 size={20} aria-hidden="true" /> : <VolumeX size={20} aria-hidden="true" />}
          </button>
          <Button variant="ghost" size="sm" icon={LogOut} onClick={onLogout} aria-label="Log out">Logout</Button>
        </div>
      </header>

      <main className="scanner-main">
        <div className="scanner-event-banner">
          <div style={{ gridColumn: '1 / -1' }}>
            <span>Event · Checkpoint</span>
            <strong>{selected ? String(selected.name).replace(/^Day\s+\d+\s*-\s*/i, '') : 'Select a checkpoint'}</strong>
            <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: 14 }}>{eventName} · Session scans: {sessionScans}</p>
          </div>
        </div>
        <section className="scanner-card">
          <div className="scanner-card-head">
            <div className="scanner-selector">
              <label className="label" htmlFor="scanner-checkpoint">Checkpoint</label>
              <Select
                id="scanner-checkpoint"
                value={cp}
                onChange={(event) => { setCp(event.target.value); setRes(null); }}
                disabled={scanning}
              >
                {checkpoints.map((checkpoint) => (
                  <option key={checkpoint.id} value={checkpoint.id}>{checkpointLabel(checkpoint)}</option>
                ))}
              </Select>
            </div>
            <Badge variant={scanning ? 'success' : 'neutral'} dot>
              {scanning ? 'Camera live' : submitting ? 'Checking' : 'Ready'}
            </Badge>
          </div>

          <div className="scanner-frame">
            <div id="reader" />
            <div className="scanner-overlay">
              <div className="scanner-corners" aria-hidden="true">
                <span className="top-left" />
                <span className="top-right" />
                <span className="bottom-left" />
                <span className="bottom-right" />
              </div>
              {scanning ? <div className="scan-line" aria-hidden="true" /> : null}
            </div>
            {!scanning && !submitting ? (
              <div className="scanner-placeholder">
                <span className="scanner-placeholder-icon"><ScanLine size={34} aria-hidden="true" /></span>
                <strong>Point your camera at a pass</strong>
                <p>Start scanning, then hold the participant QR code inside the frame.</p>
              </div>
            ) : null}
            {submitting ? (
              <div className="scan-processing" role="status">
                <Spinner size={26} />
                <span>Checking pass…</span>
              </div>
            ) : null}
          </div>

          <div className="scanner-hint">
            <QrCode size={16} aria-hidden="true" />
            <span>Works best in good lighting. Keep the full QR code visible.</span>
            {scanning && torchSupported ? (
              <button
                type="button"
                className={`flashlight-toggle${torchOn ? ' is-on' : ''}`}
                aria-pressed={torchOn}
                aria-label={torchOn ? 'Turn flashlight off' : 'Turn flashlight on'}
                onClick={() => setTorch(!torchOn)}
                style={{ marginLeft: 'auto' }}
              >
                {torchOn ? <FlashlightOff size={18} aria-hidden="true" /> : <Flashlight size={18} aria-hidden="true" />}
              </button>
            ) : null}
          </div>
        </section>

        <details className="manual-entry">
          <summary><Keyboard size={17} aria-hidden="true" />Camera unavailable? Enter a token manually</summary>
          <form
            className="manual-entry-form"
            onSubmit={(event) => {
              event.preventDefault();
              const value = event.currentTarget.elements.t.value;
              if (!value.trim()) return;
              submit(value);
              event.currentTarget.reset();
            }}
          >
            <Input
              name="t"
              autoComplete="off"
              placeholder="Paste or type the participant token"
              disabled={active}
              aria-label="Participant token"
            />
            <Button type="submit" variant="secondary" disabled={active || !cp}>
              Submit token
            </Button>
          </form>
        </details>
      </main>

      <div className={`scanner-bottom${res ? ' has-result' : ''}`}>
        {res ? (
          <div className="scanner-result-overlay" style={{ position: 'static', padding: 0, background: 'none' }}>
            <div className={`result-sheet result-${resultMeta.tone}`} role="status" aria-live="polite">
              {res.status === 'wrong_event' && (
                <div className="scanner-warning-banner" role="alert">
                  <AlertTriangle size={20} className="scanner-warning-icon" aria-hidden="true" />
                  <div>
                    <strong>Warning: Different Event Pass!</strong>
                    <p>
                      {res.message || `This participant is registered for "${res.participantEvent || 'another event'}" and cannot be scanned for "${res.eventName || res.event || eventName}".`}
                    </p>
                  </div>
                </div>
              )}
              <div className="result-main">
                <span className="result-icon"><ResultIcon size={28} aria-hidden="true" /></span>
                <div className="result-copy">
                  <span className="result-eyebrow">{resultMeta.title}</span>
                  <strong>
                    {res.name ? `${res.name} (ID: #${res.participantId || res.id})` : (res.message || res.error || STATUS_LABEL[res.status] || 'Scan result')}
                  </strong>
                  {res.name && (res.message || res.error) ? (
                    <p>
                      {res.message || res.error}
                    </p>
                  ) : null}

                  <div className="result-detail-list">
                    <div className="result-detail-row">
                      <span className="result-detail-label">Event:</span>
                      <span className="result-detail-val">{res.eventName || res.event || eventName}</span>
                    </div>
                    <div className="result-detail-row">
                      <span className="result-detail-label">Checkpoint:</span>
                      <span className="result-detail-val">{res.checkpointName || res.checkpoint || selected?.name || '—'}</span>
                    </div>
                    {res.phone ? (
                      <div className="result-detail-row">
                        <span className="result-detail-label">Phone:</span>
                        <span className="result-detail-val">{res.phone}</span>
                      </div>
                    ) : null}
                    {res.participantEvent && res.status === 'wrong_event' ? (
                      <div className="result-detail-row" style={{ color: 'var(--danger)' }}>
                        <span className="result-detail-label">Pass Event:</span>
                        <span className="result-detail-val">{res.participantEvent}</span>
                      </div>
                    ) : null}
                  </div>

                  {res.at ? <small>{formatDateTime(res.at)}</small> : null}
                </div>
              </div>
              <div className="result-actions">
                <label className="auto-dismiss">
                  <input
                    type="checkbox"
                    checked={autoDismiss}
                    onChange={(event) => setAutoDismiss(event.target.checked)}
                  />
                  <span>Auto-dismiss</span>
                </label>
                <Button onClick={scanNext} icon={ScanLine}>Scan next</Button>
              </div>
            </div>
          </div>
        ) : scanning ? (
          <Button
            variant="secondary"
            size="lg"
            icon={CameraOff}
            onClick={cancelScan}
            className="scanner-main-button"
          >
            Cancel scan
          </Button>
        ) : (
          <Button
            size="lg"
            icon={Camera}
            onClick={startScan}
            disabled={!cp || submitting}
            className="scanner-main-button"
          >
            {submitting ? 'Checking pass…' : 'Start scan'}
          </Button>
        )}
      </div>

      <section className="scans-card">
        <div className="scans-card-head">
          <div>
            <h2><History size={17} aria-hidden="true" />Scanned details</h2>
            <p>Recent scans for this checkpoint</p>
          </div>
          <Badge variant="brand">Scanned: {scans.length}</Badge>
        </div>

        {loadingScans ? (
          <div className="scanner-list">
            {[0, 1, 2].map((item) => <div className="scan-item skeleton-item" key={item} />)}
          </div>
        ) : scans.length === 0 ? (
          <div className="scanner-empty">
            <ScanLine size={24} aria-hidden="true" />
            <strong>No scans yet</strong>
            <p>Your scanned participants will appear here.</p>
          </div>
        ) : (
          <div className="scanner-list">
            {scans.map((scan) => {
              const status = scan.status;
              return (
                <div className="scan-item" key={scan.id}>
                  <Avatar name={scan.participant || scan.name || scan.participant_name || '?'} size="sm" />
                  <div className="scan-copy">
                    <strong>{scan.participant || scan.name || scan.participant_name || '—'}</strong>
                    <small>{scan.checkpoint || scan.checkpoint_name || '—'}</small>
                  </div>
                  <div className="scan-meta">
                    <Badge variant={STATUS_VARIANT[status] || 'neutral'}>{STATUS_LABEL[status] || status}</Badge>
                    <time dateTime={scan.scanned_at || scan.at || scan.time}>
                      {formatRelative(scan.scanned_at || scan.at || scan.time)}
                    </time>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
