import { useEffect, useRef } from 'react'
import { Icon } from './Icon.jsx'
import { PRIORITIES, formatTimeLabel, taskDeadlineLabel } from '../lib/format.js'

export function BrandMark({ compact = false }) {
  return (
    <span className={`brand-lockup ${compact ? 'brand-compact' : ''}`}>
      <span className="brand-symbol" aria-hidden="true">
        <span className="brand-symbol-dot" />
        <span className="brand-symbol-line" />
        <span className="brand-symbol-line short" />
      </span>
      <span className="brand-word">studyflow<span className="brand-period">.</span></span>
    </span>
  )
}

export function ScreenTopBar({ onBack, backLabel = 'Back', onClose, closeLabel = 'Close', right }) {
  return (
    <header className="flow-topbar">
      <div className="flow-topbar-side">
        {onBack ? (
          <button type="button" className="topbar-back" onClick={onBack} aria-label={backLabel}>
            <Icon name="arrowLeft" size={18} />
            <span>{backLabel}</span>
          </button>
        ) : <BrandMark compact />}
      </div>
      <div className="flow-topbar-side right">
        {right}
        {onClose ? (
          <button type="button" className="icon-button" onClick={onClose} aria-label={closeLabel}>
            <Icon name="close" size={20} />
          </button>
        ) : null}
      </div>
    </header>
  )
}

export function StepProgress({ current, total, label = 'Step' }) {
  const percent = Math.round((current / total) * 100)
  return (
    <div className="step-progress" role="progressbar" aria-valuemin={1} aria-valuemax={total} aria-valuenow={current} aria-label={`${label} ${current} of ${total}`}>
      <div className="step-progress-label">{label} {current} of {total}</div>
      <div className="step-progress-track">
        <span className="step-progress-fill" style={{ width: `${percent}%` }} />
      </div>
    </div>
  )
}

export function FlowHeading({ eyebrow, title, description, children, level = 1 }) {
  const HeadingTag = `h${level}`
  return (
    <div className="flow-heading">
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <HeadingTag>{title}</HeadingTag>
      {description && <p className="flow-description">{description}</p>}
      {children}
    </div>
  )
}

export function PriorityBadge({ priority, showLabel = true }) {
  const level = { LOW: 1, MEDIUM: 2, HIGH: 3, URGENT: 4 }[priority] ?? 2
  const item = PRIORITIES.find((entry) => entry.value === priority) ?? PRIORITIES[1]
  return (
    <span className={`priority-badge priority-${(priority ?? 'MEDIUM').toLowerCase()}`}>
      <span className="priority-bars" aria-hidden="true">
        {[1, 2, 3, 4].map((bar) => <i key={bar} className={bar <= level ? 'filled' : ''} />)}
      </span>
      {showLabel && <span>{item.label} priority</span>}
    </span>
  )
}

export function PriorityOptions({ value, onChange }) {
  return (
    <div className="priority-options" role="radiogroup" aria-label="Priority">
      {PRIORITIES.map((priority) => {
        const active = value === priority.value
        return (
          <button
            key={priority.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={`priority-option ${active ? 'is-selected' : ''}`}
            onClick={() => onChange(priority.value)}
          >
            <PriorityBadge priority={priority.value} />
            <span className="priority-hint">{priority.hint}</span>
          </button>
        )
      })}
    </div>
  )
}

export function StatusLabel({ status, label }) {
  const value = String(status ?? 'PENDING').toLowerCase()
  const iconName = value === 'completed' ? 'check' : value === 'cancelled' ? 'close' : value === 'running' ? 'play' : value === 'paused' ? 'pause' : value === 'ended' ? 'stop' : 'clock'
  const text = label ?? ({
    completed: 'Completed',
    cancelled: 'Set aside',
    pending: 'Pending',
    in_progress: 'In progress',
    running: 'Running',
    paused: 'Paused',
    ended: 'Ended',
  }[value] ?? value)
  return (
    <span className={`status-label status-${value}`}>
      <Icon name={iconName} size={13} />
      {text}
    </span>
  )
}

export function DurationSelector({ value, onChange, idPrefix = 'duration' }) {
  const presets = ['30', '45', '60']
  const numeric = Number(value)
  const isCustom = !presets.includes(String(value))
  return (
    <div className="duration-selector">
      <div className="segmented-options" role="group" aria-label="Duration presets">
        {presets.map((minutes) => {
          const active = String(value) === minutes
          return (
            <button
              key={minutes}
              type="button"
              className={`segment-button ${active ? 'is-selected' : ''}`}
              aria-pressed={active}
              onClick={() => onChange(minutes)}
            >
              {minutes} min
            </button>
          )
        })}
      </div>
      <label className="field custom-duration-field" htmlFor={`${idPrefix}-custom`}>
        <span>Custom duration <small>minutes</small></span>
        <div className="input-with-unit">
          <input
            id={`${idPrefix}-custom`}
            type="number"
            min="5"
            max="1440"
            required
            value={value}
            aria-label="Custom duration in minutes"
            onFocus={() => {
              if (!isCustom && numeric) onChange(String(numeric))
            }}
            onChange={(event) => onChange(event.target.value)}
          />
          <span>min</span>
        </div>
      </label>
    </div>
  )
}

export function DeadlineSummary({ task }) {
  return (
    <span className={`deadline-summary ${task?.isOverdue ? 'is-overdue' : ''}`}>
      <Icon name="calendar" size={14} />
      {taskDeadlineLabel(task)}
      {task?.isOverdue ? ' · overdue' : ''}
    </span>
  )
}

export function InlineNotice({ tone = 'info', title, children, action }) {
  return (
    <div className={`inline-notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon name={tone === 'error' || tone === 'warning' ? 'alert' : tone === 'success' ? 'check' : 'info'} size={18} />
      <div className="notice-body">
        {title && <strong>{title}</strong>}
        {children && <div className="notice-copy">{children}</div>}
      </div>
      {action}
    </div>
  )
}

export function EmptyState({ icon = 'book', title, children, action }) {
  return (
    <div className="empty-state-card">
      <span className="empty-icon"><Icon name={icon} size={24} /></span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function LoadingState({ label = 'Gathering your day…' }) {
  return (
    <div className="loading-state" role="status">
      <span className="loading-orbit" aria-hidden="true" />
      <span>{label}</span>
    </div>
  )
}

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel = 'Confirm',
  cancelLabel = 'Keep editing',
  tone = 'primary',
  onConfirm,
  onCancel,
}) {
  const cancelRef = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    cancelRef.current?.focus()
    function handleKeyDown(event) {
      if (event.key === 'Escape') onCancel?.()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onCancel])

  if (!open) return null
  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onCancel?.()
    }}>
      <div className="dialog-card" role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title">
        <h2 id="confirm-dialog-title">{title}</h2>
        <div className="dialog-copy">{children}</div>
        <div className="dialog-actions">
          <button ref={cancelRef} type="button" className="btn btn-secondary" onClick={onCancel}>{cancelLabel}</button>
          <button type="button" className={`btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  )
}

export function TimeRange({ start, end }) {
  return (
    <span className="time-range">
      <Icon name="clock" size={14} />
      {formatTimeLabel(start)} – {formatTimeLabel(end)}
    </span>
  )
}
