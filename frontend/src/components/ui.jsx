import { cloneElement, isValidElement, useId } from 'react';
import { AlertCircle, Check, Inbox, Loader2, X } from 'lucide-react';
import { cx, initials } from '../utils.js';

export function Spinner({ size = 16, className = '' }) {
  return <Loader2 size={size} className={cx('spinner', className)} aria-hidden="true" />;
}

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  icon: Icon,
  loading = false,
  className = '',
  type = 'button',
  ...props
}) {
  return (
    <button
      type={type}
      className={cx('btn', `btn-${variant}`, `btn-${size}`, className)}
      disabled={loading || props.disabled}
      {...props}
    >
      {loading ? <Spinner size={size === 'sm' ? 14 : 16} /> : Icon ? <Icon size={size === 'sm' ? 15 : 17} aria-hidden="true" /> : null}
      {children ? <span>{children}</span> : null}
    </button>
  );
}

export function IconButton({ label, icon: Icon, variant = 'ghost', size = 'md', className = '', type = 'button', ...props }) {
  return (
    <button
      type={type}
      className={cx('icon-button', `icon-button-${variant}`, `icon-button-${size}`, className)}
      aria-label={label}
      title={label}
      {...props}
    >
      <Icon size={size === 'sm' ? 16 : size === 'lg' ? 22 : 18} aria-hidden="true" />
    </button>
  );
}

export function Card({ children, className = '', as: Tag = 'div', ...props }) {
  return <Tag className={cx('card', className)} {...props}>{children}</Tag>;
}

export function CardHeader({ title, subtitle, icon: Icon, actions, className = '' }) {
  return (
    <div className={cx('card-header', className)}>
      <div className="card-heading">
        {Icon ? <span className="card-heading-icon"><Icon size={18} aria-hidden="true" /></span> : null}
        <div>
          <h2>{title}</h2>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
      </div>
      {actions ? <div className="card-header-actions">{actions}</div> : null}
    </div>
  );
}

