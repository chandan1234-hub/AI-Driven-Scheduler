import { useEffect, useMemo, useState } from 'react'
import { Icon } from '../components/Icon.jsx'
import {
  ConfirmDialog,
  DurationSelector,
  FlowHeading,
  PriorityOptions,
  ScreenTopBar,
  StepProgress,
} from '../components/ui.jsx'
import { emptyTask, formatMinutes, formatShortDate, formatTimeLabel } from '../lib/format.js'

function formFromTask(task) {
  if (!task) return emptyTask()
  return {
    title: task.title ?? '',
    description: task.description ?? '',
    estimatedMinutes: String(task.estimatedMinutes ?? 45),
    priority: task.priority ?? 'MEDIUM',
    deadline: task.deadlineDate ?? '',
    deadlineTime: task.deadlineTime ?? '',
    category: task.category ?? '',
  }
}

function deadlinePreview(form) {
  if (!form.deadline) return 'No deadline'
  const date = formatShortDate(form.deadline)
  return form.deadlineTime ? `${date} at ${formatTimeLabel(form.deadlineTime)}` : `${date} at 11:59 PM`
}

export function AddTask({ task, onSave, onSuggest, onExit }) {
  const editing = Boolean(task)
  const initial = useMemo(() => formFromTask(task), [task])
  const [form, setForm] = useState(initial)
  const [step, setStep] = useState(1)
  const [stepError, setStepError] = useState('')
  const [saving, setSaving] = useState(false)
  const [insights, setInsights] = useState(null)
  const [insightsLoading, setInsightsLoading] = useState(false)
  const [savedTask, setSavedTask] = useState(null)
  const [showExitConfirm, setShowExitConfirm] = useState(false)

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [step, savedTask])

  const dirty = useMemo(() => (
    Object.keys(initial).some((key) => String(initial[key] ?? '') !== String(form[key] ?? ''))
  ), [initial, form])

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
    setStepError('')
  }

  function payloadFromForm() {
    return {
      title: form.title.trim(),
      description: form.description.trim() || null,
      estimatedMinutes: Number(form.estimatedMinutes),
      priority: form.priority,
      deadline: form.deadline || null,
      deadlineTime: form.deadlineTime || undefined,
      category: form.category.trim() || null,
    }
  }

  function validateStep(currentStep) {
    if (currentStep === 1) {
      if (!form.title.trim()) return 'Give your task a name so you can recognize it later.'
    }
    if (currentStep === 2) {
      const minutes = Number(form.estimatedMinutes)
      if (!Number.isFinite(minutes) || minutes < 5 || minutes > 1440) {
        return 'Choose a duration between 5 and 1440 minutes.'
      }
    }
    if (currentStep === 3) {
      if (form.deadlineTime && !form.deadline) {
        return 'Add a deadline date, or clear the time to keep this task flexible.'
      }
    }
    return ''
  }

  async function handleSuggest() {
    if (!form.title.trim()) {
      setStepError('Add a task name first, then we can suggest a few steps.')
      return
    }
    setInsightsLoading(true)
    setStepError('')
    const result = await onSuggest({
      title: form.title.trim(),
      notes: form.description.trim() || null,
      category: form.category.trim() || null,
      estimatedMinutes: Number(form.estimatedMinutes) || 45,
    })
    setInsightsLoading(false)
    if (result) setInsights(result)
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (step < 4) {
      const message = validateStep(step)
      if (message) {
        setStepError(message)
        return
      }
      setStep((current) => current + 1)
      return
    }
    setSaving(true)
    setStepError('')
    const saved = await onSave(payloadFromForm(), task?.id)
    setSaving(false)
    if (!saved) return
    if (editing) {
      onExit(saved)
      return
    }
    setSavedTask(saved)
  }

  function handleBack() {
    if (step > 1) {
      setStep((current) => current - 1)
      setStepError('')
      return
    }
    requestExit()
  }

  function requestExit() {
    if (dirty && !savedTask) {
      setShowExitConfirm(true)
      return
    }
    onExit()
  }

  function resetForAnother() {
    setForm(emptyTask())
    setInsights(null)
    setStep(1)
    setStepError('')
    setSavedTask(null)
  }

  if (savedTask) {
    return (
      <div className="flow-shell">
        <ScreenTopBar onClose={onExit} closeLabel="Return to today" />
        <main className="flow-content">
          <section className="completion-state">
            <span className="completion-icon" aria-hidden="true"><Icon name="check" size={28} /></span>
            <p className="eyebrow">Task added</p>
            <h1>{savedTask.title}</h1>
            <p className="flow-description">It&rsquo;s on your list. You can add another task or return to Today whenever you&rsquo;re ready.</p>
            <div className="summary-card">
              <div className="summary-row">
                <span className="summary-label">Planned duration</span>
                <strong>{formatMinutes(savedTask.estimatedMinutes)}</strong>
              </div>
              <div className="summary-row">
                <span className="summary-label">Priority</span>
                <strong>{String(savedTask.priority ?? 'MEDIUM').toLowerCase()}</strong>
              </div>
              <div className="summary-row">
                <span className="summary-label">Deadline</span>
                <strong>{deadlinePreview(form)}</strong>
              </div>
            </div>
          </section>
          <footer className="sticky-action-bar">
            <div className="sticky-action-inner">
              <button type="button" className="btn btn-secondary" onClick={resetForAnother}>
                <Icon name="plus" size={17} />
                Add another task
              </button>
              <button type="button" className="btn btn-primary btn-grow" onClick={onExit}>
                Return to today
              </button>
            </div>
          </footer>
        </main>
      </div>
    )
  }

  const titleByStep = {
    1: 'What would you like to study?',
    2: 'How long do you need?',
    3: 'When does it matter?',
    4: 'Does this look right?',
  }
  const descriptionByStep = {
    1: 'Give it a clear name. Add a few notes if they help you remember the goal.',
    2: 'Pick a duration that feels realistic. We\u2019ll use exactly what you choose.',
    3: 'Priority is required. A deadline is optional, and you can set an exact time.',
    4: 'Check the details before saving. You can change any of them later.',
  }

  return (
    <div className="flow-shell">
      <ScreenTopBar
        onBack={handleBack}
        backLabel="Back"
        onClose={requestExit}
        closeLabel="Close task flow"
      />
      <main className="flow-content">
        <StepProgress current={step} total={4} label="Step" />
        <FlowHeading
          eyebrow={editing ? 'Edit task' : 'Add task'}
          title={titleByStep[step]}
          description={step === 2
            ? 'Pick a duration that feels realistic. We\u2019ll use exactly what you choose.'
            : step === 3
              ? 'Priority is required. A deadline is optional, and you can set an exact time.'
              : descriptionByStep[step]}
        />

        <form className="flow-form" onSubmit={handleSubmit} noValidate>
          {step === 1 && (
            <div className="form-stack">
              <label className="field" htmlFor="task-title">
                <span>Task name</span>
                <input
                  id="task-title"
                  type="text"
                  required
                  maxLength={200}
                  autoFocus
                  placeholder="e.g. Review chapter 4 notes"
                  value={form.title}
                  onChange={(event) => update('title', event.target.value)}
                />
              </label>

              <label className="field" htmlFor="task-notes">
                <span>Notes <small>optional</small></span>
                <textarea
                  id="task-notes"
                  rows={4}
                  maxLength={2000}
                  placeholder="What would finished look like? Any topics to cover?"
                  value={form.description}
                  onChange={(event) => update('description', event.target.value)}
                />
              </label>

              <div className="ai-assist-card">
                <div className="ai-assist-head">
                  <div>
                    <strong><Icon name="sparkles" size={16} /> Need a starting point?</strong>
                    <p>We can suggest a few steps and a category. These are only suggestions.</p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    onClick={handleSuggest}
                    disabled={insightsLoading}
                  >
                    {insightsLoading ? 'Thinking…' : 'Suggest steps'}
                  </button>
                </div>
                {insights && (
                  <div className="ai-insights">
                    <p>{insights.summary}</p>
                    {insights.suggestedCategory && (
                      <p className="ai-category">
                        Suggested category: <strong>{insights.suggestedCategory}</strong>
                        {form.category !== insights.suggestedCategory && (
                          <button
                            type="button"
                            className="text-action inline-action"
                            onClick={() => update('category', insights.suggestedCategory)}
                          >
                            Use this
                          </button>
                        )}
                      </p>
                    )}
                    {insights.suggestedSteps?.length > 0 && (
                      <ol className="ai-steps">
                        {insights.suggestedSteps.map((item) => <li key={item}>{item}</li>)}
                      </ol>
                    )}
                    <span className="source-tag">
                      {insights.source === 'ai' ? 'AI suggestion · review before using' : 'Based on your task details'}
                    </span>
                  </div>
                )}
              </div>
              {stepError && <p className="field-error" role="alert">{stepError}</p>}
            </div>
          )}

          {step === 2 && (
            <div className="form-stack">
              <div className="form-card">
                <DurationSelector
                  value={form.estimatedMinutes}
                  onChange={(value) => update('estimatedMinutes', value)}
                  idPrefix="new-task-duration"
                />
                <p className="gentle-note">
                  <Icon name="info" size={16} />
                  Your duration is never guessed or changed for you. You can adjust it later too.
                </p>
              </div>
              {stepError && <p className="field-error" role="alert">{stepError}</p>}
            </div>
          )}

          {step === 3 && (
            <div className="form-stack">
              <fieldset className="fieldset">
                <legend>Priority</legend>
                <PriorityOptions value={form.priority} onChange={(value) => update('priority', value)} />
              </fieldset>

              <div className="form-grid two-col">
                <label className="field" htmlFor="task-deadline">
                  <span>Deadline date <small>optional</small></span>
                  <input
                    id="task-deadline"
                    type="date"
                    value={form.deadline}
                    onChange={(event) => update('deadline', event.target.value)}
                  />
                </label>
                <label className="field" htmlFor="task-deadline-time">
                  <span>Exact time <small>optional</small></span>
                  <input
                    id="task-deadline-time"
                    type="time"
                    value={form.deadlineTime}
                    disabled={!form.deadline}
                    onChange={(event) => update('deadlineTime', event.target.value)}
                  />
                </label>
              </div>
              <p className="field-hint">
                {form.deadline
                  ? `Deadline: ${deadlinePreview(form)}${form.deadlineTime ? '' : ' (if you don\u2019t add a time, it defaults to 11:59 PM)'}`
                  : 'No deadline is fine. Tasks without a deadline are scheduled around what matters most.'}
              </p>

              <label className="field" htmlFor="task-category">
                <span>Subject or category <small>optional</small></span>
                <input
                  id="task-category"
                  type="text"
                  maxLength={100}
                  placeholder="e.g. Mathematics, Revision, Essay"
                  value={form.category}
                  onChange={(event) => update('category', event.target.value)}
                />
              </label>
              {stepError && <p className="field-error" role="alert">{stepError}</p>}
            </div>
          )}

          {step === 4 && (
            <div className="form-stack">
              <article className="review-card">
                <div className="review-card-head">
                  <div>
                    <p className="eyebrow">Task</p>
                    <h2>{form.title.trim()}</h2>
                  </div>
                  <button type="button" className="text-action" onClick={() => setStep(1)}>Edit</button>
                </div>
                {form.description.trim() && <p className="review-notes">{form.description.trim()}</p>}
              </article>

              <article className="review-card">
                <div className="review-card-head">
                  <div>
                    <p className="eyebrow">Plan</p>
                    <h2>{formatMinutes(Number(form.estimatedMinutes))}</h2>
                  </div>
                  <button type="button" className="text-action" onClick={() => setStep(2)}>Edit</button>
                </div>
                <p className="muted-copy">Your chosen duration. It won&rsquo;t be changed automatically.</p>
              </article>

              <article className="review-card">
                <div className="review-card-head">
                  <div>
                    <p className="eyebrow">Priority &amp; deadline</p>
                    <h2>{String(form.priority).charAt(0)}{String(form.priority).slice(1).toLowerCase()} priority</h2>
                  </div>
                  <button type="button" className="text-action" onClick={() => setStep(3)}>Edit</button>
                </div>
                <dl className="summary-grid">
                  <div><dt>Deadline</dt><dd>{deadlinePreview(form)}</dd></div>
                  <div><dt>Category</dt><dd>{form.category.trim() || 'None'}</dd></div>
                </dl>
              </article>
              {stepError && <p className="field-error" role="alert">{stepError}</p>}
            </div>
          )}

          <footer className="sticky-action-bar">
            <div className="sticky-action-inner">
              {step > 1 && (
                <button type="button" className="btn btn-secondary" onClick={handleBack}>
                  Back
                </button>
              )}
              <button type="submit" className="btn btn-primary btn-grow" disabled={saving}>
                {step < 4
                  ? 'Continue'
                  : saving
                    ? 'Saving your changes…'
                    : editing ? 'Save changes' : 'Add task'}
                {!saving && step < 4 && <Icon name="arrowRight" size={18} />}
                {!saving && step === 4 && <Icon name="check" size={18} />}
              </button>
            </div>
          </footer>
        </form>
      </main>

      <ConfirmDialog
        open={showExitConfirm}
        title="Leave without saving?"
        confirmLabel="Leave task"
        cancelLabel="Keep editing"
        tone="danger"
        onConfirm={() => {
          setShowExitConfirm(false)
          onExit()
        }}
        onCancel={() => setShowExitConfirm(false)}
      >
        <p>Your changes to this task haven&rsquo;t been saved yet.</p>
      </ConfirmDialog>
    </div>
  )
}
