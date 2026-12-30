import { useEffect, useMemo, useState } from 'react'
import { apiRequest } from '../services/api.js'
import { Icon } from '../components/Icon.jsx'
import {
  EmptyState,
  InlineNotice,
  LoadingState,
  PriorityBadge,
  ScreenTopBar,
  StatusLabel,
} from '../components/ui.jsx'
import {
  addDaysToDate,
  formatDate,
  formatMinutes,
  formatShortDate,
  formatWeekday,
} from '../lib/format.js'

export function Progress({ date, tasks, progress, onBack }) {
  const [week, setWeek] = useState([])
  const [loading, setLoading] = useState(true)
  const [errorNote, setErrorNote] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [selectedDay, setSelectedDay] = useState(date)

  useEffect(() => {
    let active = true
    setLoading(true)
    setErrorNote('')
    const days = Array.from({ length: 7 }, (_, index) => addDaysToDate(date, index - 6))
    Promise.all(days.map((day) => apiRequest(`/progress/daily?date=${day}`)))
      .then((results) => {
        if (!active) return
        setWeek(results)
        setLoading(false)
      })
      .catch((requestError) => {
        if (!active) return
        setErrorNote(requestError.message)
        setLoading(false)
      })
    return () => { active = false }
  }, [date, reloadKey])

  const totals = useMemo(() => week.reduce((acc, entry) => ({
    actual: acc.actual + (entry.actualStudyMinutes ?? 0),
    planned: acc.planned + (entry.scheduledStudyMinutes ?? 0),
    completed: acc.completed + (entry.completedTasks ?? 0),
    total: acc.total + (entry.totalTasks ?? 0),
    moved: acc.moved + (entry.tasksMovedToFuture ?? 0),
  }), { actual: 0, planned: 0, completed: 0, total: 0, moved: 0 }), [week])

  const maxMinutes = Math.max(
    1,
    ...week.map((entry) => Math.max(entry.actualStudyMinutes ?? 0, entry.scheduledStudyMinutes ?? 0)),
  )

  const selectedProgress = useMemo(() => {
    if (selectedDay === date && progress) return progress
    return week.find((entry) => entry.date === selectedDay) ?? progress
  }, [selectedDay, date, progress, week])

  const categoryTotals = useMemo(() => {
    const map = new Map()
    for (const task of tasks) {
      const minutes = Number(task.actualMinutes ?? 0)
      if (minutes <= 0) continue
      const key = task.category?.trim() || 'Uncategorized'
      map.set(key, (map.get(key) ?? 0) + minutes)
    }
    return [...map.entries()]
      .map(([category, minutes]) => ({ category, minutes }))
      .sort((a, b) => b.minutes - a.minutes)
  }, [tasks])
  const maxCategoryMinutes = Math.max(1, ...categoryTotals.map((item) => item.minutes))

  const summaryTasks = selectedProgress?.taskSummaries ?? []
  const selectedDayLabel = selectedDay === date ? 'today' : formatWeekday(selectedDay)

  return (
    <div className="flow-shell">
      <ScreenTopBar onBack={onBack} backLabel="Today" onClose={onBack} closeLabel="Close progress" />
      <main className="flow-content flow-content-wide">
        <div className="flow-heading">
          <p className="eyebrow">Progress</p>
          <h1>Your study rhythm</h1>
          <p className="flow-description">
            A clear look at the time you&rsquo;ve spent and the work you&rsquo;ve finished. Consistency matters more than long hours.
          </p>
        </div>

        {loading ? (
          <LoadingState label="Gathering your week…" />
        ) : errorNote ? (
          <InlineNotice
            tone="error"
            title="We couldn&rsquo;t load your progress right now."
            action={(
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setReloadKey((key) => key + 1)}>
                Try again
              </button>
            )}
          >
            <p>{errorNote}</p>
          </InlineNotice>
        ) : (
          <>
            <section className="progress-card-large">
              <div className="section-bar">
                <div>
                  <p className="eyebrow">Last 7 days</p>
                  <h2>{formatShortDate(addDaysToDate(date, -6))} – {formatShortDate(date)}</h2>
                </div>
              </div>
              <div className="week-totals">
                <div className="week-total">
                  <span>Recorded study</span>
                  <strong>{formatMinutes(totals.actual)}</strong>
                </div>
                <div className="week-total">
                  <span>Planned study</span>
                  <strong>{formatMinutes(totals.planned)}</strong>
                </div>
                <div className="week-total">
                  <span>Tasks completed</span>
                  <strong>{totals.completed}{totals.total > 0 ? ` / ${totals.total}` : ''}</strong>
                </div>
              </div>

              <div className="week-chart" role="img" aria-label={`Study time over the last seven days. Total recorded study time ${formatMinutes(totals.actual)}.`}>
                {week.map((entry) => {
                  const actual = entry.actualStudyMinutes ?? 0
                  const planned = entry.scheduledStudyMinutes ?? 0
                  const actualHeight = Math.max(actual > 0 ? 4 : 0, Math.round((actual / maxMinutes) * 100))
                  const plannedHeight = Math.max(planned > 0 ? 4 : 0, Math.round((planned / maxMinutes) * 100))
                  const isSelected = entry.date === selectedDay
                  return (
                    <button
                      key={entry.date}
                      type="button"
                      className={`week-day-column ${isSelected ? 'is-selected' : ''}`}
                      onClick={() => setSelectedDay(entry.date)}
                      aria-label={`${formatDate(entry.date)}: ${formatMinutes(actual)} studied, ${formatMinutes(planned)} planned`}
                      aria-pressed={isSelected}
                    >
                      <span className="week-bars" aria-hidden="true">
                        <span className="week-bar planned" style={{ height: `${plannedHeight}%` }} />
                        <span className="week-bar actual" style={{ height: `${actualHeight}%` }} />
                      </span>
                      <span className="week-day-label">
                        {formatWeekday(entry.date)}
                        <small>{entry.date.slice(8)}</small>
                      </span>
                    </button>
                  )
                })}
              </div>
              <div className="chart-legend">
                <span><i className="legend-dot actual" /> Studied</span>
                <span><i className="legend-dot planned" /> Planned</span>
                <small>Select a day to see its details below.</small>
              </div>
            </section>

            <section className="progress-card-large">
              <div className="section-bar">
                <div>
                  <p className="eyebrow">{selectedDayLabel}</p>
                  <h2>{formatDate(selectedDay)}</h2>
                </div>
                {selectedProgress?.totalTasks > 0 && (
                  <span className="progress-percent">{selectedProgress.completionPercentage ?? 0}%</span>
                )}
              </div>
              {selectedProgress?.totalTasks > 0 ? (
                <>
                  <div className="progress-track large" aria-hidden="true">
                    <span
                      className="progress-fill"
                      style={{ width: `${selectedProgress.completionPercentage ?? 0}%` }}
                    />
                  </div>
                  <div className="today-progress-stats progress-stats-row">
                    <span><Icon name="check" size={15} /> {selectedProgress.completedTasks} of {selectedProgress.totalTasks} tasks complete</span>
                    <span><Icon name="clock" size={15} /> {formatMinutes(selectedProgress.scheduledStudyMinutes)} planned</span>
                    <span><Icon name="timer" size={15} /> {formatMinutes(selectedProgress.actualStudyMinutes)} studied</span>
                    {(selectedProgress.tasksMovedToFuture ?? 0) > 0 && (
                      <span><Icon name="arrowRight" size={15} /> {selectedProgress.tasksMovedToFuture} moved forward</span>
                    )}
                  </div>
                  {selectedProgress.message && <p className="progress-message">{selectedProgress.message}</p>}

                  {summaryTasks.length > 0 && (
                    <ul className="progress-task-list">
                      {summaryTasks.map((item) => {
                        const ratio = item.estimatedMinutes > 0
                          ? Math.min(100, Math.round(((item.actualMinutes ?? 0) / item.estimatedMinutes) * 100))
                          : 0
                        return (
                          <li key={item.taskId} className="progress-task-item">
                            <div className="progress-task-head">
                              <div>
                                <strong>{item.title}</strong>
                                <div className="task-card-meta">
                                  {item.priority && <PriorityBadge priority={item.priority} />}
                                  <StatusLabel status={item.status} />
                                </div>
                              </div>
                              <span className="progress-task-numbers">
                                {formatMinutes(item.actualMinutes ?? 0)} <small>of {formatMinutes(item.estimatedMinutes ?? 0)}</small>
                              </span>
                            </div>
                            <div className="progress-track thin" aria-hidden="true">
                              <span className="progress-fill" style={{ width: `${ratio}%` }} />
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </>
              ) : (
                <p className="muted-copy">
                  No planned tasks on this day. Study time recorded from focus sessions on other days still counts toward your week above.
                </p>
              )}
            </section>

            <section className="progress-card-large">
              <div className="section-bar">
                <div>
                  <p className="eyebrow">By subject</p>
                  <h2>Where your study time went</h2>
                </div>
              </div>
              {categoryTotals.length === 0 ? (
                <EmptyState icon="chart" title="No recorded study time yet.">
                  Start a focus session from any task and your recorded time will appear here.
                </EmptyState>
              ) : (
                <div className="category-bars">
                  {categoryTotals.map((item) => (
                    <div className="category-row" key={item.category}>
                      <div className="category-label">
                        <strong>{item.category}</strong>
                        <span>{formatMinutes(item.minutes)}</span>
                      </div>
                      <div className="category-track">
                        <span
                          className="category-fill"
                          style={{ width: `${Math.max(4, Math.round((item.minutes / maxCategoryMinutes) * 100))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <p className="muted-copy category-note">Based on recorded study sessions across all your tasks.</p>
            </section>

            <p className="gentle-note">
              <Icon name="info" size={16} />
              A longer bar isn&rsquo;t the goal. Steady attention, breaks, and finishing what matters to you are enough.
            </p>
          </>
        )}
      </main>
    </div>
  )
}
