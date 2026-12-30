import { useMemo, useState } from 'react'
import { Icon } from '../components/Icon.jsx'
import {
  ConfirmDialog,
  DeadlineSummary,
  EmptyState,
  InlineNotice,
  PriorityBadge,
  ScreenTopBar,
} from '../components/ui.jsx'
import { formatClock, formatMinutes } from '../lib/format.js'

const STOP_PRESETS = [15, 30, 45]

function TimerRing({ elapsedSeconds, plannedMinutes, state }) {
  const radius = 104
  const circumference = 2 * Math.PI * radius
  const plannedSeconds = Math.max(1, (Number(plannedMinutes) || 45) * 60)
  const ratio = Math.min(1, elapsedSeconds / plannedSeconds)
  return (
    <div className={`timer-ring-wrap timer-${state}`}>
      <svg className="timer-ring" viewBox="0 0 240 240" aria-hidden="true">
        <defs>
          <linearGradient id="focusRingGradient" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#90CAF9" />
            <stop offset="45%" stopColor="#42A5F5" />
            <stop offset="100%" stopColor="#1565C0" />
          </linearGradient>
        </defs>
        <circle className="timer-ring-track" cx="120" cy="120" r={radius} />
        <circle
          className="timer-ring-progress"
          cx="120"
          cy="120"
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - ratio)}
          transform="rotate(-90 120 120)"
        />
      </svg>
      <div className="timer-ring-center">
        <span className="timer-clock" role="timer" aria-label={`Elapsed study time ${formatClock(elapsedSeconds)}`}>
          {formatClock(elapsedSeconds)}
        </span>
        <span className="timer-state-label">
          {state === 'PAUSED' ? 'Paused for now' : 'Elapsed study time'}
        </span>
      </div>
    </div>
  )
}

