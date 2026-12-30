import { useMemo, useState } from 'react'
import { Icon } from '../components/Icon.jsx'
import {
  DeadlineSummary,
  EmptyState,
  LoadingState,
  PriorityBadge,
  ScreenTopBar,
  StatusLabel,
} from '../components/ui.jsx'
import { formatMinutes } from '../lib/format.js'

const PRIORITY_ORDER = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 }

function deadlineSortValue(task) {
  if (!task.deadlineDate) return Number.MAX_SAFE_INTEGER
  const time = task.deadlineTime ? `${task.deadlineTime}:00` : '23:59:59'
  return new Date(`${task.deadlineDate}T${time}`).getTime()
}

export function Tasks({
  tasks,
  loading,
  activeTimer,
  updatingTaskId,
  onBack,
  onAddTask,
  onOpenTask,
  onToggleComplete,
}) {
  const [filter, setFilter] = useState('pending')

  const groups = useMemo(() => {
    const open = tasks.filter((task) => ['PENDING', 'IN_PROGRESS'].includes(task.status))
    return {
      pending: [...open].sort((a, b) => (
        (PRIORITY_ORDER[a.priority] ?? 2) - (PRIORITY_ORDER[b.priority] ?? 2)
        || deadlineSortValue(a) - deadlineSortValue(b)
      )),
      upcoming: open
        .filter((task) => task.deadlineDate)
        .sort((a, b) => deadlineSortValue(a) - deadlineSortValue(b)),
      completed: tasks
        .filter((task) => task.status === 'COMPLETED')
        .sort((a, b) => new Date(b.completedAt ?? 0).getTime() - new Date(a.completedAt ?? 0).getTime()),
      cancelled: tasks.filter((task) => task.status === 'CANCELLED'),
    }
  }, [tasks])

  const filters = [
    { key: 'upcoming', label: 'Upcoming', count: groups.upcoming.length },
    { key: 'pending', label: 'Pending', count: groups.pending.length },
    { key: 'completed', label: 'Completed', count: groups.completed.length },
    ...(groups.cancelled.length ? [{ key: 'cancelled', label: 'Set aside', count: groups.cancelled.length }] : []),
  ]

  const visible = groups[filter] ?? []

  const emptyCopy = {
    pending: {
      icon: 'book',
      title: 'Nothing on your list right now.',
      body: 'Add a task when you\u2019re ready, and we\u2019ll help you make room for it.',
    },
    upcoming: {
      icon: 'calendar',
      title: 'No deadlines coming up.',
      body: 'Tasks with a deadline appear here, soonest first. Undated tasks are under Pending.',
    },
    completed: {
      icon: 'check',
      title: 'No completed tasks yet.',
      body: 'When you finish something, it will rest here.',
    },
    cancelled: {
      icon: 'close',
      title: 'Nothing set aside.',
      body: 'Tasks you set aside can be restored whenever you need them.',
    },
  }

  return (
    <div className="flow-shell">
      <ScreenTopBar
        onBack={onBack}
        backLabel="Today"
        right={(
          <button type="button" className="btn btn-secondary btn-small topbar-add" onClick={onAddTask}>
            <Icon name="plus" size={16} />
            Add task
          </button>
        )}
      />
      <main className="flow-content flow-content-wide">
        <div className="flow-heading">
          <p className="eyebrow">My Tasks</p>
          <h1>What&rsquo;s on your list</h1>
          <p className="flow-description">
            Keep track of what&rsquo;s next, what&rsquo;s in progress, and what&rsquo;s done. Select a task to see details and history.
          </p>
        </div>

        <div className="filter-tabs" role="tablist" aria-label="Task filters">
          {filters.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={filter === item.key}
              className={`filter-tab ${filter === item.key ? 'is-active' : ''}`}
              onClick={() => setFilter(item.key)}
            >
              {item.label}
              <span className="filter-count">{item.count}</span>
            </button>
          ))}
        </div>

        {loading ? (
          <LoadingState label="Gathering your tasks…" />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={emptyCopy[filter].icon}
            title={emptyCopy[filter].title}
            action={filter === 'pending' || filter === 'upcoming' ? (
              <button type="button" className="btn btn-primary" onClick={onAddTask}>
                <Icon name="plus" size={18} />
                Add a task
              </button>
            ) : undefined}
          >
            {emptyCopy[filter].body}
          </EmptyState>
        ) : (
          <div className="task-cards" aria-live="polite">
            {visible.map((task) => {
              const isComplete = task.status === 'COMPLETED'
              const isCancelled = task.status === 'CANCELLED'
              const isActive = activeTimer?.taskId === task.id
              const busy = updatingTaskId === task.id
              const checkLabel = isComplete
                ? `Reopen ${task.title}`
                : isCancelled ? `Restore ${task.title}` : `Mark ${task.title} complete`
              return (
                <article
                  key={task.id}
                  className={`task-card ${isComplete ? 'is-complete' : ''} ${isCancelled ? 'is-cancelled' : ''}`}
                >
                  <button
                    type="button"
                    className={`task-check ${isComplete ? 'is-checked' : ''}`}
                    onClick={() => onToggleComplete(task)}
                    disabled={busy}
                    aria-label={checkLabel}
                  >
                    {busy
                      ? <span className="mini-spinner" aria-hidden="true" />
                      : isComplete
                        ? <Icon name="check" size={16} />
                        : isCancelled ? <Icon name="rotate" size={15} /> : null}
                  </button>

                  <button
                    type="button"
                    className="task-card-main"
                    onClick={() => onOpenTask(task.id)}
                    aria-label={`Open details for ${task.title}`}
                  >
                    <span className="task-card-title-row">
                      <strong>{task.title}</strong>
                      {isActive && (
                        <StatusLabel status={activeTimer.status === 'PAUSED' ? 'paused' : 'running'} label={activeTimer.status === 'PAUSED' ? 'Paused' : 'In focus'} />
                      )}
                      {isComplete && <StatusLabel status="completed" />}
                      {isCancelled && <StatusLabel status="cancelled" />}
                    </span>
                    <span className="task-card-meta">
                      <PriorityBadge priority={task.priority} />
                      {!isComplete && !isCancelled && <span>{task.remainingMinutes} min left</span>}
                      <span>{formatMinutes(task.actualMinutes)} studied</span>
                      {task.category && <span className="meta-chip">{task.category}</span>}
                      {task.status === 'IN_PROGRESS' && <StatusLabel status="in_progress" />}
                    </span>
                    {task.deadlineDate && <DeadlineSummary task={task} />}
                    {task.description && <span className="task-card-desc">{task.description}</span>}
                  </button>

                  <span className="task-card-chevron" aria-hidden="true">
                    <Icon name="chevronRight" size={18} />
                  </span>
                </article>
              )
            })}
          </div>
        )}
      </main>

      <footer className="sticky-action-bar">
        <div className="sticky-action-inner">
          <button type="button" className="btn btn-primary btn-block" onClick={onAddTask}>
            <Icon name="plus" size={18} />
            Add task
          </button>
        </div>
      </footer>
    </div>
  )
}
