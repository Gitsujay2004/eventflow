import { useState } from 'react';
import {
  AlertCircle,
  Eye,
  EyeOff,
  LockKeyhole,
  QrCode,
  ScanLine,
  UserRound,
  UsersRound,
} from 'lucide-react';
import { api } from '../api.js';
import { Button, Field, IconButton, Input } from './ui.jsx';

const FEATURES = [
  { icon: QrCode, title: 'One QR per participant', text: 'Every pass works across entry, meals, certificates and kits.' },
  { icon: ScanLine, title: 'Fast volunteer scanning', text: 'Mobile camera flow with duplicate and time-window checks.' },
  { icon: UsersRound, title: 'Built for live events', text: 'Track thousands of scans, volunteers and checkpoints in real time.' },
];

export function Login({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await api('/auth/login', {
        method: 'POST',
        body: { username: username.trim(), password },
      });
      if (data.error) {
        setError(data.error);
        return;
      }
      onLogin(data);
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-layout">
      <section className="login-card" aria-label="EventFlow sign in">
        <div className="login-brand">
          <span className="brand-mark brand-mark-lg"><QrCode size={24} aria-hidden="true" /></span>
          <span className="login-wordmark">EventFlow</span>
          <p className="login-tagline">QR entry, food, certificates and kits — in one calm workspace.</p>
        </div>

        <div className="login-panel">
          <form className="login-form" onSubmit={submit} autoComplete="off">
            <div className="login-heading">
              <span className="eyebrow">Welcome back</span>
              <h2>Sign in to EventFlow</h2>
              <p>Click Sign in to continue, or enter volunteer credentials.</p>
            </div>

            {error ? (
              <div className="login-error" role="alert">
                <AlertCircle size={17} aria-hidden="true" />
                <span>{error}</span>
              </div>
            ) : null}

            <Field label="Username">
              <div className="input-icon">
                <UserRound size={17} aria-hidden="true" />
                <Input
                  name="ef_username"
                  autoComplete="off"
                  readOnly={!unlocked}
                  onFocus={() => setUnlocked(true)}
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Leave empty or enter username"
                />
              </div>
            </Field>

            <Field label="Password">
              <div className="input-icon input-icon-action">
                <LockKeyhole size={17} aria-hidden="true" />
                <Input
                  name="ef_password"
                  type={unlocked ? (showPassword ? 'text' : 'password') : 'text'}
                  autoComplete="new-password"
                  readOnly={!unlocked}
                  onFocus={() => setUnlocked(true)}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Leave empty or enter password"
                />
                <IconButton
                  label={showPassword ? 'Hide password' : 'Show password'}
                  icon={showPassword ? EyeOff : Eye}
                  size="sm"
                  onClick={() => setShowPassword((current) => !current)}
                  className="input-action"
                />
              </div>
            </Field>

            <Button type="submit" size="lg" loading={busy} className="login-submit">
              {busy ? 'Signing in…' : 'Sign in'}
            </Button>

            <p className="login-help">Leave fields empty to open admin workspace, or sign in as a volunteer.</p>
          </form>

          <p className="login-foot">Secure access · Role-based workspaces</p>
        </div>

        <div className="login-feature-list" aria-label="EventFlow highlights" style={{ display: 'none' }}>
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div className="login-feature" key={title}>
              <span><Icon size={18} aria-hidden="true" /></span>
              <div>
                <strong>{title}</strong>
                <p>{text}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
