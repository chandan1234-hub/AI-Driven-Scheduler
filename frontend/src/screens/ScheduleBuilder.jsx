import { useEffect, useMemo, useState } from 'react'
import { Icon } from '../components/Icon.jsx'
import {
  DeadlineSummary,
  EmptyState,
  FlowHeading,
  PriorityBadge,
  ScreenTopBar,
  StatusLabel,
  StepProgress,
} from '../components/ui.jsx'
import {
  PRIORITIES,
  formatDate,
  formatMinutes,
  formatTimeLabel,
  timeToMinutes,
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

function buildTimelineItems(sessions) {
  const sorted = [...sessions].sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime))
  const items = []
  let previous = null
  for (const session of sorted) {
    if (previous) {
      const gap = timeToMinutes(session.startTime) - timeToMinutes(previous.endTime)
      if (gap >= 5) {
        items.push({
          id: `free-${previous.id}-${session.id}`,
          type: 'FREE',
          startTime: previous.endTime,
          endTime: session.startTime,
          durationMinutes: gap,
        })
      }
    }
    items.push(session)
    previous = session
  }
  return items
}

export function ScheduleBuilder({
  date,
  tasks,
  schedule,
  activeTimer,
  availabilityForm,
  setAvailabilityForm,
  prefForm,
  onGenerate,
  onUpdateBlock,
  onExplain,
  onOpenFocus,
  onAddTask,
  onExit,
}) {
  const activeTasks = tasks.filter((task) => ['PENDING', 'IN_PROGRESS'].includes(task.status))
  const hasExistingSchedule = Boolean(schedule?.scheduleId)
  const [openedAtReview] = useState(hasExistingSchedule)
  const [step, setStep] = useState(hasExistingSchedule ? 5 : 1)

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [step])
  const [selectedIds, setSelectedIds] = useState(() => new Set(activeTasks.map((task) => task.id)))
  const [planPrefs, setPlanPrefs] = useState(() => ({
    focusMinutes: String(prefForm.focusMinutes ?? 45),
    allowSplitTasks: prefForm.allowSplitTasks !== false,
  }))
  const [stepError, setStepError] = useState('')
  const [generating, setGenerating] = useState(false)
  const [genError, setGenError] = useState('')
  const [planNote, setPlanNote] = useState(hasExistingSchedule ? '' : '')
  const [planNoteSource, setPlanNoteSource] = useState('')
  const [explaining, setExplaining] = useState(false)
  const [editingBlockId, setEditingBlockId] = useState(null)
  const [blockEdit, setBlockEdit] = useState({ startTime: '', durationMinutes: '', priority: 'MEDIUM' })
  const [busyBlockId, setBusyBlockId] = useState(null)

  const timelineItems = useMemo(
    () => buildTimelineItems(schedule?.sessions ?? []),
    [schedule?.sessions],
  )
  const openMinutes = openMinutesFor(schedule)

  function toggleTask(taskId) {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      return next
    })
    setStepError('')
  }

  function selectAllTasks() {
    setSelectedIds(new Set(activeTasks.map((task) => task.id)))
    setStepError('')
  }

  function clearTaskSelection() {
    setSelectedIds(new Set())
    setStepError('')
  }

  function updateAvailability(field, value) {
    setAvailabilityForm((current) => ({ ...current, [field]: value }))
    setStepError('')
  }

  function addUnavailableRange() {
    setAvailabilityForm((current) => ({
      ...current,
      unavailableRanges: [...current.unavailableRanges, { startTime: '', endTime: '' }],
    }))
  }

  function updateUnavailableRange(index, field, value) {
    setAvailabilityForm((current) => ({
      ...current,
      unavailableRanges: current.unavailableRanges.map((range, rangeIndex) => (
        rangeIndex === index ? { ...range, [field]: value } : range
      )),
    }))
  }

  function removeUnavailableRange(index) {
    setAvailabilityForm((current) => ({
      ...current,
      unavailableRanges: current.unavailableRanges.filter((_, rangeIndex) => rangeIndex !== index),
    }))
  }

  const availabilityMinutes = Math.max(
    0,
    timeToMinutes(availabilityForm.endTime)
    - timeToMinutes(availabilityForm.startTime)
    - availabilityForm.unavailableRanges.reduce((total, range) => {
      if (!range.startTime || !range.endTime) return total
      const span = timeToMinutes(range.endTime) - timeToMinutes(range.startTime)
      return total + (span > 0 ? span : 0)
    }, 0),
  )

  function validateStep(currentStep) {
    if (currentStep === 1 && selectedIds.size === 0) {
      return 'Choose at least one task to include in your plan.'
    }
    if (currentStep === 2) {
      if (!availabilityForm.startTime || !availabilityForm.endTime) {
        return 'Add a start and end time for this day.'
      }
      if (timeToMinutes(availabilityForm.endTime) <= timeToMinutes(availabilityForm.startTime)) {
        return 'The end time needs to be after the start time.'
      }
      if (Number(availabilityForm.preferredBreakMinutes) < 0 || Number(availabilityForm.preferredBreakMinutes) > 60) {
        return 'Choose a break between 0 and 60 minutes.'
      }
      for (const range of availabilityForm.unavailableRanges) {
        if ((range.startTime && !range.endTime) || (!range.startTime && range.endTime)) {
          return 'Complete both times for each unavailable period, or remove it.'
        }
        if (range.startTime && range.endTime && timeToMinutes(range.endTime) <= timeToMinutes(range.startTime)) {
          return 'Each unavailable period needs an end time after its start time.'
        }
      }
    }
    if (currentStep === 3) {
      const focus = Number(planPrefs.focusMinutes)
      if (!Number.isFinite(focus) || focus < 5 || focus > 180) {
        return 'Choose a focus session between 5 and 180 minutes.'
      }
    }
    return ''
  }

  function goNext() {
    const message = validateStep(step)
    if (message) {
      setStepError(message)
      return
    }
    setStepError('')
    if (step === 3) {
      runGenerate()
      return
    }
    setStep((current) => current + 1)
  }

  function handleBack() {
    if (step === 4) return
    if (step === 1) {
      onExit()
      return
    }
    if (step === 5) {
      if (openedAtReview) onExit()
      else setStep(1)
      return
    }
    setStep((current) => current - 1)
    setStepError('')
  }

  async function runGenerate() {
    setStep(4)
    setGenerating(true)
    setGenError('')
    setPlanNote('')
    const result = await onGenerate({
      taskIds: [...selectedIds],
      availability: availabilityForm,
      planPrefs: {
        focusMinutes: Number(planPrefs.focusMinutes),
        allowSplitTasks: planPrefs.allowSplitTasks,
        breakMinutes: Number(availabilityForm.preferredBreakMinutes),
        includeBufferTime: availabilityForm.includeBufferTime,
      },
    })
    setGenerating(false)
    if (!result) {
      setGenError('We couldn\u2019t build the plan just now. Check your availability and try again.')
      return
    }
    setPlanNote(result.explanation ?? 'Your study plan is ready for today.')
    setPlanNoteSource('generated')
    setStep(5)
  }

  async function handleExplain() {
    if (!schedule?.scheduleId) return
    setExplaining(true)
    const result = await onExplain(schedule.scheduleId)
    setExplaining(false)
    if (result) {
      setPlanNote(result.explanation ?? '')
      setPlanNoteSource(result.source ?? 'ai')
    }
  }

  function startEditBlock(session) {
    setEditingBlockId(session.id)
    setBlockEdit({
      startTime: session.startTime,
      durationMinutes: String(session.durationMinutes),
      priority: session.taskPriority ?? 'MEDIUM',
    })
  }

  async function handleSaveBlock(event, session) {
    event.preventDefault()
    setBusyBlockId(session.id)
    const updated = await onUpdateBlock(session.id, {
      startTime: blockEdit.startTime,
      durationMinutes: Number(blockEdit.durationMinutes),
      ...(session.taskId ? { priority: blockEdit.priority } : {}),
    })
    setBusyBlockId(null)
    if (updated) setEditingBlockId(null)
  }

  async function handleToggleLock(session) {
    setBusyBlockId(session.id)
    await onUpdateBlock(session.id, { locked: !session.locked })
    setBusyBlockId(null)
  }

  async function handleRemoveBlock(session) {
    setBusyBlockId(session.id)
    await onUpdateBlock(session.id, { remove: true })
    setBusyBlockId(null)
  }

  const stepTitle = {
    1: 'Choose what to include',
    2: 'Confirm this day\u2019s availability',
    3: 'Focus and break rhythm',
    4: 'Organizing your study time\u2026',
    5: 'Your study plan',
  }
  const stepDescription = {
    1: 'Pick the tasks you\u2019d like to plan for this day. Completed and cancelled tasks are left out.',
    2: 'This is a one-day override. Your usual weekly availability stays as it is.',
    3: 'Adjust the rhythm for this plan only. Your saved defaults stay unchanged.',
    4: 'We\u2019re fitting sessions around your availability, deadlines, and breaks.',
    5: 'Review the timeline before you return to Today. You can adjust individual blocks here too.',
  }

  return (
    <div className="flow-shell">
      <ScreenTopBar
        onBack={handleBack}
        backLabel={step === 1 ? 'Today' : 'Back'}
        onClose={onExit}
        closeLabel="Close schedule builder"
      />
      <main className="flow-content flow-content-wide">
        <StepProgress current={Math.min(step, 5)} total={5} label="Step" />
        <FlowHeading
          eyebrow={formatDate(date)}
          title={stepTitle[step]}
          description={stepDescription[step]}
        />

        {step === 1 && (
          <section className="flow-section">
            {activeTasks.length === 0 ? (
              <EmptyState
                icon="book"
                title="No tasks to plan yet."
                action={(
                  <button type="button" className="btn btn-primary" onClick={onAddTask}>
                    <Icon name="plus" size={18} />
                    Add a task
                  </button>
                )}
              >
                Add at least one unfinished task and come back to shape your day.
              </EmptyState>
            ) : (
              <>
                <div className="selection-toolbar">
                  <span>{selectedIds.size} of {activeTasks.length} selected</span>
                  <div className="toolbar-actions">
                    <button type="button" className="text-action" onClick={selectAllTasks}>Select all</button>
                    <button type="button" className="text-action" onClick={clearTaskSelection}>Clear</button>
                  </div>
                </div>
                <div className="select-list">
                  {activeTasks.map((task) => {
                    const checked = selectedIds.has(task.id)
                    return (
                      <label key={task.id} className={`select-card ${checked ? 'is-selected' : ''}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleTask(task.id)}
                        />
                        <span className="checkbox-mark" aria-hidden="true">
                          {checked && <Icon name="check" size={13} />}
                        </span>
                        <span className="select-card-body">
                          <strong>{task.title}</strong>
                          <span className="select-card-meta">
                            <PriorityBadge priority={task.priority} />
                            <span>{task.remainingMinutes} min left</span>
                            {task.category && <span>{task.category}</span>}
                          </span>
                          {task.deadlineDate && <DeadlineSummary task={task} />}
                        </span>
                      </label>
                    )
                  })}
                </div>
              </>
            )}
            {stepError && <p className="field-error" role="alert">{stepError}</p>}
          </section>
        )}

        {step === 2 && (
          <section className="flow-section">
            <div className="form-card">
              <div className="form-grid two-col">
                <label className="field">
                  <span>Available from</span>
                  <input
                    type="time"
                    required
                    value={availabilityForm.startTime}
                    onChange={(event) => updateAvailability('startTime', event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Available until</span>
                  <input
                    type="time"
                    required
                    value={availabilityForm.endTime}
                    onChange={(event) => updateAvailability('endTime', event.target.value)}
                  />
                </label>
              </div>
              <p className="field-hint">
                {availabilityMinutes > 0
                  ? `${formatMinutes(availabilityMinutes)} available on this day before breaks and unavailable periods.`
                  : 'Add the hours you\u2019re free to study on this day.'}
              </p>
            </div>

            <div className="form-card">
              <label className="field">
                <span>Break between sessions <small>minutes</small></span>
                <div className="input-with-unit narrow">
                  <input
                    type="number"
                    min="0"
                    max="60"
                    value={availabilityForm.preferredBreakMinutes}
                    onChange={(event) => updateAvailability('preferredBreakMinutes', event.target.value)}
                  />
                  <span>min</span>
                </div>
              </label>
            </div>

            <div className="form-card">
              <div className="block-head">
                <div>
                  <h2>Unavailable periods <span className="optional-tag">optional</span></h2>
                  <p>Classes, work, or fixed commitments we should plan around.</p>
                </div>
                <button type="button" className="btn btn-secondary btn-small" onClick={addUnavailableRange}>
                  <Icon name="plus" size={15} />
                  Add period
                </button>
              </div>
              {availabilityForm.unavailableRanges.length === 0 ? (
                <p className="muted-copy">No unavailable periods for this day.</p>
              ) : (
                <div className="unavailable-list">
                  {availabilityForm.unavailableRanges.map((range, index) => (
                    <div className="unavailable-row" key={index}>
                      <input
                        type="time"
                        aria-label={`Unavailable from ${index + 1}`}
                        value={range.startTime}
                        onChange={(event) => updateUnavailableRange(index, 'startTime', event.target.value)}
                      />
                      <span aria-hidden="true">to</span>
                      <input
                        type="time"
                        aria-label={`Unavailable until ${index + 1}`}
                        value={range.endTime}
                        onChange={(event) => updateUnavailableRange(index, 'endTime', event.target.value)}
                      />
                      <button
                        type="button"
                        className="icon-button subtle"
                        aria-label={`Remove unavailable period ${index + 1}`}
                        onClick={() => removeUnavailableRange(index)}
                      >
                        <Icon name="close" size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {stepError && <p className="field-error" role="alert">{stepError}</p>}
          </section>
        )}

        {step === 3 && (
          <section className="flow-section">
            <div className="form-card">
              <h2>Focus session</h2>
              <p className="muted-copy">How long each study block should be in this plan.</p>
              <div className="segmented-options" role="group" aria-label="Focus session length">
                {[25, 45, 60].map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    className={`segment-button ${Number(planPrefs.focusMinutes) === minutes ? 'is-selected' : ''}`}
                    aria-pressed={Number(planPrefs.focusMinutes) === minutes}
                    onClick={() => setPlanPrefs((current) => ({ ...current, focusMinutes: String(minutes) }))}
                  >
                    {minutes} min
                  </button>
                ))}
              </div>
              <label className="field compact-field">
                <span>Custom focus length <small>minutes</small></span>
                <div className="input-with-unit">
                  <input
                    type="number"
                    min="5"
                    max="180"
                    value={planPrefs.focusMinutes}
                    onChange={(event) => setPlanPrefs((current) => ({ ...current, focusMinutes: event.target.value }))}
                  />
                  <span>min</span>
                </div>
              </label>
            </div>

            <div className="form-card">
              <h2>Break between sessions</h2>
              <p className="muted-copy">A short pause keeps the next block fresh.</p>
              <div className="segmented-options" role="group" aria-label="Break length">
                {[5, 10, 15].map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    className={`segment-button ${Number(availabilityForm.preferredBreakMinutes) === minutes ? 'is-selected' : ''}`}
                    aria-pressed={Number(availabilityForm.preferredBreakMinutes) === minutes}
                    onClick={() => updateAvailability('preferredBreakMinutes', String(minutes))}
                  >
                    {minutes} min
                  </button>
                ))}
              </div>
              <label className="field compact-field">
                <span>Custom break length <small>minutes</small></span>
                <div className="input-with-unit">
                  <input
                    type="number"
                    min="0"
                    max="60"
                    value={availabilityForm.preferredBreakMinutes}
                    onChange={(event) => updateAvailability('preferredBreakMinutes', event.target.value)}
                  />
                  <span>min</span>
                </div>
              </label>
            </div>

            <div className="form-card">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={planPrefs.allowSplitTasks}
                  onChange={(event) => setPlanPrefs((current) => ({ ...current, allowSplitTasks: event.target.checked }))}
                />
                <span>
                  <strong>Allow longer tasks to be split</strong>
                  <small>Place the task across two sessions if one block isn&rsquo;t enough.</small>
                </span>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={availabilityForm.includeBufferTime}
                  onChange={(event) => updateAvailability('includeBufferTime', event.target.checked)}
                />
                <span>
                  <strong>Keep a little breathing room</strong>
                  <small>Leaves a small buffer between sessions so the plan feels realistic.</small>
                </span>
              </label>
            </div>
            <p className="gentle-note">
              <Icon name="info" size={16} />
              These choices apply to this plan only. Update your usual defaults anytime in Settings.
            </p>
            {stepError && <p className="field-error" role="alert">{stepError}</p>}
          </section>
        )}

        {step === 4 && (
          <section className="flow-section">
            <div className="generating-card">
              {generating || !genError ? (
                <>
                  <span className="loading-orbit large" aria-hidden="true" />
                  <h2>Organizing your study time…</h2>
                  <p>Fitting sessions around your availability, deadlines, and breaks.</p>
                </>
              ) : (
                <>
                  <span className="notice-icon error" aria-hidden="true"><Icon name="alert" size={22} /></span>
                  <h2>The plan didn&rsquo;t come together yet.</h2>
                  <p>{genError}</p>
                  <div className="card-actions">
                    <button type="button" className="btn btn-primary" onClick={runGenerate}>Try again</button>
                    <button type="button" className="btn btn-secondary" onClick={() => { setStep(3); setGenError('') }}>
                      Adjust preferences
                    </button>
                  </div>
                </>
              )}
            </div>
          </section>
        )}

        {step === 5 && (
          <section className="flow-section">
            {!schedule ? (
              <EmptyState
                icon="calendar"
                title="No plan for this day yet."
                action={(
                  <button type="button" className="btn btn-primary" onClick={() => setStep(1)}>
                    Build my schedule
                  </button>
                )}
              >
                Choose your tasks and availability to shape a plan.
              </EmptyState>
            ) : (
              <>
                <div className="plan-summary-card">
                  <div className="plan-summary-top">
                    <div>
                      <p className="eyebrow">Your study plan is ready for today</p>
                      <h2>{formatMinutes(schedule.totalStudyMinutes ?? 0)} of focused study</h2>
                    </div>
                    <span className="plan-date-chip">{formatDate(date)}</span>
                  </div>
                  <div className="plan-summary-stats">
                    <span><Icon name="book" size={15} /> {formatMinutes(schedule.totalStudyMinutes ?? 0)} focus</span>
                    <span><Icon name="clock" size={15} /> {formatMinutes(schedule.totalBreakMinutes ?? 0)} breaks</span>
                    {openMinutes > 0 && <span>{formatMinutes(openMinutes)} left open</span>}
                  </div>
                </div>

                {schedule.warnings?.length > 0 && (
                  <div className="inline-notice notice-warning" role="status">
                    <Icon name="alert" size={18} />
                    <div className="notice-body">
                      <strong>A small adjustment to keep in mind</strong>
                      <div className="notice-copy">
                        {schedule.warnings.map((warning, index) => (
                          <p key={`${warning}-${index}`}>{typeof warning === 'string' ? warning : warning.message ?? 'Part of this plan needed a small adjustment.'}</p>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                <div className="plan-note-card">
                  <div className="plan-note-head">
                    <div>
                      <p className="eyebrow">{planNoteSource === 'ai' ? 'Plan note · suggestion' : 'Plan note'}</p>
                      <p className="plan-note-copy">
                        {planNote || 'Your plan is ready. Review the timeline below and adjust any block if needed.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-quiet btn-small"
                      onClick={handleExplain}
                      disabled={explaining}
                    >
                      <Icon name="sparkles" size={15} />
                      {explaining ? 'Writing a note…' : 'Explain this plan'}
                    </button>
                  </div>
                  {planNoteSource === 'ai' && (
                    <span className="source-tag">Generated explanation · scheduling rules still come from the planner</span>
                  )}
                </div>

                <div className="schedule-timeline" aria-label="Schedule timeline">
                  {timelineItems.length === 0 && (
                    <p className="muted-copy">No sessions are planned for this day yet.</p>
                  )}
                  {timelineItems.map((item) => {
                    if (item.type === 'FREE') {
                      return (
                        <article key={item.id} className="timeline-row is-free">
                          <div className="timeline-time">
                            <span>{formatTimeLabel(item.startTime)}</span>
                            <small>{formatTimeLabel(item.endTime)}</small>
                          </div>
                          <div className="timeline-rail" aria-hidden="true"><span className="timeline-dot free" /></div>
                          <div className="timeline-card free-card">
                            <strong>Free time</strong>
                            <p>{item.durationMinutes} min open · nothing scheduled</p>
                          </div>
                        </article>
                      )
                    }

                    const isBreak = item.type === 'BREAK'
                    const isCompleted = item.taskStatus === 'COMPLETED' || item.status === 'COMPLETED'
                    const isLocked = Boolean(item.locked)
                    const isSkipped = item.status === 'SKIPPED'
                    const isActive = activeTimer && item.taskId && activeTimer.taskId === item.taskId
                    const busy = busyBlockId === item.id
                    const editable = !isLocked && !isSkipped && !isCompleted
                    return (
                      <article
                        key={item.id}
                        className={`timeline-row ${isBreak ? 'is-break' : ''} ${isCompleted ? 'is-completed' : ''} ${isLocked ? 'is-locked' : ''}`}
                      >
                        <div className="timeline-time">
                          <span>{formatTimeLabel(item.startTime)}</span>
                          <small>{formatTimeLabel(item.endTime)}</small>
                        </div>
                        <div className="timeline-rail" aria-hidden="true">
                          <span className="timeline-dot" />
                        </div>
                        <div className="timeline-card">
                          <div className="timeline-card-head">
                            <div>
                              <h3>{isBreak ? 'Break' : (item.title || 'Study block')}</h3>
                              <div className="timeline-meta">
                                {isBreak
                                  ? <span>Take a breath · {item.durationMinutes} min</span>
                                  : (
                                    <>
                                      <span>{item.durationMinutes} min focus</span>
                                      {item.taskPriority && <PriorityBadge priority={item.taskPriority} />}
                                    </>
                                  )}
                                {isLocked && <span className="meta-chip"><Icon name="lock" size={12} /> Locked</span>}
                                {isCompleted && <StatusLabel status="completed" />}
                                {isActive && <StatusLabel status={activeTimer.status === 'PAUSED' ? 'paused' : 'running'} />}
                                {isSkipped && <StatusLabel status="cancelled" label="Set aside" />}
                              </div>
                            </div>
                          </div>

                          {!isSkipped && (
                            <div className="timeline-actions">
                              {!isBreak && item.taskId && !isCompleted && (
                                <button
                                  type="button"
                                  className="btn btn-primary btn-small"
                                  onClick={() => onOpenFocus(item.taskId)}
                                >
                                  <Icon name={isActive ? 'timer' : 'play'} size={15} />
                                  {isActive ? 'Return to focus' : 'Start studying'}
                                </button>
                              )}
                              {editable && (
                                <button
                                  type="button"
                                  className="btn btn-quiet btn-small"
                                  onClick={() => startEditBlock(item)}
                                  disabled={busy}
                                >
                                  <Icon name="edit" size={15} />
                                  Adjust
                                </button>
                              )}
                              {!isCompleted && (
                                <button
                                  type="button"
                                  className="btn btn-quiet btn-small"
                                  onClick={() => handleToggleLock(item)}
                                  disabled={busy}
                                >
                                  <Icon name={isLocked ? 'unlock' : 'lock'} size={15} />
                                  {isLocked ? 'Unlock' : 'Lock'}
                                </button>
                              )}
                              {editable && (
                                <button
                                  type="button"
                                  className="btn btn-quiet btn-small danger-text"
                                  onClick={() => handleRemoveBlock(item)}
                                  disabled={busy}
                                >
                                  Remove
                                </button>
                              )}
                            </div>
                          )}

                          {editingBlockId === item.id && (
                            <form className="block-edit-form" onSubmit={(event) => handleSaveBlock(event, item)}>
                              <div className="form-grid three-col">
                                <label className="field">
                                  <span>Start</span>
                                  <input
                                    type="time"
                                    required
                                    value={blockEdit.startTime}
                                    onChange={(event) => setBlockEdit({ ...blockEdit, startTime: event.target.value })}
                                  />
                                </label>
                                <label className="field">
                                  <span>Minutes</span>
                                  <input
                                    type="number"
                                    min="5"
                                    max="1440"
                                    required
                                    value={blockEdit.durationMinutes}
                                    onChange={(event) => setBlockEdit({ ...blockEdit, durationMinutes: event.target.value })}
                                  />
                                </label>
                                {item.taskId && (
                                  <label className="field">
                                    <span>Priority</span>
                                    <select
                                      value={blockEdit.priority}
                                      onChange={(event) => setBlockEdit({ ...blockEdit, priority: event.target.value })}
                                    >
                                      {PRIORITIES.map((priority) => (
                                        <option key={priority.value} value={priority.value}>{priority.label}</option>
                                      ))}
                                    </select>
                                  </label>
                                )}
                              </div>
                              <div className="inline-form-actions">
                                <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
                                  {busy ? 'Saving…' : 'Save block'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-quiet btn-small"
                                  onClick={() => setEditingBlockId(null)}
                                >
                                  Cancel
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      </article>
                    )
                  })}
                </div>

                {schedule.unscheduledTasks?.length > 0 && (
                  <div className="unscheduled-card">
                    <div className="block-head">
                      <div>
                        <h2>Tasks that didn&rsquo;t fit today</h2>
                        <p>Your list needs a little more time than this day&rsquo;s availability allows. They stay on your list, and you can carry them forward from Daily review.</p>
                      </div>
                    </div>
                    <ul className="unscheduled-list">
                      {schedule.unscheduledTasks.map((task, index) => (
                        <li key={`${task.id ?? task.title}-${index}`}>
                          <strong>{task.title}</strong>
                          <span>{task.message ?? 'It still needs a suitable time.'}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {step !== 4 && (
          <footer className="sticky-action-bar">
            <div className="sticky-action-inner">
              {step === 5 ? (
                <>
                  <button type="button" className="btn btn-secondary" onClick={() => { setStepError(''); setStep(1) }}>
                    Edit schedule
                  </button>
                  <button type="button" className="btn btn-primary btn-grow" onClick={onExit}>
                    <Icon name="check" size={18} />
                    Confirm my schedule
                  </button>
                </>
              ) : (
                <>
                  {step > 1 && (
                    <button type="button" className="btn btn-secondary" onClick={handleBack}>
                      Back
                    </button>
                  )}
                  <button type="button" className="btn btn-primary btn-grow" onClick={goNext} disabled={generating}>
                    {step === 3 ? 'Build my schedule' : 'Continue'}
                    {step < 3 && <Icon name="arrowRight" size={18} />}
                    {step === 3 && <Icon name="sparkles" size={18} />}
                  </button>
                </>
              )}
            </div>
          </footer>
        )}
      </main>
    </div>
  )
}
