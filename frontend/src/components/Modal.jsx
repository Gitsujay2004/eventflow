import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, X } from 'lucide-react';
import { Button, IconButton } from './ui.jsx';

function useDialog(open, onClose) {
  useEffect(() => {
    if (!open) return undefined;
    const handleKey = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKey);
    };
  }, [open, onClose]);
}

export function Modal({ open, onClose, title, description, children, footer, size = 'md' }) {
  useDialog(open, onClose);
  if (!open) return null;

  return createPortal(
    <div className="modal-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
      <div className={`modal modal-${size}`} role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="modal-header">
          <div>
            <h2 id="modal-title">{title}</h2>
            {description ? <p>{description}</p> : null}
          </div>
          <IconButton label="Close dialog" icon={X} onClick={onClose} />
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-footer">{footer}</div> : null}
      </div>
    </div>,
    document.body
  );
}

export function BottomSheet({ open, onClose, title, subtitle, children, width = 'md' }) {
  return (
    <Drawer open={open} onClose={onClose} title={title} subtitle={subtitle} width={width}>
      {children}
    </Drawer>
  );
}

export function ConfirmDialog({
  open,
  title = 'Are you sure?',
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      footer={(
        <>
          <Button variant="secondary" onClick={onCancel} disabled={loading}>{cancelLabel}</Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>{confirmLabel}</Button>
        </>
      )}
    >
      <div className="confirm-body">
        <span className={danger ? 'confirm-icon is-danger' : 'confirm-icon'}>
          <AlertTriangle size={22} aria-hidden="true" />
        </span>
        <p>{message}</p>
      </div>
    </Modal>
  );
}

export function Drawer({ open, onClose, title, subtitle, children, width = 'md' }) {
  useDialog(open, onClose);
  if (!open) return null;

  return createPortal(
    <div className="drawer-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
      <aside className={`drawer drawer-${width}`} role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <div className="drawer-handle" aria-hidden="true" />
        <div className="drawer-header">
          <div>
            <h2 id="drawer-title">{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <IconButton label="Close drawer" icon={X} onClick={onClose} />
        </div>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>,
    document.body
  );
}
