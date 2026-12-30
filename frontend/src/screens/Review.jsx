import { useEffect, useMemo, useState } from 'react'
import { Icon } from '../components/Icon.jsx'
import {
  EmptyState,
  FlowHeading,
  InlineNotice,
  PriorityBadge,
  ScreenTopBar,
  StepProgress,
} from '../components/ui.jsx'
import {
  formatDate,
  formatMinutes,
  formatShortDate,
  formatTimeLabel,
  formatWeekday,
} from '../lib/format.js'

function buildBeforeMap(sessions) {
  const map = {}
  for (const session of sessions ?? []) {
    if (session.type !== 'STUDY' || !session.taskId || session.status === 'SKIPPED') continue
    const range = `${formatTimeLabel(session.startTime)} – ${formatTimeLabel(session.endTime)}`
    map[session.taskId] = map[session.taskId] ? `${map[session.taskId]} · ${range}` : range
  }
  return map
}

function ProposalCard({ proposal, beforeMap, fromDate, tasks, displacedByTitle }) {
  const before = proposal.originalDate
    ? `${formatWeekday(proposal.originalDate)} ${formatShortDate(proposal.originalDate)}`
    : beforeMap[proposal.taskId] ?? `Not scheduled on ${formatShortDate(fromDate)}`
  const afterDate = `${formatWeekday(proposal.proposedDate)} ${formatShortDate(proposal.proposedDate)}`
  const after = `${afterDate} · ${formatTimeLabel(proposal.startTimeLocal)} – ${formatTimeLabel(proposal.endTimeLocal)}`
  const sourceTask = tasks.find((task) => task.id === proposal.taskId)
  const displacedTask = proposal.displacedByTaskId
    ? (tasks.find((task) => task.id === proposal.displacedByTaskId)?.title ?? displacedByTitle)
    : null

  return (
    <article className="proposal-card">
      <div className="proposal-head">
        <h3>{proposal.title}</h3>
        <div className="proposal-tags">
          {proposal.priority && <PriorityBadge priority={proposal.priority} />}
          <span className="duration-tag">{proposal.durationMinutes} min</span>
        </div>
      </div>
      <div className="before-after">
        <div className="before-after-row">
          <span className="ba-label">Before</span>
          <span className="ba-value muted">{before}</span>
        </div>
        <span className="ba-arrow" aria-hidden="true"><Icon name="arrowRight" size={16} /></span>
        <div className="before-after-row after">
          <span className="ba-label">After</span>
          <span className="ba-value">{after}</span>
        </div>
      </div>
      <p className="proposal-reason">
        {proposal.displacedByTaskId
          ? `Moved to make room for ${displacedTask ?? 'a more urgent task'}.`
          : proposal.reason}
      </p>
      {sourceTask?.deadlineDate && (
        <p className="proposal-deadline">
          Deadline: {formatShortDate(sourceTask.deadlineDate)}
          {sourceTask.deadlineTime ? ` at ${formatTimeLabel(sourceTask.deadlineTime)}` : ' at 11:59 PM'}
        </p>
      )}
    </article>
  )
}

