import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { api } from '../api.js';
import { Modal } from './Modal.jsx';
import { Button, Field, Input } from './ui.jsx';
import { useToast } from './Toast.jsx';

export function ChangePasswordModal({ open, onClose }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  function resetAndClose() {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setError('');
    onClose?.();
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy) return;
    setError('');

    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    setBusy(true);
    try {
      const data = await api('/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      if (data.error) {
        setError(data.error);
        return;
      }
      toast.success('Password updated successfully.');
      resetAndClose();
    } catch {
      setError('Could not update password. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={resetAndClose}
      title="Change password"
      description="Use a strong password with at least 8 characters."
      size="sm"
    >
      <form id="change-password-form" onSubmit={handleSubmit} style={{ display: 'grid', gap: 14 }}>
        {error ? (
          <div className="login-error" role="alert">
            <span>{error}</span>
          </div>
        ) : null}

        <Field label="Current password">
          <Input
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Enter current password"
          />
        </Field>

        <Field label="New password">
          <Input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Minimum 8 characters"
          />
        </Field>

        <Field label="Confirm new password">
          <Input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter new password"
          />
        </Field>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
          <Button type="button" variant="secondary" onClick={resetAndClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" icon={KeyRound} loading={busy}>
            Update password
          </Button>
        </div>
      </form>
    </Modal>
  );
}