export function Badge({ children, variant = 'neutral', dot = false, className = '' }) {
  return (
    <span className={cx('badge', `badge-${variant}`, className)}>
      {dot ? <span className="badge-dot" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

export function Field({ label, hint, error, children, className = '', htmlFor }) {
  const generatedId = useId();
  const childId = (isValidElement(children) && children.props.id) || htmlFor || generatedId;
  let control = children;
  if (isValidElement(children)) {
    control = cloneElement(children, {
      id: childId,
      'aria-invalid': error ? 'true' : undefined,
      'aria-describedby': error ? `${childId}-error` : hint ? `${childId}-hint` : undefined,
    });
  }
  return (
    <div className={cx('field', error && 'field-invalid', className)}>
      {label ? <label className="label" htmlFor={childId}>{label}</label> : null}
      {control}
      {hint && !error ? <p className="field-hint" id={`${childId}-hint`}>{hint}</p> : null}
      {error ? <p className="field-error" id={`${childId}-error`}>{error}</p> : null}
    </div>
  );
}

export function Input({ className = '', invalid = false, ...props }) {
  return <input className={cx('input', invalid && 'input-invalid', className)} {...props} />;
}

export function Select({ className = '', children, ...props }) {
  return <select className={cx('select', className)} {...props}>{children}</select>;
}

export function Textarea({ className = '', ...props }) {
  return <textarea className={cx('textarea', className)} {...props} />;
}

export function Switch({ checked, onChange, label, description, disabled = false, id }) {
  const generatedId = useId();
  const inputId = id || generatedId;
  return (
    <label className={cx('switch-row', disabled && 'is-disabled')} htmlFor={inputId}>
      <span className="switch-copy">
        <span className="switch-label">{label}</span>
        {description ? <span className="switch-description">{description}</span> : null}
      </span>
      <span className={cx('switch', checked && 'is-on')}>
        <input
          id={inputId}
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="switch-thumb" aria-hidden="true">
          <Check size={10} />
        </span>
      </span>
    </label>
  );
}

export function Chip({ active = false, children, className = '', type = 'button', ...props }) {
  return (
    <button type={type} className={cx('chip', active && 'is-active', className)} {...props}>
      {children}
    </button>
  );
}

export function Progress({ value = 0, label, tone = 'brand', className = '', indeterminate = false }) {
  return (
    <div
      className={cx('progress', `progress-${tone}`, indeterminate && 'is-indeterminate', className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(value)}
      aria-label={label}
    >
      <span style={indeterminate ? undefined : { width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function Avatar({ name, size = 'md', className = '' }) {
  return <span className={cx('avatar', `avatar-${size}`, className)} aria-hidden="true">{initials(name)}</span>;
}

export function EmptyState({ icon: Icon = Inbox, title, description, action, className = '' }) {
  return (
    <div className={cx('empty-state', className)}>
      <span className="empty-icon"><Icon size={24} aria-hidden="true" /></span>
      <h3>{title}</h3>
      {description ? <p>{description}</p> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title = 'Something went wrong', message, onRetry, className = '' }) {
  return (
    <div className={cx('error-state', className)} role="alert">
      <span className="error-state-icon"><AlertCircle size={22} aria-hidden="true" /></span>
      <div>
        <h3>{title}</h3>
        {message ? <p>{message}</p> : null}
      </div>
      {onRetry ? <Button variant="secondary" size="sm" onClick={onRetry}>Try again</Button> : null}
    </div>
  );
}

export function Skeleton({ width, height, className = '', circle = false }) {
  return (
    <span
      className={cx('skeleton', circle && 'skeleton-circle', className)}
      style={{ width, height }}
      aria-hidden="true"
    />
  );
}

export function PageHeader({ eyebrow, title, subtitle, actions, icon: Icon }) {
  return (
    <div className="page-header">
      <div className="page-header-copy">
        {eyebrow ? <span className="eyebrow">{eyebrow}</span> : null}
        <h1>{Icon ? <span className="page-title-icon"><Icon size={20} aria-hidden="true" /></span> : null}{title}</h1>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </div>
  );
}

export function StatCard({ label, value, sub, icon: Icon, tone = 'brand', progress, progressLabel, ofTotal, percentage }) {
  return (
    <div className={cx('stat-card', `stat-${tone}`)}>
      <div className="stat-top">
        <span className="stat-icon"><Icon size={19} aria-hidden="true" /></span>
        {sub ? <span className="stat-sub">{sub}</span> : null}
      </div>
      <div className="stat-body">
        <span className="stat-value">{value}</span>
        <span className="stat-label">{label}</span>
        {ofTotal ? <span className="stat-of-total">{ofTotal}</span> : null}
      </div>
      {typeof progress === 'number' ? (
        <div className="stat-progress">
          <Progress value={progress} tone={tone} label={progressLabel || label} />
          <span>{typeof percentage === 'number' ? percentage : progress}%</span>
        </div>
      ) : null}
    </div>
  );
}

export function StatusPill({ children, variant = 'neutral', dot = true, className = '' }) {
  return <Badge variant={variant} dot={dot} className={className}>{children}</Badge>;
}

export function DataList({ columns = [], rows = [], rowKey, onRowClick, emptyState }) {
  return (
    <div className="data-list-wrap">
      <div className="desktop-table">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                {columns.map((column) => <th key={column.key} className={column.align === 'right' ? 'align-right' : column.align === 'center' ? 'align-center' : undefined}>{column.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={rowKey(row)} onClick={onRowClick ? () => onRowClick(row) : undefined} className={onRowClick ? 'clickable-row' : undefined}>
                  {columns.map((column) => (
                    <td key={column.key} className={column.align === 'right' ? 'align-right' : column.align === 'center' ? 'align-center' : undefined}>
                      {typeof column.render === 'function' ? column.render(row) : row[column.key]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="participant-cards">
        {rows.map((row) => (
          <div className="participant-card" key={rowKey(row)} onClick={onRowClick ? () => onRowClick(row) : undefined} role={onRowClick ? 'button' : undefined} tabIndex={onRowClick ? 0 : undefined} onKeyDown={onRowClick ? (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onRowClick(row); } } : undefined}>
            {columns.map((column) => (
              <div key={column.key}>{typeof column.render === 'function' ? column.render(row) : row[column.key]}</div>
            ))}
          </div>
        ))}
      </div>
      {rows.length === 0 ? emptyState : null}
    </div>
  );
}

export function Tabs({ items = [], active, onChange, label = 'Tabs' }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={item.id === active}
          aria-current={item.id === active ? 'page' : undefined}
          className={cx('tab', item.id === active && 'is-active')}
          onClick={() => onChange(item.id)}
        >
          {item.icon ? <item.icon size={18} aria-hidden="true" /> : null}
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}

export function FormField({ label, hint, error, children, className = '', htmlFor }) {
  return <Field label={label} hint={hint} error={error} className={className} htmlFor={htmlFor}>{children}</Field>;
}

export function TableWrap({ children, className = '' }) {
  return <div className={cx('table-wrap', className)}>{children}</div>;
}

export function CloseButton({ onClick, label = 'Close' }) {
  return <IconButton label={label} icon={X} onClick={onClick} />;
}