export function Review({
  date,
  tasks,
  schedule,
  onBack,
  onPropose,
  onApply,
  onUpdateRemaining,
  onOpenPlan,
}) {
  const openTasks = useMemo(
    () => tasks.filter((task) => ['PENDING', 'IN_PROGRESS'].includes(task.status)),
    [tasks],
  )
  const plannedSessions = useMemo(
    () => (schedule?.sessions ?? []).filter((session) => (
      session.type === 'STUDY' && session.taskId && session.status !== 'SKIPPED'
    )),
    [schedule?.sessions],
  )
  const plannedTaskIds = useMemo(
    () => [...new Set(plannedSessions.map((session) => session.taskId))],
    [plannedSessions],
  )

  const [selectedIds, setSelectedIds] = useState(() => {
    const openIds = new Set(openTasks.map((task) => task.id))
    const unfinishedPlanned = plannedSessions
      .filter((session) => !['COMPLETED', 'CANCELLED'].includes(session.taskStatus))
      .map((session) => session.taskId)
      .filter((taskId) => openIds.has(taskId))
    if (plannedSessions.length > 0) return new Set(unfinishedPlanned)
    return new Set(openTasks.map((task) => task.id))
  })
  const [step, setStep] = useState(1)
  const [result, setResult] = useState(null)
  const [beforeMap, setBeforeMap] = useState({})
  const [loadingPropose, setLoadingPropose] = useState(false)
  const [loadingApply, setLoadingApply] = useState(false)
  const [errorNote, setErrorNote] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [remainingDraft, setRemainingDraft] = useState('')
  const [savingRemainingId, setSavingRemainingId] = useState(null)
  const [remainingNote, setRemainingNote] = useState('')

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [step])

  function toggleTask(taskId) {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      return next
    })
    setErrorNote('')
  }

  function startEditingRemaining(task) {
    setEditingId(task.id)
    setRemainingDraft(String(task.remainingMinutes ?? 0))
    setRemainingNote('')
  }

  async function saveRemaining(task) {
    const minutes = Number(remainingDraft)
    if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) {
      setErrorNote('Enter how many minutes are left between 0 and 1440.')
      return
    }
    setSavingRemainingId(task.id)
    setErrorNote('')
    const updated = await onUpdateRemaining(task.id, Math.round(minutes))
    setSavingRemainingId(null)
    if (updated) {
      setEditingId(null)
      setRemainingNote(`Remaining time for ${task.title} updated to ${formatMinutes(updated.remainingMinutes)}.`)
    }
  }

  async function handlePropose() {
    const ids = [...selectedIds].filter((id) => openTasks.some((task) => task.id === id))
    if (!ids.length) {
      setErrorNote('Choose at least one task to carry forward.')
      return
    }
    setLoadingPropose(true)
    setErrorNote('')
    const proposal = await onPropose(ids)
    setLoadingPropose(false)
    if (!proposal) return
    setBeforeMap(buildBeforeMap(schedule?.sessions ?? []))
    setResult(proposal)
    setStep(2)
  }

  async function handleApply() {
    const ids = [...selectedIds].filter((id) => openTasks.some((task) => task.id === id))
    setLoadingApply(true)
    setErrorNote('')
    const applied = await onApply(ids)
    setLoadingApply(false)
    if (!applied) return
    setResult(applied)
    setStep(3)
  }

  if (openTasks.length === 0 && step === 1) {
    return (
      <div className="flow-shell">
        <ScreenTopBar onBack={onBack} backLabel="Today" onClose={onBack} closeLabel="Close daily review" />
        <main className="flow-content">
          <FlowHeading
            eyebrow={formatDate(date)}
            title="Daily review"
            description="A gentle check-in to carry unfinished work forward."
          />
          <EmptyState
            icon="check"
            title="Nothing to carry forward."
            action={(
              <button type="button" className="btn btn-primary" onClick={onBack}>
                Return to today
              </button>
            )}
          >
            There are no unfinished tasks on your list right now. Enjoy the breathing room.
          </EmptyState>
        </main>
      </div>
    )
  }

  const proposals = result?.proposals ?? []
  const displaced = result?.displacedProposals ?? []
  const conflicts = result?.conflicts ?? []
  const hasMoves = proposals.length > 0 || displaced.length > 0

  return (
    <div className="flow-shell">
      <ScreenTopBar
        onBack={step === 1 ? onBack : () => { setStep(1); setErrorNote('') }}
        backLabel={step === 1 ? 'Today' : 'Back'}
        onClose={onBack}
        closeLabel="Close daily review"
      />
      <main className="flow-content flow-content-wide">
        <StepProgress current={step} total={3} label="Review step" />

        {step === 1 && (
          <>
            <FlowHeading
              eyebrow={formatDate(date)}
              title="Let&rsquo;s find a new time"
              description="These tasks weren&rsquo;t finished on this day. Check how much time is left, then choose what to carry forward. Nothing moves until you confirm."
            />
            <section className="flow-section">
              {remainingNote && (
                <InlineNotice tone="success" onDismiss={undefined}>
                  <p>{remainingNote}</p>
                </InlineNotice>
              )}
              <div className="selection-toolbar">
                <span>{selectedIds.size} of {openTasks.length} selected</span>
                <div className="toolbar-actions">
                  <button
                    type="button"
                    className="text-action"
                    onClick={() => setSelectedIds(new Set(openTasks.map((task) => task.id)))}
                  >
                    Select all
                  </button>
                  <button type="button" className="text-action" onClick={() => setSelectedIds(new Set())}>
                    Clear
                  </button>
                </div>
              </div>

              <div className="select-list">
                {openTasks.map((task) => {
                  const checked = selectedIds.has(task.id)
                  const blocks = plannedSessions.filter((session) => session.taskId === task.id)
                  const locked = blocks.some((session) => session.locked)
                  const wasPlanned = plannedTaskIds.includes(task.id)
                  const editing = editingId === task.id
                  return (
                    <div key={task.id} className={`review-task ${checked ? 'is-selected' : ''}`}>
                      <label className="review-task-select">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleTask(task.id)}
                        />
                        <span className="checkbox-mark" aria-hidden="true">
                          {checked && <Icon name="check" size={13} />}
                        </span>
                        <span className="review-task-body">
                          <strong>{task.title}</strong>
                          <span className="select-card-meta">
                            <PriorityBadge priority={task.priority} />
                            <span>Planned {formatMinutes(task.estimatedMinutes)}</span>
                            <span>Studied {formatMinutes(task.actualMinutes)}</span>
                            <span>{formatMinutes(task.remainingMinutes)} left</span>
                          </span>
                          {task.deadlineDate && (
                            <span className={`review-deadline ${task.isOverdue ? 'is-overdue' : ''}`}>
                              <Icon name="calendar" size={13} />
                              Due {formatShortDate(task.deadlineDate)}
                              {task.deadlineTime ? ` at ${formatTimeLabel(task.deadlineTime)}` : ' at 11:59 PM'}
                              {task.isOverdue ? ' · overdue' : ''}
                            </span>
                          )}
                          {wasPlanned ? (
                            <span className="review-block-note">
                              {blocks.length > 0
                                ? `Today: ${blocks.map((block) => `${formatTimeLabel(block.startTime)}–${formatTimeLabel(block.endTime)}`).join(', ')}`
                                : 'Planned for today'}
                              {locked && (
                                <span className="meta-chip"><Icon name="lock" size={12} /> Locked in plan</span>
                              )}
                            </span>
                          ) : (
                            <span className="review-block-note">Not scheduled on this day</span>
                          )}
                        </span>
                      </label>

                      <div className="review-task-extra">
                        {editing ? (
                          <div className="inline-remaining-edit">
                            <label className="field compact-field" htmlFor={`remaining-${task.id}`}>
                              <span>Minutes still needed</span>
                              <div className="input-with-unit narrow">
                                <input
                                  id={`remaining-${task.id}`}
                                  type="number"
                                  min="0"
                                  max="1440"
                                  value={remainingDraft}
                                  onChange={(event) => setRemainingDraft(event.target.value)}
                                />
                                <span>min</span>
                              </div>
                            </label>
                            <div className="inline-form-actions">
                              <button
                                type="button"
                                className="btn btn-primary btn-small"
                                onClick={() => saveRemaining(task)}
                                disabled={savingRemainingId === task.id}
                              >
                                {savingRemainingId === task.id ? 'Saving…' : 'Save time'}
                              </button>
                              <button type="button" className="btn btn-quiet btn-small" onClick={() => setEditingId(null)}>
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="text-action"
                            onClick={() => startEditingRemaining(task)}
                          >
                            <Icon name="edit" size={14} />
                            Adjust remaining time
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              {errorNote && <p className="field-error" role="alert">{errorNote}</p>}
              <p className="gentle-note">
                <Icon name="info" size={16} />
                We look for suitable times over the next few days, considering deadlines, priority, locked blocks, and your availability. You&rsquo;ll see every suggestion before anything changes.
              </p>
            </section>
          </>
        )}

        {step === 2 && result && (
          <>
            <FlowHeading
              eyebrow="Proposed changes"
              title={hasMoves ? 'Here\u2019s what we suggest.' : 'Let\u2019s check what blocked the move.'}
              description={result.message}
            />
            <section className="flow-section">
              {proposals.length > 0 && (
                <div className="proposal-section">
                  <h2>Carried forward ({proposals.length})</h2>
                  <div className="proposal-list">
                    {proposals.map((proposal, index) => (
                      <ProposalCard
                        key={`${proposal.taskId}-${proposal.proposedDate}-${index}`}
                        proposal={proposal}
                        beforeMap={beforeMap}
                        fromDate={date}
                        tasks={tasks}
                      />
                    ))}
                  </div>
                </div>
              )}

              {displaced.length > 0 && (
                <div className="proposal-section">
                  <h2>Also moved to make room ({displaced.length})</h2>
                  <p className="muted-copy">
                    These flexible blocks were moved so more urgent work has a valid slot. Locked blocks, tasks already in progress, and deadline-critical work are never moved automatically.
                  </p>
                  <div className="proposal-list">
                    {displaced.map((proposal, index) => (
                      <ProposalCard
                        key={`displaced-${proposal.taskId}-${proposal.proposedDate}-${index}`}
                        proposal={proposal}
                        beforeMap={beforeMap}
                        fromDate={date}
                        tasks={tasks}
                        displacedByTitle={proposals.find((item) => item.taskId === proposal.displacedByTaskId)?.title}
                      />
                    ))}
                  </div>
                </div>
              )}

              {conflicts.length > 0 && (
                <div className="conflict-section">
                  <h2>Needs your attention ({conflicts.length})</h2>
                  <div className="conflict-list">
                    {conflicts.map((item, index) => (
                      <div className="conflict-card" key={`${item.taskId ?? item.title}-${index}`}>
                        <span className="notice-icon warning" aria-hidden="true"><Icon name="alert" size={18} /></span>
                        <div>
                          <strong>{item.title}</strong>
                          <p>{item.message}</p>
                          <p className="conflict-hint">
                            You can adjust the remaining time, update the deadline from Task details, or unlock the block in your plan, then try again.
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!hasMoves && conflicts.length === 0 && (
                <EmptyState icon="info" title="Nothing to move right now.">
                  {result.message || 'The tasks you chose don\u2019t need a new block.'}
                </EmptyState>
              )}

              {errorNote && <p className="field-error" role="alert">{errorNote}</p>}
            </section>
          </>
        )}

        {step === 3 && result && (
          <>
            <FlowHeading
              eyebrow="Plan updated"
              title="Your plan has been updated."
              description={result.message ?? 'You can adjust individual blocks whenever you like.'}
            />
            <section className="flow-section">
              <div className="applied-card">
                <span className="completion-icon" aria-hidden="true"><Icon name="check" size={24} /></span>
                <div>
                  <h2>{result.appliedCount ?? proposals.length} change{(result.appliedCount ?? proposals.length) === 1 ? '' : 's'} added to future plans</h2>
                  <p>Today&rsquo;s unfinished tasks are still on your list until you complete them. Your new blocks are ready in the days ahead.</p>
                </div>
              </div>

              {hasMoves && (
                <div className="proposal-list">
                  {[...proposals, ...displaced].map((proposal, index) => (
                    <ProposalCard
                      key={`applied-${proposal.taskId}-${proposal.proposedDate}-${index}`}
                      proposal={proposal}
                      beforeMap={beforeMap}
                      fromDate={date}
                      tasks={tasks}
                      displacedByTitle={proposals.find((item) => item.taskId === proposal.displacedByTaskId)?.title}
                    />
                  ))}
                </div>
              )}

              {conflicts.length > 0 && (
                <InlineNotice tone="warning" title="Some tasks still need a time">
                  <ul className="compact-list">
                    {conflicts.map((item, index) => (
                      <li key={`${item.taskId ?? item.title}-${index}`}>
                        <strong>{item.title}</strong>: {item.message}
                      </li>
                    ))}
                  </ul>
                </InlineNotice>
              )}
            </section>
          </>
        )}

        <footer className="sticky-action-bar">
          <div className="sticky-action-inner">
            {step === 1 && (
              <button
                type="button"
                className="btn btn-primary btn-grow"
                onClick={handlePropose}
                disabled={loadingPropose || openTasks.length === 0}
              >
                {loadingPropose ? 'Looking for suitable times…' : 'Find new times'}
                {!loadingPropose && <Icon name="arrowRight" size={18} />}
              </button>
            )}

            {step === 2 && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => { setStep(1); setErrorNote('') }}
                >
                  Back to adjust
                </button>
                {hasMoves ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-grow"
                    onClick={handleApply}
                    disabled={loadingApply}
                  >
                    {loadingApply ? 'Updating your plan…' : 'Apply these changes'}
                    {!loadingApply && <Icon name="check" size={18} />}
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary btn-grow" onClick={onBack}>
                    Return to today
                  </button>
                )}
              </>
            )}

            {step === 3 && (
              <>
                {onOpenPlan && (
                  <button type="button" className="btn btn-secondary" onClick={onOpenPlan}>
                    Open plan
                  </button>
                )}
                <button type="button" className="btn btn-primary btn-grow" onClick={onBack}>
                  Return to today
                </button>
              </>
            )}
          </div>
        </footer>
      </main>
    </div>
  )
}
