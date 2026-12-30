import { useEffect, useState } from 'react'
import { Icon } from '../components/Icon.jsx'
import { ScreenTopBar, StepProgress } from '../components/ui.jsx'
import { WeeklyAvailabilityEditor } from '../components/WeeklyAvailabilityEditor.jsx'
import { WEEKDAYS, deviceTimezone, formatTimeLabel } from '../lib/format.js'

const FOCUS_PRESETS = [25, 45, 60]
const BREAK_PRESETS = [5, 10, 15]

function weekdaySlotSummary(slots) {
  if (!slots.length) return 'No study days selected yet'
  const byDay = WEEKDAYS.map((day) => {
    const daySlots = slots.filter((slot) => slot.weekday === day.value)
    if (!daySlots.length) return null
    return {
      day: day.label,
      ranges: daySlots.map((slot) => `${formatTimeLabel(slot.startTime)} – ${formatTimeLabel(slot.endTime)}`),
    }
  }).filter(Boolean)
  return byDay
}

function commonWeekSlots() {
  const slots = []
  for (const day of ['MON', 'TUE', 'WED', 'THU', 'FRI']) {
    slots.push({ weekday: day, startTime: '09:00', endTime: '12:00' })
    slots.push({ weekday: day, startTime: '16:00', endTime: '18:00' })
  }
  return slots
}

