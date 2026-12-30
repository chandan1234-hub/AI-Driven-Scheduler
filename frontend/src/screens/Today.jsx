import { Icon } from '../components/Icon.jsx'
import {
  DeadlineSummary,
  EmptyState,
  LoadingState,
  PriorityBadge,
  StatusLabel,
} from '../components/ui.jsx'
import {
  formatClock,
  formatDate,
  formatMinutes,
  formatShortDate,
  formatTimeLabel,
  greetingForNow,
} from '../lib/format.js'

function openMinutesFor(schedule) {
  if (!schedule) return 0
  return Math.max(
    0,
    (schedule.totalAvailableMinutes ?? 0)
    - (schedule.totalStudyMinutes ?? 0)
    - (schedule.totalBreakMinutes ?? 0),
  )
}

export function Today({
  date,
  onDateChange,
  loading,
  tasks,
  schedule,
  progress,
  activeTimer,
  timerElapsed,
  preferences,
  onOpenAddTask,
  onOpenSchedule,
  onOpenFocus,
  onOpenTasks,
  onOpenReview,
  onOpenProgress,
  onOpenSettings,
  onOpenTaskDetail,
}) {
  const completedCount = progress?.completedTasks ?? 0
  const totalCount = progress?.totalTasks ?? 0
  const completion = progress?.completionPercentage ?? 0
  const activeTasks = tasks.filter((task) => ['PENDING', 'IN_PROGRESS'].includes(task.status))
  const sessions = (schedule?.sessions ?? []).filter((session) => session.status !== 'SKIPPED')
  const studySessions = sessions.filter((session) => session.type === 'STUDY')
  const nextBlock = studySessions.find((session) => (
    !['COMPLETED', 'ENDED'].includes(session.status)
    && !['COMPLETED', 'CANCELLED'].includes(session.taskStatus)
  ))
  const nextTask = nextBlock?.taskId ? tasks.find((task) => task.id === nextBlock.taskId) : null
  const plannedMinutes = progress?.scheduledStudyMinutes ?? schedule?.totalStudyMinutes ?? 0
  const actualMinutes = progress?.actualStudyMinutes ?? 0
  const openMinutes = openMinutesFor(schedule)
  const allDone = tasks.length > 0
    && activeTasks.length === 0
    && tasks.some((task) => task.status === 'COMPLETED')
  const hasSchedule = Boolean(schedule?.scheduleId && sessions.length > 0)
  const previewSessions = sessions.slice(0, 5)
  const nextAction = nextBlock ? (
    activeTimer
      ? {
          label: activeTimer.taskId === nextBlock.taskId ? 'Return to focus' : 'Return to your session',
          action: () => onOpenFocus(activeTimer.taskId),
        }
      : { label: 'Start studying', action: () => onOpenFocus(nextBlock.taskId) }
  ) : null

  return (
    <div className="page-shell today-shell">
      <header className="today-topbar">
        <button type="button" className="brand-button" onClick={() => onDateChange(date)} aria-label="StudyFlow home">
          <span className="brand-symbol" aria-hidden="true">
            <span className="brand-symbol-dot" />
            <span className="brand-symbol-line" />
            <span className="brand-symbol-line short" />
          </span>
          <span className="brand-word">studyflow<span className="brand-period">.</span></span>
        </button>
        <div className="today-topbar-actions">
          <button type="button" className="icon-button accent" onClick={onOpenAddTask} aria-label="Add task">
            <Icon name="plus" size={20} />
          </button>
          <button type="button" className="btn btn-quiet btn-small" onClick={onOpenTasks}>
            <Icon name="list" size={17} />
            <span>My Tasks</span>
          </button>
          <button type="button" className="icon-button" onClick={onOpenSettings} aria-label="Open settings">
            <Icon name="settings" size={20} />
          </button>
        </div>
      </header>

      <main className="today-main">
        <section className="today-hero">
          <div>
            <p className="eyebrow">{formatDate(date)}</p>
            <h1>{greetingForNow()}</h1>
            <p className="today-hero-copy">
              A calm place for what matters today. We&rsquo;ll help you make room for it, one step at a time.
            </p>
          </div>
          <label className="date-field today-date-field">
            <span className="eyebrow">Viewing</span>
            <div className="date-input-wrap">
              <Icon name="calendar" size={17} />
              <input
                type="date"
                value={date}
                onChange={(event) => {
                  if (event.target.value) onDateChange(event.target.value)
                }}
                aria-label="Choose a day to plan"
              />
            </div>
          </label>
        </section>

        {loading ? (
          <LoadingState label="Gathering your day…" />
        ) : (
          <>
            {totalCount > 0 && (
              <section className="today-progress-card" aria-label="Daily progress">
                <div className="today-progress-head">
                  <div>
                    <p className="eyebrow">Today&rsquo;s progress</p>
                    <h2>{completedCount} of {totalCount} tasks complete</h2>
                  </div>
                  <span className="progress-number">{completion}%</span>
                </div>
                <div className="progress-track" aria-hidden="true">
                  <span className="progress-fill" style={{ width: `${completion}%` }} />
                </div>
                <div className="today-progress-stats">
                  <span><Icon name="clock" size={15} /> {formatMinutes(plannedMinutes)} planned</span>
                  <span><Icon name="timer" size={15} /> {formatMinutes(actualMinutes)} studied</span>
                  {(progress?.tasksMovedToFuture ?? 0) > 0 && (
                    <span><Icon name="arrowRight" size={15} /> {progress.tasksMovedToFuture} moved forward</span>
                  )}
                </div>
                {progress?.message && <p className="today-progress-message">{progress.message}</p>}
              </section>
            )}

            {activeTimer && (
              <section className="active-session-card" aria-label="Active study session">
                <div className="active-session-info">
                  <p className="eyebrow">Active session · {activeTimer.status === 'PAUSED' ? 'Paused' : 'Running'}</p>
                  <h2>{activeTimer.taskTitle}</h2>
                  <p>
                    {activeTimer.plannedMinutes ? `Planned ${activeTimer.plannedMinutes} min` : 'Study session'}
                    {activeTimer.status === 'RUNNING' ? ' · counting up at your pace' : ' · paused for now'}
                  </p>
                </div>
                <div className="active-session-clock" aria-label="Elapsed study time">
                  {formatClock(timerElapsed)}
                </div>
                <button type="button" className="btn btn-primary" onClick={() => onOpenFocus(activeTimer.taskId)}>
                  <Icon name="timer" size={18} />
                  Return to focus
                </button>
              </section>
            )}

            <section className="today-focus-grid">
              <div className="today-primary-column">
                {tasks.length === 0 && (
                  <EmptyState
                    icon="book"
                    title="A fresh day, a fresh start."
                    action={(
                      <button type="button" className="btn btn-primary" onClick={onOpenAddTask}>
                        <Icon name="plus" size={18} />
                        Add your first task
                      </button>
                    )}
                  >
                    Add a few study tasks and we&rsquo;ll help organize your time around what matters.
                  </EmptyState>
                )}

                {tasks.length > 0 && allDone && (
                  <section className="today-next-card completion-card">
                    <span className="next-card-icon success"><Icon name="check" size={22} /></span>
                    <p className="eyebrow">Today&rsquo;s work</p>
                    <h2>You&rsquo;ve made good progress today.</h2>
                    <p>
                      {completedCount} task{completedCount === 1 ? '' : 's'} complete
                      {plannedMinutes > 0 ? ` · ${formatMinutes(plannedMinutes)} planned` : ''}
                      {actualMinutes > 0 ? ` · ${formatMinutes(actualMinutes)} studied` : ''}
                    </p>
                    <div className="card-actions">
                      <button type="button" className="btn btn-secondary" onClick={() => onDateChange(date)}>
                        <Icon name="refresh" size={17} />
                        Plan another day
                      </button>
                      <button type="button" className="btn btn-primary" onClick={onOpenAddTask}>
                        <Icon name="plus" size={18} />
                        Add a task
                      </button>
                    </div>
                  </section>
                )}

                {tasks.length > 0 && !allDone && nextBlock && (
                  <section className="today-next-card">
                    <div className="next-card-head">
                      <span className="next-card-icon"><Icon name="play" size={18} /></span>
                      <p className="eyebrow">Next up</p>
                      {nextBlock.taskPriority && <PriorityBadge priority={nextBlock.taskPriority} />}
                    </div>
                    <h2>{nextBlock.title}</h2>
                    <div className="next-card-meta">
                      <span><Icon name="clock" size={15} /> {formatTimeLabel(nextBlock.startTime)} – {formatTimeLabel(nextBlock.endTime)}</span>
                      <span>{nextBlock.durationMinutes} min focus</span>
                      {nextTask?.deadlineDate && <DeadlineSummary task={nextTask} />}
                    </div>
                    {activeTimer && activeTimer.taskId !== nextBlock.taskId && (
                      <p className="card-note">One session at a time. You can return to the next task after this one.</p>
                    )}
                    <div className="card-actions">
                      {nextAction && (
                        <button type="button" className="btn btn-primary" onClick={nextAction.action}>
                          <Icon name={activeTimer ? 'timer' : 'play'} size={18} />
                          {nextAction.label}
                        </button>
                      )}
                      <button type="button" className="btn btn-secondary" onClick={onOpenSchedule}>
                        Open full plan
                      </button>
                    </div>
                  </section>
                )}

                {tasks.length > 0 && !allDone && !nextBlock && (
                  <section className="today-next-card">
                    <span className="next-card-icon"><Icon name="calendar" size={20} /></span>
                    <p className="eyebrow">{hasSchedule ? 'Today\u2019s plan' : 'Ready when you are'}</p>
                    <h2>
                      {hasSchedule
                        ? 'That\u2019s everything planned for this day.'
                        : `${activeTasks.length} task${activeTasks.length === 1 ? '' : 's'} ready for a study plan.`}
                    </h2>
                    <p>
                      {hasSchedule
                        ? 'You can add another task or adjust your plan if your day changes.'
                        : 'We\u2019ll fit focused sessions around your availability, deadlines, and preferred breaks.'}
                    </p>
                    <div className="card-actions">
                      {!hasSchedule && (
                        <button type="button" className="btn btn-primary" onClick={onOpenSchedule}>
                          <Icon name="sparkles" size={18} />
                          Build my schedule
                        </button>
                      )}
                      <button type="button" className={`btn ${hasSchedule ? 'btn-primary' : 'btn-secondary'}`} onClick={onOpenAddTask}>
                        <Icon name="plus" size={18} />
                        Add task
                      </button>
                      {hasSchedule && (
                        <button type="button" className="btn btn-secondary" onClick={onOpenSchedule}>
                          Adjust plan
                        </button>
                      )}
                    </div>
                  </section>
                )}
              </div>

              <aside className="today-side-column">
                {hasSchedule && (
                  <section className="today-plan-card">
                    <div className="section-bar">
                      <div>
                        <p className="eyebrow">Your day in flow</p>
                        <h2>Today&rsquo;s plan</h2>
                      </div>
                      <button type="button" className="text-action" onClick={onOpenSchedule}>
                        Full plan <Icon name="arrowRight" size={15} />
                      </button>
                    </div>
                    <div className="plan-summary-row">
                      <span>{formatMinutes(schedule.totalStudyMinutes)} focus</span>
                      <span>{formatMinutes(schedule.totalBreakMinutes)} breaks</span>
                      {openMinutes > 0 && <span>{formatMinutes(openMinutes)} open</span>}
                    </div>
                    <ol className="today-preview-list">
                      {previewSessions.map((session) => (
                        <li key={session.id} className={`preview-item ${session.type === 'BREAK' ? 'is-break' : ''} ${session.taskStatus === 'COMPLETED' || session.status === 'COMPLETED' ? 'is-done' : ''}`}>
                          <div className="preview-time">
                            <span>{formatTimeLabel(session.startTime)}</span>
                            <small>{session.type === 'BREAK' ? 'Break' : `${session.durationMinutes} min`}</small>
                          </div>
                          <div className="preview-body">
                            <button
                              type="button"
                              className="preview-title-button"
                              onClick={() => {
                                if (session.taskId) onOpenTaskDetail(session.taskId)
                                else onOpenSchedule()
                              }}
                            >
                              {session.title}
                            </button>
                            {session.type !== 'BREAK' && (
                              <div className="preview-meta">
                                {session.taskPriority && <PriorityBadge priority={session.taskPriority} />}
                                {(session.taskStatus === 'COMPLETED' || session.status === 'COMPLETED') && <StatusLabel status="completed" />}
                              </div>
                            )}
                          </div>
                        </li>
                      ))}
                    </ol>
                    {sessions.length > previewSessions.length && (
                      <button type="button" className="text-action plan-more" onClick={onOpenSchedule}>
                        View all {sessions.length} blocks
                      </button>
                    )}
                    {schedule.unscheduledTasks?.length > 0 && (
                      <div className="today-plan-notice">
                        <Icon name="info" size={17} />
                        <p>
                          {schedule.unscheduledTasks.length} task{schedule.unscheduledTasks.length === 1 ? '' : 's'} need
                          {' '}a little more time than today&rsquo;s availability allows.
                        </p>
                        <button type="button" className="text-action" onClick={onOpenReview}>
                          Review options
                        </button>
                      </div>
                    )}
                  </section>
                )}

                <section className="today-links" aria-label="More study tools">
                  <button type="button" className="hub-link" onClick={onOpenTasks}>
                    <span className="hub-link-icon"><Icon name="list" size={19} /></span>
                    <span>
                      <strong>My Tasks</strong>
                      <small>{activeTasks.length} unfinished</small>
                    </span>
                    <Icon name="chevronRight" size={16} />
                  </button>
                  <button type="button" className="hub-link" onClick={onOpenReview}>
                    <span className="hub-link-icon"><Icon name="rotate" size={19} /></span>
                    <span>
                      <strong>Daily review</strong>
                      <small>Carry work forward gently</small>
                    </span>
                    <Icon name="chevronRight" size={16} />
                  </button>
                  <button type="button" className="hub-link" onClick={onOpenProgress}>
                    <span className="hub-link-icon"><Icon name="chart" size={19} /></span>
                    <span>
                      <strong>Progress</strong>
                      <small>Your study rhythm</small>
                    </span>
                    <Icon name="chevronRight" size={16} />
                  </button>
                  <button type="button" className="hub-link" onClick={onOpenSettings}>
                    <span className="hub-link-icon"><Icon name="settings" size={19} /></span>
                    <span>
                      <strong>Settings</strong>
                      <small>{preferences?.timezone || 'UTC'} · {preferences?.focusMinutes ?? 45} min focus</small>
                    </span>
                    <Icon name="chevronRight" size={16} />
                  </button>
                </section>
              </aside>
            </section>

            {tasks.length > 0 && activeTasks.length > 0 && (
              <section className="today-task-glance">
                <div className="section-bar">
                  <div>
                    <p className="eyebrow">On your list</p>
                    <h2>Study tasks</h2>
                  </div>
                  <button type="button" className="text-action" onClick={onOpenTasks}>
                    View all <Icon name="arrowRight" size={15} />
                  </button>
                </div>
                <div className="glance-list">
                  {activeTasks.slice(0, 4).map((task) => (
                    <button
                      key={task.id}
                      type="button"
                      className="glance-task"
                      onClick={() => onOpenTaskDetail(task.id)}
                    >
                      <span className="glance-task-main">
                        <strong>{task.title}</strong>
                        <span className="glance-meta">
                          <PriorityBadge priority={task.priority} />
                          <span>{task.remainingMinutes} min left</span>
                          {task.deadlineDate && <span>Due {formatShortDate(task.deadlineDate)}</span>}
                        </span>
                      </span>
                      <Icon name="chevronRight" size={17} />
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  )
}
