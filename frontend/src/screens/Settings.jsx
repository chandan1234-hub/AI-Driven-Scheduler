import { useEffect, useState } from 'react'
import { Icon } from '../components/Icon.jsx'
import {
  InlineNotice,
  ScreenTopBar,
} from '../components/ui.jsx'
import { WeeklyAvailabilityEditor } from '../components/WeeklyAvailabilityEditor.jsx'
import { deviceTimezone, timeToMinutes } from '../lib/format.js'

const FOCUS_PRESETS = [25, 45, 60]
const BREAK_PRESETS = [5, 10, 15]

function uniqueDayCount(slots) {
  return new Set(slots.map((slot) => slot.weekday)).size
}

export function Settings({
  prefForm,
  setPrefForm,
  weeklySlots,
  setWeeklySlots,
  bufferDefault,
  onChangeBufferDefault,
  onSavePreferences,
  onBack,
  onReplayOnboarding,
}) {
  const [section, setSection] = useState(null)
  const [saving, setSaving] = useState(false)
  const [savedNote, setSavedNote] = useState('')
  const [errorNote, setErrorNote] = useState('')
  const [reduceMotion, setReduceMotion] = useState(() => {
    try {
      return window.localStorage.getItem('studyflow.reduceMotion.v1') === 'true'
    } catch {
      return false
    }
  })

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [section])

  function openSection(key) {
    setSection(key)
    setSavedNote('')
    setErrorNote('')
  }

  function updatePref(field, value) {
    setPrefForm((current) => ({ ...current, [field]: value }))
    setSavedNote('')
  }

  function validate() {
    const focus = Number(prefForm.focusMinutes)
    const breakMin = Number(prefForm.breakMinutes)
    const horizon = Number(prefForm.planningHorizonDays)
    if (!String(prefForm.timezone || '').trim()) return 'Add a timezone, such as UTC or Asia/Kolkata.'
    if (!Number.isFinite(focus) || focus < 5 || focus > 180) return 'Focus sessions need to be between 5 and 180 minutes.'
    if (!Number.isFinite(breakMin) || breakMin < 0 || breakMin > 60) return 'Breaks need to be between 0 and 60 minutes.'
    if (!Number.isFinite(horizon) || horizon < 1 || horizon > 30) return 'Planning horizon needs to be between 1 and 30 days.'
    if (prefForm.preferredStartTime && prefForm.preferredEndTime
      && timeToMinutes(prefForm.preferredEndTime) <= timeToMinutes(prefForm.preferredStartTime)) {
      return 'Preferred study end needs to be after preferred study start.'
    }
    for (const slot of weeklySlots) {
      if (timeToMinutes(slot.endTime) <= timeToMinutes(slot.startTime)) {
        return `On ${slot.weekday}, each time range needs an end after its start.`
      }
    }
    return ''
  }

  async function handleSave(event) {
    event.preventDefault()
    const message = validate()
    if (message) {
      setErrorNote(message)
      return
    }
    setErrorNote('')
    setSaving(true)
    const saved = await onSavePreferences(prefForm, weeklySlots)
    setSaving(false)
    if (saved) setSavedNote('Preferences saved. Future plans will use these settings.')
  }

  function toggleReduceMotion(checked) {
    setReduceMotion(checked)
    try {
      window.localStorage.setItem('studyflow.reduceMotion.v1', String(checked))
    } catch {
      // Local display preference only — ignore storage errors.
    }
    document.documentElement.dataset.reduceMotion = checked ? 'true' : 'false'
  }

  if (!section) {
    const dayCount = uniqueDayCount(weeklySlots)
    const items = [
      {
        key: 'availability',
        icon: 'calendar',
        title: 'Study availability',
        summary: weeklySlots.length
          ? `${dayCount} day${dayCount === 1 ? '' : 's'} · ${weeklySlots.length} time range${weeklySlots.length === 1 ? '' : 's'} each week`
          : 'No regular study times yet',
      },
      {
        key: 'focus',
        icon: 'timer',
        title: 'Focus & breaks',
        summary: `${Number(prefForm.focusMinutes) || 45} min focus · ${Number(prefForm.breakMinutes) || 0} min break`,
      },
      {
        key: 'scheduling',
        icon: 'refresh',
        title: 'Scheduling preferences',
        summary: `${prefForm.planningHorizonDays || 7}-day planning horizon · ${prefForm.allowSplitTasks !== false ? 'tasks can split' : 'single blocks'}`,
      },
      {
        key: 'notifications',
        icon: 'info',
        title: 'Notifications',
        summary: 'Not connected in this version',
      },
      {
        key: 'appearance',
        icon: 'sparkles',
        title: 'Appearance',
        summary: `Blue Gradient light theme${reduceMotion ? ' · reduced motion' : ''}`,
      },
      {
        key: 'account',
        icon: 'user',
        title: 'Account & data',
        summary: 'Stored on your StudyFlow server',
      },
    ]

    return (
      <div className="flow-shell">
        <ScreenTopBar onBack={onBack} backLabel="Today" onClose={onBack} closeLabel="Close settings" />
        <main className="flow-content flow-content-wide">
          <div className="flow-heading">
            <p className="eyebrow">Settings</p>
            <h1>Your study setup</h1>
            <p className="flow-description">
              Adjust how StudyFlow plans around your week. Changes apply to future plans — existing schedules stay as they are until you adjust or rebuild them.
            </p>
          </div>

          <div className="settings-list">
            {items.map((item) => (
              <button
                key={item.key}
                type="button"
                className="settings-row"
                onClick={() => openSection(item.key)}
              >
                <span className="settings-row-icon"><Icon name={item.icon} size={19} /></span>
                <span className="settings-row-text">
                  <strong>{item.title}</strong>
                  <small>{item.summary}</small>
                </span>
                <Icon name="chevronRight" size={18} />
              </button>
            ))}
          </div>

          <div className="settings-extra">
            <button type="button" className="btn btn-secondary" onClick={onReplayOnboarding}>
              <Icon name="book" size={17} />
              Open setup guide
            </button>
            <p className="muted-copy">Walk through availability and study preferences again without losing your tasks.</p>
          </div>
        </main>
      </div>
    )
  }

  const sectionCopy = {
    availability: {
      eyebrow: 'Settings · Availability',
      title: 'When can you usually study?',
      description: 'These weekly times are used when a day has no one-day override. You can still change any single day when you build a plan.',
    },
    focus: {
      eyebrow: 'Settings · Focus',
      title: 'Focus & break rhythm',
      description: 'Default lengths for new plans. You can adjust these for a single plan in the schedule builder too.',
    },
    scheduling: {
      eyebrow: 'Settings · Scheduling',
      title: 'How plans are shaped',
      description: 'These preferences guide new schedules. They never overwrite your task durations, and existing plans are not rewritten.',
    },
    notifications: {
      eyebrow: 'Settings · Notifications',
      title: 'Notifications',
      description: 'Reminders are not connected in this version.',
    },
    appearance: {
      eyebrow: 'Settings · Appearance',
      title: 'Appearance',
      description: 'StudyFlow uses a calm Blue Gradient palette built for readable contrast.',
    },
    account: {
      eyebrow: 'Settings · Account',
      title: 'Account & data',
      description: 'How your study space is stored.',
    },
  }
  const copy = sectionCopy[section]
  const isFormSection = ['availability', 'focus', 'scheduling'].includes(section)

  return (
    <div className="flow-shell">
      <ScreenTopBar
        onBack={() => setSection(null)}
        backLabel="Settings"
        onClose={onBack}
        closeLabel="Close settings"
      />
      <main className="flow-content">
        <div className="flow-heading">
          <p className="eyebrow">{copy.eyebrow}</p>
          <h1>{copy.title}</h1>
          <p className="flow-description">{copy.description}</p>
        </div>

        {isFormSection ? (
          <form className="form-stack" onSubmit={handleSave} noValidate>
            {savedNote && (
              <InlineNotice tone="success">
                <p>{savedNote}</p>
              </InlineNotice>
            )}
            {errorNote && <p className="field-error" role="alert">{errorNote}</p>}

            {section === 'availability' && (
              <>
                {weeklySlots.length === 0 && (
                  <div className="quick-start-card">
                    <div>
                      <strong>No regular study times yet</strong>
                      <p>Select the days you usually study. You can add more than one time range per day.</p>
                    </div>
                  </div>
                )}
                <WeeklyAvailabilityEditor
                  slots={weeklySlots}
                  onChange={setWeeklySlots}
                  idPrefix="settings-weekly"
                />
                <p className="gentle-note">
                  <Icon name="info" size={16} />
                  Weekly availability is used for every day without a specific override. Days marked as rest days simply stay open.
                </p>
              </>
            )}

            {section === 'focus' && (
              <>
                <div className="form-card">
                  <h2>Focus session</h2>
                  <p className="muted-copy">How long one focused study block usually lasts.</p>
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

                <div className="form-card">
                  <h2>Break between sessions</h2>
                  <p className="muted-copy">A short pause helps the next block feel fresh.</p>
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
              </>
            )}

            {section === 'scheduling' && (
              <>
                <div className="form-card">
                  <h2>Timezone</h2>
                  <p className="muted-copy">Deadlines and schedule times are shown in this timezone.</p>
                  <div className="inline-field-action">
                    <input
                      type="text"
                      aria-label="Timezone"
                      value={prefForm.timezone}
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
                </div>

                <div className="form-card">
                  <h2>Planning window</h2>
                  <label className="field">
                    <span>Look ahead for open slots <small>days</small></span>
                    <div className="input-with-unit narrow">
                      <input
                        type="number"
                        min="1"
                        max="30"
                        value={prefForm.planningHorizonDays}
                        onChange={(event) => updatePref('planningHorizonDays', event.target.value)}
                      />
                      <span>days</span>
                    </div>
                  </label>
                </div>

                <div className="form-card">
                  <h2>Preferred study window <span className="optional-tag">optional</span></h2>
                  <div className="form-grid two-col">
                    <label className="field">
                      <span>Earliest start</span>
                      <input
                        type="time"
                        value={prefForm.preferredStartTime}
                        onChange={(event) => updatePref('preferredStartTime', event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>Latest end</span>
                      <input
                        type="time"
                        value={prefForm.preferredEndTime}
                        onChange={(event) => updatePref('preferredEndTime', event.target.value)}
                      />
                    </label>
                  </div>
                </div>

                <div className="form-card">
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={prefForm.allowSplitTasks !== false}
                      onChange={(event) => updatePref('allowSplitTasks', event.target.checked)}
                    />
                    <span>
                      <strong>Allow longer tasks to be split</strong>
                      <small>Place a task across two sessions when one free block isn&rsquo;t long enough.</small>
                    </span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={Boolean(bufferDefault)}
                      onChange={(event) => onChangeBufferDefault(event.target.checked)}
                    />
                    <span>
                      <strong>Keep a small buffer between sessions</strong>
                      <small>Saved on this device and switched on by default when you build a new plan.</small>
                    </span>
                  </label>
                </div>
                <p className="gentle-note">
                  <Icon name="info" size={16} />
                  These settings never overwrite your task durations. Existing schedules stay as they are until you adjust or rebuild them.
                </p>
              </>
            )}

            <footer className="sticky-action-bar">
              <div className="sticky-action-inner">
                <button type="button" className="btn btn-secondary" onClick={() => setSection(null)}>
                  Back
                </button>
                <button type="submit" className="btn btn-primary btn-grow" disabled={saving}>
                  {saving ? 'Saving your changes…' : 'Save changes'}
                </button>
              </div>
            </footer>
          </form>
        ) : section === 'notifications' ? (
          <div className="form-stack">
            <div className="form-card info-card">
              <span className="settings-row-icon"><Icon name="info" size={20} /></span>
              <h2>Reminders aren&rsquo;t connected yet</h2>
              <p>StudyFlow won&rsquo;t send push notifications or emails in this version. Nothing will interrupt you while you study.</p>
            </div>
            <div className="form-card">
              <h2>Your active session is always safe</h2>
              <p className="muted-copy">
                If you leave or refresh during a focus session, the timer keeps running on the server. You&rsquo;ll see an active-session card on Today when you return, so you never have to search for it.
              </p>
            </div>
          </div>
        ) : section === 'appearance' ? (
          <div className="form-stack">
            <div className="form-card">
              <h2>Blue Gradient theme</h2>
              <p className="muted-copy">A calm light palette with deep blue text and clear action buttons. A dark theme isn&rsquo;t part of this version.</p>
              <div className="palette-strip" aria-hidden="true">
                {['#E3F2FD', '#BBDEFB', '#90CAF9', '#64B5F6', '#42A5F5', '#2196F3', '#1E88E5', '#1976D2', '#1565C0', '#0D47A1'].map((color) => (
                  <span key={color} style={{ background: color }} />
                ))}
              </div>
            </div>
            <div className="form-card">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={reduceMotion}
                  onChange={(event) => toggleReduceMotion(event.target.checked)}
                />
                <span>
                  <strong>Reduce motion</strong>
                  <small>Turn off gentle transitions and loading animations on this device. Your system setting is respected automatically too.</small>
                </span>
              </label>
            </div>
          </div>
        ) : (
          <div className="form-stack">
            <div className="form-card">
              <h2>Your study space</h2>
              <p className="muted-copy">
                There&rsquo;s no account sign-in in this version. Your tasks, schedules, and recorded study sessions are stored on your StudyFlow server and tied to this device&rsquo;s study space.
              </p>
              <dl className="summary-grid">
                <div><dt>Server timezone</dt><dd>{prefForm.timezone || 'UTC'}</dd></div>
                <div><dt>Device timezone</dt><dd>{deviceTimezone()}</dd></div>
                <div><dt>Weekdays in your schedule</dt><dd>{uniqueDayCount(weeklySlots)} selected</dd></div>
              </dl>
            </div>
            <div className="form-card">
              <h2>Setup guide</h2>
              <p className="muted-copy">
                Want to revisit availability and study preferences? Open the guided setup again — your tasks and history stay exactly as they are.
              </p>
              <button type="button" className="btn btn-secondary" onClick={onReplayOnboarding}>
                <Icon name="book" size={17} />
                Open setup guide
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