export function Onboarding({
  prefForm,
  setPrefForm,
  weeklySlots,
  setWeeklySlots,
  onSave,
  onSkip,
  onDone,
}) {
  const [step, setStep] = useState(0)
  const [saving, setSaving] = useState(false)
  const totalSteps = 5

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [step])

  function updatePref(field, value) {
    setPrefForm((current) => ({ ...current, [field]: value }))
  }

  async function handleReviewContinue() {
    setSaving(true)
    try {
      const saved = await onSave(prefForm, weeklySlots)
      if (!saved) return
      setStep(4)
    } finally {
      setSaving(false)
    }
  }

  function finish(result) {
    onDone(result)
  }

  if (step === 0) {
    return (
      <div className="flow-shell onboarding-shell">
        <main className="onboarding-welcome">
          <div className="onboarding-brand">
            <span className="brand-symbol" aria-hidden="true">
              <span className="brand-symbol-dot" />
              <span className="brand-symbol-line" />
              <span className="brand-symbol-line short" />
            </span>
            <span className="brand-word">studyflow<span className="brand-period">.</span></span>
          </div>

          <div className="welcome-art" aria-hidden="true">
            <div className="welcome-art-glow" />
            <div className="welcome-art-card card-one">
              <span className="art-dot" />
              <span className="art-line" />
              <span className="art-line short" />
            </div>
            <div className="welcome-art-card card-two">
              <span className="art-dot soft" />
              <span className="art-line" />
            </div>
            <div className="welcome-art-card card-three">
              <span className="art-dot" />
              <span className="art-line short" />
            </div>
          </div>

          <div className="welcome-copy-block">
            <p className="eyebrow">Your study companion</p>
            <h1>Make room for learning, one task at a time.</h1>
            <p className="welcome-lead">
              StudyFlow helps you shape a realistic study plan around your week, focus on one thing at a time,
              and adjust gently when plans change.
            </p>
            <ul className="welcome-points">
              <li><Icon name="calendar" size={17} /><span>Plan around the times you&rsquo;re actually free.</span></li>
              <li><Icon name="timer" size={17} /><span>Focus with a quiet timer that remembers where you are.</span></li>
              <li><Icon name="rotate" size={17} /><span>Move unfinished work forward without pressure.</span></li>
            </ul>
          </div>

          <div className="onboarding-actions">
            <button type="button" className="btn btn-primary btn-large btn-block" onClick={() => setStep(1)}>
              Get started
              <Icon name="arrowRight" size={18} />
            </button>
            <button type="button" className="text-action centered" onClick={onSkip}>
              Skip for now
            </button>
          </div>
        </main>
      </div>
    )
  }

  if (step === 4) {
    return (
      <div className="flow-shell onboarding-shell">
        <main className="onboarding-ready">
          <div className="ready-check" aria-hidden="true"><Icon name="check" size={32} /></div>
          <p className="eyebrow">Setup complete</p>
          <h1>You&rsquo;re all set.</h1>
          <p className="welcome-lead">
            Your study preferences are saved. You can change them anytime in Settings.
          </p>
          <div className="summary-card">
            <div className="summary-row">
              <span className="summary-label">Focus &amp; breaks</span>
              <strong>{prefForm.focusMinutes} min focus · {prefForm.breakMinutes} min break</strong>
            </div>
            <div className="summary-row">
              <span className="summary-label">Study days</span>
              <strong>{new Set(weeklySlots.map((slot) => slot.weekday)).size} day{new Set(weeklySlots.map((slot) => slot.weekday)).size === 1 ? '' : 's'} each week</strong>
            </div>
            <div className="summary-row">
              <span className="summary-label">Timezone</span>
              <strong>{prefForm.timezone || 'UTC'}</strong>
            </div>
          </div>
          <div className="onboarding-actions">
            <button type="button" className="btn btn-primary btn-large btn-block" onClick={() => finish({ openAddTask: true })}>
              <Icon name="plus" size={18} />
              Add your first task
            </button>
            <button type="button" className="btn btn-secondary btn-block" onClick={() => finish({})}>
              Go to Today
            </button>
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="flow-shell onboarding-shell">
      <ScreenTopBar
        onBack={() => setStep((current) => Math.max(0, current - 1))}
        backLabel="Back"
        onClose={onSkip}
        closeLabel="Exit setup"
      />
      <main className="flow-content">
        <StepProgress current={step + 1} total={totalSteps} label="Setup step" />

        {step === 1 && (
          <section className="flow-section">
            <div className="flow-heading">
              <p className="eyebrow">Study availability</p>
              <h1>When can you usually study?</h1>
              <p className="flow-description">
                Add the times that usually work for you. You can always override a single day later when you build a plan.
              </p>
            </div>

            {weeklySlots.length === 0 && (
              <div className="quick-start-card">
                <div>
                  <strong>Start with a common week</strong>
                  <p>Weekdays, 9:00 AM–12:00 PM and 4:00–6:00 PM. You can edit or remove any time.</p>
                </div>
                <button type="button" className="btn btn-secondary btn-small" onClick={() => setWeeklySlots(commonWeekSlots())}>
                  Use this week
                </button>
              </div>
            )}

            <WeeklyAvailabilityEditor
              slots={weeklySlots}
              onChange={setWeeklySlots}
              idPrefix="onboarding-weekly"
            />

            <label className="field">
              <span>Timezone</span>
              <div className="inline-field-action">
                <input
                  type="text"
                  value={prefForm.timezone || ''}
                  placeholder="UTC"
                  onChange={(event) => updatePref('timezone', event.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  onClick={() => updatePref('timezone', deviceTimezone())}
                >
                  Use device timezone
                </button>
              </div>
              <small className="field-hint">We detected {deviceTimezone()} from this device.</small>
            </label>
          </section>
        )}

        {step === 2 && (
          <section className="flow-section">
            <div className="flow-heading">
              <p className="eyebrow">Study preferences</p>
              <h1>How do you like to focus?</h1>
              <p className="flow-description">
                These are sensible defaults — keep them or adjust them now. You can change them anytime in Settings.
              </p>
            </div>

            <div className="preference-block">
              <div className="preference-head">
                <h2>Focus session</h2>
                <p>How long one focused study block usually lasts.</p>
              </div>
              <div className="segmented-options" role="group" aria-label="Focus session length">
                {FOCUS_PRESETS.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    className={`segment-button ${Number(prefForm.focusMinutes) === minutes ? 'is-selected' : ''}`}
                    aria-pressed={Number(prefForm.focusMinutes) === minutes}
                    onClick={() => updatePref('focusMinutes', String(minutes))}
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
                    value={prefForm.focusMinutes}
                    onChange={(event) => updatePref('focusMinutes', event.target.value)}
                  />
                  <span>min</span>
                </div>
              </label>
            </div>

            <div className="preference-block">
              <div className="preference-head">
                <h2>Break between sessions</h2>
                <p>A short pause helps the next block feel fresh.</p>
              </div>
              <div className="segmented-options" role="group" aria-label="Break length">
                {BREAK_PRESETS.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    className={`segment-button ${Number(prefForm.breakMinutes) === minutes ? 'is-selected' : ''}`}
                    aria-pressed={Number(prefForm.breakMinutes) === minutes}
                    onClick={() => updatePref('breakMinutes', String(minutes))}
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
                    value={prefForm.breakMinutes}
                    onChange={(event) => updatePref('breakMinutes', event.target.value)}
                  />
                  <span>min</span>
                </div>
              </label>
            </div>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={prefForm.allowSplitTasks !== false}
                onChange={(event) => updatePref('allowSplitTasks', event.target.checked)}
              />
              <span>
                <strong>Allow longer tasks to be split</strong>
                <small>If a task needs more time than one free block, we can place it in two sessions.</small>
              </span>
            </label>
          </section>
        )}

        {step === 3 && (
          <section className="flow-section">
            <div className="flow-heading">
              <p className="eyebrow">Review preferences</p>
              <h1>Does this look right?</h1>
              <p className="flow-description">
                Check your weekly availability and study rhythm. You can edit either section before saving.
              </p>
            </div>

            <article className="review-card">
              <div className="review-card-head">
                <div>
                  <h2>Study availability</h2>
                  <p>{prefForm.timezone || 'UTC'}</p>
                </div>
                <button type="button" className="text-action" onClick={() => setStep(1)}>Edit</button>
              </div>
              {weeklySlots.length === 0 ? (
                <p className="muted-copy">No regular study days yet. You can set daily availability when you build a plan.</p>
              ) : (
                <ul className="availability-summary">
                  {weekdaySlotSummary(weeklySlots).map((entry) => (
                    <li key={entry.day}>
                      <strong>{entry.day}</strong>
                      <span>{entry.ranges.join(' · ')}</span>
                    </li>
                  ))}
                </ul>
              )}
            </article>

            <article className="review-card">
              <div className="review-card-head">
                <div>
                  <h2>Study preferences</h2>
                  <p>Applied to new plans</p>
                </div>
                <button type="button" className="text-action" onClick={() => setStep(2)}>Edit</button>
              </div>
              <dl className="summary-grid">
                <div><dt>Focus session</dt><dd>{Number(prefForm.focusMinutes) || 45} min</dd></div>
                <div><dt>Break</dt><dd>{Number(prefForm.breakMinutes) || 0} min</dd></div>
                <div><dt>Split longer tasks</dt><dd>{prefForm.allowSplitTasks !== false ? 'Allowed' : 'Not split'}</dd></div>
              </dl>
            </article>

            <p className="gentle-note">
              <Icon name="info" size={16} />
              These preferences help shape future plans. You can change them anytime in Settings.
            </p>
          </section>
        )}

        <footer className="sticky-action-bar">
          <div className="sticky-action-inner">
            {step > 1 && (
              <button type="button" className="btn btn-secondary" onClick={() => setStep(step - 1)}>
                Back
              </button>
            )}
            {step < 3 ? (
              <button type="button" className="btn btn-primary btn-grow" onClick={() => setStep(step + 1)}>
                Continue
                <Icon name="arrowRight" size={18} />
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-grow" onClick={handleReviewContinue} disabled={saving}>
                {saving ? 'Saving your setup…' : 'Save and continue'}
                {!saving && <Icon name="arrowRight" size={18} />}
              </button>
            )}
          </div>
        </footer>
      </main>
    </div>
  )
}
