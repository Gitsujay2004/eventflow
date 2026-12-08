import { Suspense, lazy, useEffect, useState } from 'react';
import { LogOut, QrCode, RefreshCw } from 'lucide-react';
import { api } from './api.js';
import { Login } from './components/Login.jsx';
import { ErrorBoundary } from './components/ErrorBoundary.jsx';
import { ToastProvider } from './components/Toast.jsx';
import { Avatar, Button, Card, EmptyState, IconButton, Skeleton } from './components/ui.jsx';

const Admin = lazy(() => import('./Admin.jsx'));
const Scanner = lazy(() => import('./Scanner.jsx'));

function WorkspaceFallback() {
  return (
    <div className="volunteer-state-main" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
      <Card className="volunteer-state-card">
        <div className="volunteer-state-loading">
          <Skeleton width="180px" height="22px" />
          <Skeleton width="260px" height="14px" />
          <Skeleton width="220px" height="14px" />
        </div>
      </Card>
    </div>
  );
}

function readStoredUser() {
  try {
    return JSON.parse(localStorage.getItem('ef_user') || 'null');
  } catch {
    localStorage.removeItem('ef_user');
    return null;
  }
}

export default function App() {
  const [user, setUser] = useState(readStoredUser);

  function handleLogin(data) {
    localStorage.setItem('ef_token', data.token);
    localStorage.setItem('ef_user', JSON.stringify(data.user));
    setUser(data.user);
  }

  function logout() {
    localStorage.removeItem('ef_token');
    localStorage.removeItem('ef_user');
    setUser(null);
  }

  return (
    <ErrorBoundary>
      <ToastProvider>
        <Suspense fallback={<WorkspaceFallback />}>
          {!user ? (
            <Login onLogin={handleLogin} />
          ) : user.role === 'admin' ? (
            <Admin user={user} onLogout={logout} />
          ) : (
            <StaffHome user={user} onLogout={logout} />
          )}
        </Suspense>
      </ToastProvider>
    </ErrorBoundary>
  );
}

function StaffHome({ user, onLogout }) {
  const [checkpoints, setCheckpoints] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError('');
    setCheckpoints(null);
    api('/checkpoints')
      .then((data) => {
        if (cancelled) return;
        if (Array.isArray(data)) setCheckpoints(data);
        else {
          setCheckpoints([]);
          setError(data.error || 'Could not load your checkpoints.');
        }
      })
      .catch(() => {
        if (cancelled) return;
        setCheckpoints([]);
        setError('Could not reach the server. Check your connection and try again.');
      });
    return () => { cancelled = true; };
  }, [attempt]);

  if (checkpoints?.length) {
    return (
      <Scanner
        checkpoints={checkpoints}
        user={user}
        onLogout={onLogout}
      />
    );
  }

  return (
    <div className="scanner-shell">
      <header className="scanner-topbar">
        <div className="scanner-brand">
          <span className="brand-mark"><QrCode size={18} aria-hidden="true" /></span>
          <div>
            <strong>EventFlow</strong>
            <small>{user.name} · Staff</small>
          </div>
        </div>
        <div className="scanner-topbar-actions">
          <IconButton label="Log out" icon={LogOut} onClick={onLogout} />
        </div>
      </header>

      <main className="volunteer-state-main">
        <Card className="volunteer-state-card">
          {checkpoints === null ? (
            <div className="volunteer-state-loading">
              <Avatar name={user.name} />
              <Skeleton width="180px" height="20px" />
              <Skeleton width="260px" height="13px" />
              <Skeleton width="220px" height="13px" />
            </div>
          ) : error ? (
            <EmptyState
              icon={RefreshCw}
              title="Checkpoints unavailable"
              description={error}
              action={<Button icon={RefreshCw} onClick={() => setAttempt((current) => current + 1)}>Try again</Button>}
            />
          ) : (
            <EmptyState
              icon={QrCode}
              title="No checkpoints assigned"
              description="Ask your event administrator to assign checkpoints to your account before scanning."
            />
          )}
        </Card>
      </main>
    </div>
  );
}
