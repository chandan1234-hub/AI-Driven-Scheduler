import { useEffect, useState } from 'react'
import { Icon } from '../components/Icon.jsx'
import {
  ConfirmDialog,
  EmptyState,
  InlineNotice,
  LoadingState,
  PriorityBadge,
  ScreenTopBar,
  StatusLabel,
  TimeRange,
} from '../components/ui.jsx'
import {
  dateFromTimestamp,
  formatDuration,
  formatFullDate,
  formatMinutes,
  formatShortDate,
  formatTimeLabel,
} from '../lib/format.js'

export function TaskDetail({
  task,
  date,
  schedule,
  activeTimer,
  backLabel = 'Back',
  onBack,
  onEdit,
  onDelete,
  onStatus,
  onCompleteTask,
  onStartFocus,
  onLoadSessions,
}) {
  const [sessions, setSessions] = useState(null)
  const [sessionsLoading, setSessionsLoading] = useState(false)
  const [busy, setBusy] = useState('')
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [justCompleted, setJustCompleted] = useState(false)

  useEffect(() => {
    let active = true
    if (!task?.id) return undefined
    setSessions(null)
    setSessionsLoading(true)
    setJustCompleted(activeTimer?.taskId === task.id ? false : justCompleted) // eslint-disable-line react-hooks/exhaustive-deps
    onLoadSessions(task.id).then((data) => {
      if (!active) return
      setSessions(data ?? [])
      setSessionsLoading(false)
    })
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id])

  if (!task) {
    return (
      <div className="flow-shell">
        <ScreenTopBar onBack={onBack} backLabel={backLabel} onClose={onBack} closeLabel="Back" />
        <main className="flow-content">
          <EmptyState
            icon="book"
            title="This task isn&rsquo;t available anymore."
            action={<button type="button" className="btn btn-primary" onClick={onBack}>Go back</button>}
          >
            It may have been removed from your list.
          </EmptyState>
        </main>
      </div>
    )
  }

  const isCompleted = task.status === 'COMPLETED'
  const isCancelled = task.status === 'CANCELLED'
  const isOpen = !isCompleted && !isCancelled
  const taskBlocks = (schedule?.sessions ?? []).filter(
    (session) => session.type === 'STUDY' && session.taskId === task.id,
  )
  const activeForTask = activeTimer?.taskId === task.id

  async function handleComplete() {
    setBusy('complete')
    const updated = await onCompleteTask(task.id)
    setBusy('')
    if (updated) {
      setJustCompleted(true)
      setSessions(null)
      setSessionsLoading(true)
      const data = await onLoadSessions(task.id)
      setSessions(data ?? [])
      setSessionsLoading(false)
    }
  }

  async function handleStatus(status) {
    setBusy(status)
    await onStatus(task, status)
    setBusy('')
    if (status === 'PENDING') setJustCompleted(false)
  }

  async function handleDelete() {
    setBusy('delete')
    const deleted = await onDelete(task.id)
    setBusy('')
    setShowDeleteConfirm(false)
    if (deleted) onBack()
  }

  return (
    <div className="flow-shell">
      <ScreenTopBar
        onBack={onBack}
        backLabel={backLabel}
        right={(
          <button type="button" className="btn btn-secondary btn-small topbar-add" onClick={() => onEdit(task)}>
            <Icon name="edit" size={15} />
            Edit
          </button>
        )}
      />
      <main className="flow-content flow-content-wide">
        <header className="detail-header">
          <div className="detail-badges">
            <StatusLabel status={task.status} />
            <PriorityBadge priority={task.priority} />
            {task.category && <span className="meta-chip">{task.category}</span>}
          </div>
          <h1>{task.title}</h1>
          {task.description && <p className="detail-notes">{task.description}</p>}
        </header>

        {justCompleted && (
          <InlineNotice tone="success" title="Nicely done. You&rsquo;ve completed this task.">
            <p>Your recorded study time is now reflected in this task.</p>
          </InlineNotice>
        )}

        {isOpen && (
          <div className="detail-primary-actions">
            <button
              type="button"
              className="btn btn-primary btn-large btn-grow"
              onClick={() => onStartFocus(task.id)}
            >
              <Icon name={activeForTask ? 'timer' : 'play'} size={19} />
              {activeForTask ? 'Return to focus' : 'Start studying'}
            </button>
          </div>
        )}

        <section className="detail-stat-grid" aria-label="Task timing and deadline">
          <div className="detail-stat">
            <span className="stat-label">Planned</span>
            <strong>{formatMinutes(task.estimatedMinutes)}</strong>
          </div>
          <div className="detail-stat">
            <span className="stat-label">Remaining</span>
            <strong>{isCompleted ? '0 min' : formatMinutes(task.remainingMinutes)}</strong>
          </div>
          <div className="detail-stat">
            <span className="stat-label">Studied</span>
            <strong>{formatMinutes(task.actualMinutes)}</strong>
          </div>
          <div className="detail-stat">
            <span className="stat-label">Deadline</span>
            <strong className={task.isOverdue ? 'overdue-text' : ''}>
              {task.deadlineDate ? (
                <>
                  {formatShortDate(task.deadlineDate)}
                  {task.deadlineTime ? ` · ${formatTimeLabel(task.deadlineTime)}` : ' · 11:59 PM'}
                </>
              ) : 'No deadline'}
            </strong>
            {task.deadlineDate && (
              <small>{task.isOverdue ? 'Deadline passed' : formatFullDate(task.deadlineDate)}</small>
            )}
          </div>
        </section>

        <section className="detail-section">
          <div className="section-bar">
            <div>
              <p className="eyebrow">Timing</p>
              <h2>Study progress</h2>
            </div>
          </div>
          <div className="detail-progress-card">
            <div className="progress-line">
              <span>Planned {formatMinutes(task.estimatedMinutes)}</span>
              <span>Recorded {formatMinutes(task.actualMinutes)}</span>
            </div>
            <div className="progress-track" aria-hidden="true">
              <span
                className="progress-fill"
                style={{ width: `${Math.min(100, Math.round((task.actualMinutes / Math.max(1, task.estimatedMinutes)) * 100))}%` }}
              />
            </div>
            <p className="muted-copy">
              Study time comes from recorded sessions. A task is only marked complete when you confirm it.
            </p>
          </div>
        </section>

        <section className="detail-section">
          <div className="section-bar">
            <div>
              <p className="eyebrow">{formatShortDate(date)}</p>
              <h2>Scheduled blocks</h2>
            </div>
          </div>
          {taskBlocks.length === 0 ? (
            <p className="muted-copy card-muted">
              No study blocks scheduled for {formatShortDate(date)}. Build or adjust a plan from Today.
            </p>
          ) : (
            <div className="detail-block-list">
              {taskBlocks.map((block) => (
                <div key={block.id} className="detail-block-row">
                  <TimeRange start={block.startTime} end={block.endTime} />
                  <span className="muted-copy">{block.durationMinutes} min</span>
                  {block.locked && <span className="meta-chip"><Icon name="lock" size={12} /> Locked</span>}
                  {block.taskStatus === 'COMPLETED' || block.status === 'COMPLETED' ? (
                    <StatusLabel status="completed" />
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="detail-section">
          <div className="section-bar">
            <div>
              <p className="eyebrow">Study history</p>
              <h2>Recorded sessions</h2>
            </div>
          </div>
          {sessionsLoading ? (
            <LoadingState label="Loading study sessions…" />
          ) : !sessions || sessions.length === 0 ? (
            <p className="muted-copy card-muted">No study sessions recorded yet.</p>
          ) : (
            <ul className="session-history-list">
              {sessions.map((session) => (
                <li key={session.id} className="session-history-item">
                  <div>
                    <strong>{formatDuration(session.accumulatedSeconds)}</strong>
                    <span className="muted-copy">
                      {session.createdAt ? formatShortDate(dateFromTimestamp(session.createdAt)) : ''}
                      {session.startTime ? ` · ${formatTimeLabel(session.startTime)}${session.endTime ? `–${formatTimeLabel(session.endTime)}` : ''}` : ''}
                    </span>
                  </div>
                  <StatusLabel status={String(session.status ?? '').toLowerCase()} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="detail-section">
          <div className="section-bar">
            <div>
              <p className="eyebrow">Manage task</p>
              <h2>Other actions</h2>
            </div>
          </div>
          <div className="detail-action-row">
            <button type="button" className="btn btn-secondary" onClick={() => onEdit(task)}>
              <Icon name="edit" size={16} />
              Edit task
            </button>
            {isOpen && (
              <button type="button" className="btn btn-secondary" onClick={handleComplete} disabled={busy === 'complete'}>
                <Icon name="check" size={16} />
                {busy === 'complete' ? 'Completing…' : 'Mark complete'}
              </button>
            )}
            {isCompleted && (
              <button type="button" className="btn btn-secondary" onClick={() => handleStatus('PENDING')} disabled={busy === 'PENDING'}>
                <Icon name="rotate" size={16} />
                Reopen task
              </button>
            )}
            {isOpen && (
              <button type="button" className="btn btn-secondary" onClick={() => handleStatus('CANCELLED')} disabled={busy === 'CANCELLED'}>
                <Icon name="close" size={16} />
                Set aside
              </button>
            )}
            {isCancelled && (
              <button type="button" className="btn btn-secondary" onClick={() => handleStatus('PENDING')} disabled={busy === 'PENDING'}>
                <Icon name="rotate" size={16} />
                Restore task
              </button>
            )}
          </div>
          <div className="danger-zone">
            <div>
              <strong>Delete this task</strong>
              <p>This permanently removes the task and its recorded study sessions. To keep the history, set it aside instead.</p>
            </div>
            <button type="button" className="btn btn-danger-subtle btn-small" onClick={() => setShowDeleteConfirm(true)}>
              <Icon name="trash" size={15} />
              Delete
            </button>
          </div>
        </section>
      </main>

      <ConfirmDialog
        open={showDeleteConfirm}
        title="Delete this task?"
        confirmLabel={busy === 'delete' ? 'Deleting…' : 'Delete task'}
        cancelLabel="Keep task"
        tone="danger"
        onConfirm={handleDelete}
        onCancel={() => setShowDeleteConfirm(false)}
      >
        <p>
          <strong>{task.title}</strong> and its recorded study sessions will be removed permanently.
          This can&rsquo;t be undone.
        </p>
      </ConfirmDialog>
    </div>
  )
}