export function Focus({
  taskId,
  tasks,
  schedule,
  activeTimer,
  timerElapsed,
  onStartTask,
  onPauseTimer,
  onResumeTimer,
  onStopTimer,
  onCompleteTask,
  onSwitchFocus,
  onOpenReview,
  onExit,
}) {
  const [view, setView] = useState('main')
  const [starting, setStarting] = useState(false)
  const [busyAction, setBusyAction] = useState('')
  const [showCompleteConfirm, setShowCompleteConfirm] = useState(false)
  const [stopRemaining, setStopRemaining] = useState('')
  const [verifiedMinutes, setVerifiedMinutes] = useState('')
  const [stopError, setStopError] = useState('')
  const [completion, setCompletion] = useState(null)
  const [stoppedSummary, setStoppedSummary] = useState(null)

  const selectedTask = taskId ? tasks.find((task) => task.id === taskId) : null
  const sessionMatches = Boolean(activeTimer && (!taskId || activeTimer.taskId === taskId))
  const otherActiveSession = Boolean(activeTimer && taskId && activeTimer.taskId !== taskId)
  const sessionTask = activeTimer
    ? (tasks.find((task) => task.id === activeTimer.taskId) ?? {
        id: activeTimer.taskId,
        title: activeTimer.taskTitle,
        remainingMinutes: activeTimer.remainingMinutes ?? activeTimer.plannedMinutes ?? 45,
        estimatedMinutes: activeTimer.plannedMinutes ?? 45,
      })
    : null

  const plannedMinutes = Number(
    (sessionTask?.estimatedMinutes ?? selectedTask?.estimatedMinutes ?? selectedTask?.remainingMinutes ?? 45),
  )
  const remainingReference = Number(
    sessionTask?.remainingMinutes ?? selectedTask?.remainingMinutes ?? plannedMinutes,
  )

  const nextScheduledTask = useMemo(() => {
    if (completion) {
      const openSessions = (schedule?.sessions ?? [])
        .filter((session) => (
          session.type === 'STUDY'
          && session.taskId
          && session.taskId !== completion.id
          && !['COMPLETED', 'CANCELLED'].includes(session.taskStatus)
          && session.status !== 'SKIPPED'
        ))
        .sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)))
      for (const session of openSessions) {
        const task = tasks.find((item) => item.id === session.taskId)
        if (task && !['COMPLETED', 'CANCELLED'].includes(task.status)) return task
      }
    }
    return null
  }, [completion, schedule?.sessions, tasks])

  async function handleStart() {
    if (!selectedTask) return
    setStarting(true)
    await onStartTask(selectedTask.id)
    setStarting(false)
  }

  async function handleResumePause(action) {
    setBusyAction(action)
    if (action === 'pause') await onPauseTimer()
    else await onResumeTimer()
    setBusyAction('')
  }

  function openStopFlow() {
    const suggested = Number(activeTimer?.remainingMinutes ?? selectedTask?.remainingMinutes ?? plannedMinutes ?? 0)
    setStopRemaining(String(suggested > 0 ? suggested : ''))
    setVerifiedMinutes(String(Math.max(0, Math.floor(timerElapsed / 60))))
    setStopError('')
    setView('stop')
  }

  async function handleStopSubmit(event) {
    event.preventDefault()
    const remaining = Number(stopRemaining)
    if (!Number.isFinite(remaining) || remaining < 0 || remaining > 1440) {
      setStopError('Enter how many minutes are left between 0 and 1440.')
      return
    }
    let verifiedSeconds
    if (activeTimer?.needsVerification) {
      const verified = Number(verifiedMinutes)
      if (!Number.isFinite(verified) || verified < 0 || verified > 1440) {
        setStopError('Enter how many minutes of study time should be recorded.')
        return
      }
      verifiedSeconds = Math.round(verified * 60)
    }
    setStopError('')
    setBusyAction('stop')
    const title = sessionTask?.title ?? selectedTask?.title ?? 'This task'
    const success = await onStopTimer({
      remainingMinutes: Math.round(remaining),
      ...(verifiedSeconds !== undefined ? { verifiedSeconds } : {}),
    })
    setBusyAction('')
    if (!success) return
    setStoppedSummary({
      title,
      remainingMinutes: Math.round(remaining),
    })
    setView('stopped')
  }

  async function handleCompleteConfirm() {
    if (!activeTimer?.taskId) return
    setBusyAction('complete')
    const updated = await onCompleteTask(activeTimer.taskId)
    setBusyAction('')
    if (!updated) return
    setShowCompleteConfirm(false)
    setCompletion({
      id: updated.id,
      title: updated.title,
      estimatedMinutes: updated.estimatedMinutes,
      actualMinutes: updated.actualMinutes ?? 0,
    })
    setView('completion')
  }

  function continueToNext() {
    if (!nextScheduledTask) return
    setView('main')
    setCompletion(null)
    setStoppedSummary(null)
    setShowCompleteConfirm(false)
    onSwitchFocus(nextScheduledTask.id)
  }

  if (view === 'completion' && completion) {
    return (
      <div className="focus-shell focus-complete-shell">
        <main className="focus-complete">
          <span className="completion-icon gradient" aria-hidden="true"><Icon name="check" size={32} /></span>
          <p className="eyebrow">Task completed</p>
          <h1>Nicely done. You&rsquo;ve completed this task.</h1>
          <p className="focus-task-title">{completion.title}</p>
          <div className="completion-summary-grid">
            <div className="completion-stat">
              <span>Actual study time</span>
              <strong>{completion.actualMinutes > 0 ? formatMinutes(completion.actualMinutes) : 'Under a minute'}</strong>
            </div>
            <div className="completion-stat">
              <span>Planned duration</span>
              <strong>{formatMinutes(completion.estimatedMinutes)}</strong>
            </div>
          </div>
          <p className="focus-gentle-note">
            {completion.actualMinutes > 0
              ? 'Your recorded study time has been added to this task.'
              : 'This session was shorter than a minute, so no whole minutes were added.'}
          </p>
          <div className="focus-actions-stack">
            {nextScheduledTask ? (
              <>
                <button type="button" className="btn btn-primary btn-large btn-block" onClick={continueToNext}>
                  Continue to next task
                  <Icon name="arrowRight" size={18} />
                </button>
                <button type="button" className="btn btn-secondary btn-block" onClick={onExit}>
                  Return to today
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-primary btn-large btn-block" onClick={onExit}>
                Return to today
              </button>
            )}
          </div>
        </main>
      </div>
    )
  }

  if (view === 'stopped' && stoppedSummary) {
    return (
      <div className="focus-shell focus-complete-shell">
        <main className="focus-complete">
          <span className="completion-icon soft" aria-hidden="true"><Icon name="pause" size={28} /></span>
          <p className="eyebrow">Session stopped</p>
          <h1>Stopped for now.</h1>
          <p className="focus-task-title">{stoppedSummary.title}</p>
          <p className="focus-gentle-note">
            This task is still on your list. We&rsquo;ll help you find a suitable time for the work that&rsquo;s left.
          </p>
          <div className="completion-summary-grid">
            <div className="completion-stat">
              <span>Time still needed</span>
              <strong>About {formatMinutes(stoppedSummary.remainingMinutes)}</strong>
            </div>
          </div>
          <div className="focus-actions-stack">
            <button type="button" className="btn btn-primary btn-large btn-block" onClick={onExit}>
              Return to today
            </button>
            <button type="button" className="btn btn-secondary btn-block" onClick={onOpenReview}>
              Review future slots
            </button>
          </div>
        </main>
      </div>
    )
  }

  if (view === 'stop') {
    const presetMatch = STOP_PRESETS.includes(Number(stopRemaining))
    return (
      <div className="flow-shell">
        <ScreenTopBar
          onBack={() => { setView('main'); setStopError('') }}
          backLabel="Keep working"
        />
        <main className="flow-content">
          <div className="flow-heading">
            <p className="eyebrow">Focus mode</p>
            <h1>Stop for now?</h1>
            <p className="flow-description">
              No worries. We can adjust the remaining plan. Let us know how much work is left for {sessionTask?.title ?? 'this task'} so it&rsquo;s planned accurately.
            </p>
          </div>

          <form className="form-stack" onSubmit={handleStopSubmit}>
            <div className="form-card">
              <fieldset className="fieldset">
                <legend>Time still needed</legend>
                <div className="segmented-options three" role="group" aria-label="Remaining time presets">
                  {STOP_PRESETS.map((minutes) => (
                    <button
                      key={minutes}
                      type="button"
                      className={`segment-button ${Number(stopRemaining) === minutes ? 'is-selected' : ''}`}
                      aria-pressed={Number(stopRemaining) === minutes}
                      onClick={() => { setStopRemaining(String(minutes)); setStopError('') }}
                    >
                      About {minutes} min
                    </button>
                  ))}
                </div>
                <label className="field compact-field">
                  <span>Or enter the minutes left <small>custom</small></span>
                  <div className="input-with-unit narrow">
                    <input
                      type="number"
                      min="0"
                      max="1440"
                      required
                      value={stopRemaining}
                      placeholder="e.g. 20"
                      onChange={(event) => { setStopRemaining(event.target.value); setStopError('') }}
                    />
                    <span>min</span>
                  </div>
                </label>
                {!presetMatch && stopRemaining !== '' && (
                  <p className="field-hint">Using your custom remaining time.</p>
                )}
                <p className="gentle-note">
                  <Icon name="info" size={16} />
                  You decide how much work remains. You can edit this later in Task details.
                </p>
              </fieldset>
            </div>

            {activeTimer?.needsVerification && (
              <InlineNotice tone="warning" title="This session has been running for a while">
                <p>Please check how much of that time should count before you stop.</p>
                <label className="field compact-field" htmlFor="verified-minutes">
                  <span>Recorded study time to keep <small>minutes</small></span>
                  <div className="input-with-unit narrow">
                    <input
                      id="verified-minutes"
                      type="number"
                      min="0"
                      max="1440"
                      value={verifiedMinutes}
                      onChange={(event) => setVerifiedMinutes(event.target.value)}
                    />
                    <span>min</span>
                  </div>
                </label>
              </InlineNotice>
            )}

            {stopError && <p className="field-error" role="alert">{stopError}</p>}

            <div className="stop-actions">
              <button type="submit" className="btn btn-primary btn-large btn-block" disabled={busyAction === 'stop'}>
                {busyAction === 'stop' ? 'Saving session…' : 'Stop for now'}
              </button>
              <button type="button" className="btn btn-quiet btn-block" onClick={() => { setView('main'); setStopError('') }}>
                Keep working
              </button>
            </div>
          </form>
        </main>
      </div>
    )
  }

  if (sessionMatches && activeTimer) {
    const running = activeTimer.status === 'RUNNING'
    return (
      <div className="focus-shell focus-active-shell">
        <ScreenTopBar
          onBack={onExit}
          backLabel="Leave focus"
          right={<span className="focus-mini-brand">Focus mode</span>}
        />
        <main className="focus-main">
          <div className="focus-header">
            <p className="eyebrow">{running ? 'Focus mode · Running' : 'Focus mode · Paused'}</p>
            <h1>{sessionTask?.title ?? activeTimer.taskTitle}</h1>
            <p className="focus-reference">
              Planned {formatMinutes(plannedMinutes)} · counting up at your pace
            </p>
          </div>

          <TimerRing
            elapsedSeconds={timerElapsed}
            plannedMinutes={plannedMinutes}
            state={activeTimer.status}
          />
          <span className="sr-only" aria-live="polite">
            {Math.floor(timerElapsed / 60)} minutes elapsed
          </span>

          {activeTimer.needsVerification && (
            <InlineNotice tone="warning" title="This timer has been running for a while">
              <p>Check the recorded time when you stop so your study record stays accurate.</p>
            </InlineNotice>
          )}

          <div className="focus-controls">
            <button
              type="button"
              className="btn btn-primary btn-focus-primary"
              disabled={busyAction === 'pause' || busyAction === 'resume'}
              onClick={() => handleResumePause(running ? 'pause' : 'resume')}
            >
              <Icon name={running ? 'pause' : 'play'} size={20} />
              {running
                ? (busyAction === 'pause' ? 'Pausing…' : 'Pause')
                : (busyAction === 'resume' ? 'Resuming…' : 'Resume')}
            </button>
            <div className="focus-secondary-controls">
              <button type="button" className="btn btn-secondary" onClick={openStopFlow}>
                <Icon name="stop" size={17} />
                Stop for now
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowCompleteConfirm(true)}
                disabled={busyAction === 'complete'}
              >
                <Icon name="check" size={17} />
                Task completed
              </button>
            </div>
          </div>

          <p className="focus-gentle-note">
            The timer counts up, so you&rsquo;re never racing a countdown.
            <br />
            <strong>Stop for now</strong> keeps the task open. <strong>Task completed</strong> finishes it and records your time.
          </p>
        </main>

        <ConfirmDialog
          open={showCompleteConfirm}
          title="Mark this task as complete?"
          confirmLabel={busyAction === 'complete' ? 'Completing…' : 'Yes, task completed'}
          cancelLabel="Keep studying"
          onConfirm={handleCompleteConfirm}
          onCancel={() => setShowCompleteConfirm(false)}
        >
          <p>
            We&rsquo;ll close this study session, record the time you&rsquo;ve spent, and mark
            {' '}<strong>{sessionTask?.title ?? activeTimer.taskTitle}</strong> as complete.
          </p>
        </ConfirmDialog>
      </div>
    )
  }

  if (otherActiveSession) {
    return (
      <div className="flow-shell">
        <ScreenTopBar onBack={onExit} backLabel="Today" onClose={onExit} closeLabel="Back to today" />
        <main className="flow-content">
          <div className="flow-heading">
            <p className="eyebrow">Focus mode</p>
            <h1>One session at a time.</h1>
            <p className="flow-description">
              A study session is already {activeTimer.status === 'PAUSED' ? 'paused' : 'running'} for {activeTimer.taskTitle}.
              Finish or pause that session before starting another.
            </p>
          </div>
          <div className="focus-recover-card">
            <div>
              <p className="eyebrow">{activeTimer.status === 'PAUSED' ? 'Paused session' : 'Running session'}</p>
              <h2>{activeTimer.taskTitle}</h2>
              <p className="timer-clock small" aria-label="Elapsed study time">{formatClock(timerElapsed)}</p>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => onSwitchFocus(activeTimer.taskId)}>
              <Icon name="timer" size={18} />
              Return to active session
            </button>
          </div>
        </main>
      </div>
    )
  }

  if (!selectedTask) {
    return (
      <div className="flow-shell">
        <ScreenTopBar onBack={onExit} backLabel="Today" onClose={onExit} closeLabel="Back to today" />
        <main className="flow-content">
          <EmptyState
            icon="book"
            title="This task isn&rsquo;t available anymore."
            action={(
              <button type="button" className="btn btn-primary" onClick={onExit}>
                Return to today
              </button>
            )}
          >
            It may have been removed, or it&rsquo;s no longer on your list.
          </EmptyState>
        </main>
      </div>
    )
  }

  if (['COMPLETED', 'CANCELLED'].includes(selectedTask.status)) {
    return (
      <div className="flow-shell">
        <ScreenTopBar onBack={onExit} backLabel="Today" onClose={onExit} closeLabel="Back to today" />
        <main className="flow-content">
          <EmptyState
            icon="check"
            title={selectedTask.status === 'COMPLETED' ? 'This task is already complete.' : 'This task is cancelled.'}
            action={(
              <button type="button" className="btn btn-primary" onClick={onExit}>
                Return to today
              </button>
            )}
          >
            {selectedTask.title}
          </EmptyState>
        </main>
      </div>
    )
  }

  return (
    <div className="flow-shell focus-ready-shell">
      <ScreenTopBar onBack={onExit} backLabel="Back" onClose={onExit} closeLabel="Leave focus" />
      <main className="focus-ready">
        <div className="focus-ready-head">
          {selectedTask.priority && <PriorityBadge priority={selectedTask.priority} />}
          <p className="eyebrow">Focus mode</p>
          <h1>{selectedTask.title}</h1>
          <div className="focus-ready-meta">
            <span><Icon name="clock" size={16} /> {formatMinutes(remainingReference)} planned</span>
            {selectedTask.deadlineDate && <DeadlineSummary task={selectedTask} />}
          </div>
        </div>

        <div className="focus-ready-art" aria-hidden="true">
          <span className="ready-ring" />
          <span className="ready-center"><Icon name="timer" size={42} /></span>
        </div>

        <p className="focus-gentle-note">
          Let&rsquo;s begin with this one. The timer counts up at your pace — you can pause or stop whenever you need.
        </p>

        {selectedTask.description && (
          <div className="focus-task-note">
            <p className="eyebrow">Your notes</p>
            <p>{selectedTask.description}</p>
          </div>
        )}

        <div className="focus-actions-stack">
          <button
            type="button"
            className="btn btn-primary btn-large btn-block"
            onClick={handleStart}
            disabled={starting}
          >
            <Icon name="play" size={19} />
            {starting ? 'Starting your session…' : 'Start studying'}
          </button>
          <button type="button" className="btn btn-quiet btn-block" onClick={onExit}>
            Not right now
          </button>
        </div>
      </main>
    </div>
  )
}
